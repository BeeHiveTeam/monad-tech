import { pageMetadata } from '@/lib/pageMetadata';

export const metadata = pageMetadata(
  '/tools/scripts',
  'Monad node management scripts',
  'Browse Monad node setup, diagnostics and watchdog scripts maintained by BeeHive.',
);

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
