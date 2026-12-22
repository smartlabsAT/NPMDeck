const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const SERVER_ENTRY = path.join(__dirname, '../index.js');
const LOOPBACK = '127.0.0.1';
const STARTUP_TIMEOUT_MS = 15000;
const POLL_INTERVAL_MS = 100;
const MAX_START_ATTEMPTS = 3;
const PORT_IN_USE_CODE = 'EADDRINUSE';
const NPM_STATUS_PATH = '/api/';
const NPM_STATUS_BODY = { status: 'OK' };
const STUB_NOT_FOUND_BODY = { source: 'npm-stub' };
const STUB_HANGING_PATH = '/api/hanging';
const SHORT_PROXY_TIMEOUT_MS = 500;

// Keeps a developer's own .env file from influencing the tests
const EMPTY_DIRECTORY = fs.mkdtempSync(path.join(os.tmpdir(), 'npmdeck-test-'));
process.on('exit', () => fs.rmSync(EMPTY_DIRECTORY, { recursive: true, force: true }));

const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOOPBACK, () => resolve(server.address().port));
  });

const getFreePort = async () => {
  const probe = http.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
};

/** Start a stand-in for the Nginx Proxy Manager backend. */
const startNpmStub = async () => {
  const events = new EventEmitter();
  const server = http.createServer((req, res) => {
    if (req.url === STUB_HANGING_PATH) {
      events.emit('hangingRequest');
      res.once('close', () => events.emit('hangingRequestClosed'));
      return;
    }
    const isStatusRequest = req.url === NPM_STATUS_PATH;
    res.writeHead(isStatusRequest ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(isStatusRequest ? NPM_STATUS_BODY : { ...STUB_NOT_FOUND_BODY, url: req.url }));
  });
  const port = await listen(server);
  return {
    events,
    url: `http://${LOOPBACK}:${port}`,
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
};

/** Start the production server on a free port and wait until it answers. */
const startServer = async (env, cwd = EMPTY_DIRECTORY) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await tryStartServer(env, cwd);
    } catch (error) {
      // Another process can take the free port before the server binds it
      if (attempt === MAX_START_ATTEMPTS || !error.message.includes(PORT_IN_USE_CODE)) {
        throw error;
      }
    }
  }
};

const tryStartServer = async (env, cwd) => {
  const port = await getFreePort();
  const baseUrl = `http://${LOOPBACK}:${port}`;
  let output = '';
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), ...env },
  });
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited with code ${child.exitCode}:\n${output}`);
    }
    try {
      await fetch(baseUrl);
      return { baseUrl, stop: () => child.kill() };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }
  child.kill();
  throw new Error(`Server did not start in time:\n${output}`);
};

describe('with a reachable NPM backend', () => {
  let npm;
  let server;

  before(async () => {
    npm = await startNpmStub();
    server = await startServer({ NPM_API_URL: npm.url });
  });

  after(() => {
    server?.stop();
    npm?.stop();
  });

  for (const route of ['/', '/proxy-hosts']) {
    test(`serves the app for ${route}`, async () => {
      const response = await fetch(`${server.baseUrl}${route}`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /text\/html/);
      assert.match(await response.text(), /<div id="root">/);
    });
  }

  test('proxies unknown API paths instead of serving the app', async () => {
    const response = await fetch(`${server.baseUrl}/api/unknown`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { ...STUB_NOT_FOUND_BODY, url: '/api/unknown' });
  });

  test('does not force HTTPS for assets, so plain HTTP access works', async () => {
    const response = await fetch(server.baseUrl);
    const policy = response.headers.get('content-security-policy');
    assert.match(policy, /default-src 'self'/);
    assert.doesNotMatch(policy, /upgrade-insecure-requests/);
  });

  test('reports healthy when NPM is reachable', async () => {
    const response = await fetch(`${server.baseUrl}/health`);
    const health = await response.json();
    assert.equal(response.status, 200);
    assert.equal(health.status, 'ok');
    assert.equal(health.npm.healthy, true);
  });
});

describe('with an unreachable NPM backend', () => {
  let server;

  before(async () => {
    server = await startServer({ NPM_API_URL: `http://${LOOPBACK}:${await getFreePort()}` });
  });

  after(() => server?.stop());

  test('answers API calls with a JSON 503 and keeps running', async () => {
    const response = await fetch(`${server.baseUrl}/api/users`);
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.error, 'Proxy Error');
    assert.equal(body.code, 'ECONNREFUSED');
    assert.equal((await fetch(server.baseUrl)).status, 200);
  });

  test('reports unhealthy', async () => {
    const response = await fetch(`${server.baseUrl}/health`);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).npm.healthy, false);
  });
});

test('rejects requests over the configured rate limit', async () => {
  // The startup check already uses up the single allowed request
  const server = await startServer({ RATE_LIMIT_ENABLED: 'true', RATE_LIMIT_MAX: '1' });
  try {
    assert.equal((await fetch(server.baseUrl)).status, 429);
  } finally {
    server.stop();
  }
});

test('exits with an error when the port is already in use', async () => {
  const blocker = http.createServer();
  const port = await new Promise((resolve) => {
    blocker.listen(0, () => resolve(blocker.address().port));
  });
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: EMPTY_DIRECTORY,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port) },
    timeout: STARTUP_TIMEOUT_MS,
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  try {
    const exitCode = await new Promise((resolve) => child.once('close', resolve));
    assert.equal(exitCode, 1);
    assert.match(output, new RegExp(PORT_IN_USE_CODE));
    assert.doesNotMatch(output, /running on port/);
  } finally {
    child.kill();
    blocker.close();
  }
});

test('answers with a JSON 504 when the backend does not respond in time', async () => {
  const npm = await startNpmStub();
  let server;
  try {
    server = await startServer({
      NPM_API_URL: npm.url,
      PROXY_TIMEOUT: String(SHORT_PROXY_TIMEOUT_MS),
    });
    const response = await fetch(`${server.baseUrl}${STUB_HANGING_PATH}`);
    assert.equal(response.status, 504);
    const body = await response.json();
    assert.equal(body.error, 'Proxy Error');
    assert.equal(body.code, 'ETIMEDOUT');
    assert.equal((await fetch(server.baseUrl)).status, 200);
  } finally {
    server?.stop();
    npm.stop();
  }
});

test('cancels the backend request when the client disconnects', async () => {
  const npm = await startNpmStub();
  let server;
  try {
    server = await startServer({ NPM_API_URL: npm.url });
    const signal = AbortSignal.timeout(STARTUP_TIMEOUT_MS);
    const client = new AbortController();
    const received = once(npm.events, 'hangingRequest', { signal });
    const closed = once(npm.events, 'hangingRequestClosed', { signal });
    const request = fetch(`${server.baseUrl}${STUB_HANGING_PATH}`, { signal: client.signal });
    await received;
    client.abort();
    await assert.rejects(request, { name: 'AbortError' });
    await closed;
    assert.equal((await fetch(server.baseUrl)).status, 200);
  } finally {
    server?.stop();
    npm.stop();
  }
});

test('applies server settings from the .env file', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'npmdeck-env-'));
  fs.writeFileSync(path.join(directory, '.env'), 'RATE_LIMIT_ENABLED=true\nRATE_LIMIT_MAX=1\n');
  let server;
  try {
    server = await startServer({}, directory);
    assert.equal((await fetch(server.baseUrl)).status, 429);
  } finally {
    server?.stop();
    fs.rmSync(directory, { recursive: true });
  }
});
