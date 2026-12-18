'use client';
import { useEffect, useState } from 'react';
import type { readWsHistory } from '@/lib/wsHistory';

type History = Awaited<ReturnType<typeof readWsHistory>>;
export default function StreamHistory() {
  const [period, setPeriod] = useState('24h');
  const [data, setData] = useState<History | null>();
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const res = await fetch('/api/node/ws-history?window=' + period,
          { cache: 'no-store', signal: controller.signal });
        if (!res.ok) throw Error();
        const result = await res.json();
        if (!controller.signal.aborted) setData(result);
      } catch {
        if (!controller.signal.aborted) setData(null);
      }
    }
    void refresh();
    const timer = setInterval(refresh, 30000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [period]);

  return <section className="card" style={{padding:20, marginBottom:24, lineHeight:1.6}}>
    <h2 style={{fontSize:18}}>Testnet WebSocket history</h2>
    <label>Stored events · <select value={period} onChange={e => { setData(undefined); setPeriod(e.target.value); }}>
      <option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option>
    </select></label>
    {data === undefined ? <p>Loading…</p> : !data ? <p>History unavailable</p> : !data.events.length ?
      <p>No events recorded in this window.</p> : <>
        <p>Interruptions {data.counts.disconnect ?? 0} · Retry attempts {data.counts.retry ?? 0} · Recoveries {data.counts.recovered ?? 0} · Stream starts {data.counts.start ?? 0}</p>
        <details><summary style={{cursor:'pointer',color:'var(--gold)'}}>Latest events · UTC (up to 100)</summary>
          <ol style={{maxHeight:300,overflow:'auto',fontSize:14}}>
            {data.events.map(e => <li key={String(e.time)}>
              {new Date(Number(e.time)).toISOString().slice(0,19).replace('T',' ')} · {String(e.event).replace('_',' ')}
              {e.reason ? ' · ' + e.reason : ''}{e.height ? ' · #' + e.height : ''}
              {e.attempt ? ' · attempt ' + e.attempt : ''}
              {e.event === 'recovered' ? ' · ' + (Number(e.duration_ms)/1000).toFixed(2) + ' s to fresh block' : ''}
            </li>)}
          </ol>
        </details>
      </>}
  </section>;
}
