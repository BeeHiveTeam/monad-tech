import { readWsHistory } from '@/lib/wsHistory';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    // /api/node/* uses the same Basic authentication in proxy.ts as /node.
    if (!process.env.NODE_AUTH_USER || !process.env.NODE_AUTH_PASSWORD) throw Error();
    const data = await readWsHistory(new URL(request.url).searchParams.get('window') ?? '');
    return Response.json(data, { headers });
  } catch {
    return Response.json({ error: 'History unavailable' }, { headers, status: 503 });
  }
}
