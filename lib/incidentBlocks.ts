import { INFLUX_DB } from './config';
import { influxFetch } from './influxFetch';
import { fetchExecStats, type ExecStat } from './execStats';

export type IncidentBlock = Pick<ExecStat,'ts'|'block'|'tx'|'rt'|'rtp'|'tot'>;
export interface SourceWindow {
  name:string; source:string; from:number; to:number; first:number|null; last:number|null;
  state:'observed'|'empty'|'unavailable'; note?:string;
}
export function observedWindow(name:string, source:string, from:number, to:number, records:{ts:number}[]|null, note?:string):SourceWindow {
  let first:number|null=null, last:number|null=null;
  for (const {ts} of records ?? []) if (Number.isFinite(ts)) {
    first=first==null?ts:Math.min(first,ts); last=last==null?ts:Math.max(last,ts);
  }
  return {name,source,from,to,first,last,state:records==null?'unavailable':first==null?'empty':'observed',note};
}

type Result = {error?:string;series?:{columns:string[];values:number[][]}[]};
async function query(q:string) {
  const res=await influxFetch(`/query?db=${encodeURIComponent(INFLUX_DB)}&epoch=ms&q=${encodeURIComponent(q)}`,{signal:AbortSignal.timeout(10000)});
  if (!res.ok) throw Error('Execution history unavailable');
  const db=await res.json() as {results:Result[]};
  if (!db.results || db.results.some(r=>r.error)) throw Error('Execution history query failed');
  return db.results.map(r=>(r.series??[]).flatMap(s=>s.values.map(row=>Object.fromEntries(s.columns.map((c,i)=>[c,row[i]])) as Record<string,number>)));
}
function row(r:Record<string,number>):IncidentBlock {
  return {ts:r.time,block:r.block,tx:r.tx,rt:r.rt,rtp:r.rtp,tot:r.tot};
}
// Filter in InfluxDB before transporting the result. Seven days can contain
// two million blocks. Only spike candidates and real consecutive stall pairs are needed.
export async function incidentBlocks(from:number,to:number) {
  const where = `FROM monad_exec WHERE network='testnet' AND time >= ${from}ms AND time <= ${to}ms`;
  const name = 'Retry spikes and block stalls';
  if (to-from > 900_000) {
    try {
      const fields='block,tx,rt,rtp,tot';
      const [first,last,retries,gaps]=await query([
        `SELECT first(block) ${where}`, `SELECT last(block) ${where}`,
        `SELECT ${fields} ${where} AND rtp >= 90 AND tx >= 5`,
        `SELECT gap FROM (SELECT difference(block) AS step,elapsed(block,1ms) AS gap ${where}) WHERE gap >= 3000 AND step = 1`,
      ].join(';'));
      if (first.length && last.length) {
        const candidates=new Map(retries.map(r=>[r.time,row(r)]));
        const times=[...new Set(gaps.flatMap(g=>[g.time-g.gap,g.time]))];
        for(let i=0;i<times.length;i+=40) {
          const conditions=times.slice(i,i+40).map(t=>`time = ${t}ms`).join(' OR ');
          const [edges]=await query(`SELECT ${fields} FROM monad_exec WHERE network='testnet' AND (${conditions})`);
          for(const r of edges) candidates.set(r.time,row(r));
        }
        return {rows:[...candidates.values()].sort((a,b)=>a.ts-b.ts),window:observedWindow(name,'InfluxDB',from,to,[{ts:first[0].time},{ts:last[0].time}])};
      }
    } catch { /* The short Loki fallback reports its own effective range. */ }
  }
  const start=Math.max(from,to-900_000);
  const note='Up to 5,000 execution records. Gaps within the observed span are possible.';
  try {
    const rows=await fetchExecStats(Math.ceil((to-start)/1000),5000);
    return {rows,window:observedWindow(name,'Loki',start,to,rows,note)};
  } catch { return {rows:[],window:observedWindow(name,'Loki',start,to,null,note)}; }
}
