'use client';
import { useState } from 'react';
import { useExplorerRecord } from '@/lib/useExplorerRecord';

export function formatMON(wei: string): string {
  const value = BigInt(wei);
  const fraction = (value%BigInt('1000000000000000000')).toString().padStart(18,'0').replace(/0+$/,'');
  return (value/BigInt('1000000000000000000')).toLocaleString('en-US') + (fraction ? '.'+fraction : '');
}
interface RequestRow {validatorId:string; requestId:number; amountWei:string; withdrawEpoch:string}
export interface WalletWithdrawalsData {fromBlock:string;toBlock:string;complete:boolean;positions:RequestRow[]}

export default function WalletWithdrawals({network,address,data}: {network:string;address:string;data:WalletWithdrawalsData}) {
  const [lookup,setLookup]=useState<string|null>(null);
  const {data:result,error,refreshing}=useExplorerRecord<RequestRow & {blockNumber:string}>(lookup);
  return <section className="card wallet-withdrawals">
    <h2>Withdrawals</h2>
    <p>Requests discovered in blocks {data.fromBlock}–{data.toBlock}, verified against the staking contract. A fully exited validator can still have an open withdrawal.</p>
    {!data.complete && <p role="status">Some recent requests could not be verified.</p>}
    {data.positions.length ? <ul>{data.positions.map(r=><li key={r.validatorId+'/'+r.requestId}>
      Validator #{r.validatorId} · request {r.requestId} · {formatMON(r.amountWei)} MON · deactivation epoch {r.withdrawEpoch}</li>)}</ul>
      : <p>{data.complete ? 'No outstanding requests found in this block range.' : 'No outstanding requests verified in this scan.'}</p>}
    <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
      setLookup('/api/my-delegations/withdrawal?'+new URLSearchParams({network,address,validator:String(f.get('validator')),request:String(f.get('request')),at:String(Date.now())}));}}>
      <label>Validator ID <input name="validator" inputMode="numeric" pattern="[1-9][0-9]{0,19}" required /></label>
      <label>Withdrawal ID <input type="number" name="request" min="0" max="255" required /></label>
      <button type="submit">Check a request from any block</button>
    </form>
    <div role="status">{error ? 'Unable to verify this request.' : refreshing ? 'Checking request…' : result ?
      `#${result.validatorId} · request ${result.requestId} · ${formatMON(result.amountWei)} MON outstanding at block ${result.blockNumber}` : ''}</div>
  </section>;
}
