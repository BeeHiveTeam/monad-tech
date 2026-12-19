const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTS } = require('./helpers/load-ts.cjs');

test('fresh per-network catalog scan keeps raw replies, exclusive categories and independent availability', async () => {
  const examples = [
    ['Official', 'Monad/unknown', 'unknown', true], ['Silent', null, 'unknown', true],
    ['Old', 'Monad/0.16.7', 'known', false], ['New', 'Monad/0.17.0', 'known', true],
    ['Prefix', 'Monad/v0.17.0', 'known', true], ['Gateway', 'Tenderly/1.0', 'proxies', true],
  ];
  const rpcs = ['testnet', 'mainnet'].flatMap(network =>
    examples.map(([provider]) => ({network, provider, http: network + '/' + provider})));
  const { tickRpcMonitor, getRpcSnapshot } = loadTS('lib/rpcMonitor.ts', {
    mocks: { '@/data/monad-rpcs.json': {rpcs} },
    globals: { fetch: async (url, opts) => {
      const [, raw, , online] = examples.find(([name]) => name === url.split('/')[1]);
      if (JSON.parse(opts.body).method === 'web3_clientVersion') {
        return raw === null ? Response.json({error: {message: 'unsupported'}}) : Response.json({result: raw});
      }
      return online ? Response.json({result: '0x123'}) : new Response(null, {status: 503});
    }},
  });
  await tickRpcMonitor();
  const { status, versions } = getRpcSnapshot();
  for (const hist of versions) {
    for (const [name, raw, category, online] of examples) {
      const s = status.find(s => s.http === hist.network + '/' + name);
      assert.equal(s.clientVersion, raw);
      assert.equal(s.status, online ? 'online' : 'offline');
      assert.equal(s.versionCategory, category);
      const known = hist.counts.flatMap(c => c.providers).includes(name);
      const proxy = hist.proxies.some(p => p.provider === name);
      assert.deepEqual([known, proxy, hist.unknown.includes(name)],
        [category === 'known', category === 'proxies', category === 'unknown']);
    }
    assert.equal(hist.counts.find(v => v.version === '0.17.0').count, 2);
    assert.equal(hist.monadEndpoints + hist.proxies.length + hist.unknown.length, examples.length);
  }
  assert.equal(versions.length, 2);
});
