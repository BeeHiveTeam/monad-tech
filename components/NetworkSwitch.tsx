'use client';
import { NETWORKS, type NetworkId } from '@/lib/networks';

interface Props {
  current: NetworkId;
  onChange: (network: NetworkId) => void;
}
export default function NetworkSwitch({ current, onChange }: Props) {
  return <div className="atlas-networks" role="group" aria-label="Select network">
    {(['mainnet', 'testnet'] as const).map(network => <button key={network} type="button"
      disabled={!NETWORKS[network].active} aria-pressed={current === network}
      onClick={() => onChange(network)}>{network === 'mainnet' ? 'Mainnet' : 'Testnet'}</button>)}
  </div>;
}
