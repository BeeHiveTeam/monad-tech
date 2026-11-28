'use client';
// NB: `export const dynamic = 'force-dynamic'` doesn't work from a 'use client'
// file — Next.js needs a server component for that. Instead we make the SSR
// fallback non-alarming (amber "congested" instead of red "offline") so the
// cached prerender doesn't scream OFFLINE for 200-1000ms before hydration.
import { useState, useEffect } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import MetricTooltip from '@/components/MetricTooltip';
import { useExplorerRecord } from '@/lib/useExplorerRecord';
import HexBg from '@/components/HexBg';
import SiteHeader from '@/components/SiteHeader';
import TabNav from '@/components/TabNav';
import StatCard from '@/components/StatCard';
import BlocksTable from '@/components/BlocksTable';
import TxTable from '@/components/TxTable';
import Pagination from '@/components/Pagination';
import TxSearch from '@/components/TxSearch';
import HealthBadge from '@/components/HealthBadge';
import EpochCard from '@/components/EpochCard';
import ParallelismPanel from '@/components/ParallelismPanel';
import TopContractsTable from '@/components/TopContractsTable';
import { NETWORKS } from '@/lib/networks';
import { useNetwork } from '@/lib/useNetwork';

type ChartMode = 'tps' | 'gas' | 'util';
type RangeKey = '5m' | '15m' | '1h' | '6h' | '12h' | '24h';

const RANGES: Array<{ key: RangeKey; label: string }> = [
  { key: '5m', label: '5m' }, { key: '15m', label: '15m' }, { key: '1h', label: '1h' },
  { key: '6h', label: '6h' }, { key: '12h', label: '12h' }, { key: '24h', label: '24h' },
];

interface HistoryPoint {
  ts: number;
  time: string;
  tps: number | null;
  gas: number | null;
  util: number | null;
}

interface Stats {
  blockNumber: number;
  gasPrice: number | null;
  tps: number | null;
  avgBlockTime: number | null;
  avgGasUtilization: number | null;
  txInLatestBlock: number | null;
  latestBlockTimestamp: number;
  secondsSinceLastBlock: number;
  epoch: {
    current: number | null;
    blockInEpoch: number;
    blocksPerEpoch: number;
    blocksUntilNext: number;
    secondsUntilNext: number | null;
    inEpochDelayPeriod: boolean | null;
    source: string;
    progressPct: number;
  };
  sampleSize?: number;
  source?: string;
  dataAsOf?: number;
  stale?: boolean;
  health: {
    state: 'normal' | 'congested' | 'offline';
    reason: string;
  };
}

interface Block {
  number: number;
  timestamp: number;
  txCount: number | null;
  gasUsed: number;
  gasLimit: number;
  miner: string;
  hash: string;
}

interface Tx {
  hash: string;
  from: string;
  to: string | null;
  value: string;
  blockNumber: number;
  gasPrice: string;
}

const POLL_INTERVAL = 4000;
const HISTORY_POLL_MS = 30_000;

export default function Home() {
  const [network, setNetwork] = useNetwork();
  const [range, setRange] = useState<RangeKey>('15m');
  const [chartMode, setChartMode] = useState<ChartMode>('tps');
  const [blocksPage, setBlocksPage] = useState(1);
  const [txsPage, setTxsPage] = useState(1);
  const PAGE_SIZE = 10;
  const [snapshot, setSnapshot] = useState<{
    network: typeof network; stats: Stats | null; blocks: Block[]; txs: Tx[];
    error: string | null; lastUpdate: Date | null; failCount: number;
  } | null>(null);
  const [now, setNow] = useState(0);
  const current = snapshot?.network === network ? snapshot : null;
  const { stats = null, blocks = [], txs = [], error = null, lastUpdate = null, failCount = 0 } = current ?? {};
  const loading = !current;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const [statsRes, blocksRes, txsRes] = await Promise.all([
          fetch(`/api/stats?network=${network}`, { signal }),
          fetch(`/api/blocks?network=${network}`, { signal }),
          fetch(`/api/transactions?network=${network}`, { signal }),
        ]);
        if (!statsRes.ok) throw new Error('Stats fetch failed');
        const [statsData, blocksData, txsData] = await Promise.all([statsRes.json(), blocksRes.json(), txsRes.json()]);
        if (signal.aborted) return;
        const received = new Date();
        setNow(received.getTime());
        setSnapshot(prev => {
          const prior = prev?.network === network ? prev : null;
          return { network, stats: statsData.blockNumber ? statsData : prior?.stats ?? null,
            lastUpdate: statsData.blockNumber ? received : prior?.lastUpdate ?? null,
            blocks: blocksData.blocks ?? prior?.blocks ?? [], txs: txsData.transactions ?? prior?.txs ?? [],
            error: null, failCount: 0 };
        });
      } catch (e) {
        if (!signal.aborted) setSnapshot(prev => {
          const prior = prev?.network === network ? prev : null;
          return { network, stats: prior?.stats ?? null, blocks: prior?.blocks ?? [], txs: prior?.txs ?? [],
            lastUpdate: prior?.lastUpdate ?? null, error: String(e), failCount: (prior?.failCount ?? 0) + 1 };
        });
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = setInterval(() => { setNow(Date.now()); void load(); }, POLL_INTERVAL);
    return () => { controller.abort(); clearInterval(timer); };
  }, [network]);

  const historyCadence = chartMode === 'tps'
    ? (range === '5m' || range === '15m' || range === '1h' ? 2_000 : 15_000) : HISTORY_POLL_MS;
  const history = useExplorerRecord<{points: HistoryPoint[]}>(
    network === 'testnet' ? `/api/history?range=${range}&network=${network}` : null, historyCadence);
  const historyPoints = history.data?.points ?? [];

  const net = NETWORKS[network];
  // Live state is tolerant of a single transient failure:
  //   - No stats + first load → 'loading'
  //   - 3+ failures in a row → 'offline' (real issue)
  //   - Last successful update older than 30s → 'offline' (stale data)
  //   - Otherwise → 'live' (ignore flaky single-request errors)
  const timeSinceUpdate = lastUpdate ? now - lastUpdate.getTime() : Infinity;
  const liveState: 'live' | 'loading' | 'offline' =
    !stats && loading ? 'loading' :
    failCount >= 3 || timeSinceUpdate > 30_000 ? 'offline' :
    'live';

  return (
    <>
      <HexBg />

      <div style={{ position: 'relative', zIndex: 1, minHeight: '100vh' }}>
        <SiteHeader
          network={network}
          onNetworkChange={setNetwork}
          liveState={liveState}
          lastUpdate={lastUpdate}
        />

        <main className="site-main">
          <TabNav />
          <div className="page-intro">
            <h1>Network overview</h1>
            <p>Live chain activity, recent blocks and observed network health.</p>
          </div>

          {/* Network badge */}
          <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span className="badge-gold">{net.name}</span>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Chain ID: {net.chainId}</span>
            {error && (
              <span className="badge-red">RPC Error — {error.slice(0, 60)}</span>
            )}
          </div>

          {/* Stat cards */}
          <div className="home-kpi-grid" style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 12, marginBottom: 24,
          }}>
            <StatCard
              label="Latest Block"
              value={stats ? `#${stats.blockNumber.toLocaleString()}` : '—'}
              accent
              icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/></svg>}
            />
            <StatCard
              label="TPS"
              value={stats?.tps != null ? stats.tps.toFixed(2) : '—'}
              sub="transactions/sec"
              icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>}
            />
            <StatCard
              label="Gas Price"
              value={stats?.gasPrice != null ? `${stats.gasPrice.toFixed(2)} Gwei` : '—'}
              icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17"/></svg>}
            />
            <StatCard
              label="Block Time"
              value={stats?.avgBlockTime != null ? `${stats.avgBlockTime.toFixed(3)}s` : '—'}
              sub={`avg last ${stats?.sampleSize ?? 10} blocks`}
              icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>}
            />
            <StatCard
              label="Tx in last block"
              value={stats?.txInLatestBlock ?? '—'}
              icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 014-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 01-4 4H3"/></svg>}
            />
            <StatCard
              label="Block Utilization"
              value={stats?.avgGasUtilization != null ? `${stats.avgGasUtilization.toFixed(1)}%` : '—'}
              sub="avg gas used / limit"
              icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>}
            />
          </div>

          {/* Health + Epoch row */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))',
            gap: 12, marginBottom: 24,
          }}>
            {stats ? (
              <HealthBadge state={stats.health.state} reason={stats.health.reason} />
            ) : (
              // No data yet → show neutral "congested" amber (not alarming red)
              // to avoid the misleading "OFFLINE / STOPPED" flash on cold load.
              <HealthBadge state="congested" reason={loading ? 'Connecting to network…' : 'Awaiting data'} />
            )}
            {stats?.epoch ? (
              <EpochCard
                current={stats.epoch.current}
                blockInEpoch={stats.epoch.blockInEpoch}
                blocksPerEpoch={stats.epoch.blocksPerEpoch}
                blocksUntilNext={stats.epoch.blocksUntilNext}
                secondsUntilNext={stats.epoch.secondsUntilNext}
                progressPct={stats.epoch.progressPct}
                inEpochDelayPeriod={stats.epoch.inEpochDelayPeriod}
              />
            ) : (
              <div className="card" style={{ padding: '20px 24px', color: 'var(--text-muted)', fontSize: 13, display: 'flex', alignItems: 'center' }}>
                Epoch data loading…
              </div>
            )}
          </div>

          <p className="data-context" aria-live="polite">
            {stats ? `${stats.stale ? 'Stale snapshot' : 'Latest chain sample'} · ${net.name} · ${stats.sampleSize ?? '—'} blocks · ${stats.dataAsOf ? new Date(stats.dataAsOf).toLocaleTimeString() : 'time unavailable'}` : 'Loading chain measurements…'}
          </p>
          {network === 'testnet' ? (
            <>
              <ChainChart
                mode={chartMode}
                onModeChange={setChartMode}
                range={range}
                onRangeChange={setRange}
                points={historyPoints}
                currentTps={stats?.tps ?? null}
                currentGas={stats?.gasPrice ?? null}
                currentUtil={stats?.avgGasUtilization ?? null}
              />
              <details className="card home-advanced">
                <summary>Execution details &amp; contract activity</summary>
                <p className="data-context">Observed on our Testnet node. Execution peaks describe processing inside individual blocks, rather than sustained chain throughput.</p>
                <ParallelismPanel range={range} />
                <TopContractsTable network={network} />
              </details>
            </>
          ) : (
            <section className="card mainnet-capabilities" aria-labelledby="mainnet-data-heading">
              <h2 id="mainnet-data-heading">Mainnet data coverage</h2>
              <p>Live chain metrics and recent blocks are available. History, execution breakdowns and contract retry metrics are not yet available for Mainnet.</p>
              <details>
                <summary>Data sources &amp; limitations</summary>
                <p>Current chain measurements use Mainnet RPC. Historical charts and execution insights require a separate Mainnet collection pipeline; Testnet measurements are never substituted.</p>
              </details>
            </section>
          )}

          {/* Tables — full-width stacked */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card" style={{ padding: '24px' }}>
              <h2 style={{
                fontFamily: 'Bebas Neue, sans-serif', fontSize: 16, letterSpacing: '0.08em',
                color: 'var(--gold)', marginBottom: 16, paddingBottom: 12,
                borderBottom: '1px solid var(--border)',
              }}>
                Latest Blocks ({blocks.length})
              </h2>
              {loading && blocks.length === 0 ? (
                <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                  Loading…
                </div>
              ) : blocks.length === 0 ? (
                <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                  No blocks yet
                </div>
              ) : (
                <>
                  <BlocksTable
                    blocks={blocks.slice((blocksPage - 1) * PAGE_SIZE, blocksPage * PAGE_SIZE)}
                    network={network}
                  />
                  <Pagination
                    currentPage={blocksPage}
                    totalPages={Math.max(1, Math.ceil(blocks.length / PAGE_SIZE))}
                    onPageChange={setBlocksPage}
                  />
                </>
              )}
            </div>

            <div className="card" style={{ padding: '24px' }}>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 16,
                marginBottom: 16, paddingBottom: 12,
                borderBottom: '1px solid var(--border)',
                flexWrap: 'wrap',
              }}>
                <h2 style={{
                  fontFamily: 'Bebas Neue, sans-serif', fontSize: 16, letterSpacing: '0.08em',
                  color: 'var(--gold)', whiteSpace: 'nowrap',
                }}>
                  Latest Transactions ({txs.length})
                </h2>
                <TxSearch network={network} />
              </div>
              {loading && txs.length === 0 ? (
                <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                  Loading…
                </div>
              ) : txs.length === 0 ? (
                <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                  No transactions in recent blocks
                </div>
              ) : (
                <>
                  <TxTable
                    transactions={txs.slice((txsPage - 1) * PAGE_SIZE, txsPage * PAGE_SIZE)}
                    network={network}
                  />
                  <Pagination
                    currentPage={txsPage}
                    totalPages={Math.max(1, Math.ceil(txs.length / PAGE_SIZE))}
                    onPageChange={setTxsPage}
                  />
                </>
              )}
            </div>
          </div>

          {/* Page-specific status — site-wide credits + contact links live in the global Footer */}
          <div style={{ textAlign: 'center', marginTop: 40, paddingBottom: 0, color: 'var(--text-muted)', fontSize: 11, letterSpacing: '0.06em' }}>
            Monad Network Monitor · Updates every {POLL_INTERVAL / 1000}s
          </div>
        </main>
      </div>
    </>
  );
}

const MODE_META: Record<ChartMode, {
  label: string; title: string; unit: string; dataKey: 'tps' | 'gas' | 'util';
  digits: number; yMaxFloor: number;
}> = {
  tps:  { label: 'TPS',  title: 'TRANSACTIONS PER SECOND', unit: '',      dataKey: 'tps',  digits: 2, yMaxFloor: 5 },
  gas:  { label: 'Gas',  title: 'GAS PRICE',               unit: ' gwei', dataKey: 'gas',  digits: 3, yMaxFloor: 5 },
  util: { label: 'Util', title: 'BLOCK UTILIZATION',       unit: '%',     dataKey: 'util', digits: 1, yMaxFloor: 5 },
};

function ChainChart({
  mode, onModeChange, range, onRangeChange, points, currentTps, currentGas, currentUtil,
}: {
  mode: ChartMode;
  onModeChange: (m: ChartMode) => void;
  range: RangeKey;
  onRangeChange: (r: RangeKey) => void;
  points: HistoryPoint[];
  currentTps: number | null;
  currentGas: number | null;
  currentUtil: number | null;
}) {
  const meta = MODE_META[mode];
  const currentValue =
    mode === 'tps' ? currentTps :
    mode === 'gas' ? currentGas : currentUtil;

  const values = points.map(p => p[meta.dataKey]).filter((v): v is number => v != null);
  const dataMin = values.length ? Math.min(...values) : 0;
  const dataMax = values.length ? Math.max(...values) : meta.yMaxFloor;
  const pad = Math.max((dataMax - dataMin) * 0.15, meta.dataKey === 'util' ? 1 : 0.1);
  const yMin = Math.max(0, parseFloat((dataMin - pad).toFixed(2)));
  const yMax = Math.max(meta.yMaxFloor, parseFloat((dataMax + pad).toFixed(2)));

  const color = '#C9A84C';


  return (
    <section className="card home-chain-chart" aria-label="Chain metrics history" style={{ padding: '20px 24px', marginBottom: 24 }}>
      <div style={{
        display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
        marginBottom: 14, flexWrap: 'wrap', gap: 10,
      }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}>
          <span style={{
            fontFamily: 'Bebas Neue, sans-serif', fontSize: 18, letterSpacing: '0.08em',
            color: 'var(--gold)',
          }}>
            {meta.title}
          </span>
          {currentValue != null && (
            <span style={{
              fontFamily: 'Bebas Neue, sans-serif', fontSize: 24, letterSpacing: '0.06em',
              color, lineHeight: 1,
            }}>
              {currentValue.toFixed(meta.digits)}{meta.unit}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(['tps', 'gas', 'util'] as const).map(m => (
            <button
              key={m}
              aria-pressed={mode === m}
              onClick={() => onModeChange(m)}
              style={{
                padding: '4px 12px', borderRadius: 6, border: '1px solid var(--border)',
                background: mode === m ? 'rgba(201,168,76,0.15)' : 'transparent',
                color: mode === m ? 'var(--gold)' : 'var(--text-muted)',
                fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', cursor: 'pointer',
              }}
            >
              {MODE_META[m].label}
            </button>
          ))}
        </div>
      </div>

      <div style={{
        display: 'flex', justifyContent: 'flex-end', marginBottom: 10,
      }}>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {RANGES.map(r => {
            const active = range === r.key;
            return (
              <button
                key={r.key}
                aria-pressed={active}
                onClick={() => onRangeChange(r.key)}
                style={{
                  padding: '3px 9px',
                  fontFamily: 'DM Mono, monospace', fontSize: 10, letterSpacing: '0.05em',
                  background: active ? 'var(--gold)' : 'transparent',
                  color: active ? '#000' : 'var(--text-muted)',
                  border: `1px solid ${active ? 'var(--gold)' : 'var(--border)'}`,
                  borderRadius: 4, cursor: 'pointer',
                }}
              >
                {r.label}
              </button>
            );
          })}
        </div>
      </div>

      {points.length < 2 ? (
        <div style={{
          height: 185, display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: 'var(--text-muted)', fontSize: 12,
        }}>
          Collecting data…
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={210}>
          <BarChart data={points} margin={{ top: 4, right: 8, left: 4, bottom: 0 }} barCategoryGap={1}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(201,168,76,0.07)" vertical={false} />
            <XAxis
              dataKey="time"
              tick={{ fill: '#8A8870', fontSize: 9 }}
              tickLine={false}
              axisLine={{ stroke: 'rgba(201,168,76,0.1)' }}
              interval="preserveStartEnd"
            />
            <YAxis
              domain={[yMin, yMax]}
              tick={{ fill: '#8A8870', fontSize: 9 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={v => `${v}${meta.unit}`}
              width={56}
            />
            <Tooltip content={<MetricTooltip digits={meta.digits} unit={meta.unit} color={color} />} cursor={{ fill: 'rgba(201,168,76,0.05)' }} />
            <Bar dataKey={meta.dataKey} isAnimationActive={false} shape={(props: unknown) => {
              const { x, y, width, height, payload } = props as {
                x: number; y: number; width: number; height: number;
                payload?: HistoryPoint;
              };
              if (!width || !height || height < 0) return <g />;

              // "Pixelated" bar — stack of visually-distinct squares. Size
              // adapts to bar width so narrow bars (wide ranges, 600+ points)
              // still read as squares, not thin stripes.
              const barW = Math.max(width - 1, 1);
              const squareSize = Math.min(Math.max(barW, 4), 7);
              const gap = 2;
              const step = squareSize + gap;
              const count = Math.max(1, Math.floor(height / step));

              // Threshold coloring — similar to the RETRY chart the user liked.
              // TPS/Gas use gold scale; Util adds red at >75% (congestion signal).
              const v = payload?.[meta.dataKey] ?? 0;
              let fillColor = color;
              if (meta.dataKey === 'util') {
                if (v >= 75)      fillColor = '#E05252';       // congested
                else if (v >= 45) fillColor = '#E8A020';       // busy
                else              fillColor = '#C9A84C';       // normal
              }

              const squares = [];
              for (let i = 0; i < count; i++) {
                squares.push(
                  <rect
                    key={i}
                    x={x + (width - barW) / 2}
                    y={y + height - (i + 1) * step + gap / 2}
                    width={barW}
                    height={squareSize}
                    fill={fillColor}
                    rx={1}
                  />
                );
              }
              return <g>{squares}</g>;
            }} />
          </BarChart>
        </ResponsiveContainer>
      )}
    </section>
  );
}
