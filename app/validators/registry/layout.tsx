import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Validator Registry · MonadInfra',
  description: 'Explore Monad mainnet and testnet validator compliance, active set membership, stake and rotation.',
  alternates: { canonical: 'https://monad-tech.com/validators/registry' },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
