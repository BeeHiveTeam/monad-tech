const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTS } = require('./helpers/load-ts.cjs');

test('local InfluxDB uses only its exact configured certificate and rejects redirects', async () => {
  const raw = Buffer.from('test certificate');
  const agents = [];
  const requests = [];
  const fixture = host => loadTS('lib/influxFetch.ts', {
    globals: { process: { env: { INFLUX_LOCAL_CERT_FILE: '/local/cert.pem' } } },
    mocks: {
      './config': { INFLUX_URL: host },
      'node:fs': { readFileSync: () => raw },
      'node:crypto': { X509Certificate: class { constructor(value) { this.raw = value; } toString() { return 'TEST PEM'; } } },
      undici: {
        Agent: class { constructor(options) { agents.push(options.connect); } },
        fetch: async (url, options) => { requests.push({ url, options }); return new Response('ok'); },
      },
    },
  });
  const db = fixture('https://localhost:8086');
  await db.influxFetch('/query?db=test', {});
  await db.influxFetch('/write', { method: 'POST', body: 'measurement value=1' });
  assert.equal(agents.length, 1);
  assert.equal(agents[0].ca, 'TEST PEM');
  assert.equal(agents[0].rejectUnauthorized, true);
  assert.equal(agents[0].checkServerIdentity('localhost', { raw }), undefined);
  assert.match(agents[0].checkServerIdentity('localhost', { raw: Buffer.from('different') }).message, /Unexpected/);
  assert.ok(requests.every(r => r.options.redirect === 'error' && r.url.origin === 'https://localhost:8086'));
  for (const host of ['http://localhost:8086', 'https://example.org']) {
    assert.throws(() => fixture(host).influxFetch('/query', {}), /loopback HTTPS/);
  }
});

test('ordinary InfluxDB requests use standard TLS without a custom dispatcher', async () => {
  const history = [];
  const db = loadTS('lib/influxFetch.ts', {
    globals: { process: { env: {} }, fetch: async (url, opts) => { history.push([url,opts]); return new Response('ok'); } },
    mocks: { './config': { INFLUX_URL: 'https://db.example.org' } },
  });
  await db.influxFetch('/query', {});
  assert.equal(history[0][0], 'https://db.example.org/query');
  assert.equal(history[0][1].dispatcher, undefined);
});

test('official RPC version targets are scoped by network and tolerate an unavailable feed', async () => {
  for (const [response, expected] of [
    [{ mainnet: { monad_version: '0.16.5' }, testnet: { monad_version: '0.16.7' } }, ['0.16.5','0.16.7']],
    [{ mainnet: { monad_version: 123 }, testnet: { monad_version: '0.17.0-rc1' } }, [null,'0.17.0-rc1']],
    [null, [null,null]],
  ]) {
    const {getRpcTargets} = loadTS('lib/rpcTargets.ts', {globals: {fetch: async (url, opts) => {
      assert.equal(url,'https://docs.monad.xyz/networks.json');
      assert.ok(opts.next.revalidate > 0);
      if (!response) throw Error('offline');
      return Response.json(response);
    }}});
    const versions = await getRpcTargets();
    assert.deepEqual([versions.mainnet,versions.testnet],expected);
  }
});
