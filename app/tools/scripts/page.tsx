import { commands, repository, quickStart } from '@/lib/scriptsCatalog';
import { Command, ToolShell } from '../ToolShell';

export default function Page(){
  return <ToolShell>
    <h1>Monad Tools</h1>
    <section className="op-card">
      <h2>Quick start</h2>
      <p>Review the repository before running commands. Start with a quick diagnostic on the node.</p>
      <Command text={quickStart}/>
      <div className="op-actions"><a className="op-gold" href={repository+'#readme'}>Documentation ↗</a>
        <a href={repository+'/blob/main/gui/README.md'}>GUI setup ↗</a></div>
    </section>
    <h2>Command reference</h2>
    <p>Installation, upgrade and recovery in the GUI require a separate disposable lab VM. Use a Testnet full node without validator keys. The local dashboard opens in read-only mode by default.</p>
    <div className="op-grid">{commands.map(c=><article key={c.name} className="op-card">
      <h3>{c.name}</h3><p>{c.description}</p><Command text={c.installCmd}/>
    </article>)}</div>
  </ToolShell>;
}
