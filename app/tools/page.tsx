'use client';
import Link from 'next/link';
import { useNetwork } from '@/lib/useNetwork';
import { repository } from '@/lib/scriptsCatalog';
import { ToolShell } from './ToolShell';

export default function ToolsHub() {
  const [network] = useNetwork();
  const url = (path:string) => '/tools/'+path+'?network='+network;
  return <ToolShell home>
    <h1>Tools</h1>
    <section className="op-feature op-card">
      <div>
        <span className="op-label">Interactive demo · EN / RU</span>
        <h2>Explore Monad Tools</h2>
        <p>Inspect a sample validator, check peer sessions, and try a full node upgrade and recovery. The demo runs in your browser with synthetic data. No wallet, server access or installation is required.</p>
        <div className="op-actions">
          <Link className="op-gold" href={url('monad-tools')}>Try interactive demo →</Link>
          <Link href={url('scripts')}>Documentation</Link><a href={repository}>GitHub ↗</a>
        </div>
      </div>
      <div className="op-terminal" aria-hidden="true">
        <span>● ● ● &nbsp; / monad-tools</span>
        <code>$ ./monad-tools gui</code>
        <svg viewBox="0 0 300 65" fill="none">
          <path stroke="var(--border-hover)" d="M0 10H300M0 32H300M0 54H300" strokeDasharray="2 5"/>
          <path stroke="var(--gold)" strokeWidth="2" d="M0 50L26 32L42 38L58 29L86 42L104 24L116 26L149 12L162 20L190 14L206 28L230 25L250 9L283 18L294 8"/>
          <circle fill="var(--gold)" cx="294" cy="8" r="4"/>
        </svg>
        <span>Diagnostics · Upgrade · Recovery</span>
      </div>
    </section>
    <div className="op-grid">
      <Link className="op-card" href={url('rpcs')}><span className="op-label">Connectivity ↗</span>
        <h2>Public RPC Catalog</h2><p>Compare latency, availability and reported client versions on Mainnet and Testnet.</p></Link>
      <Link className="op-card" href={url('monitoring')}><span className="op-label">Observability ↗</span>
        <h2>Monitoring Stack</h2><p>Connect native Monad metrics and Node Exporter to Prometheus and Grafana.</p></Link>
    </div>
    <Link href="/tools/validator-guide" className="op-card">
      <span className="op-label">Validator guide ↗</span>
      <h2>How to check a Monad validator</h2>
      <p>Follow BeeHive #279 on Testnet and learn how to read stake, consensus status and map coverage.</p>
    </Link>
  </ToolShell>;
}
