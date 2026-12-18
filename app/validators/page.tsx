'use client';
import { useState, useSyncExternalStore, useCallback, useMemo, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import HexBg from '@/components/HexBg';
import SiteHeader from '@/components/SiteHeader';
import Pagination from '@/components/Pagination';
import { NETWORKS } from '@/lib/networks';
import { useNetwork } from '@/lib/useNetwork';
import { computeValidatorScore } from '@/lib/validatorMetrics';
import { useExplorerRecord } from '@/lib/useExplorerRecord';
import { validatorLiveState } from '@/lib/validatorLiveState';

type Health = 'active' | 'slow' | 'missing' | 'unknown';
type ViewMode = 'operator' | 'delegator';
type SortKey = 'score' | 'rank' | 'health' | 'uptime' | 'blocks' | 'share' | 'txs' | 'age' | 'stake' | 'commission' | 'apr' | 'pick';

interface Validator {
  address: string;
  moniker: string | null;
  blocksProduced: number;
  totalTxs: number;
  lastBlockNumber: number;
  lastBlockTs: number;
  sharePct: number;
  ageSeconds: number;
  participationPct: number | null;
  attributionComplete?: boolean;
  health: Health;
  currentStakeMon?: number | null;
  stakeMon?: number;
  consensusStakeMon?: number | null;
  commissionPct?: number;
  consensusCommissionPct?: number | null;
  registered?: boolean;
  aprDelegator?: number | null;
  aprGross?: number | null;
  participationLong?: number | null;
  isActiveSet?: boolean;
}

interface ValidatorsData {
  source?: 'registry-only' | 'ws-ring' | 'rpc-sample';
  registryObservedAt?: number | null;
  activeOperators?: number; consensusSetSize?: number;
  sampleStart?: number | null; sampleEnd?: number | null;
  sampleSize: number;
  totalValidators: number;
  activeValidators?: number;
  producersInWindow?: number;
  registeredCount?: number; registeredIds?: number;
  totalActiveStakeMon?: number | null;
  windowSeconds: number;
  expectedGapSeconds: number;
  updatedAt: number;
  dataAsOf?: number;
  validators: Validator[];
  stale?: boolean;
  ageSeconds?: number;
  building?: boolean;
  message?: string;
}

const HEALTH_ORDER: Record<Health, number> = { active: 0, slow: 1, missing: 2, unknown: 3 };
const HEALTH_STYLE: Record<Health, { bg: string; fg: string; label: string }> = {
  unknown: { bg: 'rgba(138,136,112,0.14)', fg: '#b6bcae', label: 'UNKNOWN' },
  active:  { bg: 'rgba(76,175,110,0.14)', fg: '#4CAF6E', label: 'ACTIVE' },
  slow:    { bg: 'rgba(201,168,76,0.14)', fg: '#C9A84C', label: 'SLOW' },
  missing: { bg: 'rgba(224,82,82,0.14)',  fg: '#ffaaa2', label: 'MISSING' },
};

const POLL_INTERVAL = 30_000;

const COL_KEYS = [
  'select', 'num', 'moniker', 'address', 'stake', 'commission', 'apr', 'pick', 'score',
  'health', 'uptime', 'blocks', 'share', 'txs', 'lastBlock',
] as const;
type ColKey = typeof COL_KEYS[number];

const COLUMN_LABELS: Record<ColKey, string> = {
  select: 'Compare', num: 'Rank', moniker: 'Name', address: 'Address', stake: 'Current stake',
  commission: 'Commission', apr: 'Net APR', pick: 'Pick', score: 'Health score', health: 'Status',
  uptime: 'Observed participation', blocks: 'Leader blocks', share: 'Block share', txs: 'Transactions', lastBlock: 'Last block',
};

// Operator-only columns hidden in delegator view (R-merge audit 2026-05-21).
// pick is the inverse — only shown in delegator view.
const OPERATOR_ONLY_COLS: ReadonlySet<ColKey> = new Set<ColKey>(['score', 'health', 'blocks', 'txs', 'lastBlock']);
const DELEGATOR_ONLY_COLS: ReadonlySet<ColKey> = new Set<ColKey>(['pick']);

// Widths tuned so typical content fits without overflow.
//   apr  — "78.4%" net APR — small
//   pick — "84.4"  delegator-composite — small
const DEFAULT_WIDTHS: Record<ColKey, number> = {
  select: 36,
  num: 48, moniker: 200, address: 150, stake: 155, commission: 105, apr: 135, pick: 80,
  score: 110, health: 148, uptime: 155, blocks: 90, share: 80, txs: 100, lastBlock: 96,
};
// Bumped v1 → v2: widths changed; drop any stored v1 values.
const WIDTHS_STORAGE_KEY = 'monad-stats:validator-col-widths:v3';
const MIN_WIDTHS: Record<ColKey, number> = {
  select: 36, num: 48, moniker: 148, address: 132, stake: 150, commission: 96, apr: 96,
  pick: 70, score: 96, health: 130, uptime: 148, blocks: 84, share: 76, txs: 82, lastBlock: 90,
};

function subscribeSearch(update: () => void) {
  window.addEventListener('popstate', update);
  window.addEventListener('validator-search-change', update);
  return () => {
    window.removeEventListener('popstate', update);
    window.removeEventListener('validator-search-change', update);
  };
}

function getSearch() {
  return new URLSearchParams(window.location.search).get('search') ?? '';
}

function subscribeWidths(update: () => void) {
  window.addEventListener('storage', update);
  return () => window.removeEventListener('storage', update);
}

function savedWidths() {
  try { return localStorage.getItem(WIDTHS_STORAGE_KEY); } catch { return null; }
}

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function shortAge(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

function calcScore(v: Validator, expectedGapSeconds: number): number {
  return computeValidatorScore({
    health: v.health,
    participationPct: v.participationPct,
    ageSeconds: v.ageSeconds,
    personalGapSeconds: expectedGapSeconds,
    registered: v.registered !== false,
  });
}

/**
 * Delegator-facing composite (moved here from former /delegate page when it
 * was merged into /validators as a view mode 2026-05-21).
 *
 *   pick = aprDelegator × healthFactor × decentralizationBonus
 *
 *   healthFactor:
 *     active + participationLong ≥ 90%  → 1.00
 *     slow OR participation 70-90%      → 0.80
 *     missing OR participation < 70%    → 0.30
 *
 *   decentralizationBonus:
 *     stakeShare < 0.5% → 1.10   (reward picking small operator)
 *     < 2%              → 1.00
 *     < 5%              → 0.85
 *     ≥ 5%              → 0.60   (whale, penalised)
 */
function pickScore(v: Validator, totalStake: number): number | null {
  if (v.aprDelegator == null || !v.isActiveSet || v.health === 'unknown' || v.consensusStakeMon == null || totalStake <= 0) return null;
  const part = v.participationLong ?? v.participationPct ?? 100;
  const healthFactor =
    v.health === 'active' && part >= 90 ? 1.0 :
    v.health === 'missing' || part < 70 ? 0.3 :
    0.8;
  const share = v.consensusStakeMon / totalStake * 100;
  const decFactor =
    share < 0.5 ? 1.10 :
    share < 2   ? 1.00 :
    share < 5   ? 0.85 : 0.60;
  return v.aprDelegator * healthFactor * decFactor;
}

function scoreColor(score: number): string {
  if (score >= 75) return '#4CAF6E';
  if (score >= 45) return '#C9A84C';
  return '#ffaaa2';
}

function utc(time?: number | null) {
  return time ? new Date(time).toISOString().slice(0,19).replace('T',' ') + ' UTC' : 'unavailable';
}

function SortIcon({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  return (
    <span aria-hidden="true" style={{ marginLeft: 4, opacity: active ? 1 : 0.3, fontSize: 12 }}>
      {active ? (dir === 'asc' ? '↑' : '↓') : '↕'}
    </span>
  );
}

// useSearchParams() requires a Suspense boundary for static prerender in Next 15.
// Wrap the inner page so the build doesn't bail.
export default function ValidatorsPage() {
  return (
    <Suspense fallback={<main className="site-main" style={{paddingBlock:48}}>
      <h1>Monad validators</h1>
      <p>Explore the validator set on Mainnet or Testnet. Compare active stake, commission and participation in the sampled blocks.</p>
      <a href="/tools/validator-guide">How to check a Monad validator</a>
    </main>}>
      <ValidatorsPageInner />
    </Suspense>
  );
}

function ValidatorsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Derive `view` directly from the URL — URL is the single source of truth.
  // Earlier impl used useState seeded from searchParams once + a URL-sync
  // useEffect; that fought tab-bar navigation (clicking "Validators" tab from
  // /validators?view=delegator bounced back to delegator view because the
  // local useState never re-read the URL). Now: clicking a tab changes URL,
  // searchParams updates, view re-derives, table re-renders. Correct by
  // construction.
  const view: ViewMode = searchParams?.get('view') === 'delegator' ? 'delegator' : 'operator';
  const setView = useCallback((next: ViewMode) => {
    const sp = new URLSearchParams(searchParams?.toString() ?? '');
    if (next === 'delegator') sp.set('view', 'delegator');
    else sp.delete('view');
    const qs = sp.toString();
    router.push(qs ? `/validators?${qs}` : '/validators');
  }, [router, searchParams]);

  const [network, setNetwork] = useNetwork(searchParams.get('network'));
  const { data, error, failures: failCount } = useExplorerRecord<ValidatorsData>(
    `/api/validators?network=${network}`, POLL_INTERVAL);
  const loading = !data && !error;
  const lastUpdate = data && !data.building ? new Date(data.dataAsOf ?? data.updatedAt) : null;
  const urlSearch = searchParams.get('search') ?? '';
  const search = useSyncExternalStore(subscribeSearch, getSearch, () => urlSearch);
  const changeSearch = (value: string) => {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('search', value);
    else url.searchParams.delete('search');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    window.dispatchEvent(new Event('validator-search-change'));
  };
  const [chosenSort, setSortKey] = useState<SortKey | null>(null);
  const sortKey = chosenSort === null || chosenSort === 'pick' || chosenSort === 'score'
    ? (view === 'delegator' ? 'pick' : 'score') : chosenSort;
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const stored = useSyncExternalStore(subscribeWidths, savedWidths, () => null);
  const persistedWidths = useMemo(() => {
    try {
      const saved = stored ? JSON.parse(stored) : {};
      const sizes = { ...DEFAULT_WIDTHS };
      for (const key of COL_KEYS) {
        if (Number.isFinite(saved?.[key])) sizes[key] = Math.max(MIN_WIDTHS[key], Math.min(1200, saved[key]));
      }
      return sizes;
    }
    catch { return DEFAULT_WIDTHS; }
  }, [stored]);
  const [widthDraft, setWidths] = useState<Record<ColKey, number> | null>(null);
  const widths = widthDraft ?? persistedWidths;
  const [resizing, setResizing] = useState<ColKey | null>(null);
  const [hideUnregistered, setHideUnregistered] = useState(false);
  const [selectedForCompare, setSelectedForCompare] = useState<string[]>([]);
  // Delegator-view filters (used only when view === 'delegator')
  const [maxCommission, setMaxCommission] = useState(15);
  const [operatorCommission, setOperatorCommission] = useState(100);
  const commissionLimit = view === 'delegator' ? maxCommission : operatorCommission;
  const [hiddenCols, setHiddenCols] = useState<ColKey[]>([]);
  const [minStake, setMinStake] = useState(0);
  const [hideWhales, setHideWhales] = useState(true);

  const filters = JSON.stringify([search, view, hideUnregistered, commissionLimit, minStake, hideWhales, network]);
  const [pagination, setPagination] = useState({ filters, page: 1 });
  if (pagination.filters !== filters) setPagination({ filters, page: 1 });
  const page = pagination.page;
  const setPage = (next: number) => setPagination({ filters, page: next });

  const toggleCompareSelect = useCallback((addr: string) => {
    setSelectedForCompare(prev => {
      if (prev.includes(addr)) return prev.filter(a => a !== addr);
      if (prev.length >= 5) return prev;
      return [...prev, addr];
    });
  }, []);

  const goToCompare = useCallback(() => {
    if (selectedForCompare.length === 0) {
      router.push(`/validators/compare?network=${network}`);
      return;
    }
    const params = new URLSearchParams({ network });
    for (const a of selectedForCompare) params.append('addr', a);
    router.push(`/validators/compare?${params.toString()}`);
  }, [selectedForCompare, router, network]);
  const PAGE_SIZE = 20;
  const startResize = useCallback((key: ColKey) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = widths[key];
    let current = widths;
    setResizing(key);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      const next = Math.max(MIN_WIDTHS[key], Math.round(startW + (ev.clientX - startX)));
      if (current[key] === next) return;
      current = { ...current, [key]: next };
      setWidths(current);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setResizing(null);
      try {
        localStorage.setItem(WIDTHS_STORAGE_KEY, JSON.stringify(current));
        setWidths(null);
      } catch { /* keep the draft if storage is unavailable */ }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [widths]);

  const resetWidths = useCallback(() => {
    setWidths(DEFAULT_WIDTHS);
    try { localStorage.removeItem(WIDTHS_STORAGE_KEY); } catch { /* ignore */ }
  }, []);

  function handleSort(key: SortKey) {
    setPage(1);
    if (sortKey === key) {
      setSortDir(d => d === 'desc' ? 'asc' : 'desc');
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  }

  const processed = useMemo(() => {
    if (!data?.validators) return [];
    const exp = data.expectedGapSeconds || 1;
    const totalActiveStake = data.totalActiveStakeMon ?? 0;

    const withScores = data.validators.map(v => ({
      ...v,
      score: calcScore(v, exp),
      pick: pickScore(v, totalActiveStake),
    }));

    const q = search.trim().toLowerCase();
    let filtered = q
      ? withScores.filter(v =>
          v.address.toLowerCase().includes(q) ||
          (v.moniker ?? '').toLowerCase().includes(q)
        )
      : withScores;
    if (hideUnregistered) filtered = filtered.filter(v => v.registered !== false);

    // Delegator-view filters — active set only, commission cap, min stake,
    // optional whale exclusion. These are no-ops in operator view.
    if (commissionLimit < 100) filtered = filtered.filter(v => v.commissionPct != null && v.commissionPct <= commissionLimit);
    if (minStake > 0) filtered = filtered.filter(v => (v.currentStakeMon ?? 0) >= minStake);
    if (view === 'delegator') {
      filtered = filtered.filter(v => v.isActiveSet);
      if (hideWhales)          filtered = filtered.filter(v => {
        if (v.consensusStakeMon == null || totalActiveStake <= 0) return false;
        const share = v.consensusStakeMon / totalActiveStake * 100;
        return share < 5;
      });
    }

    return [...filtered].sort((a, b) => {
      let diff = 0;
      switch (sortKey) {
        case 'score':   diff = a.score - b.score; break;
        case 'pick':    diff = (a.pick ?? -1) - (b.pick ?? -1); break;
        case 'rank':    diff = b.blocksProduced - a.blocksProduced; break; // original rank
        case 'health':  diff = HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health]; break;
        case 'uptime':  diff = (a.participationPct ?? -1) - (b.participationPct ?? -1); break;
        case 'blocks':  diff = a.blocksProduced - b.blocksProduced; break;
        case 'share':   diff = a.sharePct - b.sharePct; break;
        case 'txs':        diff = a.totalTxs - b.totalTxs; break;
        case 'age':        diff = b.ageSeconds - a.ageSeconds; break;
        case 'stake':      diff = (a.currentStakeMon ?? 0) - (b.currentStakeMon ?? 0); break;
        case 'commission': diff = (a.commissionPct ?? 0) - (b.commissionPct ?? 0); break;
        case 'apr':        diff = (a.aprDelegator ?? -1) - (b.aprDelegator ?? -1); break;
      }
      if (diff === 0) {
        // Tiebreak: registered wins over unregistered, so known validators
        // bubble up when scores tie.
        const aReg = a.registered !== false ? 1 : 0;
        const bReg = b.registered !== false ? 1 : 0;
        diff = aReg - bReg;
      }
      return sortDir === 'desc' ? -diff : diff;
    });
  }, [data, search, sortKey, sortDir, hideUnregistered, view, commissionLimit, minStake, hideWhales]);

  // Tolerant of single transient failures — same pattern as home page.
  const liveState = validatorLiveState(data, loading, failCount);

  const RIGHT_ALIGN: SortKey[] = ['score', 'uptime', 'blocks', 'share', 'txs', 'stake', 'commission', 'age', 'apr'];
  const thStyle = (key: SortKey): React.CSSProperties => ({
    textAlign: key === 'health' ? 'center' : RIGHT_ALIGN.includes(key) ? 'right' : 'left',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    userSelect: 'none',
    color: sortKey === key ? 'var(--gold)' : 'var(--text-muted)',
    transition: 'color 0.15s',
  });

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


          <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span className="badge-gold">{NETWORKS[network].name}</span>
            <Link href={`/validators/registry?network=${network}`} style={{ color: 'var(--gold)', fontSize: 13 }}>MonadInfra registry →</Link>
            {data && !data.building && (
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Staking precompile · registry read {utc(data.registryObservedAt)} · {data.totalValidators} operator rows (grouped by authorization address).
                {data.sampleSize > 0 && <> Leader sample: {data.sampleSize} blocks, {utc(data.sampleStart)} to {utc(data.sampleEnd)}.</>}
              </span>
            )}
            {data?.stale && data.ageSeconds !== undefined && (
              <span style={{
                fontSize: 12, padding: '3px 9px', borderRadius: 4,
                background: 'rgba(201,168,76,0.1)', color: 'var(--gold-dim)',
                border: '1px solid rgba(201,168,76,0.25)', letterSpacing: '0.05em',
              }}>
                cached {Math.floor(data.ageSeconds / 60)}m {data.ageSeconds % 60}s · refreshing…
              </span>
            )}
            {error && <span className="badge-red">Error — {error.slice(0, 60)}</span>}
          </div>

          <details className="method-note" open><summary>Sources and APR methodology</summary>
            <p>Atlas counts validator IDs in the dated MonadInfra publication. Here the staking contract supplies registered IDs and consensus membership; one operator address can own several IDs. The block sample has its own observation time.</p>
            <p><strong>Gross APR (%)</strong> = (365 days in seconds ÷ 0.3 s) × 18 MON × validator share of consensus stake × participation factor ÷ validator consensus stake in MON × 100. The participation factor is observed leader blocks divided by expected leader blocks, capped at 2. <strong>Net APR</strong> = gross APR × (1 − consensus commission / 100).</p>
            <p>APR annualizes observed leader participation over {data?.sampleSize ?? '—'} blocks ({data?.sampleSize ? data.windowSeconds + ' s' : 'window unavailable'}). Values vary with the observed window. {network === 'testnet' && <strong>Testnet projection only. Mainnet returns cannot be inferred from these values.</strong>}</p>
          </details>
          <div className="card validator-panel" style={{ padding: '24px' }}>
            {/* Header — title row + controls row. Kept as two visual tiers so the
                big Bebas Neue count doesn't share baseline with tiny mono chips. */}
            <div style={{
              marginBottom: 16, paddingBottom: 12,
              borderBottom: '1px solid var(--border)',
              display: 'flex', flexDirection: 'column', gap: 12,
            }}>
              {/* Tier 1: title + three semantic counters + cadence.
                  "Active Validators 303" was misleading — the 303 row count
                  mixes active-set members, registered-but-not-active, and
                  cross-epoch producers (phantoms). Showing them broken out
                  matches what the chain actually exposes. */}
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}>
                <h1 style={{
                  fontFamily: 'var(--font-heading)', fontSize: 22,
                  letterSpacing: '0.08em', color: 'var(--gold)', margin: 0, fontWeight: 400,
                }}>
                  Validators
                </h1>
                <span title="Consensus validator IDs with readable chain data; multiple IDs may share one operator."
                  style={{ fontFamily: 'DM Mono, monospace', fontSize: 12, color: 'var(--text)' }}>
                  consensus IDs <span style={{ color: 'var(--gold)' }}>{(data?.consensusSetSize || null) ?? '—'}</span>
                </span>
                <span title="Producers seen in the current sample window (may include cross-epoch validators)"
                  style={{ fontFamily: 'DM Mono, monospace', fontSize: 12, color: 'var(--text)' }}>
                  produced <span style={{ color: 'var(--gold)' }}>{data?.producersInWindow ?? '—'}</span>
                </span>
                <span title="Validators with on-chain registry metadata (moniker, website, etc.)"
                  style={{ fontFamily: 'DM Mono, monospace', fontSize: 12, color: 'var(--text)' }}>
                  registered IDs <span style={{ color: 'var(--gold)' }}>{data?.registeredIds ?? '—'}</span> · registered operators {data?.registeredCount ?? '—'}
                </span>
                <span title="All rows shown in the table (active + registered + cross-epoch producers)"
                  style={{ fontFamily: 'DM Mono, monospace', fontSize: 12, color: 'var(--text-muted)' }}>
                  filtered rows <span style={{ color: 'var(--text)' }}>{processed.length}{search ? ` / ${data?.validators.length ?? 0}` : ''}</span>
                </span>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  · updates every {POLL_INTERVAL / 1000}s
                </span>
              </div>

              {/* Tier 2: controls — toggles on left, search on right */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8,
                justifyContent: 'space-between', flexWrap: 'wrap',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {/* View-mode toggle. Operator (default) = full operator-centric
                      columns. Delegator = APR-ranked picker (was /delegate page
                      until 2026-05-21 audit, then merged here as a view mode). */}
                  <div className="validator-view-toggle" role="tablist" aria-label="View mode" style={{
                    display: 'inline-flex', height: 28, borderRadius: 6,
                    border: '1px solid var(--gold-dim)', overflow: 'hidden',
                  }}>
                    {(['operator', 'delegator'] as const).map(mode => (
                      <button
                        key={mode}
                        role="tab"
                        aria-selected={view === mode}
                        onClick={() => setView(mode)}
                        style={{
                          height: 28, padding: '0 14px',
                          fontSize: 12, letterSpacing: '0.08em',
                          background: view === mode ? 'var(--gold-dim)' : 'transparent',
                          color: view === mode ? 'var(--black)' : 'var(--gold-dim)',
                          border: 'none', cursor: 'pointer',
                          fontFamily: 'DM Mono, monospace',
                          textTransform: 'uppercase',
                        }}>
                        {mode === 'operator' ? 'OPERATOR' : 'DELEGATOR'}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => setHideUnregistered(!hideUnregistered)}
                    title="Hide block producers whose miner address isn't in the staking precompile (separate signing key → stake info unavailable)"
                    style={{
                      height: 28, padding: '0 12px',
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                      fontSize: 12, letterSpacing: '0.08em',
                      background: hideUnregistered ? 'rgba(201,168,76,0.15)' : 'transparent',
                      color: hideUnregistered ? 'var(--gold)' : 'var(--text-muted)',
                      border: `1px solid ${hideUnregistered ? 'var(--gold)' : 'var(--border)'}`,
                      borderRadius: 6, cursor: 'pointer',
                      fontFamily: 'DM Mono, monospace', userSelect: 'none',
                      transition: 'all 0.15s',
                    }}
                  >
                    <span style={{
                      display: 'inline-block', width: 10, height: 10, borderRadius: 2,
                      border: `1px solid ${hideUnregistered ? 'var(--gold)' : 'var(--text-muted)'}`,
                      background: hideUnregistered ? 'var(--gold)' : 'transparent',
                      position: 'relative',
                    }}>
                      {hideUnregistered && (
                        <span style={{
                          position: 'absolute', top: -2, left: 1, fontSize: 12,
                          lineHeight: 1, color: '#080808', fontWeight: 700,
                        }}>✓</span>
                      )}
                    </span>
                    REGISTERED ONLY
                  </button>
                  <button
                    className="validator-reset-columns"
                    onClick={resetWidths}
                    title="Reset column widths"
                    style={{
                      height: 28, padding: '0 10px',
                      fontSize: 12, letterSpacing: '0.08em',
                      background: 'transparent', color: 'var(--text-muted)',
                      border: '1px solid var(--border)', borderRadius: 6,
                      cursor: 'pointer', fontFamily: 'DM Mono, monospace',
                      transition: 'color 0.15s',
                    }}
                    onMouseEnter={e => (e.currentTarget.style.color = 'var(--text)')}
                    onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-muted)')}
                  >
                    ↔ RESET COLUMNS
                  </button>
                  <button
                    onClick={goToCompare}
                    disabled={selectedForCompare.length === 1}
                    title={
                      selectedForCompare.length === 0
                        ? 'Tick checkboxes on rows, or click to open empty compare view'
                        : selectedForCompare.length === 1
                        ? 'Pick at least one more validator (up to 5)'
                        : `Compare ${selectedForCompare.length} selected validators side-by-side`
                    }
                    style={{
                      height: 28, padding: '0 14px',
                      fontSize: 12, letterSpacing: '0.08em', fontWeight: 600,
                      background: selectedForCompare.length >= 2 ? 'rgba(201,168,76,0.28)' : 'rgba(201,168,76,0.12)',
                      color: selectedForCompare.length === 1 ? 'var(--text-muted)' : 'var(--gold)',
                      border: `1px solid ${selectedForCompare.length === 1 ? 'var(--border)' : 'var(--gold)'}`,
                      borderRadius: 6,
                      cursor: selectedForCompare.length === 1 ? 'not-allowed' : 'pointer',
                      fontFamily: 'DM Mono, monospace',
                      transition: 'background 0.15s',
                    }}
                    onMouseEnter={e => {
                      if (selectedForCompare.length !== 1)
                        e.currentTarget.style.background = 'rgba(201,168,76,0.36)';
                    }}
                    onMouseLeave={e => {
                      e.currentTarget.style.background =
                        selectedForCompare.length >= 2 ? 'rgba(201,168,76,0.28)' : 'rgba(201,168,76,0.12)';
                    }}
                  >
                    {selectedForCompare.length === 0
                      ? '⇄ COMPARE VALIDATORS'
                      : `⇄ COMPARE ${selectedForCompare.length} SELECTED`}
                  </button>
                  {selectedForCompare.length > 0 && (
                    <button
                      onClick={() => setSelectedForCompare([])}
                      title="Clear comparison selection"
                      style={{
                        height: 28, padding: '0 10px',
                        fontSize: 12, letterSpacing: '0.08em',
                        background: 'transparent', color: 'var(--text-muted)',
                        border: '1px solid var(--border)', borderRadius: 6,
                        cursor: 'pointer', fontFamily: 'DM Mono, monospace',
                      }}
                    >× CLEAR</button>
                  )}
                </div>
                <input
                  type="text"
                  aria-label="Search validators by moniker or address"
                  placeholder="Search moniker or address…"
                  value={search}
                  onChange={e => changeSearch(e.target.value)}
                  style={{
                    height: 28, boxSizing: 'border-box',
                    background: 'var(--surface2)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '0 12px',
                    fontSize: 12,
                    color: 'var(--text)',
                    outline: 'none',
                    minWidth: 220,
                    fontFamily: 'DM Mono, monospace',
                    transition: 'border-color 0.15s',
                  }}
                  onFocus={e => (e.target.style.borderColor = 'var(--gold)')}
                  onBlur={e => (e.target.style.borderColor = 'var(--border)')}
                />
              </div>

                <div style={{
                  display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap',
                  paddingTop: 12, borderTop: '1px solid var(--border)',
                  fontSize: 12,
                }}>
                  <span style={{ color: 'var(--gold)', letterSpacing: '0.06em', fontSize: 12 }}>
                    {view === 'delegator' ? 'Delegator filters' : 'Operator filters'}
                  </span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: 'var(--text-muted)' }}>Max commission</span>
                    <select value={commissionLimit} onChange={e => (view === 'delegator' ? setMaxCommission : setOperatorCommission)(Number(e.target.value))}
                      style={{ background: 'transparent', color: 'var(--gold)', border: '1px solid var(--gold-dim)', padding: '3px 8px', borderRadius: 3, fontSize: 12 }}>
                      <option value={5}>5%</option>
                      <option value={10}>10%</option>
                      <option value={15}>15% (VDP cap)</option>
                      <option value={100}>any</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: 'var(--text-muted)' }}>Min stake</span>
                    <select value={minStake} onChange={e => setMinStake(Number(e.target.value))}
                      style={{ background: 'transparent', color: 'var(--gold)', border: '1px solid var(--gold-dim)', padding: '3px 8px', borderRadius: 3, fontSize: 12 }}>
                      <option value={0}>any</option>
                      <option value={1_000_000}>1M MON</option>
                      <option value={10_000_000}>10M MON (Tier-4)</option>
                      <option value={25_000_000}>25M MON</option>
                    </select>
                  </label>
                  {view === 'delegator' && <><label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={hideWhales} onChange={e => setHideWhales(e.target.checked)} />
                    <span style={{ color: 'var(--text-muted)' }}>Hide whales (≥5% stake)</span>
                  </label>
                  <span style={{ marginLeft: 'auto', color: 'var(--text-muted)', fontSize: 12 }}>
                    Ranked by <strong style={{ color: 'var(--gold)' }}>PICK</strong> = net APR × health × decentralization-bonus
                  </span></>}
                </div>
            </div>

            {(loading && !data) || data?.building ? (
              <div style={{ padding: '60px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                {data?.message ?? 'Collecting validator data…'}
                <div style={{ marginTop: 10, fontSize: 12, color: 'rgba(138,136,112,0.6)' }}>
                  Auto-refresh every {POLL_INTERVAL / 1000}s until ready
                </div>
              </div>
            ) : !data || processed.length === 0 ? (
              <div style={{ padding: '60px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                {search ? `No validators match "${search}"` : 'No validator data available'}
              </div>
            ) : (() => {
              const availableCols: readonly ColKey[] = COL_KEYS.filter(k => {
                if (view === 'delegator' && OPERATOR_ONLY_COLS.has(k)) return false;
                if (view === 'operator'  && DELEGATOR_ONLY_COLS.has(k)) return false;
                return true;
              });
              const visibleCols = availableCols.filter(k => !hiddenCols.includes(k));
              const tableWidth = visibleCols.reduce((a, k) => a + widths[k], 0);
              return (
              <div className="validator-results">
                <div className="validator-mobile-list">
                  <div style={{ display: 'flex', alignItems: 'end', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
                    <label style={{ display: 'grid', gap: 6, flex: 1, minWidth: 150, color: 'var(--text-muted)', fontSize: 12 }}>
                      Sort validators by
                      <select
                        aria-label="Sort validators by"
                        value={sortKey}
                        onChange={event => handleSort(event.target.value as SortKey)}
                        style={{ width: '100%', minHeight: 44, background: 'var(--surface2)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 10px' }}
                      >
                        <option value="stake">Current stake</option>
                        <option value="commission">Commission</option>
                        <option value="apr">Projected APR</option>
                        <option value="uptime">Observed participation</option>
                        <option value="share">Block share</option>
                        {view === 'operator' ? <>
                          <option value="score">Health score</option>
                          <option value="health">Status</option>
                          <option value="blocks">Blocks produced</option>
                          <option value="txs">Transactions</option>
                          <option value="age">Last block</option>
                        </> : <option value="pick">Delegator pick</option>}
                      </select>
                    </label>
                    <button
                      type="button"
                      aria-label={`Change sort direction, currently ${sortDir === 'desc' ? 'descending' : 'ascending'}`}
                      onClick={() => { setSortDir(direction => direction === 'desc' ? 'asc' : 'desc'); setPage(1); }}
                      style={{ minHeight: 44, border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', color: 'var(--gold)', background: 'var(--surface2)', fontSize: 12 }}
                    >
                      {sortDir === 'desc' ? '↓ Desc' : '↑ Asc'}
                    </button>
                  </div>
                  {processed.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((v, index) => {
                    const name = v.moniker || (v.registered === false ? 'Unregistered validator' : shortAddr(v.address));
                    const selected = selectedForCompare.includes(v.address);
                    const selectionFull = selectedForCompare.length >= 5 && !selected;
                    const hs = v.registered && v.isActiveSet === false
                      ? { fg: '#C9A84C', bg: 'rgba(201,168,76,0.1)', label: 'REGISTERED · INACTIVE' }
                      : HEALTH_STYLE[v.health];
                    const productionKnown = v.attributionComplete !== false;
                    return (
                      <article key={v.address} aria-labelledby={`mobile-validator-${v.address}`} style={{ border: `1px solid ${selected ? 'var(--gold)' : 'var(--border)'}`, borderRadius: 10, padding: 14, background: 'var(--surface2)', minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'start', gap: 10, justifyContent: 'space-between' }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ color: 'var(--text-muted)', fontSize: 12, marginBottom: 4 }}>#{(page - 1) * PAGE_SIZE + index + 1}</div>
                            <h2 id={`mobile-validator-${v.address}`} style={{ margin: 0, fontSize: 15, fontWeight: 500, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
                              <Link href={`/validators/${v.address}?network=${network}`} style={{ color: 'var(--gold)', textDecoration: 'none' }}>{name}</Link>
                            </h2>
                            <div style={{ color: 'var(--text-muted)', fontSize: 12, fontFamily: 'DM Mono, monospace', marginTop: 3 }}>{shortAddr(v.address)}</div>
                          </div>
                          <label title={selectionFull ? 'Select up to five validators. Clear another selection first.' : `Compare ${name}`} style={{ minWidth: 44, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, border: '1px solid var(--border)', borderRadius: 6 }}>
                            <input type="checkbox" checked={selected} disabled={selectionFull} aria-label={`Compare ${name}`} onChange={() => toggleCompareSelect(v.address)} style={{ width: 20, height: 20, accentColor: 'var(--gold)' }} />
                          </label>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 12, fontSize: 12, color: hs.fg, overflowWrap: 'anywhere' }}>
                          <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: hs.fg, flexShrink: 0 }} />
                          {hs.label}
                        </div>
                        <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '14px 12px', margin: '16px 0 12px' }}>
                          <MobileValidatorMetric label="Current stake · MON" value={v.currentStakeMon != null ? v.currentStakeMon.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'} />
                          <MobileValidatorMetric label="Observed participation" value={v.participationPct == null ? '—' : `${v.participationPct.toFixed(1)}%`} />
                          <MobileValidatorMetric label="Projected net APR" value={v.aprDelegator == null ? '—' : `${v.aprDelegator.toFixed(1)}%`} />
                          <MobileValidatorMetric label="Commission" value={v.commissionPct == null ? '—' : `${v.commissionPct.toLocaleString('en-US', {maximumFractionDigits: 2})}%`} />
                        </dl>
                        <details style={{ borderTop: '1px solid var(--border)', paddingTop: 4 }}>
                          <summary style={{ minHeight: 40, display: 'list-item', padding: '10px 0', fontSize: 12, color: 'var(--text-muted)', cursor: 'pointer' }}>More metrics</summary>
                          <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, margin: '4px 0 14px' }}>
                            <MobileValidatorMetric label={view === 'operator' ? 'Health score' : 'Delegator pick'} value={view === 'operator' ? (v.health === 'unknown' ? '—' : String(v.score)) : (v.pick == null ? '—' : v.pick.toFixed(1))} />
                            <MobileValidatorMetric label="Block share" value={productionKnown ? `${v.sharePct.toFixed(1)}%` : '—'} />
                            <MobileValidatorMetric label="Blocks produced" value={productionKnown ? v.blocksProduced.toLocaleString('en-US') : '—'} />
                            <MobileValidatorMetric label="Last block" value={productionKnown && v.lastBlockTs > 0 ? `${shortAge(v.ageSeconds)} ago` : '—'} />
                          </dl>
                        </details>
                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', borderTop: '1px solid var(--border)' }}>
                          <Link href={`/validators/${v.address}?network=${network}`} style={{ color: 'var(--gold)', fontSize: 12, padding: '12px 0', textDecoration: 'none', minHeight: 44 }}>Validator details →</Link>
                          <Link href={`/validators/${v.address}/audit?network=${network}`} style={{ color: 'var(--text-muted)', fontSize: 12, padding: '12px 0', textDecoration: 'none', minHeight: 44 }}>Audit trail →</Link>
                        </div>
                      </article>
                    );
                  })}
                </div>
                <details className="validator-column-picker method-note"><summary>Table columns</summary><div>
                  {availableCols.filter(k => k !== 'moniker').map(k => <label key={k}><input type="checkbox" checked={!hiddenCols.includes(k)} onChange={() => setHiddenCols(prev => prev.includes(k) ? prev.filter(v => v !== k) : [...prev, k])} /> {COLUMN_LABELS[k]}</label>)}
                </div></details>
                <div className="validator-desktop-table" style={{ overflowX: 'auto' }}>
                <table
                  className="resizable-table"
                  style={{ width: tableWidth }}
                >
                  <colgroup>
                    {visibleCols.map(k => <col key={k} style={{ width: widths[k] }} />)}
                  </colgroup>
                  <thead>
                    <tr>
                      <th data-column="select" hidden={hiddenCols.includes('select')}
                        title="Tick rows to compare side-by-side (max 5)"
                        style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}
                      >
                        ⇄
                      </th>
                      <th data-column="num" hidden={hiddenCols.includes('num')} style={{ textAlign: 'left', color: 'var(--text-muted)' }}>
                        #
                        <ResizeHandle colKey="num" onMouseDown={startResize('num')} active={resizing === 'num'} />
                      </th>
                      <th data-column="moniker" hidden={hiddenCols.includes('moniker')} style={{ textAlign: 'left', color: 'var(--text-muted)' }}>
                        Moniker
                        <ResizeHandle colKey="moniker" onMouseDown={startResize('moniker')} active={resizing === 'moniker'} />
                      </th>
                      <th data-column="address" hidden={hiddenCols.includes('address')} style={{ textAlign: 'left', color: 'var(--text-muted)' }}>
                        Address
                        <ResizeHandle colKey="address" onMouseDown={startResize('address')} active={resizing === 'address'} />
                      </th>
                      <th data-column="stake" hidden={hiddenCols.includes('stake')} style={thStyle('stake')} scope="col" aria-sort={sortKey === 'stake' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                        <button type="button" className="table-sort" onClick={() => handleSort('stake')}>Current stake (MON) <SortIcon active={sortKey === 'stake'} dir={sortDir} /></button>
                        <ResizeHandle colKey="stake" onMouseDown={startResize('stake')} active={resizing === 'stake'} />
                      </th>
                      <th data-column="commission" hidden={hiddenCols.includes('commission')} style={thStyle('commission')} scope="col" aria-sort={sortKey === 'commission' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                        <button type="button" className="table-sort" onClick={() => handleSort('commission')}>Comm. <SortIcon active={sortKey === 'commission'} dir={sortDir} /></button>
                        <ResizeHandle colKey="commission" onMouseDown={startResize('commission')} active={resizing === 'commission'} />
                      </th>
                      <th data-column="apr" hidden={hiddenCols.includes('apr')} style={thStyle('apr')} scope="col" aria-sort={sortKey === 'apr' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                          title="Projected delegator APR: observed participation, assumed 18 MON reward and 0.3s block time, net of commission. Short samples vary; this is not guaranteed yield.">
                        <button type="button" className="table-sort" onClick={() => handleSort('apr')}>Net APR <SortIcon active={sortKey === 'apr'} dir={sortDir} /></button>
                        <ResizeHandle colKey="apr" onMouseDown={startResize('apr')} active={resizing === 'apr'} />
                      </th>
                      {view === 'delegator' && (
                        <th data-column="pick" hidden={hiddenCols.includes('pick')} style={thStyle('pick')} scope="col" aria-sort={sortKey === 'pick' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                            title="Delegator-facing pick score: net APR × health-factor × decentralization-bonus. Small operators (<0.5% share) get +10%, whales (≥5%) lose 40%. Highest = best pick for a delegator who wants yield + decentralization.">
                          <button type="button" className="table-sort" onClick={() => handleSort('pick')}>Pick <SortIcon active={sortKey === 'pick'} dir={sortDir} /></button>
                          <ResizeHandle colKey="pick" onMouseDown={startResize('pick')} active={resizing === 'pick'} />
                        </th>
                      )}
                      {view === 'operator' && (
                        <th data-column="score" hidden={hiddenCols.includes('score')} style={thStyle('score')} scope="col" aria-sort={sortKey === 'score' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                            title="3-axis health score (health × participation × recency, weighted). For the comprehensive 6-axis Composite Score, open the validator detail page.">
                          <button type="button" className="table-sort" onClick={() => handleSort('score')}>Health Score <SortIcon active={sortKey === 'score'} dir={sortDir} /></button>
                          <ResizeHandle colKey="score" onMouseDown={startResize('score')} active={resizing === 'score'} />
                        </th>
                      )}
                      {view === 'operator' && (
                        <th data-column="health" hidden={hiddenCols.includes('health')} style={thStyle('health')} scope="col" aria-sort={sortKey === 'health' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                            title="Status badge: active (producing) / slow (>2× expected gap) / missing (>5× expected gap or zero blocks).">
                          <button type="button" className="table-sort" onClick={() => handleSort('health')}>Status <SortIcon active={sortKey === 'health'} dir={sortDir} /></button>
                          <ResizeHandle colKey="health" onMouseDown={startResize('health')} active={resizing === 'health'} />
                        </th>
                      )}
                      <th data-column="uptime" hidden={hiddenCols.includes('uptime')} style={thStyle('uptime')} scope="col" aria-sort={sortKey === 'uptime' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                        <button type="button" className="table-sort" onClick={() => handleSort('uptime')}>Observed participation <SortIcon active={sortKey === 'uptime'} dir={sortDir} /></button>
                        <ResizeHandle colKey="uptime" onMouseDown={startResize('uptime')} active={resizing === 'uptime'} />
                      </th>
                      {view === 'operator' && (
                        <th data-column="blocks" hidden={hiddenCols.includes('blocks')} style={thStyle('blocks')} scope="col" aria-sort={sortKey === 'blocks' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                          <button type="button" className="table-sort" onClick={() => handleSort('blocks')}>Blocks <SortIcon active={sortKey === 'blocks'} dir={sortDir} /></button>
                          <ResizeHandle colKey="blocks" onMouseDown={startResize('blocks')} active={resizing === 'blocks'} />
                        </th>
                      )}
                      <th data-column="share" hidden={hiddenCols.includes('share')} style={thStyle('share')} scope="col" aria-sort={sortKey === 'share' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                        <button type="button" className="table-sort" onClick={() => handleSort('share')}>Share <SortIcon active={sortKey === 'share'} dir={sortDir} /></button>
                        <ResizeHandle colKey="share" onMouseDown={startResize('share')} active={resizing === 'share'} />
                      </th>
                      {view === 'operator' && (
                        <th data-column="txs" hidden={hiddenCols.includes('txs')} style={thStyle('txs')} scope="col" aria-sort={sortKey === 'txs' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                          <button type="button" className="table-sort" onClick={() => handleSort('txs')}>Txs <SortIcon active={sortKey === 'txs'} dir={sortDir} /></button>
                          <ResizeHandle colKey="txs" onMouseDown={startResize('txs')} active={resizing === 'txs'} />
                        </th>
                      )}
                      {view === 'operator' && (
                        <th data-column="lastBlock" hidden={hiddenCols.includes('lastBlock')} style={thStyle('age')} scope="col" aria-sort={sortKey === 'age' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                          <button type="button" className="table-sort" onClick={() => handleSort('age')}>Last Block <SortIcon active={sortKey === 'age'} dir={sortDir} /></button>
                          <ResizeHandle colKey="lastBlock" onMouseDown={startResize('lastBlock')} active={resizing === 'lastBlock'} />
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {processed.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((v, idx) => {
                      const i = (page - 1) * PAGE_SIZE + idx;   // absolute rank across pages
                      const hs = v.registered && v.isActiveSet === false ? { fg: '#C9A84C', bg: 'rgba(201,168,76,0.1)', label: 'REGISTERED · INACTIVE' } : HEALTH_STYLE[v.health];
                      const uptimeDisplay = v.participationPct ?? 0;
                      const uptimeColor =
                        uptimeDisplay < 50 ? '#ffaaa2' :
                        uptimeDisplay < 80 ? '#C9A84C' : '#4CAF6E';
                      const sc = v.score;
                      const scColor = scoreColor(sc);
                      const isSelected = selectedForCompare.includes(v.address);
                      const selectionFull = selectedForCompare.length >= 5 && !isSelected;
                      return (
                        <tr key={v.address}
                          onClick={() => router.push(`/validators/${v.address}?network=${network}`)}
                          style={{
                            cursor: 'pointer',
                            background: isSelected ? 'rgba(201,168,76,0.12)' : '',
                          }}
                          onMouseEnter={e => (e.currentTarget.style.background = isSelected ? 'rgba(201,168,76,0.18)' : 'rgba(201,168,76,0.06)')}
                          onMouseLeave={e => (e.currentTarget.style.background = isSelected ? 'rgba(201,168,76,0.12)' : '')}
                        >
                          <td data-column="select" hidden={hiddenCols.includes('select')}
                            style={{ textAlign: 'center', whiteSpace: 'nowrap' }}
                            onClick={e => { e.stopPropagation(); }}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              aria-label={`Compare ${v.moniker || shortAddr(v.address)}`}
                              disabled={selectionFull}
                              onChange={() => toggleCompareSelect(v.address)}
                              onClick={e => e.stopPropagation()}
                              title={selectionFull ? 'Comparison full (5 max). Untick another to add this one.' : 'Add to comparison'}
                              style={{ accentColor: '#C9A84C', cursor: selectionFull ? 'not-allowed' : 'pointer' }}
                            />
                          </td>
                          <td data-column="num" hidden={hiddenCols.includes('num')} style={{ color: 'var(--text-muted)', fontFamily: 'DM Mono, monospace', fontSize: 13, whiteSpace: 'nowrap' }}>
                            {i + 1}
                          </td>
                          <td data-column="moniker" hidden={hiddenCols.includes('moniker')} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {v.moniker ? (
                              <span
                                title={v.moniker}
                                style={{ color: 'var(--gold)', fontWeight: 500 }}
                              >
                                {v.moniker}
                              </span>
                            ) : v.registered === false ? (
                              <span
                                title="Block producer not matched to on-chain staking registry. Likely uses a separate signing key from its authAddress. Stake info is unavailable — treat score with caution."
                                style={{
                                  display: 'inline-flex', alignItems: 'center', gap: 6,
                                  color: '#E8A020', fontSize: 13, fontStyle: 'italic',
                                }}
                              >
                                <span style={{ fontSize: 13 }}>⚠</span>
                                unregistered signer
                              </span>
                            ) : (
                              <span style={{ color: 'var(--text-muted)', fontStyle: 'italic', fontSize: 13 }}>
                                unknown
                              </span>
                            )}
                          </td>
                          <td data-column="address" hidden={hiddenCols.includes('address')} style={{ whiteSpace: 'nowrap' }}>
                            <Link
                              href={`/validators/${v.address}?network=${network}`}
                              onClick={e => e.stopPropagation()}
                              style={{ color: 'var(--text)', fontFamily: 'DM Mono, monospace', fontSize: 13, textDecoration: 'none' }}
                            >
                              {shortAddr(v.address)}
                            </Link>
                            {' '}
                            <Link
                              href={`/validators/${v.address}/audit?network=${network}`}
                              onClick={e => e.stopPropagation()}
                              style={{ color: 'var(--gold-dim)', fontSize: 13, textDecoration: 'none', marginLeft: 6, opacity: 0.7 }}
                              title="On-chain reward receipts"
                            >
                              ↳ audit
                            </Link>
                          </td>
                          {/* Stake */}
                          <td data-column="stake" hidden={hiddenCols.includes('stake')} style={{ textAlign: 'right', fontFamily: 'DM Mono, monospace', fontSize: 13, whiteSpace: 'nowrap' }}>
                            {v.currentStakeMon != null
                              ? <span title={`Epoch snapshot: ${v.stakeMon?.toLocaleString('en-US')} MON`} style={{ color: 'var(--gold)' }}>{v.currentStakeMon.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span>
                              : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                          </td>
                          {/* Commission */}
                          <td data-column="commission" hidden={hiddenCols.includes('commission')} style={{ textAlign: 'right', fontFamily: 'DM Mono, monospace', fontSize: 13, whiteSpace: 'nowrap' }}>
                            {v.commissionPct != null
                              ? <span style={{ color: v.commissionPct > 10 ? '#E8A020' : 'var(--text)' }}>{v.commissionPct.toLocaleString('en-US', {maximumFractionDigits: 2})}%</span>
                              : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                          </td>
                          {/* Projected APR (delegator, net of commission) */}
                          <td data-column="apr" hidden={hiddenCols.includes('apr')} style={{ textAlign: 'right', fontFamily: 'DM Mono, monospace', fontSize: 13, whiteSpace: 'nowrap' }}
                              title={v.aprGross != null ? `Projected gross ${v.aprGross.toFixed(1)}% · 18 MON/block · assumed 0.3s · Consensus commission ${v.consensusCommissionPct?.toFixed(2) ?? "—"}%` : undefined}>
                            {v.aprDelegator != null
                              ? <span style={{ color: 'var(--gold)' }}>{v.aprDelegator.toFixed(1)}%</span>
                              : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                          </td>
                          {/* Pick (delegator-only) */}
                          {view === 'delegator' && (
                            <td data-column="pick" hidden={hiddenCols.includes('pick')} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              {v.pick != null && v.pick > 0
                                ? <span style={{ fontFamily: 'var(--font-heading)', fontSize: 16, color: 'var(--gold)', letterSpacing: '0.04em' }}>{v.pick.toFixed(1)}</span>
                                : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                            </td>
                          )}
                          {/* Health Score (operator-only) */}
                          {view === 'operator' && (
                            <td data-column="score" hidden={hiddenCols.includes('score')} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <span
                                title={`Health ${v.health} · Participation ${v.participationPct == null ? 'unavailable' : `${v.participationPct.toFixed(1)}%`}`}
                                style={{
                                  fontFamily: 'var(--font-heading)', fontSize: 16,
                                  color: scColor, letterSpacing: '0.04em',
                                }}
                              >
                                {v.health === 'unknown' ? '—' : sc}
                              </span>
                            </td>
                          )}
                          {/* Status (operator-only) */}
                          {view === 'operator' && (
                            <td data-column="health" hidden={hiddenCols.includes('health')} style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              <span
                                title={`Last block ${v.ageSeconds}s ago`}
                                style={{
                                  display: 'inline-flex', alignItems: 'center', gap: 6,
                                  padding: '3px 10px', borderRadius: 12,
                                  background: hs.bg, color: hs.fg,
                                  fontSize: 13, letterSpacing: '0.08em', fontWeight: 500,
                                  border: `1px solid ${hs.fg}33`,
                                }}
                              >
                                <span style={{ width: 6, height: 6, borderRadius: '50%', background: hs.fg }} />
                                {hs.label}
                              </span>
                            </td>
                          )}
                          {/* Uptime */}
                          <td data-column="uptime" hidden={hiddenCols.includes('uptime')} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <span
                              title={v.participationPct != null && v.participationPct > 100 ? `raw ${v.participationPct.toFixed(0)}% (high stake)` : undefined}
                              style={{ fontSize: 13, color: uptimeColor, fontFamily: 'DM Mono, monospace' }}
                            >
                              {v.participationPct == null ? '—' : `${uptimeDisplay.toFixed(1)}%`}
                            </span>
                          </td>
                          {/* Blocks (operator-only) */}
                          {view === 'operator' && (
                            <td data-column="blocks" hidden={hiddenCols.includes('blocks')} style={{ textAlign: 'right', fontFamily: 'DM Mono, monospace', fontSize: 13, whiteSpace: 'nowrap' }}>
                              {v.attributionComplete === false ? '—' : v.blocksProduced.toLocaleString('en-US')}
                            </td>
                          )}
                          {/* Share */}
                          <td data-column="share" hidden={hiddenCols.includes('share')} style={{ textAlign: 'right', fontFamily: 'DM Mono, monospace', fontSize: 13, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                            {v.attributionComplete === false ? '—' : `${v.sharePct.toFixed(1)}%`}
                          </td>
                          {/* Txs (operator-only) */}
                          {view === 'operator' && (
                            <td data-column="txs" hidden={hiddenCols.includes('txs')} style={{ textAlign: 'right', fontFamily: 'DM Mono, monospace', fontSize: 13, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                              {v.attributionComplete === false ? '—' : v.totalTxs.toLocaleString('en-US')}
                            </td>
                          )}
                          {/* Last Block (operator-only) */}
                          {view === 'operator' && (
                            <td data-column="lastBlock" hidden={hiddenCols.includes('lastBlock')} style={{ whiteSpace: 'nowrap', textAlign: 'right', fontFamily: 'DM Mono, monospace', fontSize: 13, color: 'var(--text-muted)' }}>
                              {v.lastBlockTs
                                ? <span title={new Date(v.lastBlockTs * 1000).toLocaleString()}>{shortAge(v.ageSeconds)}</span>
                                : '—'}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                {processed.length > PAGE_SIZE && (
                  <div style={{ marginTop: 8 }}>
                    <Pagination
                      currentPage={page}
                      totalPages={Math.max(1, Math.ceil(processed.length / PAGE_SIZE))}
                      onPageChange={setPage}
                    />
                    <div style={{
                      textAlign: 'center', marginTop: 6, fontSize: 12,
                      color: 'var(--text-muted)', fontFamily: 'DM Mono, monospace',
                    }}>
                      showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, processed.length)} of {processed.length}
                    </div>
                  </div>
                )}
              </div>
              );
            })()}

            <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--border)', fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.7 }}>
              <div style={{ marginBottom: 6 }}>
                <b style={{ color: 'var(--text)' }}>Score</b> — 0–100 rating:
                Health (40%) + Participation (40%) + Recency (20%).{' '}
                <span style={{ color: '#4CAF6E' }}>≥75</span> excellent,{' '}
                <span style={{ color: '#C9A84C' }}>45–74</span> normal,{' '}
                <span style={{ color: '#ffaaa2' }}>&lt;45</span> problem.
              </div>
              <div style={{ marginBottom: 6 }}>
                <b style={{ color: 'var(--text)' }}>Health</b> — time since last block.{' '}
                <span style={{ color: '#4CAF6E' }}>ACTIVE</span> = recently led,{' '}
                <span style={{ color: '#C9A84C' }}>SLOW</span> = 2–5× delay vs average,{' '}
                <span style={{ color: '#ffaaa2' }}>MISSING</span> = not seen for &gt;5× expected.
                {data && <> Average interval: ~{data.expectedGapSeconds}s.</>}
              </div>
              <div style={{ marginBottom: 6 }}>
                <b style={{ color: 'var(--text)' }}>Participation</b> — blocks produced ÷ expected (stake-weighted). 100% = on target; this is not node uptime.
              </div>
              <div>
                Block production uses staking reward events matched to validator IDs across the last {data?.sampleSize ?? 0} blocks; unavailable or ambiguous attribution is shown as unknown.
                Monad public RPC doesn&apos;t expose votes / peers — metrics are computed from leader blocks only.
              </div>
            </div>
          </div>

          <div style={{ textAlign: 'center', marginTop: 40, paddingBottom: 0, color: 'var(--text-muted)', fontSize: 12, letterSpacing: '0.06em' }}>
            Monad Network Monitor
          </div>
        </main>
      </div>
    </>
  );
}

function MobileValidatorMetric({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <dt style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-muted)', marginBottom: 4 }}>{label}</dt>
      <dd style={{ margin: 0, fontSize: 15, lineHeight: 1.4, color: 'var(--text)', fontFamily: 'DM Mono, monospace', overflowWrap: 'anywhere' }}>{value}</dd>
    </div>
  );
}

function ResizeHandle({
  onMouseDown, active,
}: {
  colKey: ColKey;
  onMouseDown: (e: React.MouseEvent) => void;
  active: boolean;
}) {
  return (
    <span
      className={`col-resize${active ? ' active' : ''}`}
      onMouseDown={onMouseDown}
      onClick={e => e.stopPropagation()}
      aria-hidden
    />
  );
}
