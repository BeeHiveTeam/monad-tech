const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createLoader } = require('./helpers/load-ts.cjs');
const turn = () => new Promise(resolve => setImmediate(resolve));

test('WebSocket incidents survive a restart and an unacknowledged write without double counting', async t => {
  const dir = fs.mkdtempSync('/tmp/ws-history-');
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  const file = dir + '/queue.json';
  const lines = [];
  let now = 10000;
  const make = ok => createLoader({mocks: {
    './influxFetch': { influxFetch: async (url, opts) => {
      assert.match(url, /precision=ms/);
      lines.push(...opts.body.split('\n'));
      return {ok};
    } },
  },globals:{Date: class extends Date {static now(){return now;}},
    setTimeout: () => ({unref(){}})}}).loadTS('lib/wsHistory.ts').WsHistory;
  const Offline = make(false);
  const old = new Offline(file);
  old.advance(20,0);
  old.advance(21,0);
  old.drop('No height progress',21,0);
  old.retry(21,1);
  old.drop('Subscription rejected',21,1);
  await turn();
  assert.equal(JSON.parse(fs.readFileSync(file)).pending.length,5);
  now = 16200;
  const Online = make(true);
  const next = new Online(file);
  next.advance(50,0);
  next.advance(51,0);
  await turn();
  assert.equal(lines[0],lines[1]);
  assert.deepEqual(lines.slice(1).map(l=>l.split('event=')[1].split(' ')[0]),
    ['start','connected','disconnect','retry','failed_attempt','start','recovered']);
  assert.match(lines.at(-1), /height=50i,attempt=0i,duration_ms=6200i/);
  assert.equal(new Set(lines.map(l=>l.split(' ').pop())).size,7);
  assert.equal(JSON.parse(fs.readFileSync(file)).pending.length,0);
  const clean = new Online(file);
  clean.advance(52,0);
  await turn();
  assert.match(lines.at(-1),/event=connected /);
});

test('History uses a bounded time filter and fails closed on query errors', async () => {
  let query;
  const {readWsHistory} = createLoader({mocks:{'./influxFetch':{influxFetch: async url=>{
    query=decodeURIComponent(url);
    return {ok:true,json:async()=>({results:[{}, {error:'failed'}]})};
  }}}}).loadTS('lib/wsHistory.ts');
  await assert.rejects(readWsHistory('unknown'));
  assert.match(query,/now\(\) - 24h/);
  assert.ok(!query.includes('unknown'));
});
