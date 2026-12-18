import Link from 'next/link';
import { pageMetadata } from '@/lib/pageMetadata';
import { ToolShell } from '../ToolShell';

export const metadata = pageMetadata('/tools/validator-guide',
  'How to check a Monad validator on Testnet and Mainnet',
  'Find a Monad validator by ID or name, check consensus membership, compare stake and commission, and interpret missing map locations. Try BeeHive #279 on Testnet.');

export default function ValidatorGuide() {
  return <ToolShell>
    <h1>How to check a Monad validator</h1>
    <section className="op-card op-feature">
      <div>
        <span className="op-label">Worked example · Testnet</span>
        <h2>Find BeeHive #279</h2>
        <p>Open the registry, select Testnet and search for BeeHive. Match the validator ID to 279 and check the observation time before reading the stake. A validator ID belongs to one network. The same number on Mainnet can refer to a different validator.</p>
        <div className="op-actions">
          <Link className="op-gold" href="/validators/registry?network=testnet&q=BeeHive">Find BeeHive #279</Link>
          <Link href="/beehive?network=testnet">View operator metrics</Link>
        </div>
      </div>
      <div>
        <h2>Checking Mainnet?</h2>
        <p>Start a new search and verify the address against the one published by the operator.</p>
        <div className="op-actions"><Link href="/validators/registry?network=mainnet">Mainnet registry</Link></div>
      </div>
    </section>
    <div className="op-grid">
      <section className="op-card"><h2>Is the validator active?</h2>
        <p>The registry includes IDs outside the current consensus set. Check the consensus indicator for the selected network. The VDP flag refers to the Validator Delegation Program. It does not establish that the node is currently signing blocks.</p>
        <div className="op-actions"><Link href="/network">Check network health</Link></div>
      </section>
      <section className="op-card"><h2>How much stake belongs to the operator?</h2>
        <p>Self stake is the validator’s own stake. Total stake can also include delegations. When comparing validators, use the same network and observation period. Commission is the share of rewards charged by the validator.</p>
        <div className="op-actions"><Link href="/validators/compare">Compare validators</Link></div>
      </section>
      <section className="op-card"><h2>Why is a validator missing from the map?</h2>
        <p>The Atlas places only validators with usable location data. Check the mapped percentage and look up the ID in the registry before drawing conclusions about availability.</p>
        <div className="op-actions"><Link href="/">Open the validator map</Link></div>
      </section>
      <section className="op-card"><h2>Why do the numbers differ?</h2>
        <p>Compare the observation time on the MonadInfra snapshot with the block sample on the validator dashboard. A short sample can miss a validator’s turn to produce a block. It cannot establish long-term uptime.</p>
        <div className="op-actions"><Link href="/validators">Inspect block samples</Link><Link href="/tools/monad-tools">Try the demo</Link></div>
      </section>
    </div>
  </ToolShell>;
}
