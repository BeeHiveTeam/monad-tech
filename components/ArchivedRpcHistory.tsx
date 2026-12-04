'use client';
import { Bar, BarChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import archive from '@/data/beehive-rpc-archive.json';

const count = (value: number) => value.toLocaleString('en-US');
const utc = (iso: string) => iso.slice(0, 16).replace('T', ' ') + ' UTC';

export default function ArchivedRpcHistory() {
  const { totals, days } = archive;
  return <section id="rpc-archive" className="card observation-history rpc-archive" aria-labelledby="archive-title">
    <header>
      <h2 id="archive-title">Archived RPC checks</h2>
      <a className="archive-link" href="/archives/beehive-testnet-rpc-2026-12-04.csv" download>Download five-minute records (CSV)</a>
    </header>
    <p>BeeHive Testnet · {utc(archive.fromUtc)} to {utc(archive.untilUtc)}. Recovered from dashboard requests before scheduled monitoring began.</p>
    <p><strong>{count(totals.heightIntervalsConfirmed)} of {count(totals.intervals)} five-minute intervals</strong> contain a confirmed block-height reply. The node could have been unreachable between recorded responses.</p>
    <dl className="archive-totals">
      <div><dt>Confirmed block-height replies</dt><dd>{count(totals.heightConfirmed)}</dd></div>
      <div><dt>Ambiguous block-height results</dt><dd>{count(totals.heightAmbiguous)}</dd></div>
      <div><dt>Confirmed gas-price replies</dt><dd>{count(totals.gasConfirmed)}</dd></div>
      <div><dt>Gas-price requests without a result</dt><dd>{count(totals.gasWithoutResult)}</dd></div>
    </dl>
    <div className="history-plot" aria-label="Confirmed RPC replies per UTC day">
      <ResponsiveContainer width="100%" height="100%" initialDimension={{width:320,height:165}}>
        <BarChart data={days} margin={{top:8,right:8,left:0,bottom:0}}>
          <XAxis dataKey="date" tickFormatter={date => String(date).slice(5)} minTickGap={32} stroke="var(--text-muted)" fontSize={12}/>
          <YAxis width={48} domain={[0,'auto']} tickFormatter={count} stroke="var(--text-muted)" fontSize={12}/>
          <Tooltip labelFormatter={date => date + ' UTC'} contentStyle={{background:'var(--surface)',borderColor:'var(--border)'}}/>
          <Legend wrapperStyle={{fontSize:12}}/>
          <Bar dataKey="heightConfirmed" name="Block-height replies" fill="var(--gold)" isAnimationActive={false}/>
          <Bar dataKey="gasConfirmed" name="Gas-price replies" fill="var(--green)" isAnimationActive={false}/>
        </BarChart>
      </ResponsiveContainer>
    </div>
    <p>Daily reply counts use UTC. The first and last dates cover part of a day.</p>
    <details>
      <summary>Daily counts and sources</summary>
      <p>The node monitor called <code>eth_blockNumber</code> and saved the difference from the ledger height. A positive difference proves the RPC returned a height. Zero can mean matching heights or an unsuccessful call. The stats monitor called <code>eth_gasPrice</code> and saved its result when available, alongside a fresh chain sample. These records cannot establish a historical uptime percentage.</p>
      <div className="archive-table"><table>
        <caption>Recovered Testnet RPC records by UTC date</caption>
        <thead><tr>{['Date (UTC)','Intervals with a height reply / total','Height replies','Ambiguous height','Gas replies','Gas without result'].map(name=><th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{days.map(day=><tr key={day.date}>
          <th scope="row">{day.date}</th>
          <td>{day.heightIntervalsConfirmed} / {day.intervals}</td>
          <td>{count(day.heightConfirmed)}</td><td>{count(day.heightAmbiguous)}</td>
          <td>{count(day.gasConfirmed)}</td><td>{count(day.gasWithoutResult)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
  </section>;
}
