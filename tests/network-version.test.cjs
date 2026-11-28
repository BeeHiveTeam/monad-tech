const test = require('node:test');
const assert = require('node:assert/strict');
const {loadTS} = require('./helpers/load-ts.cjs');

const targets = {testnet: {monad_version: '0.16.7'}, mainnet: {monad_version: '0.16.5'}};
const series = (network, version, ts = 1) => `monad_node_info{network="${network}",service_version="${version}"} 1 ${ts}`;

for (const [name, lines, manifest, expected] of [
  ['mainnet uses its recommendation', series('mainnet','0.16.5'), targets, ['v0.16.5',true,1]],
  ['testnet update available', series('testnet','0.16.5'), targets, ['v0.16.7',false,1]],
  ['newest sample supplies version and network together', series('mainnet','0.16.5',2)+'\n'+series('testnet','0.16.7',3), targets, ['v0.16.7',true,1]],
  ['unknown network', series('devnet','0.16.7'), targets, [null,null,0]],
  ['manifest unavailable', series('testnet','0.16.7'), null, [null,null,1]],
  ['ahead of recommendation', series('mainnet','0.16.7'), targets, ['v0.16.5',null,1]],
  ['only remote gateway known', '', targets, [null,null,0]],
]) {
  test('node version: ' + name, async () => {
    let manifests = 0;
    const {getClientVersion} = loadTS('lib/networkHealth.ts', {mocks: {
      './config': {MONAD_RPC_URL: 'fixture:rpc', NODE_METRICS_URL: 'fixture:metrics'},
    }, globals: {process: {env: {}}, fetch: async url => {
      if (url === 'fixture:rpc') return Response.json({result: 'Monad/99.0.0'});
      if (url === 'fixture:metrics') return new Response(lines);
      assert.equal(url, 'https://docs.monad.xyz/networks.json');
      manifests++;
      return Response.json(manifest, {status: manifest ? 200 : 503});
    }}});
    const result = await getClientVersion();
    assert.deepEqual([result.latest, result.isUpToDate, manifests], expected);
  });
}
