const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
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
  const server = http.createServer((req, res) => {
    const isStatusRequest = req.url === NPM_STATUS_PATH;
    res.writeHead(isStatusRequest ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(isStatusRequest ? NPM_STATUS_BODY : { ...STUB_NOT_FOUND_BODY, url: req.url }));
  });
  const port = await listen(server);
  return { url: `http://${LOOPBACK}:${port}`, stop: () => server.close() };
};

/** Start the production server on a free port and wait until it answers. */
const startServer = async (env) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await tryStartServer(env);
    } catch (error) {
      // Another process can take the free port before the server binds it
      if (attempt === MAX_START_ATTEMPTS || !error.message.includes(PORT_IN_USE_CODE)) {
        throw error;
      }
    }
  }
};

const tryStartServer = async (env) => {
  const port = await getFreePort();
  const baseUrl = `http://${LOOPBACK}:${port}`;
  let output = '';
  const child = spawn(process.execPath, [SERVER_ENTRY], {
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
