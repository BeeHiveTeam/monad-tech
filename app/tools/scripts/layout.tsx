import { pageMetadata } from '@/lib/pageMetadata';

export const metadata = pageMetadata(
  '/tools/scripts',
  'Monad Tools command reference',
  'Explore nine Monad Tools commands for node operations, diagnostics and recovery.',
);

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
