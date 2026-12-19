import { influxFetch } from '@/lib/influxFetch';
import { NextRequest, NextResponse } from 'next/server';

import { logWindow } from './logWindow';
import { requireOperator } from './operatorAccess';

const INFLUX_DB = process.env.INFLUX_DB || 'monad';

const RANGE_CONFIG: Record<string, { duration: string; interval: string }> = {
  '5m':  { duration: '5m',  interval: '10s' },
  '15m': { duration: '15m', interval: '30s' },
  '1h':  { duration: '1h',  interval: '1m'  },
  '6h':  { duration: '6h',  interval: '5m'  },
  '12h': { duration: '12h', interval: '10m' },
  '24h': { duration: '24h', interval: '15m' },
};

function msToInfluxInterval(ms: number): string {
  if (ms <= 30 * 60_000)  return '30s';
  if (ms <= 3 * 3600_000) return '1m';
  if (ms <= 12 * 3600_000) return '5m';
  if (ms <= 48 * 3600_000) return '15m';
  return '30m';
}

async function queryInflux(q: string): Promise<unknown[][]> {
  const res = await influxFetch(
    `/query?db=${INFLUX_DB}&q=${encodeURIComponent(q)}`,
    { signal: AbortSignal.timeout(5000) },
  );
  if (!res.ok) return [];
  const json = await res.json() as {
    results: Array<{ series?: Array<{ values?: unknown[][] }> }>
  };
  return json.results?.[0]?.series?.[0]?.values ?? [];
}

function fmtTime(iso: string, range: string): string {
  const d = new Date(iso);
  const hh = d.getUTCHours().toString().padStart(2, '0');
  const mm = d.getUTCMinutes().toString().padStart(2, '0');
  const ss = d.getUTCSeconds().toString().padStart(2, '0');
  if (range === '5m' || range === '15m' || range === '1h') return `${hh}:${mm}:${ss}`;
  return `${hh}:${mm}`;
}

function rounded(value: unknown, digits = 2) {
  return typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

// Scope is set by the route, never by a request parameter.
export async function metricsHistory(req: NextRequest, scope: 'chain' | 'system') {
  if (scope === 'system') {
    const denied = requireOperator(req);
    if (denied) return denied;
  }
  const sp = req.nextUrl.searchParams;
  const network = sp.get('network') ?? 'testnet';
  if (network !== 'testnet' && network !== 'mainnet') return NextResponse.json({ error: 'Invalid network' }, { status: 400 });
  if (network === 'mainnet') return NextResponse.json({ network, points: [], available: false, comingSoon: true });
  const window = logWindow(sp, '15m');
  if (!window) return NextResponse.json({ error: 'invalid window' }, { status: 400 });
  const { startMs, endMs, custom } = window;
  const range = custom ? 'custom' : window.range;
  const cfg = RANGE_CONFIG[window.range];
  const interval = custom ? msToInfluxInterval(endMs - startMs) : cfg.interval;
  const timeWhere = custom ? `time >= ${startMs}ms AND time <= ${endMs}ms` : `time > now()-${cfg.duration}`;
  const select = scope === 'system'
    ? 'SELECT mean(cpu_load_pct), mean(mem_used_pct) FROM monad_system'
    : 'SELECT mean(tps), mean(gas_gwei), mean(block_util_pct) FROM monad_chain';
  try {
    const rows = await queryInflux(`${select} WHERE ${timeWhere} GROUP BY time(${interval}) fill(null)`);
    const points = rows.map(([timestamp, a, b, c]) => {
      const iso = String(timestamp);
      const base = { ts: Date.parse(iso), time: fmtTime(iso, range) };
      return scope === 'system'
        ? { ...base, cpu: rounded(a), mem: rounded(b) }
        : { ...base, tps: rounded(a), gas: rounded(b, 3), util: rounded(c) };
    }).sort((a, b) => a.ts - b.ts);
    return NextResponse.json({ points, range }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ points: [], range }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
}
