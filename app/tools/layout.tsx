import './tools.css';
import { pageMetadata } from '@/lib/pageMetadata';

export const metadata = pageMetadata(
  '/tools',
  'Monad operator tools',
  'Browse Monad RPC endpoints, Monad Tools and monitoring tools.',
);

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
