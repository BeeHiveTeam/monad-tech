const { test } = require('node:test');
const assert = require('node:assert/strict');

function validator(id, changes = {}) {
  return { id, name: 'BeeHive', address: '0x' + '1'.repeat(40), member: true,
    country: 'Canada', city: 'Montreal', status: 'green', vdp: true, stake: '1', ...changes };
}

test('atlas search distinguishes validator #279 from partial ID matches', async () => {
  const { matches } = await import('../components/atlas/model.mjs');
  const bee = validator(279);
  for (const text of ['279', '#279', 'Beehive', bee.address.toUpperCase()]) assert.ok(matches(bee, text));
  assert.equal(matches(bee, '27'), false);
});

test('atlas totals keep unlocated validators and preserve a one-wei difference', async () => {
  const { summarize } = await import('../components/atlas/model.mjs');
  const a = validator(1, { stake: '100000.000000000000000001' });
  const b = validator(2, { stake: '100000', city: null, country: null, member: false });
  const summary = summarize([b, a], { 'Canada|Montreal': [45.5, -73.6] });
  assert.equal(summary.mapped, 1);
  assert.equal(summary.consensus, 1);
  assert.deepEqual(summary.stakes.map(item => item.row.id), [1, 2]);
  assert.equal(summary.totalStake, 200000n * 10n ** 18n + 1n);
});

test('atlas refuses mixed networks, duplicate IDs and invalid stake before displaying a snapshot', async () => {
  const { validateSnapshot } = await import('../components/atlas/snapshot.mjs');
  const base = { observedAt: 1000, publishedAt: 2000, network: 'testnet', validators: [validator(279)], stale: false, refreshFailed: false };
  assert.equal(validateSnapshot(base, 'testnet', 3000), base);
  assert.throws(() => validateSnapshot(base, 'mainnet', 3000));
  for (const validators of [[validator(279), validator(279)], [validator(279, { stake: '1e6' })]]) {
    assert.throws(() => validateSnapshot({ ...base, validators }, 'testnet', 3000));
  }
});

test('country and cluster stake count only consensus members, retaining unknown geography', async () => {
  const { summarize, clusterCities } = await import('../components/atlas/model.mjs');
  const coords = {'Canada|Montreal':[45,-73], 'Canada|Laval':[45.1,-73.1]};
  const rows = [validator(1,{stake:'10'}),validator(2,{city:'Laval',stake:'3'}),
    validator(3,{member:false,stake:'999'}),validator(4,{country:null,city:null,stake:'2'})];
  const s = summarize(rows,coords);
  assert.equal(s.activeStake,15n*10n**18n);
  assert.equal(s.countryStake.get(''),2n*10n**18n);
  const cities = [...s.cities.values()];
  const group = clusterCities(cities,1,'',null,'stake');
  assert.equal(group.length,1); assert.equal(group[0].count,3); assert.equal(group[0].stake,13n*10n**18n);
  assert.equal(clusterCities(cities,4,'',null,'count').length,2);
  assert.equal(clusterCities(cities,1,'Canada|Montreal',null,'count').length,2);
});
