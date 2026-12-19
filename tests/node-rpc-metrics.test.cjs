const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTS } = require('./helpers/load-ts.cjs');

const bft = 'http://bft.invalid/metrics', rpc = 'http://rpc.invalid/metrics';
const bftMetrics = [
  'monad_node_info{network="testnet",service_name="BeeHive",service_version="1.0"} 1',
  'monad_execution_ledger_block_num 279', 'monad_peer_disc_num_peers 20',
  'monad_state_consensus_events_commit_block 99',
  'monad_rpc_active_requests{job="legacy"} 901',
  'monad_rpc_request_duration_seconds_count{job="legacy"} 902',
].join('\n');

async function scrape(rpcBody, endpoint = rpc) {
  const hardware = { cpu: {loadPct: 20}, memory: {usedPct: 30}, source: 'telegraf' };
  const auth = { NODE_AUTH_USER: 'fixture', NODE_AUTH_PASSWORD: 'local-test-only' };
  const globals = {
    process: { env: { ...auth, BEEHIVE_TELEGRAF_HOST: 'validator', MONAD_BACKGROUND_DISABLED: '1' } },
    AbortSignal: { timeout: ms => AbortSignal.timeout(ms === 3000 ? 10 : ms) },
    fetch: async (url, opts) => {
      if (url === bft) return new Response(bftMetrics);
      assert.equal(url, rpc);
      return typeof rpcBody === 'function' ? rpcBody(opts) : new Response(rpcBody);
    },
  };
  const route = loadTS('app/api/node/route', { globals, mocks: {
    'next/server': { NextResponse: Response },
    '@/lib/config': { NODE_METRICS_URL: bft, RPC_METRICS_URL: endpoint },
    '@/lib/hostMetrics': { readTelegraf: async () => hardware },
    '@/lib/influxFetch': { influxFetch: async () => Response.json({results:[]}) },
    '@/lib/rpc': { getBlockNumber: async () => 279n },
  } });
  const result = await route.GET(new Request('http://localhost/api/node', {
    headers: { authorization: 'Basic ' + Buffer.from(auth.NODE_AUTH_USER + ':' + auth.NODE_AUTH_PASSWORD).toString('base64') },
  }));
  assert.equal(result.status, 200);
  const data = await result.json();
  assert.equal(data.node.block.latest, 279);
  assert.equal(data.system.source, 'telegraf');
  assert.equal(data.node.services.find(s=>s.key==='monad-bft').status, 'running');
  return data.node.services.find(s=>s.key==='monad-rpc');
}

test('native RPC sums all label sets independently of BFT, job and optional timestamps', async () => {
  const s = await scrape([
    'monad_rpc_active_requests{method="a"} 2', 'monad_rpc_active_requests{job="other",method="b"} 3',
    'monad_rpc_request_duration_seconds_count{method="a"} 7',
    'monad_rpc_request_duration_seconds_count{method="b"} 13',
  ].join('\n'));
  assert.equal(s.status, 'running');
  assert.deepEqual(s.signals, {activeRequests:5,totalRequests:20});
});
test('reported zero is preserved for both RPC metrics', async () => {
  const s = await scrape('monad_rpc_active_requests 0\nmonad_rpc_request_duration_seconds_count 0');
  assert.equal(s.status, 'running');
  assert.deepEqual(s.signals, {activeRequests:0,totalRequests:0});
});
test('each missing RPC metric remains null independently', async () => {
  assert.deepEqual((await scrape('monad_rpc_request_duration_seconds_count 4')).signals, {activeRequests:null,totalRequests:4});
  assert.deepEqual((await scrape('monad_rpc_active_requests 0')).signals, {activeRequests:0,totalRequests:null});
});
test('RPC body timeout leaves BFT and hardware available and clears both RPC signals', async () => {
  let expired = false;
  const s = await scrape(({signal}) => ({
    ok: true, text: () => new Promise((_, reject) => {
      const keepAlive = setTimeout(()=>reject(new Error('missing deadline')), 1000);
      signal.addEventListener('abort', () => {
        clearTimeout(keepAlive);
        expired = true;
        reject(signal.reason);
      }, {once:true});
    }),
  }));
  assert.equal(expired,true);
  assert.equal(s.status,'unobserved');
  assert.deepEqual(s.signals,{activeRequests:null,totalRequests:null});
});
test('combined-exporter deployments retain RPC metrics when no separate URL is configured', async () => {
  assert.deepEqual((await scrape('', '')).signals, {activeRequests:901,totalRequests:902});
});
