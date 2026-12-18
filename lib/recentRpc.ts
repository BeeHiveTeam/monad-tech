import { MONAD_RPC_URL, MONAD_REFERENCE_RPC } from './config';

interface Block {
  number: string; timestamp: string; transactions: unknown[]; hash: string;
}
interface Entry {
  value?: Block[]; pending?: Promise<Block[]>; next: number;
}
const root = globalThis as typeof globalThis & { __recentBlocks?: Map<string, Entry> };
const entries = root.__recentBlocks ??= new Map<string, Entry>();

function fresh(block?: Block) {
  const age = Date.now() - Number(block?.timestamp) * 1000;
  return !!block && age >= -5000 && age < 20_000 && Number(block.number) > 0;
}

// A single in-flight request per window across server bundles. An unsuccessful
// attempt also consumes the budget, even if a page is refreshed repeatedly.
async function shared(key: string, ttl: number, load: () => Promise<Block[]>) {
  const state = entries.get(key) ?? { next: 0 };
  entries.set(key, state);
  if (state.pending) return state.pending;
  if (Date.now() < state.next) {
    if (state.value && fresh(state.value[0])) return state.value;
    throw new Error('Recent blocks unavailable');
  }
  state.pending = load().then(rows => {
    if (!fresh(rows[0])) throw new Error('Stale block sample');
    state.value = rows;
    return rows;
  }).finally(() => {
    state.next = Date.now() + ttl;
    state.pending = undefined;
  });
  return state.pending;
}

async function windowFrom(url: string, count: number, full: boolean, local: boolean) {
  const signal = AbortSignal.timeout(count > 25 ? 13_000 : 4500);
  async function post(data: unknown) {
    const response = await fetch(url, { method: 'POST', cache: 'no-store', signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    if (!response.ok) throw new Error('Block RPC unavailable');
    return response.json();
  }
  const request = (tag: string, id: number) => ({
    id, jsonrpc: '2.0', method: 'eth_getBlockByNumber', params: [tag, full],
  });
  const head: Block = (await post(request('latest', 1)))?.result;
  if (!fresh(head) || !Array.isArray(head.transactions)) throw new Error('Invalid RPC tip');
  const blocks = [head];
  const tip = Number(head.number);
  const step = local ? 20 : 9;
  for (let i = 1; i < count; i += step) {
    const batch = Array.from({ length: Math.min(count - i, step) }, (_, j) =>
      request('0x' + (tip - i - j).toString(16), i + j));
    const reply = await post(batch);
    if (!Array.isArray(reply)) throw new Error('Block batch unavailable');
    const rows = new Map<number, Block>(reply.map(r => [r.id, r.result]));
    for (const { id } of batch) {
      const row = rows.get(id);
      if (!row || Number(row.number) !== tip - id || !Array.isArray(row.transactions)) {
        throw new Error('Incomplete block sample');
      }
      blocks.push(row);
    }
    if (i + step < count && (count > 25 || !local)) await new Promise(resolve => setTimeout(resolve, local ? 200 : 550));
  }
  return blocks;
}

export async function recentTestnetBlocks(count: number, full: boolean) {
  const sample = count > 25;
  const local = MONAD_RPC_URL && MONAD_RPC_URL !== MONAD_REFERENCE_RPC;
  let blocks: Block[];
  try {
    if (!local) throw new Error('No dedicated endpoint');
    blocks = await shared(sample ? 'validators' : 'latest', sample ? 12_000 : 2500,
      () => windowFrom(MONAD_RPC_URL, sample ? count : 25, !sample, true));
  } catch {
    // All four endpoints share one small emergency batch. Never ask a
    // public provider for a 500-block validator scan.
    blocks = await shared('reserve', 5000, () => windowFrom(MONAD_REFERENCE_RPC, 10, true, false));
  }
  return blocks.slice(0, count).map(b => full || sample ? b : {
    ...b, transactions: b.transactions.map(tx => typeof tx === 'string' ? tx : (tx as {hash:string}).hash),
  });
}

// A single mainnet sample per refresh, shared by stats, blocks and transactions.
// Use short, paced batches so registry refreshes can run concurrently.
export async function recentMainnetBlocks(count: number, full: boolean, primary: string, alternate: () => string) {
  const rows = await shared('mainnet', 2500, async () => {
    try { return await windowFrom(primary, 25, true, false); }
    catch { return windowFrom(alternate(), 10, true, false); }
  });
  return rows.slice(0, count).map(b => full ? b : {
    ...b, transactions: b.transactions.map(tx => typeof tx === 'string' ? tx : (tx as {hash:string}).hash),
  });
}
