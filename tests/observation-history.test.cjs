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

const step = 300_000;
const open = Date.UTC(2026, 11, 4, 16, 40);
const now = open + 60_000;
async function history({first, recorded, samples = recorded, successes = samples, days = 30}) {
  const aggregate = (columns, values) => ({series:[{columns, values}]});
  const firstResult = first == null ? {} : aggregate(['time','first'],[[first,0]]);
  const response = { results: [
    aggregate(['time','samples','successes'],[[open,samples,successes]]), {}, firstResult,
    recorded ? aggregate(['time','count'],[[0,recorded]]) : {},
  ] };
  class Clock extends Date { static now() { return now; } }
  const {GET} = loadTS('app/api/network/observations/route.ts', {
    globals:{Date:Clock}, mocks:{
      'next/server':{NextResponse:Response}, '@/lib/config':{INFLUX_DB:'test'},
      '@/lib/observationWriter':{PROBE_INTERVAL:step},
      '@/lib/influxFetch':{influxFetch:async path=>{
        const q = new URL(path,'http://localhost').searchParams.get('q');
        assert.ok(q.includes("SELECT first(up) FROM monad_rpc_probe WHERE network='testnet' AND time <="));
        assert.ok(q.endsWith('time >= '+(open-days*86400_000+step)+'ms AND time < '+open+'ms'));
        return Response.json(response);
      }},
    }
  });
  const result = await GET({nextUrl:new URL('http://localhost/api/network/observations?days='+days)});
  assert.equal(result.status,200);
  return result.json();
}

test('probe coverage distinguishes missing slots, failed checks and the open interval',async()=>{
  const data = await history({first:open-4*step,recorded:3,samples:4,successes:2});
  assert.equal(data.scheduledChecks,8640);
  assert.equal(data.days[0].samples,4);
  assert.equal(data.days[0].successes,2);
  assert.deepEqual(data.collector,{firstRecordedSlot:open-4*step, completedFrom:open-4*step,
    completedUntil:open, recorded:3, expected:4, missing:1});
});
test('a new or empty series has no overdue probes',async()=>{
  for (const first of [null,open]) {
    const {collector} = await history({first,recorded:0});
    assert.equal(collector.firstRecordedSlot,first);
    assert.equal(collector.expected,0);
    assert.equal(collector.missing,0);
  }
});
test('a long-running collector with a gap at the start of the selected window counts that gap',async()=>{
  const days = 90, total = days*288;
  const data = await history({days, first:open-(total+100)*step, recorded:total-2});
  assert.equal(data.scheduledChecks,total);
  assert.equal(data.collector.completedFrom,open-(total-1)*step);
  assert.equal(data.collector.expected,total-1);
  assert.equal(data.collector.missing,1);
});
