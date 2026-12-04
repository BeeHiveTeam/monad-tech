'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import type { NetworkId } from '@/lib/networks';

const STORAGE_KEY = 'monad-stats:network';
const CHANGE_EVENT = 'monad-network-change';

function valid(value: string | null | undefined): value is NetworkId {
  return value === 'testnet' || value === 'mainnet';
}

export function currentNetwork(): NetworkId {
  const requested = new URLSearchParams(window.location.search).get('network');
  if (valid(requested)) return requested;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (valid(saved)) return saved;
  } catch { /* storage may be unavailable */ }
  return 'testnet';
}

function subscribe(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener('popstate', listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener('popstate', listener);
    window.removeEventListener('storage', listener);
  };
}

function remember(network: NetworkId) {
  try { window.localStorage.setItem(STORAGE_KEY, network); } catch { /* optional */ }
}

function selectNetwork(network: NetworkId) {
  const url = new URL(window.location.href);
  url.searchParams.set('network', network);
  remember(network);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

// Isolate Next's search-param subscription from prerendered page content.
// Also remember the network on arrival from a shared link for older bookmarks.
export function NetworkQuerySync() {
  const params = useSearchParams();
  useEffect(() => {
    const requested = params.get('network');
    if (valid(requested)) remember(requested);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, [params]);
  return null;
}

export function useNetwork(requested?: string | null): [NetworkId, (network: NetworkId) => void] {
  const fallback = useSyncExternalStore(subscribe, currentNetwork, () => 'testnet' as const);
  return [valid(requested) ? requested : fallback, selectNetwork];
}
