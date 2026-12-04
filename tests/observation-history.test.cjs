const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTS } = require('./helpers/load-ts.cjs');

test('observations count measured failures, skip stale registry reads and deduplicate unchanged snapshots', async () => {
  const writes = [];
  let snapshotTime = 5000;
  let ids = [1,2];
  let stale = false;
  let healthy = false;
  const bee = '0xbee';
  const fetch = async (url) => new Response(JSON.stringify(url === 'https://node.invalid'
    ? {id:1,result:healthy?'0x123':null}
    : {registryObservedAt:snapshotTime, registry:{complete:true,stale,fetchedAt:snapshotTime},consensusSetSize:2,
      validators:[{address:bee,activeValidatorIds:ids,consensusStakeMon:5,currentStakeMon:6,consensusCommissionPct:0}]}));
  const { collectObservations } = loadTS('lib/observationWriter.ts',{globals:{fetch,process:{env:{MONAD_RPC_URL:'https://node.invalid'}}},
    mocks:{'./config':{INFLUX_DB:'test',MONAD_RPC_URL:'https://node.invalid'},'./beehive':{BEEHIVE_TESTNET_ADDRESS:bee},
      './influxFetch':{influxFetch:async (_,o)=>{writes.push(o.body);return {ok:true};}}}});
  await collectObservations();
  const snapshots = ()=>writes.filter(w=>w.startsWith('monad_set_observation'));
  assert.match(writes.join('\n'),/up=0i/);assert.match(snapshots()[0],/ids=2i,operators=1i,top10=100,stake=6,commission=0/);
  assert.doesNotMatch(snapshots()[0],/joined=/);
  healthy=true;
  await collectObservations();assert.equal(snapshots().length,1);assert.match(writes.join('\n'),/up=1i/);
  stale=true;snapshotTime+=10000;ids=[2,3];
  await collectObservations();assert.equal(snapshots().length,1);
  stale=false;await collectObservations();assert.match(snapshots()[1],/joined=1i,departed=1i/);
});
