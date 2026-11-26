interface ValidatorSample {
  source?: 'registry-only' | 'ws-ring' | 'rpc-sample';
  building?: boolean;
  stale?: boolean;
  dataAsOf?: number;
  updatedAt: number;
}

export function validatorLiveState(sample: ValidatorSample | null, loading: boolean, failures: number) {
  if (failures >= 3 || sample?.stale) return 'offline';
  if (sample?.building || (!sample && loading)) return 'loading';
  if (!sample) return 'offline';
  // Registry freshness uses its server-side refresh interval. Only block samples
  // are expected to contain blocks observed within the last minute.
  if (sample.source !== 'registry-only' && Date.now() - (sample.dataAsOf ?? sample.updatedAt) > 60_000) return 'offline';
  return 'live';
}
