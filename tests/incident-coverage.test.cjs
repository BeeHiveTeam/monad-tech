const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTS } = require('./helpers/load-ts.cjs');

const end = 7 * 86400_000;
function load(influxFetch, fetchExecStats) {
  return loadTS('lib/incidentBlocks.ts', { mocks: {
    './config': { INFLUX_DB: 'db' }, './influxFetch': { influxFetch }, './execStats': { fetchExecStats },
  } });
}
test('wide incident range keeps observation bounds independent of event timestamps', async () => {
  const result = (columns, values) => ({ series: [{ columns, values }] });
  const fields = ['time','block','tx','rt','rtp','tot'];
  const execute = async path => {
    const query = new URL(path, 'http://localhost').searchParams.get('q');
    const results = query.includes('difference(block)') ? [
      result(['time','first'], [[100,1]]), result(['time','last'], [[end-100,67]]),
      result(fields,[[2000,42,10,9,90,100]]), result(['time','gap'], [[19000,5000]])
    ] : [result(fields, [[14000,50,1,0,0,2],[19000,51,2,0,0,4]])];
    return Response.json({results});
  };
  const {rows,window} = await load(execute, async () => assert.fail()).incidentBlocks(0,end);
  assert.equal(window.source,'InfluxDB');
  assert.equal(window.first,100);
  assert.equal(window.last,end-100);
  assert.deepEqual(Array.from(rows,r=>r.block),[42,50,51]);
});
test('fallback exposes the short queried interval and distinguishes empty Loki from a failed read', async () => {
  const unavailable = async () => { throw Error('unavailable'); };
  for (const [fallback,state] of [[async seconds => {assert.equal(seconds,900);return [];},'empty'],[unavailable,'unavailable']]) {
    const {window} = await load(unavailable,fallback).incidentBlocks(0,end);
    assert.equal(window.from,end-900000);
    assert.equal(window.to,end);
    assert.equal(window.source,'Loki');
    assert.equal(window.state,state);
    assert.equal(window.first,null);
  }
});
