import { getPatternById, matchLogLine } from '@/lib/logPatterns';
import { logWindow } from '@/lib/logWindow';
import { requireOperator } from '@/lib/operatorAccess';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const LOKI_URL = process.env.LOKI_URL || 'http://127.0.0.1:3100';

const ALLOWED_SERVICES = new Set(['monad', 'monad-execution', 'monad-bft', 'monad-rpc']);
const ALLOWED_LEVELS = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'] as const;
type Level = typeof ALLOWED_LEVELS[number];

const LEVELS_FROM: Record<Level, Level[]> = {
  TRACE: ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'],
  DEBUG: ['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'],
  INFO:  ['INFO', 'WARN', 'ERROR', 'FATAL'],
  WARN:  ['WARN', 'ERROR', 'FATAL'],
  ERROR: ['ERROR', 'FATAL'],
  FATAL: ['FATAL'],
};

function escapeLabelValue(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

// Classify locally. Free text, instance identifiers and journal fields stay in Loki.
function classify(line: string, svc: string, fallback: string) {
  let level = fallback.toUpperCase();
  let message = '';
  try {
    const outer = JSON.parse(line);
    if (typeof outer?.MESSAGE === 'string') {
      message = outer.MESSAGE;
      try {
        const inner = JSON.parse(message);
        if (typeof inner?.level === 'string') level = inner.level.toUpperCase();
        const text = inner?.fields?.message ?? inner?.message;
        message = typeof text === 'string' ? text : '';
      } catch {
        level = message.match(/\bLOG_(TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\b/)?.[1] ?? level;
      }
    }
  } catch { /* Never echo malformed data. */ }
  const id = matchLogLine(message.slice(0, 4096), svc).patternId;
  return {
    message: (id && getPatternById(id)?.label) || 'Unclassified event',
    level: (ALLOWED_LEVELS as readonly string[]).includes(level) ? level : 'UNKNOWN',
  };
}

export async function GET(req: NextRequest) {
  const denied = requireOperator(req);
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const window = logWindow(searchParams, '15m');
  if (!window) return NextResponse.json({ error: 'invalid window' }, { status: 400 });
  const { range, limit, startMs, endMs } = window;
  const service = searchParams.get('service') ?? '';
  const levelParam = (searchParams.get('level') ?? '').toUpperCase();
  const q = searchParams.get('q') ?? '';
  if (service && !ALLOWED_SERVICES.has(service)) {
    return NextResponse.json({ error: 'unknown service' }, { status: 400 });
  }
  if (levelParam && !(ALLOWED_LEVELS as readonly string[]).includes(levelParam)) {
    return NextResponse.json({ error: 'unknown level' }, { status: 400 });
  }

  // Stream selector — service_name only (severity_text label not set by journald receiver)
  const svcSelector = service
    ? `service_name="${escapeLabelValue(service)}"`
    : `service_name=~"${Array.from(ALLOWED_SERVICES).join('|')}"`;
  let logql = `{${svcSelector}}`;

  // Level filter via line-filter regex covering both log formats:
  //   monad-bft:       JSON stored as \"level\":\"WARN\" (literal backslash+quote in stored line)
  //   monad-execution: plain text LOG_WARN
  //
  // The stored line contains actual \ chars before each ", so the LogQL regex must match `\"`.
  // In LogQL string: \\\\\" → decodes to \\\" → regex `\\"` → matches literal `\"` in stored text.
  if (levelParam) {
    const levels = LEVELS_FROM[levelParam as Level];
    const lvl = levels.join('|');
    // bsq = \\\\\" (5 chars: 4 backslashes + escaped-quote) → in LogQL regex matches \"
    const bsq = '\\\\\\\\' + '\\"';
    const jsonFilter = `${bsq}level${bsq}:${bsq}(${lvl})${bsq}`;
    const plainFilter = `LOG_(${lvl})`;
    logql += ` |~ "${jsonFilter}|${plainFilter}"`;
  }

  if (q) {
    if (q.length > 200 || /[\r\n\0]/.test(q)) return NextResponse.json({error: 'invalid query'}, {status: 400});
    logql += ' |= ' + JSON.stringify(q);
  }

  const endNs = BigInt(endMs) * BigInt(1_000_000);
  const startNs = BigInt(startMs) * BigInt(1_000_000);

  const lokiUrl =
    `${LOKI_URL}/loki/api/v1/query_range` +
    `?query=${encodeURIComponent(logql)}` +
    `&start=${startNs}&end=${endNs}` +
    `&limit=${limit}&direction=backward`;

  try {
    const res = await fetch(lokiUrl, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) {
      return NextResponse.json({ error: 'Logs unavailable' }, { status: 502 });
    }
    const json = await res.json() as {
      status: string;
      data?: {
        resultType?: string;
        result?: Array<{
          stream?: Record<string, string>;
          values?: Array<[string, string, Record<string, string>?]>;
        }>;
      };
    };

    interface Entry {
      ts: number; service: string; level: string; message: string;

    }
    const logs: Entry[] = [];
    for (const stream of json.data?.result ?? []) {
      const labels = stream.stream ?? {};
      const svc = labels.service_name || 'unknown';
      const streamLevel = (labels.severity_text || labels.detected_level || 'UNKNOWN').toUpperCase();
      for (const entry of stream.values ?? []) {
        if (!ALLOWED_SERVICES.has(svc)) continue;
        const [tsNs, line] = entry;
        const ts = Math.round(Number(tsNs) / 1e6);
        if (Number.isSafeInteger(ts) && typeof line === 'string') {
          logs.push({ts, service: svc, ...classify(line, svc, streamLevel)});
        }
        if (logs.length >= limit) break;
      }
      if (logs.length >= limit) break;
    }
    logs.sort((a, b) => b.ts - a.ts);

    return NextResponse.json({ logs: logs.slice(0, limit), range, count: Math.min(logs.length, limit) });
  } catch {
    return NextResponse.json({ error: 'Logs unavailable' }, { status: 502 });
  }
}
