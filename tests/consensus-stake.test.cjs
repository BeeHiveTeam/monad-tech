const test = require('node:test');
const assert = require('node:assert/strict');
const { createLoader, loadTS } = require('./helpers/load-ts.cjs');

const metrics = loadTS('lib/validatorMetrics.ts');
const { operatorRollup } = loadTS('lib/concentration.ts');
const bee = '0x745a60bec9a50981871dcb1616869ce9139a611b';
const other = '0x0000000000000000000000000000000000000012';
const chain = new Map([
  [279, { authAddress: bee, stakeMon: 0, activeStakeMon: 113, consensusStakeMon: 100, consensusCommissionPct: 5 }],
  [280, { authAddress: bee, stakeMon: 91, activeStakeMon: 90, consensusStakeMon: 90, consensusCommissionPct: 6 }],
  [281, { authAddress: other, stakeMon: 80, activeStakeMon: 200, consensusStakeMon: 200, consensusCommissionPct: 7 }],
]);
const members = new Set([279, 281]);

test('voting weight counts only current consensus IDs, independently of snapshot and execution stake', () => {
  assert.equal(metrics.computeTotalActiveStake(chain, members), 300);
  const stake = metrics.computeAuthStake(bee, chain, members);
  assert.equal(stake.stakeMon, 91);
  assert.equal(stake.currentStakeMon, 203);
  assert.equal(stake.consensusStakeMon, 100);
  assert.equal(stake.consensusCommissionPct, 5);
  const all = metrics.computeAuthStake(bee, chain, new Set(chain.keys()));
  assert.equal(all.consensusStakeMon, 190);
  assert.equal(all.consensusCommissionPct, (100*5 + 90*6)/190);
});

test('missing consensus members or weights cannot produce partial totals or concentration curves', () => {
  for (const incomplete of [new Map(), new Map([[279, chain.get(279)]]),
    new Map([[279, chain.get(279)], [281, { authAddress: other, stakeMon: 900 }]])]) {
    assert.equal(metrics.computeTotalActiveStake(incomplete, members), null);
    assert.equal(operatorRollup(incomplete, members, () => null), null);
  }
  assert.equal(metrics.computeTotalActiveStake(chain, new Set()), null);
  assert.equal(metrics.computeAuthStake(bee, chain, new Set()).consensusStakeMon, null);
});

test('concentration accumulates unrounded consensus weights before displaying percentages', () => {
  const sample = new Map(Array.from({length: 6}, (_, i) => [i, {authAddress: 'address' + i, stakeMon: i, consensusStakeMon: 1}]));
  const {operators, totalStake} = operatorRollup(sample, new Set(sample.keys()), () => null);
  assert.equal(totalStake, 6);
  assert.equal(operators[0].sharePct, 16.67);
  assert.equal(operators[2].cumulativeSharePct, 50);
  assert.equal(operators[5].cumulativeSharePct, 100);
});

test('validator list and detail project the same APR for a producing ID with zero snapshot stake', async () => {
  const registry = new Map(chain);
  registry.delete(280);
  const now = Math.floor(Date.now()/1000);
  const metadata = {authAddress: bee, validatorId: 279, stakeMon: 0, moniker: 'BeeHive', commissionPct: 90};
  const blocks = [bee, other, other].map((miner, index) => ({
    number: '0x' + (index + 100).toString(16), timestamp: '0x' + (now - 2 + index).toString(16),
    miner, transactions: [], hash: 'block' + index,
  }));
  const {loadTS} = createLoader({globals: {process: {env: {MONAD_BACKGROUND_DISABLED: '1'}}}, mocks: {
    'next/server': { NextResponse: {json: (body, options) => ({body, status: options?.status ?? 200})} },
    '@/lib/networks': {NETWORKS:{testnet:{active:true,rpc:'https://test.invalid'}}},
    '@/lib/rpc': {getLatestBlocksBatched: async () => blocks},
    '@/lib/validator-monikers': {getValidatorInfo: addr => addr===bee ? metadata : null},
    '@/lib/validator-registry': {ensureRegistryLoaded: async () => {}, getRegistryEntries: () => [metadata],
      getConsensusIds: () => members, getChainDataById: () => registry,
      getRegistryStatus: () => ({complete:true,stale:false,fetchedAt:now*1000,error:null})},
    '@/lib/wsBlockStream': {getLatestBlocks: () => [], getAggregateState: () => null},
    '@/lib/block-cache': {getBlockCache: () => blocks, setBlockCache: () => {}},
    '@/lib/listResultCache': {setListResult: () => {}},
    '@/lib/beneficiaryMap': {getBeneficiaryMapState: () => ({highestBlock:102, ageMs:1}),
      getValidatorIdForBlock: n => n === 100 ? 279 : 281, recordBeneficiary: () => {},
      getBeneficiaryForValidator: () => null},
  }});
  const list = loadTS('app/api/validators/route.ts');
  const request = {nextUrl:new URL('https://example.invalid/api/validators?network=testnet')};
  await list.GET(request);
  await new Promise(resolve => setImmediate(resolve));
  const response = await list.GET(request);
  const item = response.body.validators.find(v => v.address === bee);
  const detail = (await loadTS('app/api/validators/[address]/route.ts').GET(request, {params: Promise.resolve({address: bee})})).body;
  assert.equal(response.body.totalActiveStakeMon, 300);
  assert.equal(item.stakeMon, 0);
  assert.equal(item.currentStakeMon, 113);
  assert.equal(item.consensusStakeMon, 100);
  assert.equal(item.participationPct, 100);
  assert.equal(item.consensusCommissionPct, 5);
  const gross = 365 * 24 * 3600 / .3 * 18 / 300 * 100;
  assert.equal(item.aprDelegator, Math.round(gross * .95 * 10) / 10);
  assert.equal(detail.stats.participationPct, item.participationPct);
  assert.equal(detail.realizedApr.aprDelegator, item.aprDelegator);
});
