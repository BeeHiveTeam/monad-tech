import type { NetworkId } from './networks';

export const NETWORK_VERSIONS_URL = 'https://docs.monad.xyz/networks.json';

export async function getRpcTargets(): Promise<Record<NetworkId, string | null>> {
  const targets = { mainnet: null, testnet: null } as Record<NetworkId, string | null>;
  try {
    const res = await fetch(NETWORK_VERSIONS_URL, {
      next: { revalidate: 600 }, signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return targets;
    const doc = await res.json();
    for (const network of ['mainnet', 'testnet'] as const) {
      const version = doc?.[network]?.monad_version;
      if (typeof version === 'string' && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) targets[network] = version;
    }
  } catch {
    // The endpoint measurements remain usable while the official feed is unavailable.
  }
  return targets;
}
