import { pageMetadata } from '@/lib/pageMetadata';

export const metadata = pageMetadata(
  '/tools/rpcs',
  'Monad public RPC endpoints',
  'Compare monitored Monad mainnet and testnet RPC endpoints, response times and client versions.',
);

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
