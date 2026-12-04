'use client';
import { useState } from 'react';
import { LineChart, Line, ResponsiveContainer, XAxis, YAxis, Tooltip } from 'recharts';
import { useExplorerRecord } from '@/lib/useExplorerRecord';

type Day = { time:number; samples?:number; successes?:number; ids?:number; operators?:number;
  top10?:number; joined?:number; departed?:number; comparisons?:number; stake?:number; commission?:number };
type Result = { scheduledChecks:number; periodDays:number; days:Day[]; asOf:number;
  collector?: { firstRecordedSlot:number|null; completedFrom:number|null; completedUntil:number; recorded:number; expected:number; missing:number } };
const dayMs = 86_400_000;
const date = (time:number) => new Date(time).toISOString().slice(0,10);
const utcMinute = (time:number) => new Date(time).toISOString().slice(0,16).replace('T',' ') + ' UTC';
const series = {
  availability:{label:'RPC availability', unit:'%'}, stake:{label:'Current stake', unit:'MON'},
  commission:{label:'Consensus commission', unit:'%'}, ids:{label:'Consensus IDs', unit:'IDs'},
  operators:{label:'Active operators', unit:'operators'}, joined:{label:'IDs joining',unit:'IDs'},
  departed:{label:'IDs leaving',unit:'IDs'}, top10:{label:'Top 10 operators’ stake share',unit:'%'},
} as const;
type Metric = keyof typeof series;
const beeMetrics: Metric[] = ['availability','stake','commission'];
const netMetrics: Metric[] = ['ids','operators','joined','departed','top10'];

export default function ObservationHistory({ scope }: {scope:'beehive'|'network'}) {
  const bee = scope === 'beehive';
  const [period, setPeriod] = useState(30);
  const [metric, setMetric] = useState<Metric>(bee ? 'availability':'ids');
  const {data,error} = useExplorerRecord<Result>(`/api/network/observations?days=${period}&network=testnet`,60_000);
  const days = data?.days ?? [];
  const possible = data?.scheduledChecks;
  const collector = data?.collector;
  const samples = days.reduce((sum,d)=>sum+(d.samples ?? 0),0);
  const success = days.reduce((sum,d)=>sum+(d.successes ?? 0),0);
  const end = Math.floor((data?.asOf ?? 0)/dayMs)*dayMs;
  const byTime = new Map(days.map(d=>[d.time,d]));
  const points = Array.from({length:period+1},(_,i)=>{
    const time = end-(period-i)*dayMs;
    const d = byTime.get(time);
    const value = metric === 'availability' ? (d?.samples && d.successes != null ? d.successes/d.samples*100 : null)
      : (metric === 'joined' || metric === 'departed') && !d?.comparisons ? null : d?.[metric] ?? null;
    return {time, value};
  });
  const selected = series[metric];
  return <section className="card observation-history" aria-label={bee ? 'BeeHive observation history':'Network observation history'}>
    <header><h2>{bee ? 'BeeHive observation history' : 'Consensus history'}</h2><div className="range-buttons">
      {[30,90].map(n=><button type="button" key={n} aria-pressed={n===period} onClick={()=>setPeriod(n)}>{n} days</button>)}
    </div></header>
    <p>{bee ? 'RPC availability measures successful block-height requests to the configured BeeHive endpoint every five minutes. Missing checks are excluded. Stake and consensus commission use the last observed registry snapshot for each UTC day.'
      : 'Daily UTC snapshots. An operator groups all IDs with the same authorization address. Joins and departures count observed changes between consecutive snapshots up to 90 minutes apart.'}</p>
    {bee && data && <div className="metric-summary"><span>RPC availability <b>{samples ? (success/samples*100).toFixed(2)+'%' : '—'}</b></span>
      <span>Full {period}-day coverage <b>{possible ? (samples / possible * 100).toFixed(2) + '%' : '—'}</b> · {samples.toLocaleString()} of {possible?.toLocaleString() ?? '—'} possible intervals</span><span>{success.toLocaleString()} successful checks</span><span>SLA target <b>99.9%</b></span></div>}
    {bee && collector && <p className="collector-coverage">
      {collector.firstRecordedSlot == null ? 'No RPC probes have been recorded yet.' : <>
        First scheduled probe interval began {utcMinute(collector.firstRecordedSlot)}.{' '}
        {collector.expected > 0 && collector.completedFrom != null ? <>
          From {utcMinute(collector.completedFrom)} to {utcMinute(collector.completedUntil)},{' '}
          <strong>{collector.recorded.toLocaleString()} of {collector.expected.toLocaleString()} completed intervals recorded</strong>
          {' · '}{collector.missing.toLocaleString()} missing.
        </> : 'The first monitored interval is still open.'}
      </>}
    </p>}
    {bee && <p><a className="archive-link" href="#rpc-archive">View RPC checks recovered from before scheduled monitoring</a></p>}
    <label>Metric <select value={metric} onChange={e=>setMetric(e.target.value as Metric)}>{(bee ? beeMetrics : netMetrics).map(k=><option key={k} value={k}>{series[k].label}</option>)}</select></label>
    {error ? <p role="status">Observation history is temporarily unavailable.</p> : !data ? <p role="status">Loading observations…</p> : points.some(p=>p.value!=null) ? <>
      <div className="history-plot"><ResponsiveContainer width="100%" height="100%"><LineChart data={points} margin={{top:8,right:14,left:0,bottom:0}}>
        <XAxis dataKey="time" tickFormatter={v=>date(v).slice(5)} minTickGap={45} stroke="var(--text-muted)" fontSize={12}/>
        <YAxis width={72} domain={selected.unit==='%' ? [0,100] : [0,'auto']} tickFormatter={v=>Intl.NumberFormat('en',{notation:'compact'}).format(v)} stroke="var(--text-muted)" fontSize={12}/>
        <Tooltip labelFormatter={v=>date(Number(v))+' UTC'} formatter={v=>[Number(v).toLocaleString('en-US',{maximumFractionDigits:2})+' '+selected.unit,selected.label]} contentStyle={{background:'var(--surface)',borderColor:'var(--border)'}}/>
        <Line type="linear" dataKey="value" stroke="var(--gold)" strokeWidth={2} dot={{r:2}} connectNulls={false} isAnimationActive={false}/>
      </LineChart></ResponsiveContainer></div>
      <p>{selected.label} ({selected.unit}) · first observation in this window {date(points.find(p=>p.value!=null)!.time)} UTC. Gaps indicate missing observations.</p>
    </> : <p>No recorded observations for this metric in the selected window.</p>}
  </section>;
}
