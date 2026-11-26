'use client';
import { useEffect, useState } from 'react';

interface RecordResult<T> {
  url: string;
  data: T | null;
  error: string | null;
}

/** Keep a result visible only for the network and resource that requested it. */
export function useExplorerRecord<T extends { error?: string }>(url: string | null) {
  const [result, setResult] = useState<RecordResult<T> | null>(null);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    async function load(requestUrl: string) {
      try {
        const response = await fetch(requestUrl, { cache: 'no-store', signal: controller.signal });
        const data: T = await response.json();
        if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
        if (!controller.signal.aborted) setResult({ url: requestUrl, data, error: null });
      } catch (err) {
        if (!controller.signal.aborted) {
          setResult({ url: requestUrl, data: null, error: err instanceof Error ? err.message : String(err) });
        }
      }
    }
    void load(url);
    return () => controller.abort();
  }, [url]);

  if (result && result.url === url) return result;
  return { data: null, error: null };
}
