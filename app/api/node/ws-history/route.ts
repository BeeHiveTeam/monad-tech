import { requireOperator } from '@/lib/operatorAccess';
import { readWsHistory } from '@/lib/wsHistory';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = requireOperator(request);
  if (denied) return denied;
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const data = await readWsHistory(new URL(request.url).searchParams.get('window') ?? '');
    return Response.json(data, { headers });
  } catch {
    return Response.json({ error: 'History unavailable' }, { headers, status: 503 });
  }
}
