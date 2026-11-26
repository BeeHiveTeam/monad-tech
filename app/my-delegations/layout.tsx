import { pageMetadata } from '@/lib/pageMetadata';

export const metadata = pageMetadata(
  '/my-delegations',
  'My delegations — portfolio view for Monad delegators',
  'Look up a wallet’s Monad delegations, stake amounts and validator commissions.',
);

export default function MyDelegationsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
