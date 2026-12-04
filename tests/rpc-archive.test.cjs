const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const archive = require('../data/beehive-rpc-archive.json');

test('every archived UTC interval and daily count matches the verified InfluxDB export', () => {
  const csv = fs.readFileSync(path.join(__dirname, '../public/archives/beehive-testnet-rpc-2026-12-04.csv'), 'utf8');
  assert.equal(crypto.createHash('sha256').update(csv).digest('hex'), 'f98fd1b9fac803f28728b57d16714733d4f1c3e2a6a439f99b4ff532192842c1');
  const [header, ...lines] = csv.trimEnd().split('\n');
  assert.equal(header,'interval_start_utc,height_confirmed,height_ambiguous,gas_confirmed,gas_without_result');
  const days = new Map();
  const totals = {};
  let time = Date.parse(archive.fromUtc);
  for (const line of lines) {
    const [ts, ...values] = line.split(',');
    assert.equal(Date.parse(ts), time);
    time += archive.intervalMinutes * 60_000;
    const date = ts.slice(0,10);
    if (!days.has(date)) days.set(date, {date});
    const [heightConfirmed,heightAmbiguous,gasConfirmed,gasWithoutResult] = values.map(Number);
    const counts = {intervals:1,heightIntervalsConfirmed:Number(heightConfirmed > 0),
      heightConfirmed,heightAmbiguous,gasConfirmed,gasWithoutResult};
    for (const [k,v] of Object.entries(counts)) {
      assert.ok(Number.isInteger(v) && v >= 0);
      totals[k] = (totals[k] || 0) + v;
      const day = days.get(date);
      day[k] = (day[k] || 0) + v;
    }
  }
  assert.equal(time, Date.parse(archive.untilUtc));
  assert.deepEqual([...days.values()], archive.days);
  assert.deepEqual(totals, archive.totals);
});
