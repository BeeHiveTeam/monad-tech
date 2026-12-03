const test = require('node:test');
const assert = require('node:assert/strict');
const { NextRequest } = require('next/server');
const { loadTS } = require('./helpers/load-ts.cjs');

const credentials = { NODE_AUTH_USER: 'test-user', NODE_AUTH_PASSWORD: 'test-password' };
const protectedPaths = [
  '/node', '/admin/analytics', '/api/node', '/api/node/logs',
  '/api/node/log-events', '/api/node/event-timeline', '/api/analytics/summary',
];

function loadProxy() {
  return loadTS('proxy.ts', {
    globals: { process: { env: credentials }, btoa, setInterval: () => {} },
  });
}

function request(path, headers = {}) {
  return new NextRequest('https://example.test' + path, { headers });
}

test('protected routes challenge invalid or absent credentials and accept the configured pair', async () => {
  const { proxy } = loadProxy();
  const valid = 'Basic ' + btoa(credentials.NODE_AUTH_USER + ':' + credentials.NODE_AUTH_PASSWORD);
  for (const path of protectedPaths) {
    for (const headers of [{}, { authorization: 'Basic ' + btoa('invalid:invalid') }]) {
      const response = proxy(request(path, headers));
      assert.equal(response.status, 401, path);
      assert.equal(response.headers.get('www-authenticate'), 'Basic realm="BeeHive Node Monitor", charset="UTF-8"');
      assert.equal(await response.text(), 'Authentication required');
    }
    assert.equal(proxy(request(path, { authorization: valid })).headers.get('x-middleware-next'), '1', path);
  }
  assert.equal(proxy(request('/api/validators/registry')).headers.get('x-middleware-next'), '1');
});

test('public API requests pass through the same 300-request rate limit', () => {
  const { proxy } = loadProxy();
  const req = request('/api/stats');
  for (let n = 0; n < 300; n++) {
    assert.equal(proxy(req).headers.get('x-middleware-next'), '1');
  }
  const rejected = proxy(req);
  assert.equal(rejected.status, 429);
  assert.equal(rejected.headers.get('retry-after'), '60');
  assert.equal(rejected.headers.get('cache-control'), 'no-store');
});
