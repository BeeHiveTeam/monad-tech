import { NextRequest, NextResponse } from 'next/server';
import { apiError } from '@/lib/apiError';
import { getValidatorSample, operatorBlockStats } from '@/lib/validatorSample';
import { getValidatorInfo } from '@/lib/validator-monikers';
import { ensureRegistryLoaded, getRegistryStatus } from '@/lib/validator-registry';
import { NETWORKS, NetworkId } from '@/lib/networks';
import { getBeneficiaryForValidator } from '@/lib/beneficiaryMap';
import {
  computeValidatorMetrics,
  computeTotalActiveStake,
  isInActiveSet,
  computeValidatorScore,
  computeAuthStake,
  computeCompositeScore,
  computeRealizedApr,
  applyValidatorFreshness,
} from '@/lib/validatorMetrics';

export const dynamic = 'force-dynamic';

const CACHE_TTL = 60_000;
const cache = new Map<string, { ts: number; data: unknown }>();

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const addr = address.toLowerCase();

  // Network resolution: prefer ?network=, fall back to testnet.
  const rawNet = req.nextUrl.searchParams.get('network') ?? 'testnet';
  const network: NetworkId = (rawNet === 'mainnet' ? 'mainnet' : 'testnet');

  const cacheKey = `${network}:${addr}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL) {
    return NextResponse.json(snapshotResponse(cached.data));
  }

  const RECENT_SHOW = 20;

  try {
    // Same RPC routing as list-API: testnet via our local validator,
    // mainnet via the public RPC from NETWORKS.mainnet.rpc.
    const rpcUrl = (network === 'testnet' && process.env.MONAD_RPC_URL)
      ? process.env.MONAD_RPC_URL
      : NETWORKS[network].rpc;
    await ensureRegistryLoaded(rpcUrl, network);

    const { source: sampleSource, registry, chainData, consensusIds, attributionComplete, activeSetComplete,
      byOperator, producersInWindow, sampleSize: totalBlocks, oldestTs, newestTs, windowSeconds, dataAsOf,
    } = await getValidatorSample(network, true);
    const source = sampleSource === 'registry-only' ? sampleSource : 'block-sample';
    const myBlocks = byOperator.get(addr) ?? [];
    const { blocksProduced, firstBlockTs, lastBlockTs, totalTxs } = operatorBlockStats(myBlocks);
    const info = getValidatorInfo(addr, network);
    // Auth-rolled-up stake — sums across every ID this auth owns. Mirrors
    // list-API behaviour. See computeAuthStake JSDoc for full rationale.
    const auth = computeAuthStake(addr, chainData, consensusIds);
    const stakeMon = auth.validatorIds.length > 0 ? auth.stakeMon : (info?.stakeMon ?? null);
    const isActiveSet = auth.activeIds.length > 0
      ? true
      : isInActiveSet(info?.validatorId, stakeMon, consensusIds);
    const totalActiveStake = computeTotalActiveStake(chainData, consensusIds);

    const m = computeValidatorMetrics({
      blocksProduced,
      attributionComplete,
      firstBlockTs,
      lastBlockTs,
      newestTs,
      oldestTs,
      windowSeconds,
      totalBlocks,
      producersInWindow,
      stakeMon: auth.consensusStakeMon,
      isActiveSet,
      totalActiveStake,
      cumulativeBlocksObserved: null,
      cumulativeMinerBlocks: null,
    });

    const score = computeValidatorScore({
      health: m.health,
      participationPct: m.participationPct,
      ageSeconds: m.ageSeconds,
      personalGapSeconds: m.personalGapSeconds,
      registered: info != null,
    });

    // 6-axis composite — exposed alongside the legacy single-score for the
    // detail page's radar widget. Keeps the legacy `stats.score` field stable
    // for any external consumers; adds `compositeScore.{composite,axes}` for
    // the new view. See computeCompositeScore JSDoc for axis semantics.
    const realizedApr = computeRealizedApr({
      stakeMon: auth.consensusStakeMon,
      totalActiveStake,
      commissionPct: auth.consensusCommissionPct,
      participationPct: m.participationPct,
      participationLong: m.participationLong,
      isActiveSet,
    });

    const compositeScore = computeCompositeScore({
      health: m.health,
      participationPct: m.participationPct,
      participationLong: m.participationLong,
      ageSeconds: m.ageSeconds,
      personalGapSeconds: m.personalGapSeconds,
      stakeMon: auth.consensusStakeMon,
      totalActiveStake,
      isActiveSet,
      registered: info != null,
      hasSecp: !!info?.secp,
      commissionPct: info?.commissionPct ?? null,
      hasMoniker: !!info?.moniker,
      hasWebsite: !!info?.website,
      hasDescription: !!info?.description,
      hasLogo: !!info?.logo,
      hasSocial: !!info?.x,
    });

    const data = {
      address: addr,
      network,
      source,
      registry,
      moniker: info?.moniker ?? null,
      info,
      stakeMon,
      currentStakeMon: auth.currentStakeMon,
      consensusStakeMon: auth.consensusStakeMon,
      consensusCommissionPct: auth.consensusCommissionPct,
      validatorIds: auth.validatorIds,
      activeValidatorIdsCount: auth.activeIds.length,
      commissionPct: info?.commissionPct ?? null,
      registered: info != null,
      isActiveSet,
      beneficiary: info?.validatorId ? getBeneficiaryForValidator(info.validatorId, network) : null,
      consensusSetSize: consensusIds.size,
      compositeScore: attributionComplete ? compositeScore : null,
      realizedApr,
      cumulativeBlocks: null,
      cumulativeTxs: null,
      stats: {
        attributionComplete,
        health: m.health,
        score: attributionComplete ? score : null,
        blocksProduced,
        totalTxs,
        sharePct: m.sharePct,
        participationPct: m.participationPct,
        participationLong: m.participationLong,        // parity with list-API
        ageSeconds: m.ageSeconds,
        lastBlockTs,
        firstBlockTs,
        isNewInWindow: m.isNewInWindow,
        activeWindowSeconds: Math.round(m.activeWindowSeconds),
      },
      context: {
        sampleSize: totalBlocks,
        producersInWindow,
        expectedGapSeconds: round1(m.expectedGapSeconds),
        personalGapSeconds: round1(m.personalGapSeconds),
        windowSeconds,
      },
      recentBlocks: myBlocks.slice(0, RECENT_SHOW),
      dataAsOf,
      attribution: { complete: attributionComplete, source: 'validator-reward-events', longWindow: 'unavailable', activeSetComplete },
      fetchedAt: Date.now(),
    };

    cache.set(cacheKey, { ts: Date.now(), data });
    return NextResponse.json(snapshotResponse(data));
  } catch (err) {
    return apiError(err, 500, `validators/${addr}`);
  }
}

function snapshotResponse(raw: unknown) {
  const data = raw as { network: NetworkId; source: string; dataAsOf: number; stats: { lastBlockTs: number; ageSeconds: number; health: import('@/lib/validatorMetrics').ValidatorHealth }; realizedApr: unknown; compositeScore: unknown };
  const now = Date.now();
  const registry = getRegistryStatus(data.network);
  const registryOnly = data.source === 'registry-only';
  const stale = !registry.complete || registry.stale || (!registryOnly && now - data.dataAsOf > 60_000);
  return { ...data, registry, receivedAt: now, stale,
    stats: { ...applyValidatorFreshness(data.stats, stale ? 0 : registryOnly ? now : data.dataAsOf, now),
      ...(stale ? { score: null } : {}) },
    ...(stale ? { realizedApr: null, compositeScore: null } : {}) };
}
