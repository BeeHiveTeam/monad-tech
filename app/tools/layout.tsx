import { pageMetadata } from '@/lib/pageMetadata';

export const metadata = pageMetadata(
  '/tools',
  'Monad operator tools',
  'Browse Monad RPC endpoints, node management scripts and monitoring tools.',
);

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
