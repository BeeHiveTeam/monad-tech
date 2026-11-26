import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Agent, fetch as fetchPinned } from 'undici';
import { INFLUX_URL } from './config';

let localAgent: Agent | undefined;

type InfluxOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
};

export function influxFetch(path: string, options: InfluxOptions) {
  const base = new URL(INFLUX_URL);
  const url = new URL(INFLUX_URL.replace(/\/$/, '') + path);
  if (!path.startsWith('/') || url.origin !== base.origin) throw Error('Invalid InfluxDB URL');
  const certificateFile = process.env.INFLUX_LOCAL_CERT_FILE;
  if (!certificateFile) return fetch(url.toString(), options);

  if (base.protocol !== 'https:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) {
    throw Error('InfluxDB certificate pin requires a loopback HTTPS endpoint');
  }
  if (!localAgent) {
    // This legacy local service has a self-signed certificate without a DNS name.
    // Verify the TLS chain and dates, and identify the peer by its exact certificate.
    const certificate = new X509Certificate(readFileSync(certificateFile));
    localAgent = new Agent({ connect: {
      ca: certificate.toString(),
      rejectUnauthorized: true,
      checkServerIdentity: (_host, peer) => certificate.raw.equals(peer.raw)
        ? undefined : new Error('Unexpected local InfluxDB certificate'),
    } });
  }
  return fetchPinned(url, { ...options, dispatcher: localAgent, redirect: 'error' });
}
