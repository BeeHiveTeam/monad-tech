import { INFLUX_DB, MONAD_RPC_URL } from './config';
import { influxFetch } from './influxFetch';
import { BEEHIVE_TESTNET_ADDRESS } from './beehive';

export const PROBE_INTERVAL = 300_000;

async function write(measurement: string, fields: string[], time: number) {
  const res = await influxFetch(`/write?db=${encodeURIComponent(INFLUX_DB)}&precision=ms`, {
    method: 'POST', body: `${measurement},network=testnet ${fields.join(',')} ${time}`,
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw Error('Observation storage unavailable');
}

async function probeNode() {
  if (!process.env.MONAD_RPC_URL && !process.env.MONAD_VALIDATOR_HOST) return;
  const time = Math.floor(Date.now()/PROBE_INTERVAL)*PROBE_INTERVAL;
  let up = 0;
  try {
    const res = await fetch(MONAD_RPC_URL, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({jsonrpc:'2.0', id:1, method:'eth_blockNumber', params:[]}),
      signal: AbortSignal.timeout(5000), cache:'no-store',
    });
    const body = await res.json();
    if (res.ok && body.id === 1 && typeof body.result === 'string' && /^0x[0-9a-f]+$/i.test(body.result)) up = 1;
  } catch { /* A completed probe with no valid RPC response is a measured failure. */ }
  await write('monad_rpc_probe', [`up=${up}i`], time);
}

interface Row {
  address: string; activeValidatorIds: number[]; consensusStakeMon: number | null;
  currentStakeMon: number | null; consensusCommissionPct: number | null;
}
let previous: { time: number; ids: Set<number> } | null = null;

async function recordRegistry() {
  const port = Number(process.env.PORT ?? 3001);
  const response = await fetch(`http://127.0.0.1:${port}/api/validators?network=testnet`,
    {signal: AbortSignal.timeout(10000), cache:'no-store', redirect:'error',
      headers: process.env.INTERNAL_API_TOKEN ? {'x-internal-token': process.env.INTERNAL_API_TOKEN} : undefined});
  if (!response.ok) return;
  const data = await response.json();
  const time = data.registryObservedAt;
  if (!data.registry?.complete || data.registry.stale || !time || time !== data.registry.fetchedAt ||
      time === previous?.time || data.consensusSetPartial || !data.consensusSetSize) return;
  const rows: Row[] = data.validators;
  const active = rows.filter(r => r.activeValidatorIds.length > 0);
  const ids = new Set(active.flatMap(r => r.activeValidatorIds));
  if (ids.size !== data.consensusSetSize || active.some(r => r.consensusStakeMon == null)) return;
  const weights = active.map(r => r.consensusStakeMon!).sort((a,b) => b-a);
  const total = weights.reduce((s,n) => s+n,0);
  if (!total) return;
  const top10 = weights.slice(0,10).reduce((s,n) => s+n,0)/total*100;
  const fields = [`ids=${ids.size}i`, `operators=${active.length}i`, `top10=${top10}`];
  if (previous && time > previous.time && time-previous.time <= 90*60_000) {
    fields.push(`joined=${[...ids].filter(id => !previous!.ids.has(id)).length}i`,
      `departed=${[...previous.ids].filter(id => !ids.has(id)).length}i`);
  }
  const bee = rows.find(row => row.address.toLowerCase() === BEEHIVE_TESTNET_ADDRESS);
  if (bee?.currentStakeMon != null) fields.push(`stake=${bee.currentStakeMon}`);
  if (bee?.consensusCommissionPct != null) fields.push(`commission=${bee.consensusCommissionPct}`);
  await write('monad_set_observation', fields, time);
  previous = {time, ids};
}
export async function collectObservations() {
  await Promise.all([probeNode(), recordRegistry()]);
}
