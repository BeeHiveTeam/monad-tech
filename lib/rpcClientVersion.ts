/** A gateway can identify itself without identifying the Monad build behind it. */
export function parseMonadVersion(raw: string | null): string | null {
  const match = raw?.trim().match(/^Monad\/v?(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)(?:\/[^\s]+)?$/i);
  return match?.[1] ?? null;
}

type RpcVersion =
  | { versionCategory: 'known'; clientVersion: string; monadVersion: string }
  | { versionCategory: 'proxies'; clientVersion: string; monadVersion: null }
  | { versionCategory: 'unknown'; clientVersion: string | null; monadVersion: null };

export function classifyRpcVersion(raw: string | null): RpcVersion {
  const version = parseMonadVersion(raw);
  if (raw && version) return { versionCategory: 'known', clientVersion: raw, monadVersion: version };
  const client = raw?.trim();
  if (raw && client && !/^Monad\//i.test(client) && /^[\w.-]+\/\S/.test(client)) {
    return { versionCategory: 'proxies', clientVersion: raw, monadVersion: null };
  }
  return { versionCategory: 'unknown', clientVersion: raw, monadVersion: null };
}
