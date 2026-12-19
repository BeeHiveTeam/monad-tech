import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

function matches(value: string | null, expected: string | undefined): boolean {
  if (!expected?.trim() || !value) return false;
  const a = Buffer.from(value);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function requireOperator(req: Request): Response | null {
  const user = process.env.NODE_AUTH_USER;
  const pass = process.env.NODE_AUTH_PASSWORD;
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  if (!user?.trim() || !pass?.trim() || user.includes(':')) {
    return new Response('Operator access unavailable', { status: 503, headers });
  }
  const expected = 'Basic ' + Buffer.from(user + ':' + pass).toString('base64');
  if (matches(req.headers.get('authorization'), expected)) return null;
  headers.set('WWW-Authenticate', 'Basic realm="BeeHive Node Monitor", charset="UTF-8"');
  return new Response('Authentication required', { status: 401, headers });
}

export function internal(req: Request) {
  return matches(req.headers.get('x-internal-token'), process.env.INTERNAL_API_TOKEN);
}

export function clientAddress(req: Request) {
  const ip = req.headers.get('x-real-ip');
  if (!matches(req.headers.get('x-edge-token'), process.env.EDGE_PROXY_TOKEN)
      || !ip || ip.length > 45 || ip.includes('%') || !isIP(ip)) return 'unknown';
  return isIP(ip) === 6 ? new URL('http://[' + ip + ']').hostname : ip;
}
