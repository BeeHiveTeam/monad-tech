const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadTS } = require('./helpers/load-ts.cjs');
const { decodeTelegraf, readLegacyHost, systemHistoryLines } = loadTS('lib/hostMetrics', {
  mocks: { './influxFetch': {} },
});
const now = 1_800_000_000_000, host = 'validator-a';
function series(name, fields, row, tags = {}, at = now) {
  return { name, tags: {host, ...tags}, columns: ['time', ...fields], values: [[at, ...row]] };
}
function decode(...series) { return decodeTelegraf({results: [{series}]}, host, now); }

test('host query rejects a different host, old or future samples and null fields', () => {
  const h = decode(series('system', ['load1','n_cpus'], [40,2], {host:'monitor'}),
    series('mem', ['used','total'], [5,10], {}, now-120001),
    series('swap', ['used','total'], [0,0], {}, now+1),
    series('net', ['bytes_recv','bytes_sent'], [0,null], {interface:'en0'}));
  assert.equal(h.cpu.loadPct,null);
  assert.equal(h.memory,null);
  assert.equal(h.swap,null);
  assert.equal(h.network.length,0);
  assert.equal(systemHistoryLines(h).length,0);
});
test('real zero, bytes, load per core and individual sampling times survive Influx conversion', () => {
  const h = decode(series('system',['load1','load5','load15','n_cpus'],[2,0,null,8]),
    series('mem',['used','total'],[256,1024],{},now-30000),
    series('swap',['used','total'],[0,0]),
    series('disk',['used','free','total'],[10,90,100],{path:'/',device:'md0',fstype:'ext4'}),
    series('net',['bytes_recv','bytes_sent'],[0,0],{interface:'eth0'}));
  assert.equal(h.cpu.loadPct,25);
  assert.equal(h.memory.usedPct,25);
  assert.equal(h.disks[0].freeBytes,90);
  assert.equal(h.network[0].rxBytes,0);
  const lines=systemHistoryLines(h).join('\n');
  assert.match(lines,/cpu_load5=0,/);
  assert.doesNotMatch(lines,/cpu_load15=|NaN|undefined|null/);
  assert.match(lines,new RegExp('mem_total_bytes=1024i '+(now-30000)));
  assert.match(lines,/swap_total_bytes=0i/);
});
test('a native BFT response without host samples does not produce host history', () => {
  const h = readLegacyHost([{name:'monad_node_info',labels:{},value:1}],now);
  assert.equal(h.cpu.cores,null);
  assert.equal(systemHistoryLines(h).length,0);
});
