'use client';
import Link from 'next/link';
import Image from 'next/image';
import NetworkSwitch from './NetworkSwitch';
import TabNav from './TabNav';
import type { NetworkId } from '@/lib/networks';

interface Props {
  network: NetworkId;
  onNetworkChange: (network: NetworkId) => void;
  liveState?: 'live' | 'loading' | 'offline' | 'unavailable' | 'idle';
  lastUpdate?: Date | null;
  showStatus?: boolean;
}
const statusLabels = { idle: 'Enter address', live: 'Live', offline: 'Offline', loading: 'Connecting…', unavailable: 'Unavailable' };

export default function SiteHeader({ network, onNetworkChange, liveState = 'live', lastUpdate, showStatus = true }: Props) {
  return <header className="atlas-header">
    <div className="atlas-header-inner">
      <Link href={`/?network=${network}`} className="atlas-brand" aria-label="Monad Tech home">
        <Image width={34} height={34} src="/atlas/mark.svg" alt="" unoptimized />
        <span>MONAD<b>TECH</b></span>
      </Link>
      <TabNav />
      <NetworkSwitch current={network} onChange={onNetworkChange} />
      {showStatus && <span className="header-status" data-state={liveState}
        title={lastUpdate ? lastUpdate.toISOString().slice(11,19) + ' UTC' : statusLabels[liveState]}>
        {statusLabels[liveState]}
      </span>}
    </div>
  </header>;
}
