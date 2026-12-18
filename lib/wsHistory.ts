import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { INFLUX_DB } from './config';
import { influxFetch } from './influxFetch';

export type Failure = 'Transport error' | 'Connection closed' | 'Subscription rejected' | 'No height progress' | 'Connection failed';
type Event = 'start' | 'connected' | 'disconnect' | 'retry' | 'failed_attempt' | 'recovered';
type State = { last: number; since: number; pending: string[] };
const db = encodeURIComponent(INFLUX_DB);

// One writer per stream. Save transitions before sending. Replaying a batch uses
// the same series and timestamps, including after a crash before acknowledgement.
export class WsHistory {
  private state: State = { last: 0, since: 0, pending: [] };
  private live = false;
  private running = false;
  private delay = 1000;
  private readonly session = Date.now();

  constructor(private readonly file = process.env.MONAD_WS_HISTORY_FILE) {
    if (file) {
      try {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        const saved = JSON.parse(readFileSync(file, 'utf8'));
        if (!Number.isSafeInteger(saved.last) || !Number.isSafeInteger(saved.since) ||
            !Array.isArray(saved.pending) || !saved.pending.every((s: unknown) =>
              typeof s === 'string' && s.startsWith('monad_ws_events,network=testnet,') && !/[\r\n]/.test(s))) throw Error();
        this.state = saved;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[ws-history] cannot restore queue');
      }
    }
    this.record('start', 0, 0);
  }

  drop(reason: Failure, height: number, attempt: number) {
    this.live = false;
    const repeated = !!this.state.since;
    this.state.since ||= Date.now();
    this.record(repeated ? 'failed_attempt' : 'disconnect', height, attempt, reason);
  }

  retry(height: number, attempt: number) {
    this.record('retry', height, attempt);
  }

  advance(height: number, attempt: number) {
    if (this.live) return;
    this.live = true;
    const since = this.state.since;
    this.state.since = 0;
    this.record(since ? 'recovered' : 'connected', height, attempt, '', since ? Math.max(0, Date.now() - since) : 0);
  }

  private record(event: Event, height: number, attempt: number, reason: Failure | '' = '', elapsed = 0) {
    const s = this.state;
    s.last = Math.max(s.last + 1, Date.now());
    if (s.pending.length >= 4096) {
      // Preserve the currently uploading prefix. Never grow the spool without bound.
      s.pending.splice(50, 1);
      console.warn('[ws-history] backlog limit reached, event dropped');
    }
    s.pending.push('monad_ws_events,network=testnet,event=' + event +
      ' occurrences=1i,session_ms=' + this.session + 'i,height=' + height + 'i,attempt=' + attempt +
      'i,duration_ms=' + elapsed + 'i,reason="' + reason + '" ' + s.last);
    this.save();
    if (!this.running) void this.flush();
  }

  private save() {
    if (!this.file) return;
    try {
      const tmp = this.file + '.new';
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600, flush: true });
      renameSync(tmp, this.file);
    } catch { console.warn('[ws-history] cannot persist retry state'); }
  }

  private async flush() {
    this.running = true;
    while (this.state.pending.length) {
      const batch = this.state.pending.slice(0, 50);
      try {
        const res = await influxFetch('/write?db=' + db + '&precision=ms', {
          method: 'POST', body: batch.join('\n'), signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) throw Error();
        this.state.pending.splice(0, batch.length);
        this.save();
        this.delay = 1000;
      } catch {
        if (this.delay === 1000) console.warn('[ws-history] write failed, retrying');
        setTimeout(() => { void this.flush(); }, this.delay).unref();
        this.delay = Math.min(60000, this.delay * 2);
        return;
      }
    }
    this.running = false;
  }
}

type Series = { columns: string[]; values: (number | string | null)[][]; tags?: {event: string} };
export async function readWsHistory(period: string) {
  const window = ['24h','7d','30d'].includes(period) ? period : '24h';
  const from = " FROM monad_ws_events WHERE network='testnet' AND time >= now() - " + window;
  const sql = 'SELECT event,reason,height,attempt,duration_ms,session_ms' + from +
    ' ORDER BY time DESC LIMIT 100;SELECT SUM(occurrences)' + from + ' GROUP BY event';
  const res = await influxFetch('/query?epoch=ms&db=' + db + '&q=' + encodeURIComponent(sql),
    { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw Error();
  const { results } = await res.json() as { results: { error?: string; series?: Series[] }[] };
  if (results?.length !== 2 || results.some(r => r.error)) throw Error();
  const events = (results[0].series ?? []).flatMap(s => s.values.map(row =>
    Object.fromEntries(s.columns.map((name,i) => [name, row[i]]))));
  const counts = Object.fromEntries((results[1].series ?? []).map(s => [s.tags?.event, s.values[0][1]]));
  return { network: 'testnet', window, counts, events };
}
