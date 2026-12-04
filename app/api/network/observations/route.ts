import { NextRequest, NextResponse } from 'next/server';
import { INFLUX_DB } from '@/lib/config';
import { influxFetch } from '@/lib/influxFetch';
import { PROBE_INTERVAL } from '@/lib/observationWriter';

export const dynamic = 'force-dynamic';
type Day = Record<string, number | null>;
const cache = new Map<number, {at: number; days: Day[]}>();

export async function GET(req: NextRequest) {
  const period = req.nextUrl.searchParams.get('days') ?? '30';
  if (!['30','90'].includes(period) || (req.nextUrl.searchParams.get('network') ?? 'testnet') !== 'testnet') {
    return NextResponse.json({error:'Available for Testnet over 30 or 90 days.'}, {status:400});
  }
  const days = Number(period);
  const now = Date.now();
  let entry = cache.get(days);
  if (!entry || now-entry.at >= 60_000) {
    const scope = `WHERE network='testnet' AND time > now()-${days}d AND time <= now() GROUP BY time(1d) fill(none)`;
    const q = `SELECT count(up) AS samples,sum(up) AS successes FROM monad_rpc_probe ${scope};`
      + `SELECT last(ids) AS ids,last(operators) AS operators,last(top10) AS top10,last(stake) AS stake,last(commission) AS commission,count(joined) AS comparisons,sum(joined) AS joined,sum(departed) AS departed FROM monad_set_observation ${scope}`;
    try {
      const res = await influxFetch(`/query?db=${encodeURIComponent(INFLUX_DB)}&epoch=ms&q=${encodeURIComponent(q)}`, {signal:AbortSignal.timeout(5000)});
      if (!res.ok) throw Error();
      const db = await res.json() as {results: {error?: string; series?: {columns:string[];values:(number|null)[][]}[]}[]};
      if (db.results.length !== 2 || db.results.some(r=>r.error)) throw Error();
      const merged = new Map<number, Day>();
      for (const result of db.results) for (const series of result.series ?? []) for (const row of series.values) {
        const time = row[0];
        if (time == null) continue;
        const day = merged.get(time) ?? {time};
        series.columns.forEach((c,i) => {day[c] = row[i];});
        merged.set(time,day);
      }
      entry = {at:now,days:[...merged.values()].sort((a,b)=>a.time!-b.time!)};
      cache.set(days,entry);
    } catch { return NextResponse.json({error:'Observation history is unavailable.'},{status:503}); }
  }
  return NextResponse.json({network:'testnet', periodDays:days,scheduledChecks:days * 86_400_000 / PROBE_INTERVAL,asOf:entry.at,days:entry.days},
    {headers:{'Cache-Control':'public, max-age=30'}});
}
