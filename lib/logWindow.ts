const DAY = 86_400_000;
const ranges = new Map([['5m', 300], ['15m', 900], ['1h', 3600],
  ['6h', 21600], ['12h', 43200], ['24h', 86400]]);

export function logWindow(p: URLSearchParams, fallback: string) {
  const now = Date.now();
  const range = p.get('range') ?? fallback;
  const windowSec = ranges.get(range);
  const start = p.get('start'), end = p.get('end');
  const rawLimit = p.get('limit') ?? '200';
  if (!windowSec || !/^[1-9]\d{0,3}$/.test(rawLimit) || Number(rawLimit) > 1000) return null;
  const limit = Number(rawLimit);
  if (start === null && end === null) {
    return { range, limit, windowSec, startMs: now - windowSec * 1000, endMs: now, custom: false };
  }
  if (!start || !end || !/^\d{1,15}$/.test(start) || !/^\d{1,15}$/.test(end)) return null;
  const startMs = Number(start), endMs = Number(end);
  if (startMs >= endMs || endMs > now || startMs < now - 7 * DAY || endMs - startMs > DAY) return null;
  return { range, windowSec, limit, startMs, endMs, custom: true };
}
