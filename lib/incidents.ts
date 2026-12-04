/**
 * Unified incident timeline — aggregates anomalies from multiple sources into
 * a single chronological feed.
 *
 * Sources:
 *   - Reorgs           → networkHealth (in-memory, since service start)
 *   - Validator churn  → networkHealth (in-memory, since service start)
 *   - Retry spikes     → Loki exec_block logs (up to 7d retention)
 *   - Block stalls     → Loki exec_block logs (gap detection between consecutive blocks)
 *   - Critical logs    → Loki ERROR/FATAL from monad-execution & monad-bft
 *
 * Each detector returns `Incident[]` independently and we merge+sort in the API.
 * Severity mapping:
 *   critical = requires operator attention (consensus bugs, panics, removals)
 *   warn     = notable event worth investigating (deep reorgs, stake drops, stalls)
 *   info     = transient or routine (new validator joined)
 */

import { incidentBlocks, observedWindow, type IncidentBlock, type SourceWindow } from './incidentBlocks';
import { getMoniker } from './validator-monikers';
import {
  getReorgState, getSetChanges,
  fetchReorgsFromInflux, fetchSetChangesFromInflux,
  isSnapshotRotationArtifact,
} from './networkHealth';
import { fetchAnomaliesFromInflux } from './anomalyDetectors';

const LOKI_URL = process.env.LOKI_URL || 'http://127.0.0.1:3100';

export type Severity = 'info' | 'warn' | 'critical';
export type IncidentType =
  | 'reorg'
  | 'validator_removed' | 'validator_added' | 'stake_decrease' | 'commission_change'
  | 'retry_spike' | 'block_stall'
  | 'critical_log'
  | 'state_root_mismatch' | 'state_sync_active'
  | 'consensus_stress' | 'vote_delay_high' | 'tip_lag' | 'exec_lag';

export interface Incident {
  id: string;              // stable-ish key for React list
  ts: number;              // ms
  severity: Severity;
  type: IncidentType;
  title: string;
  detail: string;
  blockNumber?: number;
  address?: string;
  service?: string;        // for critical_log
  meta?: Record<string, unknown>;
}

type Report = (source:SourceWindow)=>void;

// -- Detectors ----------------------------------------------------------------

export async function collectReorgs(sinceMs: number, report?:Report): Promise<Incident[]> {
  // Primary source: InfluxDB persistence (survives restarts).
  // Fallback: in-memory ring (only since last boot) if Influx query fails.
  const windowSec = Math.ceil((Date.now() - sinceMs) / 1000);
  const persisted = await fetchReorgsFromInflux(windowSec);
  const events = persisted ?? getReorgState().events.filter(e => e.ts >= sinceMs);
  report?.(observedWindow('Reorgs',persisted ? 'InfluxDB':'Process memory',persisted ? sinceMs : Math.max(sinceMs, Date.now()-process.uptime()*1000),Date.now(),events));
  return events
    .filter(e => e.ts >= sinceMs)
    .map(e => {
      // Build a compact title with enriched context when available.
      // Both forms render in the same column, just with more or less detail.
      const parts = [`block ${e.blockNumber}`, `depth ${e.depth}`];
      if (e.newTxCount !== undefined) parts.push(`${e.newTxCount} tx`);
      if (e.detectionLagSec !== undefined) parts.push(`detected +${e.detectionLagSec}s`);
      const title = `Reorg at ${parts.join(' · ')}`;
      const detailParts = [
        `Chain rewrite: ${e.oldHash.slice(0, 12)}… → ${e.newHash.slice(0, 12)}…`,
      ];
      if (e.newMiner) {
        detailParts.push(`Replacement miner: ${e.newMiner}`);
      }
      return {
        id: `reorg-${e.blockNumber}-${e.ts}`,
        ts: e.ts,
        severity: (e.depth >= 2 ? 'critical' : 'warn') as Severity,
        type: 'reorg' as const,
        title,
        detail: detailParts.join('. '),
        blockNumber: e.blockNumber,
        address: e.newMiner,    // makes the miner clickable in IncidentTimeline
        meta: {
          depth: e.depth,
          oldHash: e.oldHash, newHash: e.newHash,
          newMiner: e.newMiner, newTxCount: e.newTxCount,
          blockTs: e.blockTs, detectionLagSec: e.detectionLagSec,
        },
      };
    });
}

export async function collectValidatorSetChanges(sinceMs: number, report?:Report): Promise<Incident[]> {
  const windowSec = Math.ceil((Date.now() - sinceMs) / 1000);
  const persisted = await fetchSetChangesFromInflux(windowSec);
  const rawEvents = persisted ?? getSetChanges().events.filter(e => e.ts >= sinceMs);
  // Audit-pass 2026-05-21 R1+R2: incidents pipeline was leaking the same
  // epoch-rotation noise that /network's Validator Set Changes filters out.
  // /incidents at 6h showed 152 events of which ~140 were canonical -11M MON
  // rotation artifacts (operators cycling in/out of the 200-slot active set).
  // Apply the same filter here so /incidents is signal, not noise.
  report?.(observedWindow('Validator set changes',persisted ? 'InfluxDB':'Process memory',persisted ? sinceMs : Math.max(sinceMs, Date.now()-process.uptime()*1000),Date.now(),rawEvents));
  const events = rawEvents.filter(e => !isSnapshotRotationArtifact({
    ts: e.ts, type: e.type, address: e.address, moniker: e.moniker,
    oldStake: e.oldStake, newStake: e.newStake, delta: e.delta,
  }));
  return events
    .filter(e => e.ts >= sinceMs)
    .map(e => {
      const moniker = e.moniker ?? getMoniker(e.address);
      const who = moniker ? `${moniker} · ${e.address}` : e.address;
      if (e.type === 'removed') {
        return {
          id: `vsc-rem-${e.address}-${e.ts}`,
          ts: e.ts,
          severity: 'critical' as Severity,
          type: 'validator_removed' as IncidentType,
          title: `Validator removed: ${who}`,
          detail: `No longer in active set.`,
          address: e.address,
          meta: e as unknown as Record<string, unknown>,
        };
      }
      if (e.type === 'added') {
        return {
          id: `vsc-add-${e.address}-${e.ts}`,
          ts: e.ts,
          severity: 'info' as Severity,
          type: 'validator_added' as IncidentType,
          title: `New validator: ${who}`,
          detail: `Joined active set${e.newStake ? ` with ${e.newStake.toLocaleString()} MON` : ''}.`,
          address: e.address,
          meta: e as unknown as Record<string, unknown>,
        };
      }
      if (e.type === 'commission_change') {
        const oc = e.oldCommission ?? 0;
        const nc = e.newCommission ?? 0;
        const dir = nc > oc ? '↑' : '↓';
        // Increase ≥3% or new commission > 12% (near VDP 15% cap) = critical;
        // decrease or small change = info.
        const sev: Severity = nc > oc && (nc - oc >= 3 || nc > 12) ? 'critical'
          : nc > oc ? 'warn' : 'info';
        return {
          id: `vsc-comm-${e.address}-${e.ts}`,
          ts: e.ts,
          severity: sev,
          type: 'commission_change' as IncidentType,
          title: `Commission ${dir}: ${who} · ${oc.toFixed(1)}% → ${nc.toFixed(1)}%`,
          detail: nc > oc
            ? `Validator raised commission. ${nc > 12 ? 'Near VDP 15% cap. ' : ''}Delegator yield drops accordingly.`
            : `Validator reduced commission. Delegator yield improves.`,
          address: e.address,
          meta: e as unknown as Record<string, unknown>,
        };
      }
      // stake_decrease
      const delta = e.delta ?? 0;
      return {
        id: `vsc-dec-${e.address}-${e.ts}`,
        ts: e.ts,
        severity: (Math.abs(delta) >= 100_000 ? 'critical' : 'warn') as Severity,
        type: 'stake_decrease' as IncidentType,
        title: `Stake decrease: ${who} · Δ ${delta.toLocaleString()} MON`,
        detail: `Stake went from ${e.oldStake?.toLocaleString() ?? '?'} to ${e.newStake?.toLocaleString() ?? '?'} MON.`,
        address: e.address,
        meta: e as unknown as Record<string, unknown>,
      };
    });
}

/**
 * Retry spike = a block with rtp >= 90% AND tx >= 5. Most blocks have some
 * retries so we filter hard to keep signal high. 5+ tx guards against tiny
 * blocks where 3/3 retry looks dramatic but is just 3 tx.
 */
export function detectRetrySpikes(execs:IncidentBlock[]): Incident[] {
  return execs
    .filter(e => e.rtp >= 90 && e.tx >= 5)
    .map(e => ({
      id: `rsp-${e.block}`,
      ts: e.ts,
      severity: 'warn' as Severity,
      type: 'retry_spike' as const,
      title: `Retry spike: block ${e.block} · ${e.rtp.toFixed(1)}%`,
      detail: `${e.rt} of ${e.tx} tx re-executed. Block took ${e.tot}µs total.`,
      blockNumber: e.block,
      meta: { rtp: e.rtp, rt: e.rt, tx: e.tx, tot: e.tot },
    }));
}

/**
 * Block stall = gap between consecutive blocks > 3s with the next block being
 * the immediate successor (block+1). Warn at 3s, critical at 10s.
 *
 * Why blockGap must be 1: a real stall (consensus or execution) means no
 * blocks are produced/applied — when activity resumes, the very next block
 * number is one greater than the last. A `blockGap > 1` means we're missing
 * intermediate entries from our own InfluxDB pipeline (writer dropped batches
 * after PM2 restart, etc.) — that's a data-completeness bug, not a chain
 * stall. See [[exec-stall-recurring-2026-04-30]].
 */
export function detectBlockStalls(execs:IncidentBlock[]): Incident[] {
  const out: Incident[] = [];
  for (let i = 1; i < execs.length; i++) {
    const gapMs = execs[i].ts - execs[i - 1].ts;
    if (gapMs < 3000) continue;
    const blockGap = execs[i].block - execs[i - 1].block;
    if (blockGap !== 1) continue; // pipeline gap, not a chain stall
    const severity: Severity = gapMs >= 10000 ? 'critical' : 'warn';
    out.push({
      id: `stl-${execs[i].block}`,
      ts: execs[i].ts,
      severity,
      type: 'block_stall' as const,
      title: `Block stall: ${(gapMs / 1000).toFixed(1)}s gap`,
      detail: `Block ${execs[i].block} arrived ${(gapMs / 1000).toFixed(1)}s after block ${execs[i - 1].block}. Normal = ~0.4s.`,
      blockNumber: execs[i].block,
      meta: { gapMs, prevBlock: execs[i - 1].block, blockGap },
    });
  }
  return out;
}

/**
 * Critical logs — ERROR/FATAL from monad-execution and monad-bft, plus any
 * line mentioning panic/assertion/abort/oom regardless of level. We cap at
 * 50 per range to avoid flooding the UI if there's a log storm.
 */
const LOG_SEVERE_PATTERNS = /panic|assertion|abort|fatal|oom|chunk.?exhaust|bug/i;

export async function detectCriticalLogs(rangeSeconds: number, report?:Report): Promise<Incident[]> {
  const end = Date.now() * 1_000_000;
  const start = end - rangeSeconds * 1e9;
  // Query explicitly for ERROR/FATAL levels on both services. severity_text
  // is set as a label by otelcol via `severity_text_as_label: true`.
  const query =
    '{service_name=~"monad-execution|monad-bft",severity_text=~"ERROR|FATAL"}';
  const url = `${LOKI_URL}/loki/api/v1/query_range?query=${encodeURIComponent(query)}`
    + `&start=${Math.floor(start)}&end=${Math.floor(end)}`
    + `&limit=500&direction=backward`;

  let json: { data?: { result?: Array<{
    stream?: Record<string, string>;
    values: Array<[string, string]>;
  }> } };
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
    if (!r.ok) throw Error();
    json = await r.json();
    if (!Array.isArray(json.data?.result)) throw Error();
  } catch {
    report?.(observedWindow('Critical logs','Loki',start/1e6,end/1e6,null));
    return [];
  }
  const stamps=(json.data?.result ?? []).flatMap(stream=>stream.values.map(([ts])=>({ts:Number(ts)/1e6})));
  report?.(observedWindow('Critical logs','Loki',start/1e6,end/1e6,stamps,'Latest 500 matching log lines; up to 50 distinct events.'));
  const out: Incident[] = [];
  const seen = new Set<string>();
  for (const stream of json.data?.result ?? []) {
    const service = stream.stream?.service_name ?? 'unknown';
    const level = stream.stream?.severity_text ?? '';
    for (const [tsNs, line] of stream.values ?? []) {
      // Extract a short message from the structured MESSAGE field.
      let msg = line;
      try {
        const outer = JSON.parse(line) as { MESSAGE?: string };
        if (outer.MESSAGE) msg = outer.MESSAGE;
      } catch { /* plain text */ }

      // De-duplicate on message prefix (many logs repeat exactly).
      const key = msg.slice(0, 200);
      if (seen.has(key)) continue;
      seen.add(key);

      const tsMs = Math.round(Number(tsNs) / 1_000_000);
      const isVerySevere = level === 'FATAL' || LOG_SEVERE_PATTERNS.test(msg);
      out.push({
        id: `log-${tsNs}`,
        ts: tsMs,
        severity: isVerySevere ? 'critical' : 'warn',
        type: 'critical_log' as const,
        title: `${service} ${level}: ${truncate(msg, 80)}`,
        detail: truncate(msg, 500),
        service,
        meta: { level },
      });
      if (out.length >= 50) break;
    }
    if (out.length >= 50) break;
  }
  return out;
}

function truncate(s: string, n: number): string {
  const clean = s.replace(/\s+/g, ' ').trim();
  return clean.length <= n ? clean : clean.slice(0, n - 1) + '…';
}

/**
 * Anomaly events from `lib/anomalyDetectors.ts`. These are written to
 * InfluxDB measurement `monad_anomalies` by the background tick and read
 * back here. Types: state_root_mismatch · state_sync_active ·
 * consensus_stress · vote_delay_high · tip_lag.
 */
export async function collectAnomalies(sinceMs: number, report?:Report): Promise<Incident[]> {
  const windowSec = Math.ceil((Date.now() - sinceMs) / 1000);
  const persisted = await fetchAnomaliesFromInflux(windowSec);
  report?.(observedWindow('Node anomalies','InfluxDB',sinceMs,Date.now(),persisted));
  if (!persisted) return [];
  return persisted
    .filter(e => e.ts >= sinceMs)
    .map(e => ({
      id: `anom-${e.type}-${e.ts}`,
      ts: e.ts,
      severity: e.severity,
      type: e.type as IncidentType,
      title: e.title,
      detail: e.detail,
      meta: e.meta,
    }));
}

// -- Orchestrator -------------------------------------------------------------

export interface IncidentFeed {
  fetchedAt: number;
  windowSeconds: number;
  sources:SourceWindow[];
  counts: Record<Severity, number>;
  byType: Record<IncidentType, number>;
  incidents: Incident[];
}

export async function buildIncidentFeed(
  rangeSeconds: number,
  severityFilter?: Severity,
): Promise<IncidentFeed> {
  const now=Date.now();
  const sinceMs=now-rangeSeconds*1000;
  const sources:SourceWindow[]=[];
  const report=(window:SourceWindow)=>{sources.push(window);};
  const [execution, logs, reorgs, valset, anomalies] = await Promise.all([
    incidentBlocks(sinceMs,now),detectCriticalLogs(rangeSeconds,report),collectReorgs(sinceMs,report),
    collectValidatorSetChanges(sinceMs,report),collectAnomalies(sinceMs,report),
  ]);
  sources.push(execution.window);
  sources.sort((a,b)=>a.name.localeCompare(b.name));
  let incidents = [...reorgs,...valset,...detectRetrySpikes(execution.rows),...detectBlockStalls(execution.rows),...logs,...anomalies];
  if (severityFilter) {
    incidents = incidents.filter(i => i.severity === severityFilter);
  }
  incidents.sort((a, b) => b.ts - a.ts);

  const counts: Record<Severity, number> = { info: 0, warn: 0, critical: 0 };
  const byType: Record<IncidentType, number> = {
    reorg: 0, validator_removed: 0, validator_added: 0, stake_decrease: 0, commission_change: 0,
    retry_spike: 0, block_stall: 0, critical_log: 0,
    state_root_mismatch: 0, state_sync_active: 0,
    consensus_stress: 0, vote_delay_high: 0, tip_lag: 0, exec_lag: 0,
  };
  for (const i of incidents) {
    counts[i.severity]++;
    byType[i.type]++;
  }

  return {
    fetchedAt: Date.now(),
    windowSeconds: rangeSeconds,
    sources,
    counts,
    byType,
    incidents: incidents.slice(0, 300),
  };
}

// -- Cache --------------------------------------------------------------------
interface Cache { at: number; data: IncidentFeed }
const cache = new Map<string, Cache>();
const CACHE_TTL_MS = 30_000;

export async function getIncidentFeedCached(
  rangeSeconds: number,
  severityFilter?: Severity,
): Promise<IncidentFeed> {
  const key = `${rangeSeconds}|${severityFilter ?? 'all'}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  const data = await buildIncidentFeed(rangeSeconds, severityFilter);
  cache.set(key, { at: Date.now(), data });
  return data;
}
