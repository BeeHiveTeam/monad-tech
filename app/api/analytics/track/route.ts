import { influxFetch } from '@/lib/influxFetch';
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import os from 'os';
import { INFLUX_DB } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Privacy: we hash the IP with a daily-rotating salt so the same visitor
// deduplicates within a day but cannot be correlated across days.
//
// Salt resolution order:
//   1. ANALYTICS_SALT env var (preferred — set explicitly per deployment)
//   2. SHA-256(hostname) derived stably from the OS install
// We deliberately don't fall through to NODE_AUTH_PASSWORD anymore — that
// coupling was an oversight and would expose the auth password's hash domain
// to anyone with sufficient analytics output to bruteforce.
const SALT_BASE = process.env.ANALYTICS_SALT
  || crypto.createHash('sha256').update(`monad-stats-analytics:${os.hostname()}`).digest('hex');

function todayStr(): string {
  // UTC day key, rotates at midnight
  return new Date().toISOString().slice(0, 10);
}

function anonId(ip: string, ua: string): string {
  const h = crypto.createHash('sha256');
  h.update(SALT_BASE);
  h.update('|');
  h.update(todayStr());
  h.update('|');
  h.update(ip);
  h.update('|');
  h.update(ua);
  return h.digest('hex').slice(0, 16);
}

function parseBrowser(ua: string): string {
  // Some crawlers include a full Chrome user agent before identifying themselves.
  if (!ua || /bot\b|spider|crawl|slurp|headless|preview|lighthouse|monitor|facebookexternal|wget|curl|python|go-http|puppeteer|playwright|scan|phantom/i.test(ua)) return 'Bot';
  if (/\bEdg\//.test(ua)) return 'Edge';
  if (/\bOPR\/|\bOpera\//.test(ua)) return 'Opera';
  if (/\bFirefox\//.test(ua)) return 'Firefox';
  if (/\bChrome\//.test(ua) && !/\bChromium\//.test(ua)) return 'Chrome';
  if (/\bSafari\//.test(ua) && !/\bChrome\//.test(ua)) return 'Safari';
  return 'Other';
}

function parseDevice(ua: string): string {
  if (!ua) return 'unknown';
  if (/\bMobile\b|\bAndroid\b/i.test(ua) && !/\bTablet\b|\biPad\b/i.test(ua)) return 'mobile';
  if (/\biPad\b|\bTablet\b/i.test(ua)) return 'tablet';
  return 'desktop';
}

function parseOs(ua: string): string {
  if (!ua) return 'unknown';
  if (/\bWindows NT\b/.test(ua)) return 'Windows';
  if (/\bMac OS X\b/.test(ua)) return 'macOS';
  if (/\bAndroid\b/.test(ua)) return 'Android';
  if (/\biPhone OS\b|\biPad\b/.test(ua)) return 'iOS';
  if (/\bLinux\b/.test(ua)) return 'Linux';
  return 'Other';
}

// Both `path` and `referrer` end up as InfluxDB TAGS, and this endpoint is unauthenticated.
// Tag values define series cardinality, so anything caller-controlled that reaches them is an
// unbounded-series vector: 200-char arbitrary paths at will. Collapsing dynamic segments was not
// enough — any path that matched none of the patterns passed through verbatim.
// Known routes are kept as-is; everything else collapses to '/other'.
// Taken from the actual route directories under app/, not from memory.
const KNOWN_PATHS = new Set([
  '/overview', '/validators/registry', '/validators/compare', '/network/concentration',
  '/tools/monitoring', '/tools/monad-tools', '/tools/rpcs', '/tools/scripts', '/tools/validator-guide',
  '/', '/address', '/admin', '/beehive', '/block', '/delegate', '/incidents',
  '/my-delegations', '/network', '/node', '/tools', '/tx', '/validators',
]);

function normalizePath(p: string): string {
  // Strip query/hash first — they are caller-controlled too.
  const clean = p.split('?')[0].split('#')[0];
  if (KNOWN_PATHS.has(clean)) return clean;
  // Collapse the WHOLE path under a dynamic prefix, not just its first segment. Matching
  // [^/?#]+ left everything after it intact — /block/1/AAAA became /block/:n/AAAA, which then
  // passed the startsWith() gate below and was written verbatim. 5000 crafted paths produced
  // 5000 distinct tags, so the unbounded-cardinality vector this function exists to close was
  // still wide open.
  const collapsed = clean
    .replace(/^\/block\/.*/, '/block/:n')
    .replace(/^\/tx\/.*/, '/tx/:hash')
    .replace(/^\/validators\/.*/, '/validators/:addr')
    .replace(/^\/address\/.*/, '/address/:addr');
  if (collapsed.startsWith('/block/:n') || collapsed.startsWith('/tx/:hash')
      || collapsed.startsWith('/validators/:addr') || collapsed.startsWith('/address/:addr')) {
    return collapsed;
  }
  return '/other';
}

// Referrer hostnames are equally caller-controlled. Bound the distinct set: once the cap is hit
// everything new becomes 'other', so a flood cannot keep minting series.
const REFERRER_CAP = 300;
const _seenReferrers = new Set<string>();
function boundReferrer(host: string): string {
  if (_seenReferrers.has(host)) return host;
  if (_seenReferrers.size >= REFERRER_CAP) return 'other';
  _seenReferrers.add(host);
  return host;
}

function normalizeReferrer(r: string | null): string {
  if (!r) return 'direct';
  try {
    const u = new URL(r);
    if (u.hostname === 'monad-tech.bee-hive.work') return 'internal';
    if (u.hostname === 'bee-hive.work' || u.hostname === 'www.bee-hive.work') return 'bee-hive.work';
    if (u.hostname === 'monad-tech.com' || u.hostname.endsWith('.monad-tech.com')) return 'internal';
    if (!/^[a-z0-9.-]{1,64}$/i.test(u.hostname)) return 'other';
    return boundReferrer(u.hostname.toLowerCase());
  } catch {
    return 'unknown';
  }
}

function influxEscapeTag(s: string): string {
  // InfluxDB line protocol: escape commas, equal signs, spaces
  return s.replace(/([,=\s])/g, '\\$1');
}

async function influxWrite(line: string): Promise<void> {
  try {
    await influxFetch(`/write?db=${INFLUX_DB}&precision=ms`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      body: line,
      signal: AbortSignal.timeout(3_000),
    });
  } catch { /* fire-and-forget */ }
}

interface TrackBody {
  path?: string;
  referrer?: string | null;
  title?: string;
  screen?: string;      // e.g. "1920x1080"
}

export async function POST(req: NextRequest) {
  let body: TrackBody;
  try {
    body = await req.json() as TrackBody;
  } catch {
    return NextResponse.json({ error: 'bad body' }, { status: 400 });
  }

  // Sanitize inputs
  if (!body || (body.path != null && typeof body.path !== 'string') ||
      (body.referrer != null && typeof body.referrer !== 'string')) {
    return NextResponse.json({ error: 'bad body' }, { status: 400 });
  }
  const rawPath = (body.path || '/').slice(0, 200);
  const path = normalizePath(rawPath);
  const referrer = normalizeReferrer(body.referrer ?? null).slice(0, 80);

  const ua = (req.headers.get('user-agent') || '').slice(0, 300);
  const browser = parseBrowser(ua);
  const device  = parseDevice(ua);
  const os      = parseOs(ua);
  // Bots don't count
  if (browser === 'Bot') return NextResponse.json({ ok: true, skipped: 'bot' });

  // IP: prefer CF-Connecting-IP, then X-Forwarded-For, then direct.
  const ip = (req.headers.get('cf-connecting-ip')
    || req.headers.get('x-real-ip')
    || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || '0.0.0.0').slice(0, 64);

  // CF-IPCountry is set by Cloudflare if the site is proxied through it.
  const code = req.headers.get('cf-ipcountry') || '';
  const country = /^[A-Z]{2}$/.test(code) ? code : 'XX';

  const visitor = anonId(ip, ua);

  // InfluxDB line protocol: measurement,tag1=v1,tag2=v2 field=value timestamp
  const line =
    `monad_analytics,` +
    `path=${influxEscapeTag(path)},` +
    `referrer=${influxEscapeTag(referrer)},` +
    `country=${influxEscapeTag(country)},` +
    `browser=${influxEscapeTag(browser)},` +
    `os=${influxEscapeTag(os)},` +
    `device=${influxEscapeTag(device)} ` +
    `visits=1i,visitor="${visitor}" ${Date.now()}`;

  // fire-and-forget so we never block the user's page load
  influxWrite(line);

  return NextResponse.json({ ok: true });
}
