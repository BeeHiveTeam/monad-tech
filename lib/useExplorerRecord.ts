'use client';
import { useEffect, useState } from 'react';

interface RecordResult<T> {
  url: string;
  data: T | null;
  error: string | null;
  status: number | null;
  refreshing: boolean;
  failures: number;
}

/** Keep a result visible only for the network and resource that requested it. */
export function useExplorerRecord<T>(url: string | null, pollMs = 0, enabled = true) {
  const [result, setResult] = useState<RecordResult<T> | null>(null);

  useEffect(() => {
    if (!url || !enabled) return;
    const controller = new AbortController();
    let pending = false;
    let failures = 0;
    let previousData: T | null = null;
    async function load(requestUrl: string) {
      if (pending) return;
      pending = true;
      let status: number | null = null;
      try {
        const response = await fetch(requestUrl, { cache: 'no-store', signal: controller.signal });
        status = response.status;
        const data: T & { error?: string } = await response.json();
        if (!response.ok || data.error) throw new Error(data.error || `HTTP ${status}`);
        if (!controller.signal.aborted) {
          failures = 0;
          previousData = data;
          setResult({ url: requestUrl, data, error: null, status, failures, refreshing: false });
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          failures++;
          setResult({ url: requestUrl, data: previousData, error: err instanceof Error ? err.message : String(err),
            status, failures, refreshing: false });
        }
      } finally {
        pending = false;
      }
    }
    void load(url);
    const timer = pollMs > 0 ? setInterval(() => {
      if (pending) return;
      setResult(prev => prev?.url === url ? { ...prev, refreshing: true } : prev);
      void load(url);
    }, pollMs) : null;
    return () => {
      controller.abort();
      if (timer !== null) clearInterval(timer);
    };
  }, [url, pollMs, enabled]);

  if (result && result.url === url) return result;
  return { data: null, error: null, status: null, failures: 0, refreshing: !!url && enabled };
}
