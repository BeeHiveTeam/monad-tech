'use client';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import HexBg from '@/components/HexBg';
import SiteHeader from '@/components/SiteHeader';
import ObservationHistory from '@/components/ObservationHistory';
import ArchivedRpcHistory from '@/components/ArchivedRpcHistory';
import { useExplorerRecord } from '@/lib/useExplorerRecord';
import { BEEHIVE_TESTNET_ADDRESS } from '@/lib/beehive';
import NodeVersionCheck from '@/components/NodeVersionCheck';
import PeerGeoCard from '@/components/PeerGeoCard';
import { useNetwork } from '@/lib/useNetwork';

interface BeeHiveData {
  operator: string;
  network: string;
  serviceName: string | null;
  clientVersion: string | null;
  ourBlockHeight: number | null;
  commits: { totalBlocks: number | null; totalTxs: number | null };
  peers: { active: number; pending: number; upstreamValidators: number };
  lastSeenMs: number;
  configured: {
    validatorAddress: string | null;
    commissionPct: number;
    minDelegation: number;
    twitter: string;
    discord: string;
    discordUrl: string | null;
    website: string;
  };
  validator?: { consensusEpoch?: number | null; consensusHeight?: number | null; registered: boolean | null; isActiveSet: boolean | null; currentStakeMon: number | null; snapshotStakeMon: number | null; commissionPct: number | null; stale: boolean; ids: number[] };
  fetchedAt: number;
}

interface NetworkStats {
  blockNumber: number; stale: boolean; dataAsOf: number;
}

function fmtAge(dt: number): string {
  if (dt < 60_000) return `${Math.floor(dt / 1000)}s ago`;
  if (dt < 3_600_000) return `${Math.floor(dt / 60_000)}m ago`;
  return `${Math.floor(dt / 3_600_000)}h ago`;
}

const noSubscription = () => () => {};

export default function BeeHivePage() {
  const [network, setNetwork] = useNetwork();
  return <BeeHiveDashboard key={network} network={network} setNetwork={setNetwork} />;
}

function BeeHiveDashboard({ network, setNetwork }: {
  network: ReturnType<typeof useNetwork>[0]; setNetwork: ReturnType<typeof useNetwork>[1];
}) {
  const ready = useSyncExternalStore(noSubscription, () => true, () => false);
  const [now, setNow] = useState(0);
  const [data, setData] = useState<BeeHiveData | null>(null);
  const [netStats, setNetStats] = useState<NetworkStats | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!ready || network === 'mainnet') return;
    const load = async () => {
      try {
        const [bhRes, statsRes] = await Promise.all([
          fetch(`/api/beehive?network=${network}`, { cache: 'no-store' }),
          fetch(`/api/stats?network=${network}`, { cache: 'no-store' }).catch(() => null),
        ]);
        if (!bhRes.ok) throw new Error(`HTTP ${bhRes.status}`);
        const bh = await bhRes.json() as BeeHiveData;
        const st = statsRes?.ok ? await statsRes.json().catch(() => null) as NetworkStats : null;
        if (!cancelled) { setData(bh); setNetStats(st); setErr(null); }
      } catch (e) { if (!cancelled) setErr(String(e)); }
      finally { if (!cancelled) setNow(Date.now()); }
    };
    load();
    const t = setInterval(load, 10_000);
    return () => { cancelled = true; clearInterval(t); };
  }, [network, ready]);

  const leader = useExplorerRecord<{stale:boolean; stats:{attributionComplete:boolean; blocksProduced:number}; context:{sampleSize:number; windowSeconds:number}}>(
    ready && network === 'testnet' ? `/api/validators/${BEEHIVE_TESTNET_ADDRESS}?network=testnet` : null, 30000);
  const leaderData = leader.data;
  const heightDelta = !err && data?.ourBlockHeight != null && netStats?.blockNumber && !netStats.stale &&
    Math.abs(now - netStats.dataAsOf) < 15_000 && Math.abs(data.fetchedAt - netStats.dataAsOf) < 5000
    ? data.ourBlockHeight - netStats.blockNumber : null;
  const isInSync = heightDelta !== null && Math.abs(heightDelta) <= 2;
  const isHealthy = data && (now - data.lastSeenMs) < 30_000;

  return (
    <>
      <HexBg />
      <div style={{ position: 'relative', zIndex: 1, minHeight: '100vh' }}>
        <SiteHeader
          network={network}
          onNetworkChange={setNetwork}
          liveState={network === 'mainnet' ? 'unavailable' : err ? 'offline' : data ? 'live' : 'loading'}
          lastUpdate={null}
        />
        <main className="site-main">

          <Link href="/validators/registry?network=testnet&q=BeeHive" style={{ display: 'inline-block', marginBottom: 12, color: 'var(--gold)' }}>BeeHive in the testnet registry →</Link>

          {/* HERO */}
          <div className="card beehive-hero" style={{
            padding: 32, marginBottom: 20,
            background: 'linear-gradient(135deg, rgba(201,168,76,0.08) 0%, rgba(8,8,8,0.6) 100%)',
            border: '1px solid rgba(201,168,76,0.3)',
          }}>
            <div className="beehive-hero-grid" style={{
              display: 'grid', gridTemplateColumns: 'auto 1fr auto',
              gap: 20, alignItems: 'center', flexWrap: 'wrap',
            }}>
              {/* Logo — bee-in-hexagon SVG extracted from bee-hive.work header
                  (not the B-letter favicon variant). Copied to /public/ as SVG
                  so it scales sharp at any size. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/beehive-logo.svg"
                alt="BeeHive logo"
                width={64}
                height={64}
                style={{ display: 'block' }}
              />
              <div style={{ minWidth: 0 }}>
                <h1 style={{
                  margin: 0, fontWeight: 400,
                  fontFamily: 'var(--font-heading)', fontSize: 32,
                  letterSpacing: '0.1em', lineHeight: 1,
                }}>
                  <span style={{ color: '#FFFFFF' }}>BEE</span>
                  <span style={{ color: 'var(--gold)' }}>HIVE</span>
                  <span style={{
                    color: 'var(--text-muted)', fontSize: 18,
                    marginLeft: 12, letterSpacing: '0.15em',
                  }}>VALIDATOR</span>
                </h1>
                <div style={{
                  fontSize: 13, color: 'var(--text-muted)', marginTop: 6,
                  lineHeight: 1.5, maxWidth: 680,
                }}>
                  Professional Monad validator node. Transparent operations,
                  open observability, and 24/7 monitoring — all proved by the live
                  dashboard you&apos;re on right now.
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                {network === 'testnet' ? (
                  <>
                    {data && (isHealthy ? (
                      <span className="badge-green" style={{ fontSize: 12 }}>● NODE HEALTHY</span>
                    ) : (
                      <span className="badge-red" style={{ fontSize: 12 }}>● NODE STALE</span>
                    ))}
                    {data && (
                      <span style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'DM Mono, monospace' }}>
                        last heartbeat {fmtAge(now - data.lastSeenMs)}
                      </span>
                    )}
                  </>
                ) : (
                  <span style={{ fontSize: 12, padding: '4px 10px', borderRadius: 4, background: 'rgba(232,160,32,0.1)', color: '#E8A020', border: '1px solid rgba(232,160,32,0.3)' }}>
                    MAINNET — COMING SOON
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* STATUS BANNER */}
          {network === 'testnet' && data?.validator && (
            <div style={{
              padding: '14px 20px', marginBottom: 16,
              background: 'rgba(232,160,32,0.08)',
              border: '1px solid rgba(232,160,32,0.3)',
              borderLeft: '3px solid #E8A020',
              borderRadius: 6, fontSize: 12, color: 'var(--text)',
            }}>
              <strong style={{ color: '#E8A020', textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: 12 }}>
                {data.validator?.stale ? 'Registry data stale' : data.validator?.registered == null ? 'Registration unknown' : !data.validator.registered ? 'Not registered' : data.validator.isActiveSet == null ? 'Consensus status unknown' : data.validator.isActiveSet ? 'Active consensus validator' : 'Registered · outside active set'}
                {data.validator.consensusEpoch != null && ` · Epoch ${data.validator.consensusEpoch} · #${data.validator.consensusHeight}`}
              </strong>
              <span style={{ marginLeft: 10, color: 'var(--text-muted)' }}>
                Current stake and epoch snapshot are shown separately. Active-set membership follows the on-chain consensus set.
              </span>
            </div>
          )}

          {/* LIVE INFRA STATS — testnet only (we don't run a mainnet node yet) */}
          {network === 'testnet' ? (
            <>
            {/* Version compliance panel — installed vs recommended network release.
                Lets delegators see operator follows release cadence; matches
                the panel shown on auth-gated /node so signal is consistent. */}
            {ready && <NodeVersionCheck />}
            <div className="beehive-live-grid">
              <Stat label="Current stake" value={data?.validator?.currentStakeMon != null ? `${data.validator.currentStakeMon.toLocaleString('en-US', { maximumFractionDigits: 2 })} MON` : '—'} sub={data?.validator?.stale ? 'stale registry snapshot' : 'on-chain active stake'} accent />
              <Stat label="Epoch snapshot stake" value={data?.validator?.snapshotStakeMon != null ? `${data.validator.snapshotStakeMon.toLocaleString('en-US', { maximumFractionDigits: 2 })} MON` : '—'} sub="separate from current stake" />
              <Stat label="Client version" value={data?.clientVersion ?? '—'} accent />
              <Stat
                label="Our block height"
                value={data?.ourBlockHeight?.toLocaleString() ?? '—'}
                sub={heightDelta !== null
                  ? (isInSync ? '✓ in sync' : `Δ ${heightDelta} vs network`)
                  : 'Reference unavailable'}
                accent={isInSync}
                danger={heightDelta !== null && !isInSync}
              />
              <Stat
                label="Active peers"
                value={data?.peers.active != null ? `${data.peers.active}` : '—'}
                sub={data?.peers.upstreamValidators != null ? `${data.peers.upstreamValidators} upstream validators` : undefined}
              />
              <Stat
                label="Node blocks committed"
                value={data?.commits.totalBlocks?.toLocaleString() ?? '—'}
                sub="node process counter"
              />
              <Stat
                label="Node TXs committed"
                value={data?.commits.totalTxs?.toLocaleString() ?? '—'}
                sub="node process counter"
              />
              <Stat
                label="Commission"
                value={data?.validator?.commissionPct != null ? `${data.validator.commissionPct}%` : '—'}
                sub="on-chain commission"
              />
            </div>
            <p className="method-note">Blocks produced by BeeHive as leader: <strong>{!leader.error && !leaderData?.stale && leaderData?.context?.sampleSize && leaderData.stats?.attributionComplete ? leaderData.stats.blocksProduced : '—'}</strong>
              {leaderData?.context?.sampleSize ? ` in ${leaderData.context.sampleSize} sampled blocks (${leaderData.context.windowSeconds} s).` : ' · awaiting attributed block sample.'} The node commit counter also includes blocks proposed by other validators.</p>
            {ready && <ObservationHistory scope="beehive" />}
            {ready ? <ArchivedRpcHistory /> : <p>Archived RPC checks</p>}
            </>
          ) : (
            <div style={{
              padding: '16px 20px', marginBottom: 20,
              background: 'rgba(232,160,32,0.05)',
              border: '1px dashed rgba(232,160,32,0.25)',
              borderRadius: 8, fontSize: 12, color: 'var(--text-muted)',
              lineHeight: 1.5,
            }}>
              <strong style={{ color: '#E8A020', letterSpacing: '0.05em' }}>BeeHive operates the testnet validator.</strong>
              {' '}Mainnet validator is on the roadmap — once active, the same live infra metrics
              (client version, peers, block height, lifetime commits, commission) will appear here.
              Switch to <strong>Testnet</strong> for the current live state.
            </div>
          )}

          {/* TWO COLUMN: Why us · Delegate CTA */}
          <div style={{
            display: 'grid',
            // min(340px, 100%) prevents the column from forcing overflow on
            // viewports narrower than 340px (mobile).
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))',
            gap: 16, marginBottom: 16,
          }}>
            {/* Why us */}
            <div className="card" style={{ padding: 24 }}>
              <h2 style={{
                fontFamily: 'var(--font-heading)', fontSize: 18,
                letterSpacing: '0.08em', color: 'var(--gold)',
                margin: 0, marginBottom: 14,
              }}>
                WHY BEEHIVE
              </h2>
              <ul style={{
                listStyle: 'none', padding: 0, margin: 0,
                fontSize: 13, color: 'var(--text)', lineHeight: 1.7,
              }}>
                {[
                  { t: 'Multi-chain experience', d: 'Running validators on Lido, Obol, SSV, Mina, Provenance, Stellar networks.' },
                  { t: 'Full transparency', d: 'This entire monitoring stack is public — every metric you see is real-time.' },
                  { t: 'Monad-native tooling', d: 'We built the parallel-execution, top-contracts and incident-timeline dashboards — unique to our infra.' },
                  { t: '24/7 monitoring', d: 'Loki log aggregation, Prometheus metrics, InfluxDB persistence, Cloudflare edge.' },
                  { t: '99.9% uptime target (SLA)', d: 'Hardware redundancy, automatic failover, instrumented observability.' },
                ].map((it, i) => (
                  <li key={i} style={{
                    display: 'grid', gridTemplateColumns: '18px 1fr', gap: 10,
                    paddingBottom: 10, marginBottom: 10,
                    borderBottom: i < 4 ? '1px solid rgba(201,168,76,0.06)' : 'none',
                  }}>
                    <span style={{ color: 'var(--gold)', fontSize: 16, lineHeight: 1 }}>◆</span>
                    <div>
                      <div style={{ color: 'var(--text)', fontWeight: 500, fontSize: 13 }}>{it.t}</div>
                      <div style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>{it.d}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {/* Delegate CTA */}
            <div className="card" style={{
              padding: 24,
              background: 'linear-gradient(135deg, rgba(201,168,76,0.05) 0%, transparent 100%)',
            }}>
              <h2 style={{
                fontFamily: 'var(--font-heading)', fontSize: 18,
                letterSpacing: '0.08em', color: 'var(--gold)',
                margin: 0, marginBottom: 14,
              }}>
                {network === 'testnet' ? 'DELEGATE TO BEEHIVE' : 'CONTACT BEEHIVE'}
              </h2>

              {network === 'testnet' && data && (data.configured.validatorAddress ? (
                <div style={{
                  padding: 12, marginBottom: 14,
                  background: 'var(--surface2)',
                  border: '1px solid var(--border)', borderRadius: 6,
                  fontFamily: 'DM Mono, monospace', fontSize: 12,
                }}>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', letterSpacing: '0.08em', marginBottom: 4 }}>
                    VALIDATOR ADDRESS
                  </div>
                  <div style={{ color: 'var(--gold)', wordBreak: 'break-all' }}>
                    {data.configured.validatorAddress}
                  </div>
                </div>
              ) : (
                <div style={{
                  padding: 12, marginBottom: 14, fontSize: 12,
                  color: 'var(--text-muted)', lineHeight: 1.6,
                  background: 'var(--surface2)',
                  border: '1px dashed rgba(201,168,76,0.2)', borderRadius: 6,
                }}>
                  Validator address unavailable.
                </div>
              ))}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
                <a
                  href={`https://twitter.com/${data?.configured.twitter ?? 'BeeHive_NT'}`}
                  target="_blank" rel="noopener noreferrer"
                  style={ctaBtn}
                >
                  <span style={{ flex: 1 }}>Twitter / X</span>
                  <span style={{ color: 'var(--gold)', fontFamily: 'DM Mono, monospace', fontSize: 12 }}>
                    @{data?.configured.twitter ?? 'BeeHive_NT'} ↗
                  </span>
                </a>
                {data?.configured.discordUrl ? (
                  <a
                    href={data.configured.discordUrl}
                    target="_blank" rel="noopener noreferrer"
                    style={ctaBtn}
                  >
                    <span style={{ flex: 1 }}>Discord</span>
                    <span style={{ color: 'var(--gold)', fontFamily: 'DM Mono, monospace', fontSize: 12 }}>
                      {data.configured.discord} ↗
                    </span>
                  </a>
                ) : (
                  // No direct-link URL set — Discord has no public profile URL
                  // for usernames, so fall back to "open Discord + copy username".
                  // The user then pastes the username into Discord's search.
                  <a
                    href="https://discord.com/app"
                    target="_blank" rel="noopener noreferrer"
                    onClick={() => {
                      if (data?.configured.discord) {
                        navigator.clipboard.writeText(data.configured.discord).catch(() => {});
                      }
                    }}
                    title="Opens Discord in a new tab and copies the username to your clipboard"
                    style={ctaBtn}
                  >
                    <span style={{ flex: 1 }}>Discord</span>
                    <span style={{ color: 'var(--gold)', fontFamily: 'DM Mono, monospace', fontSize: 12 }}>
                      {data?.configured.discord ?? 'mav3rick_iphone'} ↗ ⎘
                    </span>
                  </a>
                )}
                <a
                  href={data?.configured.website ?? 'https://bee-hive.work'}
                  target="_blank" rel="noopener noreferrer"
                  style={ctaBtn}
                >
                  <span style={{ flex: 1 }}>Main site</span>
                  <span style={{ color: 'var(--gold)', fontFamily: 'DM Mono, monospace', fontSize: 12 }}>
                    bee-hive.work ↗
                  </span>
                </a>
              </div>

              {network === 'testnet' && data?.configured.validatorAddress && (
                <div style={{
                  fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5,
                  paddingTop: 12, borderTop: '1px solid var(--border)',
                }}>
                  Commission: <strong style={{ color: 'var(--gold)' }}>{data.validator?.commissionPct != null ? `${data.validator.commissionPct}%` : '—'}</strong> ·
                  {' '}Minimum delegation: <strong style={{ color: 'var(--gold)' }}>{data.configured.minDelegation} MON</strong>
                </div>
              )}
            </div>
          </div>

          {/* Peer geo — moved from /network 2026-05-20 because it reflects
              this validator's keepalive log, not the network's full geography. */}
          {ready && network === 'testnet' && <PeerGeoCard />}

          {/* Meta: pointer back to the live dashboard */}
          <div className="card" style={{
            padding: 20, marginBottom: 16,
            fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6,
          }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--gold)', fontSize: 15 }}>◆</span>
              <div style={{ flex: 1, minWidth: 240 }}>
                <strong style={{ color: 'var(--text)' }}>Live proof of operation.</strong>
                {' '}Everything on this site — retry_pct metrics, top parallelism hotspots,
                incident timeline, validator health scores, reorg detection, peer geo —
                runs on this BeeHive node. You&apos;re not looking at marketing; you&apos;re
                looking at raw operational telemetry.
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Link href={`/overview?network=${network}`} style={linkPill}>Network Status</Link>
                <Link href="/incidents" style={linkPill}>Incidents</Link>
              </div>
            </div>
          </div>

          {err && (
            <div style={{
              padding: 12, fontSize: 12, color: '#E05252',
              border: '1px solid rgba(224,82,82,0.3)', borderRadius: 6,
            }}>
              {err}
            </div>
          )}
        </main>
      </div>
    </>
  );
}

function Stat({ label, value, sub, accent, danger }: {
  label: string; value: string | number; sub?: string;
  accent?: boolean; danger?: boolean;
}) {
  return (
    <div className="card" style={{
      padding: '16px 20px',
      display: 'flex', flexDirection: 'column', gap: 6,
    }}>
      <span style={{
        fontSize: 12, letterSpacing: '0.1em',
        textTransform: 'uppercase', color: 'var(--text-muted)',
      }}>
        {label}
      </span>
      <span style={{
        fontFamily: 'var(--font-heading)', fontSize: 22,
        letterSpacing: '0.04em', lineHeight: 1,
        color: danger ? '#E05252' : accent ? 'var(--gold)' : 'var(--text)',
      }}>
        {value}
      </span>
      {sub && (
        <span style={{ fontSize: 12, color: danger ? '#E05252' : 'var(--text-muted)' }}>{sub}</span>
      )}
    </div>
  );
}

const ctaBtn: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10,
  padding: '10px 14px',
  background: 'var(--surface2)',
  border: '1px solid var(--border)',
  borderRadius: 6,
  textDecoration: 'none',
  color: 'var(--text)',
  fontSize: 12,
  transition: 'border-color 0.15s, background 0.15s',
};

const linkPill: React.CSSProperties = {
  padding: '5px 10px',
  background: 'rgba(201,168,76,0.08)',
  border: '1px solid var(--border)',
  borderRadius: 4,
  color: 'var(--gold)',
  fontSize: 12,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  textDecoration: 'none',
  fontFamily: 'var(--font-heading)',
};
