import { NextRequest, NextResponse } from 'next/server';
import { apiError } from '@/lib/apiError';
import { getLatestBlocksBatched } from '@/lib/rpc';
import { NETWORKS, NetworkId } from '@/lib/networks';
import { getLatestBlocks as getRingBlocks } from '@/lib/wsBlockStream';

export const dynamic = 'force-dynamic';

interface OutTx {
  hash: string; from: string; to: string | null;
  value: string; blockNumber: number; gasPrice: string;
}

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('network') || 'testnet';
  if (!(raw in NETWORKS) || !NETWORKS[raw as NetworkId].active) {
    return NextResponse.json({ error: 'Invalid network' }, { status: 400 });
  }
  const network = raw as NetworkId;

  try {
    const MAX = 100;

    // Primary path: read txs from the WebSocket ring buffer. Blocks are
    // pre-enriched via background eth_getBlockByNumber(num, true) on each push,
    // so tx data (from/to/value/gasPrice) is already in RAM.
    //
    // Testnet-only — the ring is filled by our testnet WS subscription. Mainnet
    // falls through to the RPC fetch path so /api/transactions doesn't
    // intermittently leak testnet hashes into the mainnet view.
    const ring = network === 'testnet' ? getRingBlocks(28).filter(b => b.txs !== null).slice(0, 25) : [];
    const ringHasFullTxs = ring.length >= 25 && Date.now() - ring[0].timestamp * 1000 <= 15_000;
    if (ringHasFullTxs) {
      const txs: OutTx[] = [];
      for (const block of ring) {
        if (!block.txs) continue;
        for (const t of block.txs) {
          if (txs.length >= MAX) break;
          txs.push({
            hash: t.hash,
            from: t.from,
            to: t.to,
            value: (Number(BigInt(t.value)) / 1e18).toFixed(4),
            blockNumber: t.blockNumber,
            gasPrice: (Number(BigInt(t.gasPrice)) / 1e9).toFixed(2),
          });
        }
        if (txs.length >= MAX) break;
      }
      return NextResponse.json({ transactions: txs, source: 'ws-ring' }, {
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    // Fallback path (cold ring): fetch via RPC batch. Same as pre-WS migration.
    const rawBlocks = await getLatestBlocksBatched(network, 25, true) as Array<{ transactions?: unknown[] }>;
    const txs: OutTx[] = [];
    if (!rawBlocks.length) throw new Error('No current blocks');
    for (const block of rawBlocks) {
      if (!Array.isArray(block.transactions)) continue;
      for (const tx of block.transactions as {
        hash: string; from: string; to: string | null;
        value: string; blockNumber: string; gasPrice: string;
      }[]) {
        if (txs.length >= MAX) break;
        txs.push({
          hash: tx.hash,
          from: tx.from,
          to: tx.to,
          value: (Number(BigInt(tx.value || '0x0')) / 1e18).toFixed(4),
          blockNumber: parseInt(tx.blockNumber, 16),
          gasPrice: (Number(BigInt(tx.gasPrice || '0x0')) / 1e9).toFixed(2),
        });
      }
      if (txs.length >= MAX) break;
    }
    return NextResponse.json({ transactions: txs, source: 'rpc-fallback' }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return apiError(err, 503, 'transactions');
  }
}
