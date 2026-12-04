import { NextRequest, NextResponse } from 'next/server';
import { apiError } from '@/lib/apiError';
import { ensureRegistryLoaded, getChainDataById, getConsensusIds, getRegistryStatus } from '@/lib/validator-registry';
import { getValidatorInfo } from '@/lib/validator-monikers';
import { NETWORKS, NetworkId } from '@/lib/networks';
import { getEpochState } from '@/lib/epochState';
import { getTipNumber } from '@/lib/tipCache';

export const dynamic = 'force-dynamic';

// 60s cache — snapshotStake only updates at epoch boundaries (~5.5h on testnet
// with 50k blocks per epoch × 0.4s blocks), so refreshing more often is waste.
const CACHE_TTL = 60_000;
const cache = new Map<string, { ts: number; data: unknown }>();

const STAKE_MOVE_THRESHOLD_MON = 100_000;   // surface moves ≥100K MON
const STAKE_MOVE_THRESHOLD_PCT = 5;         // OR ≥5% of own snapshotStake

interface SetMember {
  validatorId: number;
  authAddress: string;
  moniker: string | null;
  snapshotStakeMon: number;
  activeStakeMon: number;
  consensusStakeMon: number;
  deltaMon: number;          // activeStake − snapshotStake (what will move into next snapshot)
  deltaPct: number;           // delta as % of snapshotStake
}

export async function GET(req: NextRequest) {
  const rawNet = req.nextUrl.searchParams.get('network') ?? 'testnet';
  if (rawNet !== 'mainnet' && rawNet !== 'testnet') return NextResponse.json({ error: 'Invalid network' }, { status: 400 });
  const network: NetworkId = rawNet;

  const cached = cache.get(network);
  if (cached && Date.now() - cached.ts < CACHE_TTL) {
    return NextResponse.json(cached.data);
  }

  try {
    const rpcUrl = (network === 'testnet' && process.env.MONAD_RPC_URL)
      ? process.env.MONAD_RPC_URL
      : NETWORKS[network].rpc;
    await ensureRegistryLoaded(rpcUrl, network);

    const registryStatus = getRegistryStatus(network);
    const chainData = getChainDataById(network);
    const consensusIds = getConsensusIds(network);

    if (chainData.size === 0) {
      return NextResponse.json({
        network, building: true,
        message: 'Registry is still loading.',
        fetchedAt: Date.now(),
      });
    }

    // Build per-ID enriched rows.
    const allRows: SetMember[] = [];
    for (const [id, data] of chainData) {
      const snapshotStake = data.stakeMon ?? 0;
      const activeStake = data.activeStakeMon ?? snapshotStake;
      const consensusStake = data.consensusStakeMon ?? snapshotStake;
      const deltaMon = activeStake - snapshotStake;
      const deltaPct = snapshotStake > 0 ? (deltaMon / snapshotStake) * 100 : 0;
      const info = getValidatorInfo(data.authAddress, network);
      allRows.push({
        validatorId: id,
        authAddress: data.authAddress,
        moniker: info?.moniker ?? null,
        snapshotStakeMon: snapshotStake,
        activeStakeMon: activeStake,
        consensusStakeMon: consensusStake,
        deltaMon,
        deltaPct,
      });
    }

    // Projected next active set: top-N by snapshotStake, where N = current
    // consensus set size. Require canonical consensusIds — the prior fallback
    // mixed "top-200 by stake" (projected) with "≥10M stake" (current),
    // polluting joining/leaving with garbage rows when consensusIds was empty
    // (e.g. mainnet today — getConsensusValidatorSet returns nothing). Return
    // building=true instead of guessing. Audit-pass H2.
    if (consensusIds.size === 0) {
      return NextResponse.json({
        network,
        building: true,
        message: 'Canonical consensus set not yet available on this network. Projection requires getConsensusValidatorSet to return non-empty.',
        fetchedAt: Date.now(),
      });
    }
    const currentSetSize = consensusIds.size;
    const projectedNextSet = [...allRows]
      .sort((a, b) => b.snapshotStakeMon - a.snapshotStakeMon)
      .slice(0, currentSetSize);
    const projectedIds = new Set(projectedNextSet.map(r => r.validatorId));
    const currentIds = consensusIds;

    // Joining: in projected but NOT in current consensus.
    const joining = projectedNextSet
      .filter(r => !currentIds.has(r.validatorId))
      .sort((a, b) => b.snapshotStakeMon - a.snapshotStakeMon);

    // Leaving: in current consensus but NOT in projected next set.
    // BUT exclude epoch-freeze artifacts. At the boundary the snapshot (slot 8)
    // is rotated and transiently reads 0 for established validators, which would
    // otherwise list a fully-active validator (live + consensus stake intact) as
    // "leaving". A TRUE departure has snapshot 0 AND its live stake also ~0
    // (delegators pulled out); a freeze artifact has snapshot 0 but live stake>0.
    const potentialLeaving = allRows.filter(r => currentIds.has(r.validatorId) && !projectedIds.has(r.validatorId));
    const uncertainLeaving = potentialLeaving.filter(r => r.snapshotStakeMon === 0 && r.activeStakeMon > 0);
    const leaving = potentialLeaving
      .filter(r => !(r.snapshotStakeMon === 0 && r.activeStakeMon > 0))
      .sort((a, b) => b.snapshotStakeMon - a.snapshotStakeMon);

    // Stake movers: REAL delegate/undelegate flow only. Audit 2026-05-20 found
    // that without the (snap>0 AND active>0) gate, this table fills with 30
    // epoch-rotation crossings. Audit 2026-05-21 R3 found a second source of
    // duplication: validators already in JOINING/LEAVING lists also showed up
    // here (joining at 11M with active 9M ⇒ -2M mover row that says nothing
    // new). Now also excludes joining ∪ leaving — Movers shows ONLY validators
    // whose stake is changing but they're NOT crossing an active-set boundary
    // this rotation.
    const joiningLeavingIds = new Set<number>();
    for (const r of joining) joiningLeavingIds.add(r.validatorId);
    for (const r of leaving) joiningLeavingIds.add(r.validatorId);
    const movers = allRows
      .filter(r => {
        if (joiningLeavingIds.has(r.validatorId)) return false;
        if (r.snapshotStakeMon <= 0 || r.activeStakeMon <= 0) return false;
        return Math.abs(r.deltaMon) >= STAKE_MOVE_THRESHOLD_MON
            || Math.abs(r.deltaPct) >= STAKE_MOVE_THRESHOLD_PCT;
      })
      .sort((a, b) => Math.abs(b.deltaMon) - Math.abs(a.deltaMon))
      .slice(0, 30);

    const sum = (rows: SetMember[], weight: 'consensusStakeMon' | 'snapshotStakeMon') =>
      rows.reduce((total, row) => total + row[weight], 0);
    const currentRows = allRows.filter(row => currentIds.has(row.validatorId));
    const retained = projectedNextSet.filter(row => currentIds.has(row.validatorId));
    const waterfall = registryStatus.complete && !registryStatus.stale && currentRows.length === currentIds.size
      && currentRows.every(row => chainData.get(row.validatorId)?.consensusStakeMon != null)
      ? {
          current: sum(currentRows, 'consensusStakeMon'),
          exits: -sum(potentialLeaving, 'consensusStakeMon'),
          retainedChange: sum(retained, 'snapshotStakeMon') - sum(retained, 'consensusStakeMon'),
          entrants: sum(joining, 'snapshotStakeMon'),
          projected: sum(projectedNextSet, 'snapshotStakeMon'),
        } : null;

    const blocksPerEpoch = NETWORKS[network].blocksPerEpoch;
    const [tipResult, epochState] = await Promise.all([
      getTipNumber(network).catch(() => null), getEpochState(network),
    ]);
    const epochInfo = epochState.current != null ? {
      currentEpoch: epochState.current,
      inEpochDelayPeriod: epochState.inEpochDelayPeriod,
      source: epochState.source,
      blockInEpoch: tipResult != null ? tipResult % blocksPerEpoch : null,
      blocksPerEpoch,
      blocksUntilNext: tipResult != null ? blocksPerEpoch - (tipResult % blocksPerEpoch) : null,
      progressPct: tipResult != null ? Math.round(((tipResult % blocksPerEpoch) / blocksPerEpoch) * 1000) / 10 : null,
      estimateOnly: true,
    } : null;
    // Do not infer consensus phase from modular block-height arithmetic.
    const phase = epochState.inEpochDelayPeriod === true ? 'epoch-delay'
      : epochState.inEpochDelayPeriod === false ? 'active' : 'unknown';

    const data = {
      network,
      fetchedAt: Date.now(),
      epoch: epochInfo,
      phase,
      currentSetSize,
      projectedSetSize: projectedNextSet.length,
      waterfall,
      joining,
      leaving,
      uncertainLeaving,
      registryFetchedAt: registryStatus.fetchedAt,
      registryStale: registryStatus.stale,
      dataAsOf: registryStatus.fetchedAt,
      projectionComplete: registryStatus.complete && !registryStatus.stale && uncertainLeaving.length === 0 && allRows.filter(r => currentIds.has(r.validatorId)).length === currentSetSize,
      projectionNote: 'Estimate from stake snapshots; excluded rotation artifacts are not confirmed departures.',
      movers,
      thresholds: {
        moveMon: STAKE_MOVE_THRESHOLD_MON,
        movePct: STAKE_MOVE_THRESHOLD_PCT,
      },
    };

    cache.set(network, { ts: Date.now(), data });
    return NextResponse.json(data);
  } catch (err) {
    return apiError(err, 500, 'network/next-set');
  }
}
