import { STATIC_STACK as stack } from '@/lib/monitoringCatalog';
import { Command, ToolShell } from '../ToolShell';
export default function Page() {
  return <ToolShell>
    <h1>Monitoring Stack</h1><p>{stack.description}</p>
    <div className="op-grid">{stack.components.map(c=><article key={c.name} className="op-card">
      <span className="op-label">TCP / {c.port}</span><h2>{c.name}</h2><p>{c.purpose}</p>
    </article>)}</div>
    <section className="op-card">
      <h2>Set up monitoring</h2>
      <p>For a split installation, run the installer on the node and the monitoring host. Restrict metric ports to the monitoring host and keep dashboards private. All-in-one mode shares resources with the node.</p>
      <Command text={stack.installCmd}/>
      <p>For a node without RPC, replace the last command with <code>sudo MONITOR_RPC_METRICS=0 bash ./install.sh</code>. Use the same setting on both hosts.</p>
      <h2>Verify the installation</h2><Command text={stack.healthcheckCmd}/>
      <p>The compatibility flag <code>--enable-hostmetrics</code> checks whether Prometheus receives Node Exporter samples. It leaves the collectors and their configuration unchanged.</p>
      <Command text={stack.enableHostmetricsCmd}/>
      <div className="op-actions"><a className="op-gold" href={stack.readmeUrl}>Installation guide ↗</a>
        <a href={stack.githubUrl+'/blob/main/docs/ENABLE_HOSTMETRICS.md'}>Host metrics ↗</a></div>
    </section>
  </ToolShell>;
}
