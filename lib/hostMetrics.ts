import { influxFetch } from './influxFetch';
import { findAll, findOne, type PromSample } from './prom-parser';

const MAX_AGE_MS = 120_000;
const queries = [
  ['system', 'load1,load5,load15,n_cpus', 'host'],
  ['mem', 'used,total', 'host'],
  ['swap', 'used,total', 'host'],
  ['disk', 'used,free,total', 'host,path,device,fstype'],
  ['net', 'bytes_recv,bytes_sent', 'host,interface'],
] as const;

type Value = number | null;
type Volume = { usedBytes: number; totalBytes: number; usedPct: number };
type Disk = Volume & { mountpoint: string; device: string; fsType: string; freeBytes: number };
type Interface = { device: string; rxBytes: number; txBytes: number };
type Source = 'telegraf' | 'validator-exporter';

function empty(source: Source) {
  return {
    source,
    observedAt: { cpu: null as Value, memory: null as Value, swap: null as Value, disks: null as Value, network: null as Value },
    cpu: { load1: null as Value, load5: null as Value, load15: null as Value, cores: null as Value, loadPct: null as Value },
    memory: null as Volume | null, swap: null as Volume | null,
    disks: [] as Disk[], network: [] as Interface[],
  };
}
export type HostMetrics = ReturnType<typeof empty>;

function value(n: unknown): Value {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}
function volume(used: Value, total: Value, allowEmpty = false): Volume | null {
  if (used === null || total === null || used > total || (!total && !allowEmpty)) return null;
  return { usedBytes: used, totalBytes: total, usedPct: total ? 100 * used / total : 0 };
}
function cpu(load1: Value, load5: Value, load15: Value, cores: Value) {
  if (!cores || !Number.isInteger(cores)) cores = null;
  return { load1, load5, load15, cores, loadPct: load1 !== null && cores ? Math.min(100, 100 * load1 / cores) : null };
}
function fresh(at: number, now: number) {
  return Number.isFinite(at) && at <= now && now - at <= MAX_AGE_MS;
}

interface Series { name: string; tags?: Record<string, string>; columns: string[]; values: unknown[][] }
interface Results { results?: Array<{ error?: string; series?: Series[] }> }

export function decodeTelegraf(data: Results, host: string, now: number) {
  const out = empty('telegraf');
  for (const result of data.results ?? []) {
    if (result.error) continue;
    for (const series of result.series ?? []) {
      const tags = series.tags;
      if (!tags || tags.host !== host || !series.values[0]) continue;
      const v = (key: string) => value(series.values[0][series.columns.indexOf(key)]);
      const at = v('time');
      if (at === null || !fresh(at, now)) continue;
      switch (series.name) {
        case 'system':
          out.cpu = cpu(v('load1'), v('load5'), v('load15'), v('n_cpus'));
          if (Object.values(out.cpu).some(n => n !== null)) out.observedAt.cpu = at;
          break;
        case 'mem':
          out.memory = volume(v('used'), v('total'));
          if (out.memory) out.observedAt.memory = at;
          break;
        case 'swap':
          out.swap = volume(v('used'), v('total'), true);
          if (out.swap) out.observedAt.swap = at;
          break;
        case 'disk': {
          const disk = volume(v('used'), v('total'));
          const freeBytes = v('free');
          if (!disk || freeBytes === null || freeBytes > disk.totalBytes || !tags.path) break;
          out.disks.push({ ...disk, mountpoint: tags.path, device: tags.device, fsType: tags.fstype, freeBytes });
          out.observedAt.disks = Math.min(out.observedAt.disks ?? at, at);
          break;
        }
        case 'net': {
          const rxBytes = v('bytes_recv'), txBytes = v('bytes_sent');
          if (!tags.interface || rxBytes === null || txBytes === null) break;
          out.network.push({ device: tags.interface, rxBytes, txBytes });
          out.observedAt.network = Math.min(out.observedAt.network ?? at, at);
        }
      }
    }
  }
  out.network.sort((a, b) => b.rxBytes + b.txBytes - a.rxBytes - a.txBytes);
  out.disks.sort((a, b) => b.totalBytes - a.totalBytes);
  return out;
}

export async function readTelegraf(host: string) {
  if (!/^[a-zA-Z0-9._-]{1,253}$/.test(host)) return empty('telegraf');
  const q = queries.map(([measurement, fields, groups]) =>
    `SELECT ${fields} FROM "${measurement}" WHERE "host"='${host}' AND time > now()-120s AND time <= now() GROUP BY ${groups} ORDER BY time DESC LIMIT 1`
  ).join(';');
  try {
    const params = new URLSearchParams({ db: 'telegraf', epoch: 'ms', q });
    const res = await influxFetch('/query?' + params, { signal: AbortSignal.timeout(3000) });
    if (res.ok) return decodeTelegraf(await res.json() as Results, host, Date.now());
  } catch { /* Report a gap if the host source is unreachable. */ }
  return empty('telegraf');
}

// Older deployments can still read host series from a combined OTel exporter.
export function readLegacyHost(all: PromSample[], now: number) {
  const samples = all.filter(s => s.name.startsWith('system_') && value(s.value) !== null &&
    (s.timestampMs === undefined || fresh(s.timestampMs, now)));
  const out = empty('validator-exporter');
  const gauge = (name: string) => findOne(samples, name)?.value ?? null;
  const cores = new Set(findAll(samples, 'system_cpu_time_seconds_total').map(s => s.labels.cpu).filter(Boolean));
  out.cpu = cpu(gauge('system_cpu_load_average_1m'), gauge('system_cpu_load_average_5m'), gauge('system_cpu_load_average_15m'), cores.size);
  const memory = findAll(samples, 'system_memory_usage_bytes');
  const used = memory.find(s => s.labels.state === 'used')?.value ?? null;
  if (memory.some(s => s.labels.state === 'free')) out.memory = volume(used, memory.reduce((n, s) => n + s.value, 0));
  const swap = findAll(samples, 'system_paging_usage_bytes');
  const sumState = (state: string) => swap.filter(s => s.labels.state === state).reduce((n, s) => n + s.value, 0);
  if (['used', 'free'].every(k => swap.some(s => s.labels.state === k))) {
    out.swap = volume(sumState('used'), sumState('free') + sumState('used'), true);
  }
  const fs = findAll(samples, 'system_filesystem_usage_bytes');
  for (const s of fs.filter(s => s.labels.state === 'used')) {
    const { mountpoint, device, type } = s.labels;
    const other = (state: string) => fs.find(p => p.labels.mountpoint === mountpoint && p.labels.device === device && p.labels.state === state)?.value;
    const free = other('free'), reserved = other('reserved');
    if (!mountpoint || free === undefined || reserved === undefined) continue;
    const disk = volume(s.value, s.value + free + reserved);
    if (disk) out.disks.push({ ...disk, device, mountpoint, fsType: type, freeBytes: free });
  }
  out.disks.sort((a,b) => b.totalBytes - a.totalBytes);
  const net = findAll(samples, 'system_network_io_bytes_total');
  for (const s of net.filter(s => s.labels.direction === 'receive')) {
    const device = s.labels.device;
    const tx = net.find(p => p.labels.device === device && p.labels.direction === 'transmit');
    if (device && tx) out.network.push({ device, rxBytes: s.value, txBytes: tx.value });
  }
  for (const key of ['cpu', 'memory', 'swap', 'disks', 'network'] as const) {
    const item = out[key];
    if (item && Object.values(item).some(n => n !== null)) out.observedAt[key] = now;
  }
  return out;
}

export function systemHistoryLines(s: HostMetrics): string[] {
  const groups = [
    { at: s.observedAt.cpu, fields: { cpu_load_pct: s.cpu.loadPct, cpu_load1: s.cpu.load1, cpu_load5: s.cpu.load5, cpu_load15: s.cpu.load15 } },
    { at: s.observedAt.memory, fields: { mem_used_pct: s.memory?.usedPct, mem_used_bytes: s.memory?.usedBytes, mem_total_bytes: s.memory?.totalBytes } },
    { at: s.observedAt.swap, fields: { swap_used_pct: s.swap?.usedPct, swap_used_bytes: s.swap?.usedBytes, swap_total_bytes: s.swap?.totalBytes } },
  ];
  const rows = new Map<number, string[]>();
  for (const {at, fields} of groups) {
    if (at === null) continue;
    const row = rows.get(at) ?? [];
    for (const [k,v] of Object.entries(fields)) {
      if (v != null) row.push(`${k}=${v}${k.endsWith('_bytes') ? 'i' : ''}`);
    }
    if (row.length) rows.set(at, row);
  }
  return [...rows].map(([at, fields]) => `monad_system ${fields.join(',')} ${at}`);
}
