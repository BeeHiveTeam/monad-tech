import { NextRequest } from 'next/server';
import { metricsHistory } from '@/lib/metricsHistory';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return metricsHistory(req, 'system');
}
