import { NextResponse } from 'next/server';
import { getRpcTargets } from '@/lib/rpcTargets';
import { getRpcSnapshot } from '@/lib/rpcMonitor';

export const dynamic = 'force-dynamic';

export async function GET() {
  const snap = getRpcSnapshot();
  return NextResponse.json({ ...snap, targets: await getRpcTargets() }, {
    headers: { 'Cache-Control': 'public, s-maxage=20, stale-while-revalidate=60' },
  });
}
