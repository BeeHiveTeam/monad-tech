'use client';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import HexBg from '@/components/HexBg';
import SiteHeader from '@/components/SiteHeader';
import { useNetwork } from '@/lib/useNetwork';

export function ToolShell({ children, home = false }: { children: ReactNode; home?: boolean }) {
  const [network, setNetwork] = useNetwork();
  return <><HexBg /><div style={{ position:'relative', zIndex:1 }}>
    <SiteHeader network={network} onNetworkChange={setNetwork} showStatus={false}/>
    <main className="site-main operator">
      {home ? <span className="op-label">BeeHive / Operator resources</span> :
        <Link className="op-label" href={'/tools?network='+network}>← All tools</Link>}
      {children}
    </main>
  </div></>;
}

export function Command({text}: {text:string}) {
  const [label,setLabel]=useState('Copy');
  return <div className="op-code"><pre>{text}</pre><button onClick={async()=>{
    try { await navigator.clipboard.writeText(text); setLabel('Copied'); }
    catch { setLabel('Select manually'); }
    setTimeout(()=>setLabel('Copy'),2200);
  }}>{label}</button></div>;
}
