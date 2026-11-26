import { pageMetadata } from '@/lib/pageMetadata';

export const metadata = pageMetadata(
  '/tools/monitoring',
  'Monad monitoring stack',
  'Explore the BeeHive monitoring stack for Monad node operators, installation steps and components.',
);

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
