const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTS } = require('./helpers/load-ts.cjs');

test('validator liveness uses source freshness and distinguishes loading from failures', () => {
  const { validatorLiveState } = loadTS('lib/validatorLiveState.ts');
  const snapshot = { source: 'registry-only', updatedAt: Date.now() - 120_000, stale: false };
  assert.equal(validatorLiveState(snapshot, false, 0), 'live');
  assert.equal(validatorLiveState({ ...snapshot, stale: true }, false, 0), 'offline');
  assert.equal(validatorLiveState({ ...snapshot, source: 'ws-ring' }, false, 0), 'offline');
  assert.equal(validatorLiveState(snapshot, false, 3), 'offline');
  assert.equal(validatorLiveState({ ...snapshot, building: true }, false, 0), 'loading');
  assert.equal(validatorLiveState(null, true, 0), 'loading');
  assert.equal(validatorLiveState(null, false, 1), 'offline');
});

test('latest blocks preserve unknown, empty and measured counts on both data sources', async () => {
  const head = {number: 100, timestamp: 200, gasUsed: 0, gasLimit: 100, hash: '0xabc'};
  const ring = Array.from({length: 20}, (_, i) => ({...head, txCount: [null, 0, 4][i % 3]}));
  const rpc = [undefined, [], ['0xa','0xb','0xc','0xd']].map(transactions => ({
    number: '0x64', timestamp: '0xc8', gasUsed: '0x0', gasLimit: '0x64', size: '0x20', transactions,
  }));
  const { GET } = loadTS('app/api/blocks/route.ts', {mocks:{
    'next/server': { NextResponse: {json: (...args) => Response.json(...args)} },
    '@/lib/wsBlockStream': {getLatestBlocks: () => ring},
    '@/lib/rpc': {getLatestBlocksBatched: async () => rpc},
  }});
  for (const network of ['testnet','mainnet']) {
    const response = await GET({nextUrl: new URL('https://example.org/api/blocks?network=' + network)});
    assert.equal(response.status, 200);
    const { blocks } = await response.json();
    assert.deepEqual(blocks.slice(0,3).map(b => b.txCount), [null, 0, 4]);
  }
});

test('unsupported network and initial BeeHive load do not claim current telemetry or registration', () => {
  function html(file, network) {
    const { default: Page } = loadTS(file, {mocks:{
      '@/lib/useNetwork': {useNetwork: () => [network, () => {}]},
      '@/components/SiteHeader': ({liveState}) => React.createElement('output', null, liveState),
      '@/components/TabNav': () => null, '@/components/HexBg': () => null,
      '@/components/NodeVersionCheck': () => null, '@/components/PeerGeoCard': () => null,
    }});
    return renderToStaticMarkup(React.createElement(Page));
  }
  const health = html('app/network/page.tsx', 'mainnet');
  assert.match(health, /<output>loading<\/output>/);
  assert.match(health, /LOCAL VALIDATOR TELEMETRY/);
  const mainnet = html('app/beehive/page.tsx','mainnet');
  assert.match(mainnet, /<output>unavailable<\/output>/);
  assert.match(mainnet, /CONTACT BEEHIVE/);
  assert.doesNotMatch(mainnet, /Archived RPC checks/);
  assert.doesNotMatch(mainnet, /DELEGATE TO BEEHIVE|registration pending|when the validator enters/i);
  const loading = html('app/beehive/page.tsx','testnet');
  assert.match(loading, /<output>loading<\/output>/);
  assert.match(loading, /Archived RPC checks/);
  assert.doesNotMatch(loading, /registration pending|NODE STALE|Validator address unavailable/i);
});
