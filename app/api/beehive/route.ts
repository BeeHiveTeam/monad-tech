import { NextRequest, NextResponse } from 'next/server';
import { apiError } from '@/lib/apiError';
import { parsePrometheus, findLatest } from '@/lib/prom-parser';
import { NODE_METRICS_URL } from '@/lib/config';
import { BEEHIVE_TESTNET_ADDRESS } from '@/lib/beehive';
import { ensureRegistryLoaded, getChainDataById, getConsensusIds, getRegistryStatus } from '@/lib/validator-registry';
import { computeAuthStake } from '@/lib/validatorMetrics';

export const dynamic = 'force-dynamic';

const PROM_URL = process.env.PROM_URL || NODE_METRICS_URL;
const LOCAL_RPC_URL = process.env.MONAD_RPC_URL || 'https://testnet-rpc.monad.xyz';

// Returns live infra stats for our own BeeHive validator node: client version,
// block height, peer count, uptime, node identity. This is the data source for
// the public-facing /beehive page.
export async function GET(req: NextRequest) {
  // Our validator + its otelcol/Prometheus are testnet-only. Never serve these
  // testnet figures under a mainnet request — return coming-soon instead.
  const network = req.nextUrl.searchParams.get('network') ?? 'testnet';
  if (network === 'mainnet') {
    return NextResponse.json(
      { network: 'mainnet', comingSoon: true, operator: 'BeeHive' },
      { headers: { 'Cache-Control': 'public, s-maxage=60' } },
    );
  }
  try {
    const [promRes, rpcRes] = await Promise.allSettled([
      fetch(PROM_URL, { signal: AbortSignal.timeout(5_000), cache: 'no-store' }),
      // Our own RPC's tip is the truthful "current height" — the Prometheus
      // metric `monad_execution_ledger_block_num` lags by 5-8 blocks due to
      // otelcol scrape + journal propagation. Using RPC avoids showing a
      // misleading "Δ -6 vs network" on a node that's actually in sync.
      fetch(LOCAL_RPC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
        signal: AbortSignal.timeout(5_000),
        cache: 'no-store',
      }),
    ]);

    if (promRes.status !== 'fulfilled' || !promRes.value.ok) {
      return NextResponse.json({ error: `Prometheus unreachable` }, { status: 502 });
    }
    const text = await promRes.value.text();
    const samples = parsePrometheus(text);

    // Node identity lives in labels on monad_node_info
    const nodeInfo = findLatest(samples, 'monad_node_info');
    const clientVersion = nodeInfo?.labels?.service_version ?? null;
    const serviceName = nodeInfo?.labels?.service_name ?? null;
    const network = nodeInfo?.labels?.network ?? 'testnet';

    // Prometheus tells us committed-to-ledger height (slightly lagged by
    // export pipeline). The RPC call above gives us the real-time tip.
    const execLedgerHeight = findLatest(samples, 'monad_execution_ledger_block_num')?.value ?? 0;

    let rpcHeight = 0;
    if (rpcRes.status === 'fulfilled' && rpcRes.value.ok) {
      try {
        const j = await rpcRes.value.json() as { result?: string };
        if (j.result) rpcHeight = parseInt(j.result, 16);
      } catch { /* fall through with 0 */ }
    }
    // Prefer the RPC height when available; fall back to Prometheus if RPC
    // didn't respond (e.g. during a brief network blip).
    const blockNum = rpcHeight > 0 ? rpcHeight : execLedgerHeight;

    const numCommits = findLatest(samples, 'monad_execution_ledger_num_commits')?.value ?? null;
    const numTxCommits = findLatest(samples, 'monad_execution_ledger_num_tx_commits')?.value ?? null;
    const peers = findLatest(samples, 'monad_peer_disc_num_peers')?.value ?? 0;
    const pendingPeers = findLatest(samples, 'monad_peer_disc_num_pending_peers')?.value ?? 0;
    const upstreamValidators = findLatest(samples, 'monad_peer_disc_num_upstream_validators')?.value ?? 0;

    // Sample timestamp — used as "last heartbeat from our node"
    const lastSeenMs = nodeInfo?.timestampMs ?? Date.now();

    await ensureRegistryLoaded(LOCAL_RPC_URL, 'testnet');
    const registry = getRegistryStatus('testnet');
    const auth = computeAuthStake(BEEHIVE_TESTNET_ADDRESS, getChainDataById('testnet'), getConsensusIds('testnet'));
    const registered = registry.complete ? auth.validatorIds.length > 0 : null;
    const chain = getChainDataById('testnet').get(auth.validatorIds[0]);
    const validator = {
      address: BEEHIVE_TESTNET_ADDRESS,
      ids: auth.validatorIds,
      registered,
      isActiveSet: registry.complete ? auth.activeIds.length > 0 : null,
      currentStakeMon: registered ? auth.currentStakeMon : null,
      snapshotStakeMon: registered ? auth.stakeMon : null,
      commissionPct: chain?.commissionPct ?? null,
      stale: registry.stale,
      fetchedAt: registry.fetchedAt,
    };
    const configured = {
      validatorAddress: BEEHIVE_TESTNET_ADDRESS,
      commissionPct: Number(process.env.BEEHIVE_COMMISSION_PCT ?? '5'),
      minDelegation: Number(process.env.BEEHIVE_MIN_DELEGATION ?? '100'),
      twitter: process.env.BEEHIVE_TWITTER ?? 'BeeHive_NT',
      discord: process.env.BEEHIVE_DISCORD ?? 'mav3rick_iphone',
      // Direct-link target for Discord. Priority order:
      //   1. BEEHIVE_DISCORD_URL — explicit URL (e.g. server invite like
      //      https://discord.gg/XXXXX or profile https://discord.com/users/<user_id>)
      //   2. BEEHIVE_DISCORD_USER_ID — numeric ID → builds profile URL
      //   3. null — client falls back to copy-username-to-clipboard
      discordUrl: process.env.BEEHIVE_DISCORD_URL
        ?? (process.env.BEEHIVE_DISCORD_USER_ID
            ? `https://discord.com/users/${process.env.BEEHIVE_DISCORD_USER_ID}`
            : null),
      website: process.env.BEEHIVE_WEBSITE ?? 'https://bee-hive.work',
    };

    return NextResponse.json({
      operator: 'BeeHive',
      network,
      serviceName,
      clientVersion,
      ourBlockHeight: Math.round(blockNum),
      commits: {
        totalBlocks: numCommits == null ? null : Math.round(numCommits),
        totalTxs: numTxCommits == null ? null : Math.round(numTxCommits),
      },
      peers: {
        active: Math.round(peers),
        pending: Math.round(pendingPeers),
        upstreamValidators: Math.round(upstreamValidators),
      },
      lastSeenMs,
      configured,
      validator,
      fetchedAt: Date.now(),
    }, {
      headers: { 'Cache-Control': 'public, s-maxage=10, stale-while-revalidate=30' },
    });
  } catch (err) {
    return apiError(err, 500, 'beehive');
  }
}
