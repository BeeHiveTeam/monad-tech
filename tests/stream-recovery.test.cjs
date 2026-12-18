const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {createLoader} = require('./helpers/load-ts.cjs');

const config={MONAD_RPC_URL:'primary',MONAD_REFERENCE_RPC:'reserve',MONAD_WS_URL:'ws://example.invalid'};
function setup() {
  let now=Date.now();
  const sockets=[], retries=[], calls=[], offline=new Set();
  let tick;
  class Socket extends EventEmitter {
    constructor(){super();sockets.push(this);}
    send(s){assert.deepEqual(JSON.parse(s).params,['newHeads']);this.sends=(this.sends||0)+1;}
    terminate(){this.emit('close');}
    push(v){this.emit('message',JSON.stringify(v));}
    head(n,id='sub'){this.push({method:'eth_subscription',params:{subscription:id,result:{
      number:'0x'+n.toString(16),timestamp:'0x'+Math.floor(now/1000).toString(16),
      gasUsed:'0x2',gasLimit:'0x20',size:'0x1',hash:'0x'+'1'.repeat(64),miner:'0x'+'2'.repeat(40),
    }}});}
  }
  const {loadTS}=createLoader({mocks:{ws:Socket,'./config':config,'./influxFetch':{}},globals:{
    process:{env:{MONAD_BACKGROUND_DISABLED:'1'}},Date:class extends Date{static now(){return now;}},
    setInterval(fn){tick=fn;},setTimeout(fn){retries.push(fn);return fn;},
    fetch:async(url,{body})=>{
      calls.push(url);
      if(offline.has(url))throw Error('offline');
      const req=JSON.parse(body);
      function row(r){return {id:r.id,result:{transactions:[],number:r.params[0]==='latest'?'0x100':r.params[0],
        timestamp:'0x'+Math.floor(now/1000).toString(16)}};}
      return {ok:true,json:async()=>Array.isArray(req)?req.map(row).reverse():row(req)};
    }
  }});
  return {stream:loadTS('lib/wsBlockStream.ts'),rpc:loadTS('lib/recentRpc.ts'),sockets,retries,calls,offline,
    watch:()=>tick(),advance:ms=>{now+=ms;}};
}
test('open but stalled subscription fails over once and resumes only on a fresh advancing head',async()=>{
  const {stream,rpc,sockets,retries,advance,watch}=setup();
  stream.startWsBlockStream();stream.startWsBlockStream();
  const a=sockets[0];
  a.emit('open');a.emit('open');a.push({id:1,result:'sub'});
  assert.equal(a.sends,1);
  a.head(44,'bad');assert.equal(stream.getTipNumber(),null);
  a.head(44);assert.equal(stream.getTipNumber(),44);
  advance(16000);a.head(44);
  assert.equal(stream.getLatestBlocks(10).length,0);
  assert.equal((await rpc.recentTestnetBlocks(20,false)).length,20);
  watch();watch();a.emit('close');
  assert.equal(retries.length,1);retries.shift()();
  const b=sockets[1];b.emit('open');b.push({id:1,result:'sub'});
  a.head(56);assert.equal(stream.getTipNumber(),null);
  b.head(55);assert.equal(stream.getTipNumber(),55);
  assert.equal(stream.getLatestBlocks(10).length,1);
  assert.equal(stream.getStreamState().reconnects,1);
});
test('missing subscription acknowledgement triggers a retry',()=>{
  const s=setup();s.stream.startWsBlockStream();s.sockets[0].emit('open');s.advance(17000);s.watch();
  assert.equal(s.retries.length,1);
});
test('one bounded reserve batch serves concurrent requests and expired samples fail closed',async()=>{
  const {offline,rpc,calls,advance}=setup();
  offline.add('primary');
  const results=await Promise.all([20,25,10,500].map(n=>rpc.recentTestnetBlocks(n,false)));
  assert.ok(results.every(r=>r.length===10&&Number(r[1].number)===255));
  assert.equal(calls.filter(s=>s==='reserve').length,2);
  advance(30000);offline.add('reserve');
  await assert.rejects(rpc.recentTestnetBlocks(20,false));
  const attempts=calls.length;
  await assert.rejects(rpc.recentTestnetBlocks(20,false));
  assert.equal(calls.length,attempts);
});
test('mainnet windows share a single paced batch sequence independent of testnet',async()=>{
  const counts=[];
  const {loadTS}=createLoader({mocks:{'./config':config},globals:{setTimeout:fn=>fn(),
    fetch:async(url,{body})=>{
      const req=JSON.parse(body);
      counts.push([url,Array.isArray(req)?req.length:1]);
      const row=r=>({id:r.id,result:{number:r.params[0]==='latest'?'0x100':r.params[0],
        timestamp:Math.floor(Date.now()/1000),transactions:[{hash:'tx'}]}});
      return {ok:true,json:async()=>Array.isArray(req)?req.map(row):row(req)};
    }}});
  const mod=loadTS('lib/recentRpc.ts');
  const [a,b,c]=await Promise.all([10,20,25].map(n=>mod.recentMainnetBlocks(n,n===25,'main',()=>assert.fail())));
  assert.deepEqual(counts,[['main',1],['main',9],['main',9],['main',6]]);
  assert.equal(a.length,10);assert.equal(b.length,20);assert.equal(c.length,25);
  assert.equal(a[0].transactions[0],'tx');assert.equal(c[0].transactions[0].hash,'tx');
});
