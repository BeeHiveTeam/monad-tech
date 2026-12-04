import { NextRequest, NextResponse } from 'next/server';
import { getBlockNumber } from '@/lib/rpc';
import { ensureRegistryLoaded, getChainDataById, getConsensusIds, getRegistryStatus } from '@/lib/validator-registry';
import { getValidatorInfo } from '@/lib/validator-monikers';
import { walletIds, readBalances, recentWithdrawals, asMon, publicId } from '@/lib/walletStaking';
import { NETWORKS, NetworkId } from '@/lib/networks';
import { apiError } from '@/lib/apiError';

export const dynamic = 'force-dynamic';

const ADDRESS_RE = /^0x[a-f0-9]{40}$/;
const _cache = new Map<string, { ts: number; data: Record<string, unknown> }>();
const _inFlight = new Map<string, Promise<Record<string, unknown>>>();
const MAX_CACHE_ENTRIES = 100;
const MAX_CONCURRENT_SCANS = 8;
const CACHE_TTL_MS = 60_000;

function pruneCache(now: number) {
  for (const [key, entry] of _cache) {
    if (now - entry.ts >= CACHE_TTL_MS) _cache.delete(key);
  }
  while (_cache.size > MAX_CACHE_ENTRIES) _cache.delete(_cache.keys().next().value!);
}

async function scan(network: NetworkId, rawAddr: string): Promise<Record<string, unknown>> {
  const rpcUrl = (network === 'testnet' && process.env.MONAD_RPC_URL)
    ? process.env.MONAD_RPC_URL
    : NETWORKS[network].rpc;
  // Metadata enriches names but never gates contract reads or position discovery.
  void ensureRegistryLoaded(rpcUrl, network).catch(() => undefined);
  const height = await getBlockNumber(network);
  const block = '0x'+height.toString(16);
  const wallet = BigInt(rawAddr);
  const deadline = Date.now()+25_000;
  const [positionsResult, withdrawals] = await Promise.all([
    scanPositions(network, wallet, block, deadline),
    recentWithdrawals(network, wallet, height),
  ]);
  return { ...positionsResult, network, address:rawAddr, blockNumber:String(height), withdrawals, fetchedAt:Date.now() };
}

async function scanPositions(network:NetworkId, wallet:bigint, block:string, deadline:number) {
  const discovery = await walletIds(network, wallet, block, deadline);
  const chainData = getChainDataById(network);
  const registry = getRegistryStatus(network);
  const consensus = getConsensusIds(network);
  const positions = [];
  let stake = BigInt(0), pending = BigInt(0), validatorsScanned = 0;
  for (let i=0; i<discovery.ids.length && Date.now()<deadline; i+=25) {
    const ids = discovery.ids.slice(i,i+25);
    const balances = await readBalances(network,wallet,block,ids);
    for (const [index,id] of ids.entries()) {
      const balance = balances[index];
      if (!balance) continue;
      validatorsScanned++;
      stake += balance.stake;
      pending += balance.pending;
      if (balance.stake + balance.pending === BigInt(0)) continue;
      const meta = chainData.get(Number(id));
      positions.push({
        validatorId:publicId(id),authAddress:meta?.authAddress ?? null,
        moniker:meta ? getValidatorInfo(meta.authAddress,network)?.moniker ?? null : null,
        commissionPct:meta?.commissionPct ?? null,
        isActiveSet:registry.complete && !registry.stale && consensus.size ? consensus.has(Number(id)) : null,
        stakeMon:asMon(balance.stake),stakeWei:String(balance.stake),pendingWei:String(balance.pending),
      });
    }
  }
  positions.sort((a,b)=>b.stakeMon-a.stakeMon);
  const validatorsFailed = discovery.ids.length-validatorsScanned;
  const complete = discovery.complete && validatorsFailed === 0;
  return {complete,partial:!complete,discoveryComplete:discovery.complete,
    registryStale:registry.stale, registryFetchedAt:registry.fetchedAt,
    positionCount:positions.length,positions,validatorsTotal:discovery.ids.length,validatorsScanned,validatorsFailed,
    totalStakeMon:asMon(stake),totalStakeWei:String(stake),totalPendingWei:String(pending),
    ...(!complete && !validatorsScanned ? {error:'Wallet positions could not be verified. Please retry.'} : {}),
  };
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const rawAddr = (sp.get('address') ?? '').toLowerCase();
  const rawNet = sp.get('network') ?? 'testnet';
  const network: NetworkId = (rawNet === 'mainnet' ? 'mainnet' : 'testnet');

  if (!ADDRESS_RE.test(rawAddr)) {
    return NextResponse.json({ error: 'Invalid address (expected 0x + 40 hex characters).' }, { status: 400 });
  }

  if (rawNet !== 'testnet' && rawNet !== 'mainnet') {
    return NextResponse.json({ error: 'Invalid network.' }, { status: 400 });
  }
  const cacheKey = `${network}:${rawAddr}`;
  pruneCache(Date.now());
  const cached = _cache.get(cacheKey);
  if (cached) {
    return NextResponse.json({ ...cached.data, cached: true }, {headers:{'Cache-Control':'no-store'}});
  }
  try {
    let pending = _inFlight.get(cacheKey);
    if (!pending) {
      if (_inFlight.size >= MAX_CONCURRENT_SCANS) {
        return NextResponse.json({ error: 'Scans are busy. Please retry shortly.' }, { status: 503 });
      }
      pending = scan(network, rawAddr);
      _inFlight.set(cacheKey, pending);
    }
    let data: Record<string, unknown>;
    try { data = await pending; }
    finally { if (_inFlight.get(cacheKey) === pending) _inFlight.delete(cacheKey); }
    // Never retain an incomplete, unavailable or warming-up portfolio as a
    // successful cached result. Concurrent same-wallet requests share work.
    if (data.complete === true && (data.withdrawals as {complete:boolean}).complete && !data.error) {
      pruneCache(Date.now());
      _cache.set(cacheKey, { ts: Date.now(), data });
      pruneCache(Date.now());
    }
    return NextResponse.json(data, {
      status: data.error ? 503 : data.building ? 202 : 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return apiError(err, 500, 'my-delegations/scan');
  }
}
