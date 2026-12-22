const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const SERVER_ENTRY = path.join(__dirname, '../index.js');
const LOOPBACK = '127.0.0.1';
const STARTUP_TIMEOUT_MS = 15000;
const POLL_INTERVAL_MS = 100;
const STUB_STATUS = 404;
const STUB_BODY = { source: 'npm-stub' };

let stub;
let serverProcess;
let serverOutput = '';
let baseUrl;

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

const waitForServer = async (url) => {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`Server exited with code ${serverProcess.exitCode}:\n${serverOutput}`);
    }
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }
  throw new Error(`Server did not start in time:\n${serverOutput}`);
};

before(async () => {
  // Stands in for the Nginx Proxy Manager backend
  stub = http.createServer((req, res) => {
    res.writeHead(STUB_STATUS, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ...STUB_BODY, url: req.url }));
  });
  const stubPort = await listen(stub);
  const port = await getFreePort();
  baseUrl = `http://${LOOPBACK}:${port}`;

  serverProcess = spawn(process.execPath, [SERVER_ENTRY], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      NPM_API_URL: `http://${LOOPBACK}:${stubPort}`,
    },
  });
  serverProcess.stdout.on('data', (chunk) => { serverOutput += chunk; });
  serverProcess.stderr.on('data', (chunk) => { serverOutput += chunk; });

  await waitForServer(baseUrl);
});

after(() => {
  serverProcess?.kill();
  stub?.close();
});

for (const route of ['/', '/proxy-hosts']) {
  test(`serves the app for ${route}`, async () => {
    const response = await fetch(`${baseUrl}${route}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(await response.text(), /<div id="root">/);
  });
}

test('proxies unknown API paths instead of serving the app', async () => {
  const response = await fetch(`${baseUrl}/api/unknown`);
  assert.equal(response.status, STUB_STATUS);
  assert.deepEqual(await response.json(), { ...STUB_BODY, url: '/api/unknown' });
});

test('does not force HTTPS for assets, so plain HTTP access works', async () => {
  const response = await fetch(baseUrl);
  const policy = response.headers.get('content-security-policy');
  assert.match(policy, /default-src 'self'/);
  assert.doesNotMatch(policy, /upgrade-insecure-requests/);
});
