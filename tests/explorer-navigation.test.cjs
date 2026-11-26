const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');
const { loadTS } = require('./helpers/load-ts.cjs');

// Control response order, including responses that arrive after cancellation.
function setup() {
  let state = null, currentUrl, cleanup;
  const requests = [];
  const { useExplorerRecord } = loadTS('lib/useExplorerRecord.ts', {
    mocks: {react: {
      useState: () => [state, value => { state = value; }],
      useEffect: (effect, [url]) => {
        if (url === currentUrl) return;
        cleanup?.();
        currentUrl = url;
        cleanup = effect();
      },
    }},
    globals: {fetch: (url, { signal }) => new Promise(resolve => {
      requests.push({url, signal, reply: (body, status = 200) => resolve(Response.json(body, {status}))});
    })},
  });
  return {render: useExplorerRecord, requests};
}

test('block and transaction navigation hide the old result and recover from an error', async () => {
  for (const resource of ['block/125668445','tx/0xabc']) {
    const {render, requests} = setup();
    const mainnet = '/api/' + resource + '?network=mainnet';
    const testnet = '/api/' + resource + '?network=testnet';
    render(mainnet);
    requests[0].reply({network:'mainnet'});
    await flush();
    assert.equal(render(mainnet).data.network, 'mainnet');
    assert.equal(render(testnet).data, null);
    requests[1].reply({error:'Record not found'}, 404);
    await flush();
    assert.equal(render(testnet).data, null);
    assert.equal(render(testnet).error, 'Record not found');
    assert.equal(render(mainnet).error, null);
    requests[2].reply({network:'mainnet'});
    await flush();
    assert.equal(render(mainnet).data.network, 'mainnet');
    assert.equal(render(mainnet).error, null);
  }
});

test('late address response cannot overwrite the active network', async () => {
  const {render, requests} = setup();
  const mainnet = '/api/address/0x123?network=mainnet';
  const testnet = '/api/address/0x123?network=testnet';
  render(mainnet);
  render(testnet);
  assert.equal(requests[0].signal.aborted, true);
  requests[1].reply({balanceMon:2});
  await flush();
  requests[0].reply({balanceMon:1});
  await flush();
  assert.equal(render(testnet).data.balanceMon, 2);
});
