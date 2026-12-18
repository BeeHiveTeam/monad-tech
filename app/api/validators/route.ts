import { NextRequest, NextResponse } from 'next/server';
import { getValidatorSample, hasValidatorRingSample, operatorBlockStats, SAMPLE_BLOCKS } from '@/lib/validatorSample';
import { NETWORKS, NetworkId } from '@/lib/networks';
import { getValidatorInfo } from '@/lib/validator-monikers';
import { ensureRegistryLoaded, getRegistryEntries, getRegistryStatus } from '@/lib/validator-registry';
import { setListResult } from '@/lib/listResultCache';
import { getAggregateState } from '@/lib/wsBlockStream';
import { getBeneficiaryForValidator } from '@/lib/beneficiaryMap';
import { computeValidatorMetrics, computeTotalActiveStake, isInActiveSet, computeAuthStake, computeRealizedApr, applyValidatorFreshness } from '@/lib/validatorMetrics';

export const dynamic = 'force-dynamic';

// FRESH_TTL 15min: validator stake/commission/registry don't change every 5min.
// On testnet specifically, the only meaningful change is block-production
// activity which the sample window refreshes anyway.
// Was 5min — refresh storms every 6min were caused by tickValidatorSetTracker
// (60s tick) repeatedly hitting the cache miss boundary.
const FRESH_TTL_MS = 15 * 60_000;
interface CacheEntry {
  ts: number;
  data: unknown;
}
const cache = new Map<NetworkId, CacheEntry>();
const refreshing = new Map<NetworkId, Promise<void>>();

async function computeValidators(network: NetworkId) {
  // Testnet uses our own validator (faster + higher limits) when MONAD_RPC_URL
  // is set; mainnet always goes through the public RPC configured in
  // NETWORKS.mainnet.rpc until we run our own mainnet node.
  const rpcUrl = (network === 'testnet' && process.env.MONAD_RPC_URL)
    ? process.env.MONAD_RPC_URL
    : NETWORKS[network].rpc;
  await ensureRegistryLoaded(rpcUrl, network);

  const { source, registry, chainData, consensusIds, activeSetComplete, attributionComplete,
    byOperator, producersInWindow, sampleSize, newestTs, oldestTs, windowSeconds, expectedGap, dataAsOf,
  } = await getValidatorSample(network, false);
  const addresses = new Set(byOperator.keys());
  const registered = getRegistryEntries(network);
  for (const info of registered) {
    const address = info.authAddress.toLowerCase();
    if (address && address !== '0x0000000000000000000000000000000000000000') addresses.add(address);
  }
  const useCanonicalSet = consensusIds.size > 0;
  const totalActiveStake = computeTotalActiveStake(chainData, consensusIds);

  // Persisted WS counts are keyed by beneficiary, not validator identity. Shared,
  // changed and zero beneficiaries cannot safely be assigned retrospectively.
  const aggregateState = network === 'testnet' ? getAggregateState() : null;

  const validators = Array.from(addresses)
    .map(address => {
      const v = { address, ...operatorBlockStats(byOperator.get(address)) };
      const info = getValidatorInfo(v.address, network);
      // Auth-level stake rollup. v.address is the operator's authAddress;
      // their effective stake is the sum across every validator ID they own.
      // For single-ID operators this matches info.stakeMon exactly. For
      // multi-ID operators (Category Labs has 4 IDs at 25M MON each = 100M)
      // the rollup is what matches the rolled-up blocksProduced count.
      const auth = computeAuthStake(v.address, chainData, consensusIds);
      const stakeMon = auth.validatorIds.length > 0 ? auth.stakeMon : (info?.stakeMon ?? null);
      const isActiveSet = auth.activeIds.length > 0
        ? true
        : isInActiveSet(info?.validatorId, stakeMon, consensusIds);
      const benef = info?.validatorId ? getBeneficiaryForValidator(info.validatorId, network) : null;

      // Single source of truth for ageSeconds, activeRatio, expectedGap,
      // personalGap, participationPct, participationLong, health, sharePct.
      // /api/validators/[address] calls the same helper so list and detail
      // can never drift again. See [[validator-participation-divergence-2026-05-01]].
      const m = computeValidatorMetrics({
        blocksProduced: v.blocksProduced,
        attributionComplete,
        firstBlockTs: v.firstBlockTs,
        lastBlockTs: v.lastBlockTs,
        newestTs,
        oldestTs,
        windowSeconds,
        totalBlocks: sampleSize,
        producersInWindow,
        stakeMon: auth.consensusStakeMon,
        isActiveSet,
        totalActiveStake,
        cumulativeBlocksObserved: null,
        cumulativeMinerBlocks: null,
      });

      // Realized APR derived from stake-share × participation × per-block reward.
      // Delegator APR is what someone delegating to this validator earns net of
      // commission. See computeRealizedApr JSDoc + memory [[validator-realized-apr]].
      const apr = computeRealizedApr({
        stakeMon: auth.consensusStakeMon,
        totalActiveStake,
        commissionPct: auth.consensusCommissionPct,
        participationPct: m.participationPct,
        participationLong: m.participationLong,
        isActiveSet,
      });

      return {
        ...v,
        moniker: info?.moniker ?? null,
        stakeMon,
        currentStakeMon: auth.currentStakeMon,
        consensusStakeMon: auth.consensusStakeMon,
        consensusCommissionPct: auth.consensusCommissionPct,
        validatorIds: auth.validatorIds,           // every ID under this auth (1 for single-ID operators)
        activeValidatorIds: auth.activeIds,
        activeValidatorIdsCount: auth.activeIds.length,
        commissionPct: info?.commissionPct ?? null,
        // `registered` — entry exists in the on-chain staking precompile
        // registry (matched via authAddress lookup, possibly via the
        // beneficiaryMap if block.miner != authAddress).
        registered: info != null,
        isActiveSet,
        // Beneficiary = block.miner address as set by operator in node.toml.
        // Equal to authAddress for most validators, separate wallet for some,
        // 0x0 for those who left it unconfigured.
        beneficiary: benef,
        sharePct: m.sharePct,
        ageSeconds: m.ageSeconds,
        participationPct: m.participationPct,        // short window (high variance)
        participationLong: m.participationLong,      // cumulative since process start (stable)
        // Cumulative blocks/txs since aggregator started (process boot).
        // Useful for "long-running performance" view of a validator.
        cumulativeBlocks: null,
        cumulativeTxs: null,
        attributionComplete,
        longWindowStatus: 'unavailable-beneficiary-history',
        // Realized APR: aprDelegator = net of commission (delegator earns this),
        // aprGross = block-reward yield against stake before commission split.
        aprDelegator: apr?.aprDelegator ?? null,
        aprGross: apr?.aprGross ?? null,
        aprMethodology: apr?.methodology ?? null,
        health: m.health,
        isNewInWindow: m.isNewInWindow,
        activeWindowSeconds: Math.round(m.activeWindowSeconds),
      };
    })
    .sort((a, b) => b.blocksProduced - a.blocksProduced);

  // Counts:
  //   activeValidators        — protocol-level ACTIVE_VALSET_SIZE = consensusIds.size
  //                             (= 200 on testnet). This matches Monad's documented
  //                             active set and what other dashboards show.
  //   activeOperators         — distinct authAddresses in the active set. Lower
  //                             than activeValidators when an operator runs
  //                             multiple validator IDs sharing one authAddress
  //                             (e.g. Category Labs has 4 IDs at 25M MON each
  //                             under address 0xfa0345...). Use this when the
  //                             question is "how many independent operators".
  //   producersInWindow       — validators that produced at least one block in
  //                             the sample. Always <= activeOperators (rows in
  //                             the table) since the table dedups by address.
  //   registeredCount         — total entries in the staking precompile registry.
  //                             Includes pending/inactive registered validators.
  //   totalKnown              — union of producers + registered (current legacy
  //                             `totalValidators`). Kept for backwards-compat.
  const activeOperators = validators.filter(v => v.isActiveSet).length;
  // Audit-pass M1 fix: previously reported `consensusIds.size` (e.g. 200 on
  // mainnet) but on mainnet the precompile is in a partial-rollout state —
  // only 135 of 200 consensus IDs return data from getValidator(). UI showed
  // "200 active" but table had 135 rows. Now report IDs that are BOTH in the
  // consensus set AND have on-chain data. consensusSetSize is exposed
  // separately for the canonical claimed size.
  const activeIdsWithData = useCanonicalSet
    ? [...consensusIds].filter(id => chainData.has(id)).length
    : 0;
  const activeValidators = useCanonicalSet ? activeIdsWithData : activeOperators;
  const consensusSetPartial = useCanonicalSet && activeIdsWithData < consensusIds.size;
  const registeredCount = registered.length;

  return {
    network,
    source,
    registry,
    building: !registry.complete,
    sampleSize,
    registryObservedAt: registry.fetchedAt,
    sampleStart: oldestTs ? oldestTs * 1000 : null,
    sampleEnd: newestTs ? newestTs * 1000 : null,
    activeValidators,
    activeOperators,                                // distinct authAddresses (≤ activeValidators)
    consensusSetSize: consensusIds.size,            // canonical (0 = falling back to stake threshold)
    activeIdsWithData,                              // IDs that are in consensus AND have decoded chain data
    consensusSetPartial,                            // true when activeIdsWithData < consensusSetSize (mainnet rollout)
    activeSetSource: useCanonicalSet ? 'consensus-precompile' : 'stake-threshold-fallback',
    producersInWindow,
    registeredCount,  // distinct registered authorization addresses (legacy API field)
    registeredIds: chainData.size,
    totalValidators: validators.length,             // legacy / backwards-compat
    totalKnown: validators.length,                  // explicit name
    totalActiveStakeMon: totalActiveStake == null ? null : Math.round(totalActiveStake),
    windowSeconds,
    expectedGapSeconds: Math.round(expectedGap * 10) / 10,
    // Cumulative stream stats — supports the long-window participation values
    // on each validator (participationLong + cumulativeBlocks).
    aggregate: {
      identity: 'raw-beneficiary-not-validator',
      available: aggregateState != null,
      windowSec: Math.round((aggregateState?.windowMs ?? 0) / 1000),
      totalBlocksObserved: (aggregateState?.totalBlocks ?? 0),
      totalTxsObserved: (aggregateState?.totalTxs ?? 0),
      uniqueMiners: (aggregateState?.uniqueMiners ?? 0),
      firstBlock: (aggregateState?.firstBlock ?? null),
    },
    updatedAt: Date.now(),
    dataAsOf,
    attribution: { complete: attributionComplete, source: 'validator-reward-events', longWindow: 'unavailable', activeSetComplete },
    validators,
  };
}

function snapshotResponse(raw: unknown) {
  const data = raw as Awaited<ReturnType<typeof computeValidators>>;
  const now = Date.now();
  const dataAsOf = data.dataAsOf;
  const registry = getRegistryStatus(data.network);
  const registryOnly = data.source === 'registry-only';
  const effectiveAsOf = registry.complete && !registry.stale ? (registryOnly ? now : dataAsOf) : 0;
  return { ...data, registry, dataAsOf, receivedAt: now,
    stale: !registry.complete || registry.stale || (!registryOnly && now - dataAsOf > 60_000), ageSeconds: Math.max(0, Math.floor((now - (dataAsOf || data.updatedAt)) / 1000)),
    validators: data.validators.map(v => applyValidatorFreshness(v, effectiveAsOf, now)) };
}

function refreshInBackground(network: NetworkId) {
  const pending = refreshing.get(network);
  if (pending) return pending;
  const task = computeValidators(network)
    .then(data => { cache.set(network, { ts: Date.now(), data }); setListResult(network, data); })
    .catch(err => { console.error('[validators] background refresh failed:', err); })
    .finally(() => { refreshing.delete(network); });
  refreshing.set(network, task);
  return task;
}

// Warm up cache on server start
if (process.env.MONAD_BACKGROUND_DISABLED !== '1') refreshInBackground('testnet');

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('network') || 'testnet';
  if (!(raw in NETWORKS) || !NETWORKS[raw as NetworkId].active) {
    return NextResponse.json({ error: 'Invalid network' }, { status: 400 });
  }
  const network = raw as NetworkId;

  const cached = cache.get(network);
  const age = cached ? Date.now() - cached.ts : Infinity;

  const cachedSource = (cached?.data as { source?: string } | undefined)?.source;
  const ringReady = hasValidatorRingSample(network);
  const freshnessTtl = network === 'mainnet' ? FRESH_TTL_MS
    : (cachedSource === 'ws-ring') !== ringReady ? 0 : 20_000;
  if (cached && age < freshnessTtl) {
    return NextResponse.json(snapshotResponse(cached.data));
  }

  const updating = refreshInBackground(network);
  if (cached) {
    // A source transition or expired sample must not serve a frozen live window.
    if (network === 'testnet' && (!freshnessTtl || snapshotResponse(cached.data).stale)) await updating;
    const latest = cache.get(network) ?? cached;
    return NextResponse.json(snapshotResponse(latest.data), { headers: { 'Cache-Control': 'no-store' } });
  }

  // No cache at all — tell client we're building. Client retries on interval.
  return NextResponse.json({
    network,
    building: true,
    message: network === 'mainnet'
      ? 'Loading the mainnet validator registry…'
      : `Collecting validator sample (up to ${SAMPLE_BLOCKS} blocks)…`,
    validators: [],
    totalValidators: 0,
    sampleSize: 0,
    windowSeconds: 0,
    expectedGapSeconds: 0,
    updatedAt: Date.now(),
  }, { status: 202 });
}
