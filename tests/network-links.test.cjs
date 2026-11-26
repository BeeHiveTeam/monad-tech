const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTS } = require('./helpers/load-ts.cjs');

// Use the real URL and storage-selection logic, without a browser or public RPC.
function client(url, stored) {
  const location = new URL(url);
  const values = new Map([['monad-stats:network', stored]]);
  const window = {
    get location() { return location; },
    history: { replaceState(_state, _unused, path) { location.href = new URL(path, location).href; } },
    localStorage: { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) },
    dispatchEvent() {},
  };
  const params = () => location.searchParams;
  const { useNetwork, NetworkQuerySync } = loadTS('lib/useNetwork', {
    globals: { window, Event },
    mocks: {
      react: { useEffect: fn => fn(), useSyncExternalStore: (_subscribe, snapshot) => snapshot() },
      'next/navigation': { useSearchParams: params },
    },
  });
  return { useNetwork, NetworkQuerySync, location, values };
}

test('shared network takes precedence over browser preference and persists on arrival', () => {
  const c = client('https://monad-tech.com/block/123?network=mainnet', 'testnet');
  assert.equal(c.useNetwork()[0], 'mainnet');
  c.NetworkQuerySync();
  assert.equal(c.values.get('monad-stats:network'), 'mainnet');
  c.location.href = 'https://monad-tech.com/validators';
  assert.equal(c.useNetwork()[0], 'mainnet');
});

test('switch network updates the shareable URL without discarding search, view or fragment', () => {
  const c = client('https://monad-tech.com/validators?network=mainnet&search=BeeHive&view=delegator#list', 'testnet');
  c.useNetwork()[1]('testnet');
  assert.equal(c.useNetwork()[0], 'testnet');
  assert.equal(c.location.searchParams.get('network'), 'testnet');
  assert.equal(c.location.searchParams.get('search'), 'BeeHive');
  assert.equal(c.location.searchParams.get('view'), 'delegator');
  assert.equal(c.location.hash, '#list');
});

test('legacy and malformed network links retain the previous default selection', () => {
  assert.equal(client('https://monad-tech.com/tx/abc', null).useNetwork()[0], 'testnet');
  assert.equal(client('https://monad-tech.com/tx/abc?network=unknown', 'mainnet').useNetwork()[0], 'mainnet');
});
