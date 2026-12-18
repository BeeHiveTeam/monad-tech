import { getBeneficiaryMapState, getValidatorIdForBlock, recordBeneficiary } from '@/lib/beneficiaryMap';
import { getBlockCache, setBlockCache, type RawBlock } from '@/lib/block-cache';
import type { NetworkId } from '@/lib/networks';
import { getLatestBlocksBatched } from '@/lib/rpc';
import { getChainDataById, getConsensusIds, getRegistryStatus } from '@/lib/validator-registry';
import { getLatestBlocks as getRingBlocks } from '@/lib/wsBlockStream';

export const SAMPLE_BLOCKS = 500;
const MIN_RING_BLOCKS = 100;

function scannerHeight(network: NetworkId) {
  const scanner = getBeneficiaryMapState(network);
  return scanner.highestBlock > 0 && scanner.ageMs >= 0 && scanner.ageMs < 60_000
    ? scanner.highestBlock : null;
}

function ringSample(height: number | null) {
  const rows = height === null ? [] : getRingBlocks(1000)
    .filter(b => b.txs !== null && b.number <= height).slice(0, SAMPLE_BLOCKS);
  return rows.length && Date.now() - rows[0].timestamp * 1000 < 45_000 ? rows : [];
}

export function hasValidatorRingSample(network: NetworkId) {
  return network === 'testnet' && ringSample(scannerHeight(network)).length >= MIN_RING_BLOCKS;
}

let pendingRpc: Promise<RawBlock[]> | undefined;

async function readBlocks(network: NetworkId, reuseBlockCache: boolean) {
  if (network === 'mainnet') return { source: 'registry-only' as const, blocks: [] };

  const height = scannerHeight(network);
  const ring = ringSample(height);
  if (ring.length >= MIN_RING_BLOCKS) {
    const blocks = ring.map(b => ({
      number: '0x' + b.number.toString(16), timestamp: '0x' + b.timestamp.toString(16),
      miner: b.miner, hash: b.hash, transactions: b.txs!.map(t => t.hash),
    }));
    setBlockCache(network, blocks);
    return { source: 'ws-ring' as const, blocks };
  }

  let blocks = reuseBlockCache ? getBlockCache(network, 25_000) : null;
  if (blocks && Date.now() - Number(blocks[0]?.timestamp) * 1000 > 45_000) blocks = null;
  if (!blocks) {
    // Keep the validator RPC load bounded when list and detail refresh together.
    pendingRpc ??= getLatestBlocksBatched(network, SAMPLE_BLOCKS, false)
      .then(result => {
        const fetched = result as RawBlock[];
        setBlockCache(network, fetched);
        return fetched;
      }).finally(() => { pendingRpc = undefined; });
    blocks = await pendingRpc;
  }
  const attributed = height === null ? [] : blocks.filter(b => Number(b.number) <= height);
  return { source: 'rpc-sample' as const,
    blocks: attributed.length && Date.now() - Number(attributed[0].timestamp) * 1000 <= 45_000
      ? attributed : blocks };
}

interface SampleBlock {
  number: number;
  timestamp: number;
  txCount: number | null;
  hash: string;
}

export async function getValidatorSample(network: NetworkId, reuseBlockCache: boolean) {
  const { source, blocks } = await readBlocks(network, reuseBlockCache);
  const chainData = getChainDataById(network);
  const consensusIds = getConsensusIds(network);
  const registry = getRegistryStatus(network);
  const activeSetComplete = consensusIds.size > 0 && [...consensusIds].every(id => chainData.has(id));
  const byOperator = new Map<string, SampleBlock[]>();
  let attributionComplete = registry.complete && !registry.stale && activeSetComplete && blocks.length > 0;
  let newestTs = 0;
  let oldestTs = 0;
  for (const b of blocks) {
    const number = parseInt(b.number, 16);
    const timestamp = parseInt(b.timestamp, 16);
    newestTs = Math.max(newestTs, timestamp);
    oldestTs = oldestTs === 0 ? timestamp : Math.min(oldestTs, timestamp);
    const id = getValidatorIdForBlock(number, network);
    const owner = id === null ? undefined : chainData.get(id)?.authAddress.toLowerCase();
    if (id !== null && b.miner) recordBeneficiary(id, b.miner, network);
    if (!owner) {
      attributionComplete = false;
      continue;
    }
    const group = byOperator.get(owner) ?? [];
    group.push({ number, timestamp, txCount: Array.isArray(b.transactions) ? b.transactions.length : null, hash: b.hash });
    byOperator.set(owner, group);
  }
  for (const group of byOperator.values()) group.sort((a, b) => b.number - a.number);
  const sampleSize = blocks.length;
  const windowSeconds = Math.max(1, newestTs - oldestTs);
  const producersInWindow = byOperator.size;
  const expectedGap = producersInWindow > 0 ? windowSeconds * producersInWindow / sampleSize : 60;
  const dataAsOf = source === 'registry-only' ? (registry.fetchedAt ?? 0) : newestTs * 1000;
  return { source, chainData, consensusIds, registry, activeSetComplete, attributionComplete, byOperator,
    sampleSize, producersInWindow, windowSeconds, expectedGap, dataAsOf, newestTs, oldestTs };
}

export function operatorBlockStats(blocks: SampleBlock[] = []) {
  const first = blocks[blocks.length - 1];
  const last = blocks[0];
  return {
    blocksProduced: blocks.length,
    firstBlockNumber: first?.number ?? 0, firstBlockTs: first?.timestamp ?? 0,
    lastBlockNumber: last?.number ?? 0, lastBlockTs: last?.timestamp ?? 0,
    totalTxs: blocks.reduce((total, b) => total + (b.txCount ?? 0), 0),
  };
}
