const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTS } = require('./helpers/load-ts.cjs');
const now = Date.now(), sec = Math.floor(now / 1000);
const key = '0x' + 'a'.repeat(40);
const row = { id: 279, name: 'BeeHive', staking: { address: key, stake: 'WEI', self_stake: 'WEI', commission: 'RATE', in_consensus: true, in_snapshot: false },
  validator_info: { vdp: true }, metrics: {}, rotation: {}, compliance: { status: 'green', reasons: [] }, peer: { address:'private-only-fixture' } };
function fixture(rows=[row], overrides={}) {
  return JSON.stringify({network:'testnet',chain_id:'10143',count:rows.length,published_at_epoch:sec,fetched_at_epoch:sec-1,
    validators:rows,...overrides}).replaceAll('"WEI"','110242685017153363325995').replaceAll('"RATE"','50000000000000000');
}
test('preserves all wei, missing metrics, distinct validator IDs for a shared operator, and projects only published UI fields', () => {
  const {parseInfra}=loadTS('lib/monadInfra');
  const data=parseInfra(fixture([row,{...row,id:280}]),'testnet',now);
  assert.equal(data.validators.length,2);
  const v=data.validators[0];
  assert.equal(v.selfStake,'110242.685017153363325995');
  assert.equal(v.commission,'5');
  assert.equal(v.sync,null);
  assert.equal(v.rotation,null);
  assert.equal(v.member,true);
  assert.equal(v.vdp,true);
  assert.doesNotMatch(JSON.stringify(data),/private-only-fixture/);
});
test('rejects partial, duplicate, cross-network and future-dated snapshots',()=>{
  const {parseInfra}=loadTS('lib/monadInfra');
  const invalid = [
    fixture([]), fixture([row,row]), fixture([row], {count:2}), fixture([row], {chain_id:'143'}),
    fixture([row], {network:'mainnet'}), fixture([row], {published_at_epoch:sec+3600}),
    fixture([{...row, staking:{...row.staking, in_consensus:null}}]),
  ];
  for (const doc of invalid)
    assert.throws(()=>parseInfra(doc,'testnet',now));
});
test('keeps the last valid snapshot on failure, rejects rollbacks and retries without mixing networks',async()=>{
  let t=now, status=200, body=fixture(), calls=0;
  class Clock extends Date { static now(){return t;} }
  const {getInfra}=loadTS('lib/monadInfra',{globals:{Date:Clock,fetch:async()=>{
    calls++;return new Response(body,{status});
  }}});
  await Promise.all([getInfra('testnet'),getInfra('testnet')]); assert.equal(calls,1);
  t+=6*60_000; status=503;
  const cached=await getInfra('testnet');assert.equal(cached.refreshFailed,true);assert.equal(cached.validators.length,1);
  await assert.rejects(getInfra('mainnet'));assert.equal(calls,3);
  await getInfra('testnet');assert.equal(calls,3);
  t+=16*60_000;status=200;
  body=fixture([row],{published_at_epoch:sec-2,fetched_at_epoch:sec-3});
  const old=await getInfra('testnet');assert.equal(old.refreshFailed,true);assert.equal(old.stale,true);assert.equal(old.publishedAt,sec*1000);
  t+=61_000;body=fixture([row],{published_at_epoch:Math.floor(t/1000),fetched_at_epoch:Math.floor(t/1000)-1});
  const recovered=await getInfra('testnet');assert.equal(recovered.refreshFailed,false);assert.equal(recovered.stale,false);
});
