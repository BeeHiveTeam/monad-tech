import { rpcBatch } from './rpc';
import type { NetworkId } from './networks';

const contract = '0x0000000000000000000000000000000000001000';
const undelegateTopic = '0x3e53c8b91747e1b72a44894db10f2a45fa632b161fdcdd3a17bd6be5482bac62';
const maxId = (BigInt(1) << BigInt(64)) - BigInt(1);
export const word = (n: bigint) => n.toString(16).padStart(64,'0');
export const asMon = (wei: bigint) => Number(wei) / 1e18;
export const publicId = (id: bigint) => id <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(id) : String(id);
function words(raw: unknown) {
  if (typeof raw !== 'string' || !/^0x(?:[\da-f]{64})+$/i.test(raw)) return [];
  return raw.slice(2).match(/.{64}/g)!.map(x => BigInt('0x'+x));
}
function call(selector: string, args: bigint[], block: string) {
  return {method:'eth_call',params:[{to:contract,data:selector+args.map(word).join('')},block]};
}

// The cursor is an opaque validator ID in a linked list; it need not increase numerically.
export async function walletIds(network: NetworkId, wallet: bigint, block: string, deadline: number) {
  const ids = new Set<bigint>();
  const cursors = new Set<bigint>();
  let cursor = BigInt(0);
  while (Date.now() < deadline && !cursors.has(cursor) && cursors.size < 64) {
    cursors.add(cursor);
    const [raw] = await rpcBatch(network,[call('0x4fd66050',[wallet,cursor],block)]).catch(()=>[]);
    const [done,next,offset,length,...entries] = words(raw);
    if ((done !== BigInt(0) && done !== BigInt(1)) || next > maxId || offset !== BigInt(96) ||
        length !== BigInt(entries.length) || entries.some(id=>id===BigInt(0) || id>maxId || ids.has(id)) ||
        new Set(entries).size !== entries.length) break;
    for (const id of entries) ids.add(id);
    if (done === BigInt(1)) return {ids:[...ids],complete:true};
    if (!entries.length || next === BigInt(0)) break;
    cursor = next;
  }
  return {ids:[...ids],complete:false};
}

export async function readBalances(network: NetworkId, wallet: bigint, block: string, ids: bigint[]) {
  const rows = await rpcBatch(network,ids.map(id=>call('0x573c1ce0',[id,wallet],block))).catch(()=>[]);
  return ids.map((_,i)=>{
    const tuple = words(rows[i]);
    return tuple.length === 7 ? {stake:tuple[0], pending:tuple[3]+tuple[4]} : null;
  });
}

export interface WithdrawalKey { validator: bigint; request: number }
export async function readRequests(network: NetworkId, wallet: bigint, block: string, keys: WithdrawalKey[]) {
  const rows = await rpcBatch(network, keys.map(k=>call('0x56fa2045',[k.validator,wallet,BigInt(k.request)],block))).catch(()=>[]);
  return keys.map((k,i)=>{
    const tuple = words(rows[i]);
    return tuple.length === 3 ? {validatorId:String(k.validator),requestId:k.request,
      amountWei:String(tuple[0]),withdrawEpoch:String(tuple[2])} : null;
  });
}

// After a full exit the staking contract removes the ID from getDelegations.
// Discover recent request keys from indexed events, then read the live amount,
// including withdrawals for validators that no longer appear in walletIds.
export async function recentWithdrawals(network: NetworkId, wallet: bigint, height: bigint) {
  const walletTopic = '0x'+word(wallet);
  const from = height > BigInt(999) ? height-BigInt(999) : BigInt(0);
  const block = '0x'+height.toString(16);
  const calls = [];
  for (let first=from; first<=height; first+=BigInt(100)) {
    const last = first+BigInt(99) > height ? height : first+BigInt(99);
    calls.push({method:'eth_getLogs',params:[{address:contract,topics:[undelegateTopic,null,walletTopic],
      fromBlock:'0x'+first.toString(16),toBlock:'0x'+last.toString(16)}]});
  }
  const pages = await rpcBatch(network,calls).catch(()=>[]);
  const keys = new Map<string,WithdrawalKey>();
  let complete = true;
  for (let i=0;i<calls.length;i++) {
    const page = pages[i];
    if (!Array.isArray(page)) {complete=false;continue;}
    for (const log of page) {
      const validator = words(log?.topics?.[1])[0];
      const fields = words(log?.data);
      if (log?.address?.toLowerCase() !== contract || log?.topics?.[0] !== undelegateTopic ||
          log?.topics?.[2] !== walletTopic || !validator || validator>maxId || fields.length!==3 || fields[0]>BigInt(255)) {
        complete=false;continue;
      }
      keys.set(validator+'/'+fields[0],{validator,request:Number(fields[0])});
    }
  }
  const candidates = [...keys.values()];
  const positions = [];
  for (let i=0;i<candidates.length;i+=25) {
    for (const row of await readRequests(network,wallet,block,candidates.slice(i,i+25))) {
      if (!row) complete=false;
      else if (row.amountWei !== '0') positions.push(row);
    }
  }
  return {fromBlock:String(from),toBlock:String(height),complete,positions};
}
