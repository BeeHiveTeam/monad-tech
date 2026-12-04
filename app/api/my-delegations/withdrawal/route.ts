import { NextRequest, NextResponse } from 'next/server';
import { getBlockNumber } from '@/lib/rpc';
import { readRequests } from '@/lib/walletStaking';

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const wallet=p.get('address') ?? '', network=p.get('network') ?? 'testnet';
  const id=p.get('validator') ?? '', request=p.get('request') ?? '';
  if (!/^0x[\da-f]{40}$/i.test(wallet) || !/^[1-9]\d{0,19}$/.test(id) || BigInt(id)>=BigInt(1)<<BigInt(64) ||
      !/^\d{1,3}$/.test(request) || Number(request)>255 || !['mainnet','testnet'].includes(network)) {
    return NextResponse.json({error:'Invalid wallet, network, validator ID or withdrawal ID.'},{status:400});
  }
  try {
    const net = network === 'mainnet' ? network : 'testnet';
    const height=await getBlockNumber(net);
    const [row]=await readRequests(net,BigInt(wallet),'0x'+height.toString(16),[{validator:BigInt(id),request:Number(request)}]);
    if (!row) throw Error();
    return NextResponse.json({...row,blockNumber:String(height)},{headers:{'Cache-Control':'no-store'}});
  } catch {return NextResponse.json({error:'Withdrawal could not be verified.'},{status:503});}
}
