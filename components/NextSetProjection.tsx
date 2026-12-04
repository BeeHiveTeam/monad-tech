'use client';
import { useExplorerRecord } from '@/lib/useExplorerRecord';
import Link from 'next/link';

type Phase = 'epoch-delay' | 'post-rotation' | 'active' | 'pre-snapshot' | 'unknown';

interface SetMember {
  validatorId: number;
  authAddress: string;
  moniker: string | null;
  snapshotStakeMon: number;
  activeStakeMon: number;
  consensusStakeMon: number;
  deltaMon: number;
  deltaPct: number;
}

interface NextSetData {
  network: string;
  fetchedAt: number;
  building?: boolean;
  epoch: {
    currentEpoch: number;
    blockInEpoch: number | null;
    blocksPerEpoch: number;
    blocksUntilNext: number | null;
    progressPct: number | null;
    inEpochDelayPeriod?: boolean;
  } | null;
  phase: Phase;
  currentSetSize: number;
  projectedSetSize: number;
  joining: SetMember[];
  leaving: SetMember[];
  uncertainLeaving?: SetMember[];
  waterfall?: { current: number; exits: number; retainedChange: number; entrants: number; projected: number } | null;
  projectionComplete?: boolean;
  projectionNote?: string;
  movers: SetMember[];
  thresholds: { moveMon: number; movePct: number };
}

function fmtStake(mon: number): string {
  if (Math.abs(mon) >= 1_000_000) return `${(mon / 1_000_000).toFixed(2)}M`;
  if (Math.abs(mon) >= 1_000) return `${(mon / 1_000).toFixed(1)}K`;
  return mon.toFixed(0);
}

function shortAddr(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

const PHASE_STYLE: Record<Phase, { bg: string; fg: string; label: string; hint: string }> = {
  'epoch-delay': { bg: 'rgba(201,168,76,0.14)', fg: '#C9A84C', label: 'EPOCH DELAY', hint: 'The boundary has passed; the next epoch starts after the consensus round delay.' },
  'active':        { bg: 'rgba(76,175,110,0.14)',  fg: '#4CAF6E', label: 'ACTIVE PHASE',
                     hint: 'Normal operation. Stake changes affect the *next* snapshot.' },
  'pre-snapshot':  { bg: 'rgba(201,168,76,0.14)',  fg: '#C9A84C', label: 'PRE-SNAPSHOT',
                     hint: 'Snapshot window is near. Delegations finalized after the cutoff carry into the next epoch.' },
  'post-rotation': { bg: 'rgba(76,175,110,0.10)',  fg: '#4CAF6E', label: 'POST-ROTATION',
                     hint: 'New active set just took over. Stake views are realigning.' },
  'unknown':       { bg: 'rgba(138,136,112,0.14)', fg: '#8A8870', label: 'UNKNOWN', hint: '' },
};

export default function NextSetProjection({ network }: { network: string }) {
  const { data, error } = useExplorerRecord<NextSetData>(`/api/network/next-set?network=${network}`);

  if (error) return <div className="card" role="status" style={{ padding: 24, color: 'var(--text-muted)' }}>Next-set projection unavailable. Try again shortly.</div>;

  if (!data) {
    return (
      <div className="card" style={{ padding: 24, color: 'var(--text-muted)' }}>
        Loading next-set projection…
      </div>
    );
  }
  if (data.building) {
    return (
      <div className="card" style={{ padding: 24, color: 'var(--text-muted)' }}>
        Validator registry is still loading. Refresh in a few seconds.
      </div>
    );
  }

  const phase = PHASE_STYLE[data.phase] ?? PHASE_STYLE.unknown;

  return (
    <div className="card" style={{ padding: '20px 24px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
        <div>
          <div style={{ fontFamily: 'var(--font-heading)', fontSize: 16, color: 'var(--gold)', letterSpacing: '0.08em' }}>
            Next-Set Projection
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4, maxWidth: 620 }}>
            Estimated set changes from stake snapshots. This is a projection, not a confirmed future consensus set. Epoch state is read from the staking contract.
          </div>
        </div>
        <div style={{
          padding: '6px 12px', borderRadius: 12,
          background: phase.bg, color: phase.fg,
          fontSize: 12, letterSpacing: '0.08em',
          border: `1px solid ${phase.fg}33`,
          alignSelf: 'flex-start',
        }} title={phase.hint}>
          {phase.label}
        </div>
      </div>

      {data.epoch && (
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 14 }}>
          Epoch <strong style={{ color: 'var(--gold)' }}>#{data.epoch.currentEpoch}</strong>
          {data.epoch.inEpochDelayPeriod ? ' · transition pending (consensus round delay)'
            : data.epoch.blocksUntilNext != null ? ` · approximately ${data.epoch.blocksUntilNext.toLocaleString()} blocks to the next boundary` : ''}

          {data.epoch.progressPct != null && <div className="epoch-scale">
            <progress max={100} value={data.epoch.progressPct} aria-label="Estimated progress to next epoch" />
            <span>{data.epoch.progressPct}% · estimated toward epoch #{data.epoch.currentEpoch + 1}</span>
          </div>}
        </div>
      )}

      {data.projectionComplete === false && (
        <div role="status" style={{ color: '#E8A020', fontSize: 12, marginBottom: 14 }}>
          Provisional snapshot. During rotation, some current IDs can have live stake and a zero snapshot. Those IDs appear under uncertain departures.
        </div>
      )}

      {/* Summary tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 16 }}>
        <Tile label="Current active set" value={data.currentSetSize.toString()} color="var(--gold)" />
        <Tile label="Projected next set" value={data.projectedSetSize.toString()} color="var(--gold)" />
        <Tile label="Joining" value={data.joining.length.toString()} color="#4CAF6E" />
        <Tile label="Projected departures" value={data.leaving.length.toString()} color="#E05252" />
        <Tile label="Uncertain departures" value={String(data.uncertainLeaving?.length ?? 0)} color="var(--gold)" />
        <Tile label="Stake movers" value={data.movers.length.toString()} color="#C9A84C" />
      </div>

      {/* Joining / Leaving side-by-side */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 16, marginBottom: 16 }}>
        <ValidatorList
          network={network}
          title="JOINING NEXT ROTATION"
          color="#4CAF6E"
          empty="No validators projected to join."
          rows={data.joining}
        />
        <ValidatorList
          network={network}
          title="LEAVING NEXT ROTATION"
          color="#E05252"
          empty="No validators projected to drop out."
          rows={data.leaving}
        />
      </div>

      {!!data.uncertainLeaving?.length && <details className="method-note"><summary>Inspect uncertain departures ({data.uncertainLeaving.length})</summary>
        <ValidatorList network={network} rows={data.uncertainLeaving} title="CURRENT IDS WITH ZERO SNAPSHOT AND LIVE STAKE" color="var(--gold)" empty="" />
      </details>}
      {data.waterfall && <StakeWaterfall values={data.waterfall} />}
      {/* Stake movers */}
      {data.movers.length > 0 && (
        <div>
          <div style={{ fontFamily: 'var(--font-heading)', fontSize: 13, color: 'var(--gold)', letterSpacing: '0.08em', marginBottom: 4 }}>
            Stake Movers
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>
            Live stake (slot 2) diverged from snapshot stake (slot 8) by ≥{fmtStake(data.thresholds.moveMon)} MON or ≥{data.thresholds.movePct}%. These deltas will be absorbed into the next snapshot.
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: 'rgba(201,168,76,0.06)' }}>
                <th style={{ padding: '8px 12px', textAlign: 'left', color: 'var(--text-muted)', fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase' }}>Validator</th>
                <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--text-muted)', fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase' }}>Snapshot</th>
                <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--text-muted)', fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase' }}>Active</th>
                <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--text-muted)', fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase' }}>Δ</th>
              </tr>
            </thead>
            <tbody>
              {data.movers.map(r => (
                <tr key={r.validatorId} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={{ padding: '8px 12px' }}>
                    <Link href={`/validators/${r.authAddress}?network=${network}`} style={{ color: 'var(--gold)', textDecoration: 'none' }}>
                      {r.moniker || shortAddr(r.authAddress)}
                    </Link>
                    <span style={{ marginLeft: 6, color: 'var(--text-muted)', fontSize: 13, fontFamily: 'DM Mono, monospace' }}>#{r.validatorId}</span>
                  </td>
                  <td style={{ padding: '8px 12px', textAlign: 'right', fontFamily: 'DM Mono, monospace' }}>{fmtStake(r.snapshotStakeMon)}</td>
                  <td style={{ padding: '8px 12px', textAlign: 'right', fontFamily: 'DM Mono, monospace' }}>{fmtStake(r.activeStakeMon)}</td>
                  <td style={{ padding: '8px 12px', textAlign: 'right', fontFamily: 'DM Mono, monospace', color: r.deltaMon >= 0 ? '#4CAF6E' : '#E05252' }}>
                    {r.deltaMon >= 0 ? '+' : ''}{fmtStake(r.deltaMon)} ({r.deltaPct >= 0 ? '+' : ''}{r.deltaPct.toFixed(1)}%)
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function StakeWaterfall({ values }: { values: NonNullable<NextSetData['waterfall']> }) {
  const { current, exits, retainedChange, entrants, projected } = values;
  const afterExits = current + exits;
  const afterRetention = afterExits + retainedChange;
  const rows: [string, number, number][] = [
    ['Current consensus', 0, current], ['Possible exits', current, afterExits],
    ['Retained IDs · change', afterExits, afterRetention], ['New IDs', afterRetention, afterRetention + entrants],
    ['Projected snapshot', 0, projected],
  ];
  const limit = Math.max(1, ...rows.flatMap(([, start, end]) => [start, end]));
  return <section className="stake-waterfall"><h3>Consensus stake bridge</h3>
    <p>Current voting weight to projected snapshot weight, including uncertain departures. Values are in MON.</p>
    {rows.map(([name, start, end]) => <div key={name}><span>{name}</span><span className="bridge-track"><i style={{left: Math.min(start,end)/limit*100+'%', width: Math.abs(end-start)/limit*100+'%', background: end < start ? 'var(--text-muted)' : 'var(--gold)'}} /></span><b>{end > start && start > 0 ? '+' : ''}{fmtStake(end-start)}</b></div>)}
  </section>;
}

function Tile({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div style={{ padding: 12, border: '1px solid var(--border)', borderRadius: 4, background: 'rgba(255,255,255,0.01)' }}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 4 }}>{label}</div>
      <div style={{ fontFamily: 'var(--font-heading)', fontSize: 22, color }}>{value}</div>
    </div>
  );
}

function ValidatorList({ title, color, empty, rows, network }: { network: string; title: string; color: string; empty: string; rows: SetMember[] }) {
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 4, overflow: 'hidden' }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', background: `${color}10` }}>
        <div style={{ fontFamily: 'var(--font-heading)', fontSize: 12, letterSpacing: '0.1em', color }}>
          {title} ({rows.length})
        </div>
      </div>
      {rows.length === 0 ? (
        <div style={{ padding: 16, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
          {empty}
        </div>
      ) : (
        <div style={{ maxHeight: 280, overflowY: 'auto' }}>
          {rows.map(r => (
            <div key={r.validatorId} style={{ padding: '8px 14px', borderTop: '1px solid var(--border)', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <Link href={`/validators/${r.authAddress}?network=${network}`} style={{ color: 'var(--gold)', textDecoration: 'none', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'block' }}>
                  {r.moniker || shortAddr(r.authAddress)}
                </Link>
                <div style={{ fontFamily: 'DM Mono, monospace', fontSize: 12, color: 'var(--text-muted)' }}>
                  #{r.validatorId}
                </div>
              </div>
              <div style={{ textAlign: 'right', fontFamily: 'DM Mono, monospace', fontSize: 12 }}>
                {fmtStake(r.snapshotStakeMon)} MON
                {/* L1 fix: when snapshot=0 but active>0, the validator isn't
                    being slashed/unbonded — they just dropped below threshold
                    for the next active set. Surfacing the active stake makes
                    the rotation reason readable. */}
                {r.snapshotStakeMon === 0 && r.activeStakeMon > 0 && (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    snapshot 0 · active {fmtStake(r.activeStakeMon)}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
