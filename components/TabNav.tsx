'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useNetwork } from '@/lib/useNetwork';

const sections = [
  ['/', 'Validator atlas'], ['/overview', 'Overview'], ['/validators/registry', 'Registry'],
  ['/validators', 'Validators'], ['/network', 'Network health'], ['/incidents', 'Incidents'],
  ['/my-delegations', 'My delegations'], ['/tools', 'Tools'], ['/beehive', 'BeeHive'],
];

export default function TabNav() {
  const path = usePathname();
  const router = useRouter();
  const [network] = useNetwork();
  const current = sections.find(([href]) => path === href || (href !== '/' && path.startsWith(href + '/')))?.[0]
    ?? (/^\/(block|tx|address)\//.test(path) ? '/overview' : '');
  const target = (href: string) => href + '?network=' + network;

  return <nav className="atlas-sections" aria-label="Main sections">
    <div className="section-links">
      {sections.map(([href, label]) => <Link key={href} href={target(href)}
        aria-current={current === href ? 'page' : undefined}>{label}</Link>)}
    </div>
    <div className="section-picker">
      <label htmlFor="mobile-section-select">Section</label>
      <select id="mobile-section-select" aria-label="Go to section" value={current}
        onChange={event => router.push(target(event.target.value))}>
        {!current && <option value="" disabled>Choose a section</option>}
        {sections.map(([href, label]) => <option key={href} value={href}>{label}</option>)}
      </select>
    </div>
  </nav>;
}
