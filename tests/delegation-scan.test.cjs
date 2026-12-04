const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTS } = require('./helpers/load-ts.cjs');

const address = '0x' + '1'.repeat(40);
const tuple = (...values) => '0x'+values.map(v=>BigInt(v).toString(16).padStart(64,'0')).join('');
const encoded = value => tuple(value,0,0,0,0,0,0);
const page = (done,cursor,ids) => tuple(done,cursor,96,ids.length,...ids);
const request = (wallet = address, network = 'testnet') => ({ nextUrl: new URL(`http://localhost/api/my-delegations?address=${wallet}&network=${network}`) });
function setup({ count = 3, batch, registry, clock, list, logs, withdraw } = {}) {
  const data = new Map(Array.from({ length: count }, (_, index) => [index + 1, {
    authAddress: '0x' + (index + 2).toString(16).padStart(40, '0'), stakeMon: 11_000_000, commissionPct: 5,
  }]));
  let calls = 0;
  const state = registry || { complete: true, stale: false, fetchedAt: Date.now(), error: null };
  class Clock extends Date { static now() { return clock.value; } }
  const rpc = {
    getBlockNumber: async () => 8765n,
    rpcBatch: async (network,requests) => {
      if(requests[0].method === 'eth_getLogs') return requests.map((_,i)=>i===0 ? logs??[] : []);
      assert.ok(requests.every(r=>r.params[1]==='0x223d'),'All contract reads must be pinned');
      const arg=requests[0].params[0].data;
      if(arg.startsWith('0x4fd66050')) return [list ? list(BigInt('0x'+arg.slice(-64))) : page(1,0,[...data.keys()])];
      if(arg.startsWith('0x56fa2045')) return requests.map(()=>withdraw ?? tuple(0,0,0));
      calls++;
      return batch ? batch(network, requests, calls) : requests.map(() => encoded(0));
    }
  };
  const endpoint = loadTS('app/api/my-delegations/route.ts', {
    globals: clock ? { Date: Clock } : {},
    mocks: {
      'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
      '@/lib/rpc': rpc, './rpc':rpc,
      '@/lib/validator-registry': {
        ensureRegistryLoaded: async () => {}, getChainDataById: () => data,
        getConsensusIds: () => new Set([1]), getRegistryStatus: () => ({ ...state }),
      },
      '@/lib/validator-monikers': { getValidatorInfo: () => null },
      '@/lib/validatorMetrics': { isInActiveSet: id => id === 1 },
      '@/lib/networks': { NETWORKS: { testnet: { rpc: 'http://test.invalid' }, mainnet: { rpc: 'http://main.invalid' } } },
      '@/lib/apiError': { apiError: () => Response.json({ error: 'Internal error' }, { status: 500 }) },
    },
  });
  return { GET: endpoint.GET, calls: () => calls, state };
}

test('null, missing, empty and malformed balance results are failed measurements, not measured zero', async () => {
  const scan = setup({ count: 6, batch: () => [encoded(2n * 10n ** 18n), encoded(0), null, '0x', 'invalid'] });
  const response = await scan.GET(request());
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.validatorsTotal, 6);
  assert.equal(body.validatorsScanned, 2);
  assert.equal(body.validatorsFailed, 4);
  assert.equal(body.complete, false);
  assert.equal(body.partial, true);
  assert.equal(body.totalStakeMon, 2);
  assert.equal(body.positions.length, 1);
});

test('a fully measured zero balance is complete, and only complete scans are cached', async () => {
  const scan = setup();
  const first = await (await scan.GET(request())).json();
  const second = await (await scan.GET(request())).json();
  assert.equal(first.complete, true);
  assert.equal(first.validatorsScanned, 3);
  assert.equal(first.totalStakeMon, 0);
  assert.equal(second.cached, true);
  assert.equal(scan.calls(), 1);
});

test('all failed reads return unavailable and are retried rather than cached as an empty wallet', async () => {
  const scan = setup({ batch: () => { throw new Error('RPC unavailable'); } });
  for (let i = 0; i < 2; i++) {
    const response = await scan.GET(request());
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.complete, false);
    assert.equal(body.validatorsScanned, 0);
    assert.equal(body.validatorsFailed, 3);
    assert.ok(body.error);
  }
  assert.equal(scan.calls(), 2);
});

test('wallet pagination and pending deposits do not depend on registry metadata', async () => {
  const scan=setup({count:0,registry:{complete:false,stale:true},
    list:cursor=>cursor===0n ? page(0,2,[279]) : page(1,0,[2]),
    batch:()=>[tuple(0,0,0,3,7,10,11),encoded(1)]});
  const body=await (await scan.GET(request())).json();
  assert.equal(body.complete,true);assert.equal(body.validatorsScanned,2);
  assert.equal(body.positions.find(p=>p.validatorId===279).authAddress,null);
  assert.equal(body.totalPendingWei,'10');assert.equal(body.totalStakeWei,'1');
});
test('failed or cyclic pagination cannot claim completeness and a genuinely empty wallet can',async()=>{
  for(const list of [()=> '0x',()=>page(0,2,[1]),()=>tuple(1,0,96,2,1)]) {
    const scan=setup({list});
    assert.equal((await (await scan.GET(request())).json()).complete,false);
  }
  assert.equal((await (await setup({count:0}).GET(request())).json()).complete,true);
});
test('withdrawal-only validator is discoverable via indexed events and confirmed by live request',async()=>{
  const logs=[{address:'0x0000000000000000000000000000000000001000',
    topics:['0x3e53c8b91747e1b72a44894db10f2a45fa632b161fdcdd3a17bd6be5482bac62',tuple(345),tuple(BigInt(address))],data:tuple(255,12345,100)}];
  const scan=setup({count:0,logs,withdraw:tuple(12345,1,100)});
  const body=await (await scan.GET(request())).json();
  assert.equal(body.totalStakeWei,'0');assert.equal(body.withdrawals.positions[0].amountWei,'12345');
  assert.equal(body.withdrawals.positions[0].validatorId,'345');assert.equal(body.withdrawals.positions[0].requestId,255);
  const closed=await (await setup({count:0,logs}).GET(request())).json();
  assert.equal(closed.withdrawals.positions.length,0);
});

test('non-zero balances below the previous 0.001 MON threshold are retained', async () => {
  const scan = setup({ count: 1, batch: () => [encoded(1)] });
  const body = await (await scan.GET(request())).json();
  assert.equal(body.positions.length, 1);
  assert.equal(body.totalStakeMon, 1e-18);
});

test('cache has a bounded size and expired results trigger a fresh scan', async () => {
  const clock = { value: 1_000_000 };
  const scan = setup({ count: 1, clock });
  for (let i = 1; i <= 101; i++) await scan.GET(request('0x' + i.toString(16).padStart(40, '0')));
  assert.equal(scan.calls(), 101);
  await scan.GET(request('0x' + '1'.padStart(40, '0')));
  assert.equal(scan.calls(), 102, 'oldest wallet must have been evicted');
  clock.value += 60_001;
  await scan.GET(request('0x' + '1'.padStart(40, '0')));
  assert.equal(scan.calls(), 103, 'expired wallet must not reuse cached balances');
});

test('concurrent same-wallet scans share RPC work and network caches are isolated', async () => {
  let resolve;
  const pending = new Promise(r => { resolve = r; });
  const scan = setup({ count: 1, batch: async () => { await pending; return [encoded(0)]; } });
  const first = scan.GET(request());
  const second = scan.GET(request());
  await new Promise(r => setImmediate(r));
  assert.equal(scan.calls(), 1);
  resolve();
  await Promise.all([first, second]);
  await scan.GET(request(address, 'mainnet'));
  assert.equal(scan.calls(), 2);
});
