'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { currentNetwork, useNetwork } from '@/lib/useNetwork';
import SiteHeader from '@/components/SiteHeader';
import { startAtlas } from './controller';

export default function AtlasHome({ children }: { children: React.ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const controller = useRef<ReturnType<typeof startAtlas> | null>(null);
  const [network, setNetwork] = useNetwork();

  useEffect(() => {
    if (!root.current) return;
    const atlas = startAtlas(root.current, currentNetwork());
    controller.current = atlas;
    function handleHistory() {
      atlas.switchNetwork(currentNetwork());
      atlas.syncQuery(new URLSearchParams(location.search).get('q') || '');
    }
    window.addEventListener('popstate', handleHistory);
    return () => {
      window.removeEventListener('popstate', handleHistory);
      atlas.dispose();
      controller.current = null;
    };
  }, []);
  useEffect(() => {
    controller.current?.switchNetwork(currentNetwork());
  }, [network]);

  return <>
    <SiteHeader network={network} onNetworkChange={setNetwork} showStatus={false} />
    <main ref={root} id="main" className="site-main atlas-shell">{children}
      <footer><Link href="/tools/validator-guide">How to check a Monad validator →</Link><span>Source: <Link href={`/validators/registry?network=${network}`}>Monad Tech registry</Link> · MonadInfra</span><span>Map outlines: Natural Earth</span></footer>
    </main>
  </>;
}
