import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Network overview',
  alternates: { canonical: '/overview' },
};

export default function OverviewLayout({ children }: { children: React.ReactNode }) {
  return children;
}
