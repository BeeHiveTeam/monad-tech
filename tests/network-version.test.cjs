const test = require('node:test');
const assert = require('node:assert/strict');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const {loadTS} = require('./helpers/load-ts.cjs');

const targets = {testnet: {monad_version: '0.17.0'}, mainnet: {monad_version: '0.16.5'}};
const series = (network, version, ts = 1) => `monad_node_info{network="${network}",service_version="${version}"} 1 ${ts}`;

function fixture(lines, manifest = targets, raw = 'Monad/unknown') {
  return loadTS('lib/networkHealth.ts', {
    mocks: { './config': {MONAD_RPC_URL: 'fixture:rpc', NODE_METRICS_URL: 'fixture:metrics'} },
    globals: {process: {env: {}}, fetch: async url => {
      if (url === 'fixture:metrics') return new Response(lines);
      if (url === 'https://docs.monad.xyz/networks.json') return Response.json(manifest, {status: manifest ? 200 : 503});
      if (url === 'https://rpc.monad.xyz') return Response.json({result: 'Monad/0.16.5'});
      assert.equal(url, 'fixture:rpc');
      if (raw === null) throw new Error('RPC unavailable');
      return Response.json({result: raw});
    }},
  }).getClientVersion;
}
for (const [name, network, lines, manifest, expected] of [
  ['mainnet uses its recommendation', 'mainnet', series('mainnet','0.16.5'), targets, ['0.16.5','v0.16.5',true]],
  ['testnet update available', 'testnet', series('testnet','0.16.5'), targets, ['0.16.5','v0.17.0',false]],
  ['newest sample supplies network and build together', 'testnet', series('mainnet','0.16.5',2)+'\n'+series('testnet','0.17.0',3), targets, ['0.17.0','v0.17.0',true]],
  ['sample from unknown network', 'testnet', series('devnet','0.17.0'), targets, [null,'v0.17.0',null]],
  ['manifest unavailable', 'testnet', series('testnet','0.17.0'), null, ['0.17.0',null,null]],
  ['ahead of recommendation', 'mainnet', series('mainnet','0.17.0'), targets, ['0.17.0','v0.16.5',null]],
  ['only remote gateway known', 'testnet', '', targets, [null,'v0.17.0',null]],
]) {
  test('node version: ' + name, async () => {
    const result = await fixture(lines, manifest)(network);
    assert.deepEqual([result.installed, result.latest, result.isUpToDate], expected);
  });
}

for (const [raw, matches] of [
  ['Monad/unknown', null], [null, null], ['Monad/0.17.0', true], ['Monad/v0.17.0', true],
  ['Monad/0.16.7', false], ['Tenderly/1.0', null],
]) {
  test('RPC response and validator release are independent: ' + raw, async () => {
    const result = await fixture(series('testnet', '0.17.0'), targets, raw)('testnet');
    assert.equal(result.rpc, raw);
    assert.equal(result.rpcMatchesInstalled, matches);
    assert.equal(result.isUpToDate, true);
    const {NodeVersionCard} = loadTS('components/NodeVersionCheck.tsx');
    const html = renderToStaticMarkup(createElement(NodeVersionCard, {version: result}));
    assert.match(html, /UP-TO-DATE/);
    assert.doesNotMatch(html, /UPDATE AVAILABLE/);
    assert.equal(html.includes('≠'), matches === false);
    assert.equal(html.includes('Version unknown'), matches === null);
  });
}

test('switching networks separates both the cached RPC and the locally observed validator', async () => {
  const read = fixture(series('testnet', '0.17.0'));
  const testnet = await read('testnet');
  const mainnet = await read('mainnet');
  assert.equal(mainnet.rpc, 'Monad/0.16.5');
  assert.equal(mainnet.installed, null);
  assert.equal(mainnet.latest, 'v0.16.5');
  assert.equal(mainnet.rpcMatchesInstalled, null);
  assert.equal(mainnet.isUpToDate, null);
  assert.equal((await read('testnet')).rpc, testnet.rpc);
});
