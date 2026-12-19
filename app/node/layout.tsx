import type { ReactNode } from 'react';

// Operator pages must never be prerendered into the shared page cache.
export const dynamic = 'force-dynamic';

export default function OperatorLayout({ children }: { children: ReactNode }) {
  return children;
}
