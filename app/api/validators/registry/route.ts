import { getInfra } from '@/lib/monadInfra';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const network = new URL(request.url).searchParams.get('network') ?? 'testnet';
  if (network !== 'testnet' && network !== 'mainnet') {
    return Response.json({ error: 'Unknown network' }, { status: 400 });
  }
  try {
    return Response.json(await getInfra(network), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'MonadInfra is unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
