const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');
const { loadTS } = require('./helpers/load-ts.cjs');

// Control response order, including responses that arrive after cancellation.
function setup() {
  let state = null, keys, cleanup, tick;
  const requests = [];
  const { useExplorerRecord } = loadTS('lib/useExplorerRecord.ts', {
    mocks: {react: {
      useState: () => [state, value => { state = typeof value === 'function' ? value(state) : value; }],
      useEffect: (effect, deps) => {
        if (keys && deps.every((key, i) => key === keys[i])) return;
        cleanup?.();
        keys = deps;
        cleanup = effect();
      },
    }},
    globals: {setInterval: fn => {tick = fn; return 1;}, clearInterval: () => {tick = null;}, fetch: (url, { signal }) => new Promise(resolve => {
      requests.push({url, signal, reply: (body, status = 200) => resolve(Response.json(body, {status}))});
    })},
  });
  return {render: useExplorerRecord, requests, poll: () => tick?.()};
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

test('polling preserves a successful sample on failure and skips overlapping requests', async () => {
  const {render, requests, poll} = setup();
  const options = ['/api/validators?network=testnet', 30_000];
  assert.equal(render(...options).refreshing, true);
  poll();
  assert.equal(requests.length, 1);
  requests[0].reply({validators: ['BeeHive']});
  await flush();
  poll();
  assert.equal(render(...options).refreshing, true);
  requests[1].reply({error: 'Unavailable'}, 503);
  await flush();
  assert.equal(render(...options).data.validators[0], 'BeeHive');
  assert.equal(render(...options).failures, 1);
  assert.equal(render(...options).status, 503);
  poll();
  requests[2].reply({validators: []});
  await flush();
  assert.equal(render(...options).failures, 0);
  assert.equal(render(...options).error, null);
  render(...options, false);
  poll();
  assert.equal(requests.length, 3);
  assert.equal(requests[2].signal.aborted, true);
});
