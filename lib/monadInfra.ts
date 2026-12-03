import { parse } from 'lossless-json';
import { formatUnits } from 'viem';
import type { NetworkId } from './networks';

const TTL = 5 * 60_000;
const MAX_AGE = 20 * 60_000;
const chains = { testnet: '10143', mainnet: '143' };

export interface InfraValidator {
  id: number;
  name: string;
  address: string;
  country: string | null;
  city: string | null;
  vdp: boolean | null;
  status: string;
  reasons: string[];
  member: boolean;
  rotation: string | null;
  sync: boolean | null;
  proposing: string | null;
  metrics: boolean | null;
  stake: string;
  selfStake: string | null;
  commission: string;
}

export interface InfraSnapshot {
  network: NetworkId;
  observedAt: number;
  publishedAt: number;
  expectedVersion: string | null;
  validators: InfraValidator[];
}
export type InfraResult = InfraSnapshot & { stale: boolean; refreshFailed: boolean };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid snapshot object');
  return value as Record<string, unknown>;
}
const label = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
const flag = (value: unknown) => typeof value === 'boolean' ? value : null;

function uint(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,78}$/.test(value)) throw Error('Invalid unsigned integer');
  return BigInt(value);
}
function safeInteger(value: unknown) {
  const n = Number(uint(value));
  if (!Number.isSafeInteger(n)) throw Error('Unsafe integer');
  return n;
}

function snapshotTimes(doc: Record<string, unknown>, now: number) {
  const hasCurrent = 'generated_at_ts' in doc || 'published_at_ts' in doc;
  const hasLegacy = 'fetched_at_epoch' in doc || 'published_at_epoch' in doc;
  const observed = safeInteger(hasCurrent ? doc.generated_at_ts : doc.fetched_at_epoch);
  const published = safeInteger(hasCurrent ? doc.published_at_ts : doc.published_at_epoch);
  if (hasCurrent && hasLegacy && (safeInteger(doc.fetched_at_epoch) !== observed
      || safeInteger(doc.published_at_epoch) !== published)) throw Error('Conflicting snapshot times');
  const observedAt = observed * 1000;
  const publishedAt = published * 1000;
  if (!observedAt || observedAt > publishedAt || publishedAt > now + 60_000) throw Error('Invalid snapshot time');
  return { observedAt, publishedAt };
}

export function parseInfra(text: string, network: NetworkId, now = Date.now()): InfraSnapshot {
  // These files encode wei as unquoted JSON integers. Preserve the original digits.
  const doc = object(parse(text, undefined, token => token));
  if (doc.network !== network || doc.chain_id !== chains[network] || !Array.isArray(doc.validators)
      || !doc.validators.length || safeInteger(doc.count) !== doc.validators.length) throw Error('Invalid network or count');
  const { observedAt, publishedAt } = snapshotTimes(doc, now);
  const ids = new Set<number>();
  const validators = doc.validators.map((value: unknown): InfraValidator => {
    const row = object(value), staking = object(row.staking), checks = object(row.compliance);
    const info = object(row.validator_info ?? {}), geo = object(row.geo ?? {});
    const rotation = object(row.rotation ?? {}), metrics = object(row.metrics ?? {});
    const id = safeInteger(row.id), address = label(staking.address);
    if (ids.has(id) || !address || !/^0x[0-9a-f]{40}$/i.test(address)
        || typeof staking.in_consensus !== 'boolean' || !Array.isArray(checks.reasons))
      throw Error('Invalid validator');
    ids.add(id);
    const window = label(rotation.window);
    return { id, name: label(row.name) ?? ('Validator #' + id), address: address.toLowerCase(),
      status: label(checks.status) ?? 'unknown',
      reasons: checks.reasons.map((r: unknown) => {
        const reason = object(r);
        return label(reason.description) ?? label(reason.name) ?? label(reason.code) ?? 'Unspecified reason';
      }), member: staking.in_consensus, rotation: window === 'in' || window === 'out' ? window : null,
      country: label(geo.country), city: label(geo.city), vdp: flag(info.vdp),
      sync: flag(metrics.in_sync), metrics: flag(metrics.has_metrics), proposing: label(metrics.proposing_status),
      stake: formatUnits(uint(staking.stake), 18),
      selfStake: staking.self_stake == null ? null : formatUnits(uint(staking.self_stake), 18),
      commission: formatUnits(uint(staking.commission), 16) };
  });
  return { network, observedAt, publishedAt, expectedVersion: label(doc.expected_version), validators };
}

interface CacheEntry { snapshot?: InfraSnapshot; retryAt: number; failed: boolean; pending?: Promise<void> }
const cache = new Map<NetworkId, CacheEntry>();

export async function getInfra(network: NetworkId): Promise<InfraResult> {
  const entry: CacheEntry = cache.get(network) ?? { retryAt: 0, failed: false };
  cache.set(network, entry);
  if (!entry.pending && Date.now() >= entry.retryAt) {
    entry.pending = (async () => {
      try {
        const response = await fetch('https://bucket.monadinfra.com/validator-data/' + network + '.json', {
          cache: 'no-store', signal: AbortSignal.timeout(8000),
          headers: { Accept: 'application/json', 'User-Agent': 'Monad-Tech/1.0' },
        });
        if (!response.ok) throw Error('Source unavailable');
        const snapshot = parseInfra(await response.text(), network);
        if (entry.snapshot && (snapshot.observedAt < entry.snapshot.observedAt
            || snapshot.publishedAt < entry.snapshot.publishedAt)) throw Error('Older snapshot');
        entry.snapshot = snapshot;
        entry.failed = false;
        entry.retryAt = Date.now() + TTL;
      } catch {
        entry.failed = true;
        entry.retryAt = Date.now() + 60_000;
      }
    })().finally(() => { entry.pending = undefined; });
  }
  await entry.pending;
  if (!entry.snapshot) throw Error('Source unavailable');
  return { ...entry.snapshot, stale: Date.now() - entry.snapshot.observedAt > MAX_AGE, refreshFailed: entry.failed };
}
