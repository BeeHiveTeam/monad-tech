import { pageMetadata } from '@/lib/pageMetadata';

export const metadata = pageMetadata(
  '/validators/registry',
  'Validator Registry · MonadInfra',
  'Explore Monad mainnet and testnet validator compliance, active set membership, stake and rotation.',
);

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
