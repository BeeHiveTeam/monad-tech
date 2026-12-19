import { clientAddress, internal, requireOperator } from './lib/operatorAccess';
import { NextRequest, NextResponse } from 'next/server';

// ---------------------------------------------------------------------------
// Rate limiting — sliding window, in-memory (single PM2 fork process)
// ---------------------------------------------------------------------------
// The home page polls /api/stats, /api/blocks, /api/transactions every 4s plus
// /api/tps-timeline every 2s, /api/exec-stats/15s, /api/network-health, etc.
// A single honest viewer generates ~80 req/min. Cap at 300/min so 3+ tabs or
// multiple users behind the same NAT can coexist, while still blocking
// scrapers that pull >5 req/sec sustained.
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 300;

const ipLog = new Map<string, number[]>();

const MAX_CLIENTS = 4096;

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  // Insertion order tracks the last accepted request. Never evict a live quota.
  for (const [key, values] of ipLog) {
    if (values[values.length - 1] > cutoff) break;
    ipLog.delete(key);
  }
  if (!ipLog.has(ip) && ipLog.size >= MAX_CLIENTS) return true;
  const hits = (ipLog.get(ip) ?? []).filter(t => t > cutoff);
  if (hits.length >= RATE_LIMIT_MAX) return true;
  hits.push(now);
  ipLog.delete(ip);
  ipLog.set(ip, hits);
  return false;
}

function requiresAuth(pathname: string): boolean {
  return (
    pathname.startsWith('/node') ||
    pathname.startsWith('/api/node') ||
    pathname.startsWith('/admin') ||
    pathname.startsWith('/api/analytics/summary')
  );
}

// ---------------------------------------------------------------------------
// Proxy entry point
// ---------------------------------------------------------------------------
export const config = {
  matcher: [
    '/node/:path*',
    '/api/node/:path*',
    '/admin/:path*',
    '/api/analytics/summary/:path*',
    '/api/:path*',
  ],
};

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Rate limit all /api/* routes.
  if (pathname.startsWith('/api/')) {
    if (!internal(req) && isRateLimited(clientAddress(req))) {
      return new NextResponse('Too Many Requests', {
        status: 429,
        headers: {
          'Retry-After': '60',
          'Content-Type': 'text/plain',
          'Cache-Control': 'no-store',
        },
      });
    }
  }

  // Basic auth for internal routes.
  if (requiresAuth(pathname)) {
    const denied = requireOperator(req);
    if (denied) return denied;
    const response = NextResponse.next();
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
  return NextResponse.next();
}
