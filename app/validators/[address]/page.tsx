'use client';
import { useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import HexBg from '@/components/HexBg';
import SiteHeader from '@/components/SiteHeader';
import { useNetwork } from '@/lib/useNetwork';
import { NETWORKS } from '@/lib/networks';
import { formatDistanceToNow } from 'date-fns';
import DelegatorsPanel from '@/components/DelegatorsPanel';
import CompositeScoreCard, { type CompositeScore } from '@/components/CompositeScoreCard';

type Health = 'active' | 'slow' | 'missing' | 'unknown';

interface ValidatorDetail {
  registered?: boolean;
  isActiveSet?: boolean;
  address: string;
  info: {
    moniker?: string;
    website?: string;
    description?: string;
    logo?: string;
    x?: string;
    validatorId?: number;
    secp?: string;
    stakeMon?: number;
    commissionPct?: number;
  } | null;
  compositeScore?: CompositeScore | null;
  realizedApr?: {
    aprDelegator: number;
    aprGross: number;
    blocksPerYearExpected: number;
    blocksPerYearRealized: number;
  } | null;
  currentStakeMon?: number | null;
  consensusStakeMon?: number | null;
  stakeMon?: number;              // auth-rolled stake across all owned IDs
  validatorIds?: number[];        // all IDs owned by this auth
  activeValidatorIdsCount?: number;
  stats: {
    health: Health;
    score: number | null;
    blocksProduced: number;
    totalTxs: number;
    sharePct: number;
    participationPct: number | null;
    attributionComplete?: boolean;
    ageSeconds: number;
    lastBlockTs: number;
  };
  context: {
    sampleSize: number;
    producersInWindow: number;
    expectedGapSeconds: number;
    windowSeconds: number;
  };
  recentBlocks: { number: number; timestamp: number; txCount: number | null; hash: string }[];
  fetchedAt: number;
  dataAsOf?: number;
  stale?: boolean;
  error?: string;
}

const HEALTH_STYLE: Record<Health, { bg: string; fg: string; label: string }> = {
  active:  { bg: 'rgba(76,175,110,0.14)',  fg: '#4CAF6E', label: 'ACTIVE' },
  slow:    { bg: 'rgba(201,168,76,0.14)',  fg: '#C9A84C', label: 'SLOW' },
  missing: { bg: 'rgba(224,82,82,0.14)',   fg: '#E05252', label: 'MISSING' },
  unknown: { bg: 'rgba(138,136,112,0.14)', fg: '#8A8870', label: 'UNKNOWN' },
};

function formatStake(mon: number | undefined): string {
  if (mon == null) return '—';
  if (mon >= 1_000_000) return `${(mon / 1_000_000).toFixed(1)}M MON`;
  if (mon >= 1_000) return `${(mon / 1_000).toFixed(0)}K MON`;
  return `${mon.toFixed(0)} MON`;
}

function formatCommission(pct: number | undefined): string {
  if (pct == null) return '—';
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2)}%`;
}

function xHandle(url: string | undefined): string | null {
  if (!url) return null;
  const m = url.match(/(?:x\.com|twitter\.com)\/([^/?#]+)/i);
  return m ? `@${m[1]}` : url;
}

function Field({ label, value, mono, link }: {
  label: string; value?: string | null; mono?: boolean; link?: string;
}) {
  return (
    <div className="validator-detail-field" style={{ display: 'grid', gridTemplateColumns: '160px minmax(0, 1fr)', gap: 8, padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
      <span style={{ fontSize: 12, color: 'var(--text-muted)', letterSpacing: '0.06em', textTransform: 'uppercase', alignSelf: 'center' }}>
        {label}
      </span>
      {value ? (
        link ? (
          <a href={link} target="_blank" rel="noopener noreferrer"
            style={{ fontFamily: mono ? 'DM Mono, monospace' : undefined, fontSize: 13, color: 'var(--gold)', wordBreak: 'break-all' }}>
            {value}
          </a>
        ) : (
          <span style={{ fontFamily: mono ? 'DM Mono, monospace' : undefined, fontSize: 13, color: 'var(--text)', wordBreak: 'break-all' }}>
            {value}
          </span>
        )
      ) : (
        <span style={{ fontSize: 12, color: 'rgba(138,136,112,0.45)', fontStyle: 'italic' }}>—</span>
      )}
    </div>
  );
}

export default function ValidatorDetailPage() {
  const params = useParams();
  const address = (params?.address as string ?? '').toLowerCase();
  const [network, setNetwork] = useNetwork(useSearchParams().get('network'));
  const [data, setData] = useState<ValidatorDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!address) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const r = await fetch(`/api/validators/${address}?network=${network}`, { signal: controller.signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        if (!controller.signal.aborted && d.registered === false && d.registry?.complete && !d.registry.stale && !d.info && /^0x[0-9a-f]{40}$/.test(address)) {
          window.location.replace(`/address/${address}?network=${network}`);
          return;
        }
        if (!controller.signal.aborted) { setData(d); setLoading(false); }
      } catch {
        if (!controller.signal.aborted) {
          setLoading(false);
          setData(previous => previous ? { ...previous, stale: true } : null);
        }
      }
    };
    queueMicrotask(() => { if (!controller.signal.aborted) { setLoading(true); setData(null); void refresh(); } });
    const timer = setInterval(() => { void refresh(); }, 30_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [address, network]);

  const explorer = NETWORKS[network]?.explorer ?? 'https://testnet.monadscan.com';
  const liveState = loading ? 'loading' : !data || data.stale ? 'offline' : 'live';

  const hs = data ? HEALTH_STYLE[data.stats?.health ?? 'unknown'] : HEALTH_STYLE.unknown;

  return (
    <>
      <HexBg />
      <div style={{ position: 'relative', zIndex: 1, minHeight: '100vh' }}>
        <SiteHeader network={network} onNetworkChange={setNetwork} liveState={liveState} lastUpdate={data?.dataAsOf ? new Date(data.dataAsOf) : null} />

        <main className="site-main">


          {data?.stale && <div role="status" style={{ color: '#E8A020', fontSize: 12, marginBottom: 12 }}>Showing an older snapshot. Current performance is unavailable until the source recovers.</div>}
          {/* Breadcrumb */}
          <div style={{ marginBottom: 16, fontSize: 12, color: 'var(--text-muted)' }}>
            <Link href={`/validators?network=${network}`} style={{ color: 'var(--gold-dim)', textDecoration: 'none' }}>
              ← Validators
            </Link>
            <Link href={`/validators/registry?network=${network}&q=${encodeURIComponent(address)}`} style={{ marginLeft: 16, color: 'var(--gold)' }}>MonadInfra records →</Link>
          </div>

          {loading ? (
            <div className="card" style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
              Loading validator data…
            </div>
          ) : data?.error ? (
            <div className="card" style={{ padding: 40, textAlign: 'center', color: '#E05252' }}>
              {data.error}
            </div>
          ) : data ? (
            <>
              {/* Header card */}
              <div className="card validator-detail-card" style={{ padding: '24px', marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 20, flexWrap: 'wrap' }}>
                  {/* Legacy HEALTH gauge removed 2026-05-21 per audit R7: showed
                      same 3-axis number as /validators table "Score" column +
                      different from the Composite (6-axis) gauge below — user
                      saw three "scores" for one validator. Composite is now
                      canonical; legacy health score is one of its 6 axes. */}

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, color: 'var(--gold)', letterSpacing: '0.06em', lineHeight: 1.3, margin: 0, fontWeight: 400, overflowWrap: 'anywhere' }}>
                      {data.info?.moniker ?? 'Validator identity unavailable'}
                    </h1>
                    <div style={{ fontFamily: 'DM Mono, monospace', fontSize: 12, color: 'var(--text-muted)', marginTop: 4, wordBreak: 'break-all' }}>
                      {data.address}
                    </div>
                    <div style={{ marginTop: 10, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', gap: 6,
                        padding: '4px 12px', borderRadius: 12,
                        background: hs.bg, color: hs.fg,
                        fontSize: 12, letterSpacing: '0.08em',
                        border: `1px solid ${hs.fg}33`,
                      }}>
                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: hs.fg,
                          animation: data.stats.health === 'active' ? 'pulse 2s infinite' : 'none' }} />
                        {data.registered && data.isActiveSet === false ? 'REGISTERED · OUTSIDE ACTIVE SET' : hs.label}
                      </span>
                      {data.stats.lastBlockTs > 0 && (
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          last block {formatDistanceToNow(new Date(data.stats.lastBlockTs * 1000), { addSuffix: true })}
                        </span>
                      )}
                      <a
                        href={`${explorer}/address/${data.address}`}
                        target="_blank" rel="noopener noreferrer"
                        style={{ fontSize: 12, color: 'var(--gold-dim)', textDecoration: 'none', opacity: 0.7 }}
                        title="External MonadScan view (third-party)"
                      >
                        Also on MonadScan ↗
                      </a>
                      <Link
                        href={`/validators/${data.address}/audit?network=${network}`}
                        style={{
                          fontSize: 12, color: 'var(--gold)', textDecoration: 'none',
                          padding: '3px 10px', border: '1px solid var(--gold-dim)',
                          borderRadius: 3, letterSpacing: '0.06em',
                          background: 'rgba(201,168,76,0.08)',
                        }}
                        title="On-chain reward receipts (CSV exportable)"
                      >
                        AUDIT TRAIL →
                      </Link>
                    </div>
                  </div>
                </div>
              </div>

              {/* Composite 6-axis radar */}
              {data.compositeScore && <CompositeScoreCard score={data.compositeScore} />}

              {/* Stats row — STAKE shows AUTH-ROLLED total (across all owned validatorIds),
                  with sub-line noting per-ID + count when multi-ID. Pre-fix [[H2]]:
                  showed per-ID stake (25M) alongside auth-rolled participation %
                  (denom 102M), making the % impossible to reproduce from displayed inputs. */}
              <div className="validator-detail-stats" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 16 }}>
                {(() => {
                  const idCount = data.validatorIds?.length ?? 0;
                  const isMultiId = idCount > 1;
                  const authStake = data.stakeMon ?? data.info?.stakeMon;
                  const perIdStake = data.info?.stakeMon;
                  const stakeSub = isMultiId && perIdStake != null
                    ? `${formatStake(perIdStake)} × ${idCount} IDs [${data.validatorIds?.join(', ')}]`
                    : undefined;
                  const apr = data.realizedApr;
                  return [
                    { label: 'Current stake', value: data.currentStakeMon != null ? `${data.currentStakeMon.toLocaleString('en-US', { maximumFractionDigits: 2 })} MON` : '—' },
                    { label: 'Consensus weight', value: data.consensusStakeMon != null ? formatStake(data.consensusStakeMon) : '—' },
                    { label: 'Participation', value: data.stats.participationPct == null ? '—' : `${Math.min(data.stats.participationPct, 100).toFixed(0)}%`,
                      sub: data.stats.participationPct != null && data.stats.participationPct > 100 ? `raw ${data.stats.participationPct.toFixed(0)}% (high stake)` : undefined },
                    { label: 'Projected net APR (delegator)', value: apr ? `${apr.aprDelegator.toFixed(1)}%` : '—',
                      sub: apr ? `gross ${apr.aprGross.toFixed(1)}% · 18 MON/block · assumed 0.3s · ${data.context.sampleSize} blocks / ${data.context.windowSeconds}s · gross ${apr.aprGross.toFixed(1)}%, net after commission${network === 'testnet' ? ' · testnet only; no mainnet forecast' : ''}` : undefined },
                    { label: 'Commission', value: formatCommission(data.info?.commissionPct) },
                    { label: isMultiId ? 'Auth epoch snapshot stake' : 'Epoch snapshot stake', value: formatStake(authStake), sub: stakeSub },
                    { label: 'Blocks produced', value: data.stats.attributionComplete === false ? '—' : data.stats.blocksProduced.toLocaleString('en-US') },
                    { label: 'Block share', value: data.stats.attributionComplete === false ? '—' : `${data.stats.sharePct.toFixed(2)}%` },
                    { label: 'Total txs', value: data.stats.attributionComplete === false ? '—' : data.stats.totalTxs.toLocaleString('en-US') },
                    { label: 'Sample size', value: `${data.context.sampleSize.toLocaleString()} blocks` },
                    { label: 'Producers in window', value: data.context.producersInWindow.toString() },
                  ];
                })().map(s => (
                  <div key={s.label} className="card" style={{ padding: '14px 18px', minWidth: 0, overflowWrap: 'anywhere' }}>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 4 }}>{s.label}</div>
                    <div style={{ fontFamily: 'var(--font-heading)', fontSize: 20, color: 'var(--gold)', letterSpacing: '0.04em' }}>{s.value}</div>
                    {s.sub && <div style={{ fontSize: 12, color: 'rgba(138,136,112,0.6)', marginTop: 2 }}>{s.sub}</div>}
                  </div>
                ))}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16, marginBottom: 16 }}>
                {/* Registry info */}
                <div className="card validator-detail-card" style={{ padding: '20px 24px' }}>
                  <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 16, fontWeight: 400, letterSpacing: '0.12em', color: 'var(--gold)', margin: '0 0 14px' }}>
                    VALIDATOR INFO
                  </h2>
                  <Field label="Moniker" value={data.info?.moniker} />
                  <Field label="Status" value={data.registered && data.isActiveSet === false ? 'REGISTERED · OUTSIDE ACTIVE SET' : hs.label} />
                  <Field label="Validator ID" value={data.info?.validatorId?.toString()} />
                  <Field label="Auth Address" value={data.address} mono />
                  <Field label="Public Key (secp)" value={data.info?.secp} mono />
                  <Field label="Website" value={data.info?.website}
                    link={data.info?.website} />
                  <Field label="X / Twitter" value={xHandle(data.info?.x)}
                    link={data.info?.x} />
                  <Field label="Description" value={data.info?.description} />

                  <div style={{ marginTop: 14, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    Stake and Commission are read from the staking precompile (slot 4 / 8). Moniker,
                    Website, X and Description come from the{' '}
                    <a href="https://github.com/monad-developers/validator-info" target="_blank" rel="noopener noreferrer"
                      style={{ color: 'var(--gold-dim)' }}>
                      monad-developers/validator-info
                    </a>{' '}registry and refresh every hour.
                  </div>
                </div>

                {/* Recent blocks */}
                <div className="card validator-detail-card" style={{ padding: '20px 24px' }}>
                  <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 16, fontWeight: 400, letterSpacing: '0.12em', color: 'var(--gold)', margin: '0 0 14px' }}>
                    RECENT BLOCKS ({data.recentBlocks.length})
                  </h2>
                  {data.recentBlocks.length === 0 ? (
                    <div style={{ color: 'var(--text-muted)', fontSize: 13, padding: '20px 0', textAlign: 'center' }}>
                      {data.stats.attributionComplete === false
                        ? 'Block attribution is unavailable for this sample.'
                        : `No blocks found in the last ${data.context.sampleSize} sampled blocks.`}
                    </div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%' }}>
                        <thead>
                          <tr>
                            <th style={{ textAlign: 'left', fontSize: 13, color: 'var(--text-muted)', letterSpacing: '0.06em' }}>Block</th>
                            <th style={{ textAlign: 'right', fontSize: 13, color: 'var(--text-muted)', letterSpacing: '0.06em' }}>Txs</th>
                            <th style={{ textAlign: 'right', fontSize: 13, color: 'var(--text-muted)', letterSpacing: '0.06em' }}>Age</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.recentBlocks.map(b => (
                            <tr key={b.number}>
                              <td style={{ fontFamily: 'DM Mono, monospace', fontSize: 12 }}>
                                <Link
                                  href={`/block/${b.number}?network=${network}`}
                                  style={{ color: 'var(--gold-dim)', textDecoration: 'none' }}
                                >
                                  #{b.number.toLocaleString('en-US')}
                                </Link>
                              </td>
                              <td style={{ textAlign: 'right', fontFamily: 'DM Mono, monospace', fontSize: 12, color: 'var(--text-muted)' }}>
                                {b.txCount ?? '—'}
                              </td>
                              <td style={{ textAlign: 'right', fontSize: 13, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                                {formatDistanceToNow(new Date(b.timestamp * 1000), { addSuffix: true })}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
              {/* Delegation activity — staking-precompile transactions targeting this address */}
              {network === 'testnet' && data.registered && <DelegatorsPanel address={data.address} />}
            </>
          ) : null}

          <div style={{ textAlign: 'center', marginTop: 40, paddingBottom: 32, color: 'var(--text-muted)', fontSize: 12, letterSpacing: '0.06em' }}>
            <Link href={`/validators?network=${network}`} style={{ color: 'var(--gold-dim)', textDecoration: 'none' }}>BeeHive</Link>
            {' '}·{' '}Monad Network Monitor
          </div>
        </main>
      </div>
    </>
  );
}
