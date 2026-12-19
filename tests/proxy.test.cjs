const test = require('node:test');
const assert = require('node:assert/strict');
const { NextRequest } = require('next/server');
const { loadTS } = require('./helpers/load-ts.cjs');

const credentials = { NODE_AUTH_USER: 'test-user', NODE_AUTH_PASSWORD: 'test-password' };
const protectedPaths = [
  '/node', '/admin/analytics', '/api/node', '/api/node/logs', '/api/node/history', '/api/node/ws-history',
  '/api/node/log-events', '/api/node/event-timeline', '/api/analytics/summary',
];

function loadProxy() {
  return loadTS('proxy.ts', {
    globals: { process: { env: credentials }, btoa, setInterval: () => {} },
  });
}

function request(path, headers = {}) {
  return new NextRequest('https://example.test' + path, { headers });
}

test('protected routes challenge invalid or absent credentials and accept the configured pair', async () => {
  const { proxy } = loadProxy();
  const valid = 'Basic ' + btoa(credentials.NODE_AUTH_USER + ':' + credentials.NODE_AUTH_PASSWORD);
  for (const path of protectedPaths) {
    for (const headers of [{}, { authorization: 'Basic ' + btoa('invalid:invalid') }]) {
      const response = proxy(request(path, headers));
      assert.equal(response.status, 401, path);
      assert.equal(response.headers.get('www-authenticate'), 'Basic realm="BeeHive Node Monitor", charset="UTF-8"');
      assert.equal(await response.text(), 'Authentication required');
    }
    assert.equal(proxy(request(path, { authorization: valid })).headers.get('x-middleware-next'), '1', path);
  }
  assert.equal(proxy(request('/api/validators/registry')).headers.get('x-middleware-next'), '1');
});

test('public API requests pass through the same 300-request rate limit', () => {
  const { proxy } = loadProxy();
  const req = request('/api/stats');
  for (let n = 0; n < 300; n++) {
    assert.equal(proxy(req).headers.get('x-middleware-next'), '1');
  }
  const rejected = proxy(req);
  assert.equal(rejected.status, 429);
  assert.equal(rejected.headers.get('retry-after'), '60');
  assert.equal(rejected.headers.get('cache-control'), 'no-store');
});

test('missing credentials fail closed both before and inside each handler', async () => {
  const {createLoader} = require('./helpers/load-ts.cjs');
  const endpoints = ['node','node/history','node/logs','node/log-events','node/ws-history','node/event-timeline','analytics/summary'];
  for (const env of [{},{NODE_AUTH_USER:'u'},{NODE_AUTH_PASSWORD:'p'},credentials]) {
    const load = createLoader({globals:{process:{env},fetch:()=>assert.fail('no upstream requests')}}).loadTS;
    const {proxy} = load('proxy.ts');
    for(const path of endpoints) {
      const req = request('/api/'+path);
      const expected = env === credentials ? 401 : 503;
      assert.equal(proxy(req).status,expected);
      assert.equal((await load('app/api/'+path+'/route.ts').GET(req)).status,expected);
    }
    for (const page of ['/admin','/node']) assert.equal(proxy(request(page)).status,env===credentials?401:503);
  }
});

test('forwarding headers alone cannot change the client or exempt a loopback Host', () => {
  const env={...credentials,EDGE_PROXY_TOKEN:'test-edge',INTERNAL_API_TOKEN:'test-worker'};
  const {proxy} = loadTS('proxy.ts',{globals:{process:{env}}});
  for(let i=0;i<301;i++){
    const ip='192.0.2.'+(1+i%200);
    const res=proxy(request('/api/stats',{host:'localhost','x-real-ip':ip,'x-forwarded-for':ip,'cf-connecting-ip':ip}));
    assert.equal(res.status,i<300?200:429);
  }
  assert.equal(proxy(request('/api/stats',{'x-real-ip':'192.0.2.1','x-edge-token':'test-edge'})).status,200);
  assert.equal(proxy(request('/api/node',{'x-internal-token':'test-worker'})).status,401);
});

test('reject unsafe windows before Loki, omit journal data and error details', async () => {
  const fixture='fixture-hidden';
  const envelope=JSON.stringify({_HOSTNAME:fixture,MESSAGE:JSON.stringify({level:'WARN',fields:{message:'local timeout '+fixture}})});
  const headers={authorization:'Basic '+Buffer.from('test-user:test-password').toString('base64')};
  let calls=0;
  const fetch=async()=>{calls++;return Response.json({data:{result:[{stream:{service_name:'monad-bft'},values:[['1000000',envelope,{trace_id:fixture}],['2000000',fixture]]}]}})};
  for (const name of ['log-events','logs']){
    const {GET}=loadTS('app/api/node/'+name+'/route.ts',{globals:{process:{env:credentials},fetch}});
    for (const query of ['start=0.1&end=2','start=-1&end=5','start=2&end=1','start=1','range=constructor','limit=1001','start=0&end=9007199254740999','start=0&end=1']){
      assert.equal((await GET(request('/api/node/'+name+'?'+query,headers))).status,400);
    }
    assert.equal(calls,0);
    if(name==='logs'){
      const res=await GET(request('/api/node/logs',headers));
      assert.equal(res.status,200);
      const body=await res.json();
      assert.equal(body.logs.length,2);
      assert.ok(!JSON.stringify(body).includes(fixture));
      assert.deepEqual(Object.keys(body.logs[0]).sort(),['level','message','service','ts']);
    }
  }
});

test('chain history never reads or publishes host data, even when scope is supplied', async () => {
  const calls = [];
  const {createLoader} = require('./helpers/load-ts.cjs');
  const load = createLoader({globals:{process:{env:credentials}}, mocks:{
    '@/lib/influxFetch': {influxFetch: async url => {
      calls.push(decodeURIComponent(url));
      return Response.json({results:[{series:[{values:[['2026-01-01T12:00:00Z',0,1.256,12]]}]}]});
    }},
  }}).loadTS;
  const chain = load('app/api/history/route.ts');
  const host = load('app/api/node/history/route.ts');
  const r = await chain.GET(request('/api/history?scope=system&range=15m'));
  const [p] = (await r.json()).points;
  assert.equal(p.tps,0);
  assert.equal(p.gas,1.256);
  assert.ok(!('cpu' in p || 'mem' in p));
  assert.equal((await host.GET(request('/api/node/history'))).status,401);
  assert.equal((await chain.GET(request('/api/history?start=1&end=2'))).status,400);
  assert.equal(calls.length,1);
  assert.match(calls[0],/FROM monad_chain/);
  const authorization='Basic '+Buffer.from(credentials.NODE_AUTH_USER+':'+credentials.NODE_AUTH_PASSWORD).toString('base64');
  const h=await host.GET(request('/api/node/history',{authorization}));
  assert.match(h.headers.get('cache-control'), /no-store/);
  const [v]=(await h.json()).points;
  assert.equal(v.cpu,0);
  assert.equal(v.mem,1.26);
  assert.match(calls[1],/FROM monad_system/);
});
