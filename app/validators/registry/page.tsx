'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import HexBg from '@/components/HexBg';
import SiteHeader from '@/components/SiteHeader';
import Pagination from '@/components/Pagination';
import { useNetwork } from '@/lib/useNetwork';
import type { NetworkId } from '@/lib/networks';
import type { InfraResult, InfraValidator } from '@/lib/monadInfra';
import styles from './registry.module.css';

const pageSize = 20;
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
const yesNo = (value: boolean | null) => value === null ? 'Not reported' : value ? 'Yes' : 'No';
function exact(mon: string) {
  const [whole, fraction] = mon.split('.');
  return BigInt(whole).toLocaleString('en-US') + (fraction ? '.' + fraction : '') + ' MON';
}
const colors: Record<string, string> = { green: '#80cf94', amber: '#edbe63', red: '#ff9090', dark: '#b6b1a7' };

function ValidatorRow({ row }: { row: InfraValidator }) {
  const fields = [
    ['Consensus set', row.member ? 'Active' : 'Outside'], ['VDP flag', yesNo(row.vdp)],
    ['Rotation window', row.rotation ?? 'Not reported'], ['Metrics available', yesNo(row.metrics)],
    ['In sync', yesNo(row.sync)], ['Block proposals', row.proposing ?? 'Not reported'],
    ['Total stake', exact(row.stake)], ['Self stake', row.selfStake == null ? 'Not reported' : exact(row.selfStake)],
    ['Commission', row.commission + '%'], ['Location', [row.city, row.country].filter(Boolean).join(', ') || 'Not reported'],
    ['Operator address', row.address],
  ];
  return <details className={styles.row}>
    <summary>
      <span className={styles.identity}><strong>{row.name}</strong><small>#{row.id} · {row.country ?? 'Location not reported'}</small></span>
      <span className={styles.status} style={{ color: colors[row.status] }}>{row.status}</span>
      <span className={styles.membership}>{row.member ? 'In active set' : 'Outside active set'}</span>
      <span className={styles.amount} title={exact(row.stake)}>{compact.format(Number(row.stake))} MON</span>
      <span className={styles.expand} aria-hidden="true">⌄</span>
    </summary>
    <div className={styles.details}>
      {row.reasons.length > 0 && <ul aria-label="Compliance reasons">{row.reasons.map((r,i) => <li key={i}>{r}</li>)}</ul>}
      <dl>{fields.map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </div>
  </details>;
}

function Directory({ network, change, initialQuery }: {network: NetworkId; change: (n: NetworkId) => void; initialQuery: string}) {
  const [data, setData] = useState<InfraResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const res = await fetch('/api/validators/registry?network=' + network, { cache: 'no-store', signal: controller.signal });
        if (!res.ok) throw Error('Unavailable');
        const snapshot: InfraResult = await res.json();
        if (snapshot.network !== network) throw Error('Wrong network');
        if (!controller.signal.aborted) { setData(snapshot); setFailed(false); }
      } catch { if (!controller.signal.aborted) setFailed(true); }
      finally { if (!controller.signal.aborted) timer = setTimeout(refresh, 60_000); }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [network, attempt]);

  const rows = data?.validators ?? [];
  const term = query.trim().toLowerCase();
  const filtered = rows.filter(v => (!status || v.status === status) && (!term ||
    [String(v.id), '#' + v.id, v.name, v.address, v.country ?? '', v.city ?? ''].some(s => s.toLowerCase().includes(term))));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const stale = failed || data?.stale || data?.refreshFailed;
  return <>
    <HexBg />
    <div style={{position:'relative', zIndex:1, minHeight:'100vh'}}>
      <SiteHeader network={network} onNetworkChange={change}
        liveState={stale ? 'unavailable' : data ? 'live' : 'loading'} lastUpdate={data ? new Date(data.observedAt) : null} />
      <main className="site-main">

        <Link className={styles.back} href={`/validators?network=${network}`}>← Validator analytics</Link>
        <div className={styles.heading}><h1>Validator registry</h1><a href={'https://bucket.monadinfra.com/validator-data/'+network+'.json'}>MonadInfra JSON ↗</a></div>
        <p className={styles.context}>{network === 'mainnet' ? 'Monad Mainnet' : 'Monad Testnet'}{data && <> · Observed <time dateTime={new Date(data.observedAt).toISOString()}>{utc(data.observedAt)}</time></>}</p>
        {stale && <div className={styles.warning} role="status">
          {failed || data?.refreshFailed ? 'MonadInfra is unavailable.' : 'The source snapshot is over 20 minutes old.'}
          {data && ' Showing the last reported data.'} <button onClick={() => setAttempt(n => n + 1)}>Retry</button>
        </div>}
        {!data && !failed && <p role="status">Loading validator registry…</p>}
        {data && <>
          <div className={styles.stats}>{[
            ['Listed validators', rows.length], ['In active set', rows.filter(v=>v.member).length],
            ['VDP flagged', rows.filter(v=>v.vdp === true).length], ['Expected version', data.expectedVersion ?? '—'],
          ].map(([label,value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
          <div className={styles.controls}>
            <div><label htmlFor="registry-search">Find a validator</label><input id="registry-search" type="search" value={query} placeholder="Name, ID, address or location"
              onChange={e=>{setQuery(e.target.value);setPage(1);}} /></div>
            <div><label htmlFor="registry-status">Compliance</label><select id="registry-status" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}>
              <option value="">All statuses</option>{[...new Set(rows.map(r=>r.status))].sort().map(s=><option key={s}>{s}</option>)}
            </select></div>
          </div>
          <p className={styles.context} aria-live="polite">{filtered.length === 1 ? '1 validator' : filtered.length ? ((current-1)*pageSize+1) + '–' + Math.min(current*pageSize,filtered.length)+' of '+filtered.length+' validators' : 'No validators match these filters.'}</p>
          <div className={styles.list}>{filtered.slice((current-1)*pageSize,current*pageSize).map(v=><ValidatorRow key={v.id} row={v} />)}</div>
          <Pagination currentPage={current} totalPages={pages} onPageChange={setPage} />
        </>}
      </main>
    </div>
  </>;
}

function RegistryPage() {
  const params = useSearchParams();
  const router = useRouter();
  const [network] = useNetwork(params.get('network'));
  const q = params.get('q') ?? '';
  const change = (n: NetworkId) => router.replace('/validators/registry?network=' + n, { scroll: false });
  return <Directory key={network + ':' + q} network={network} change={change} initialQuery={q} />;
}

export default function Page() {
  return <Suspense fallback={<main className="site-main" style={{paddingBlock:48}}>
      <h1>Monad validator registry</h1>
      <p>Find validators by name or ID in the MonadInfra snapshot. Check consensus membership, self stake and the observation time for the selected network.</p>
      <a href="/tools/validator-guide">How to check a Monad validator</a>
    </main>}><RegistryPage /></Suspense>;
}
