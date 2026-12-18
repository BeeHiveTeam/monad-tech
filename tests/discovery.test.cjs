const test = require('node:test');
const assert = require('node:assert/strict');
const {createLoader} = require('./helpers/load-ts.cjs');

test('Sitemap contains unique canonical public pages',()=>{
  const urls=createLoader().loadTS('app/sitemap.ts').default().map(r=>r.url);
  assert.equal(urls.length,new Set(urls).size);
  assert.ok(urls.includes('https://monad-tech.com/tools/validator-guide'));
  for(const url of urls) assert.doesNotMatch(url,/\?|#|\/(node|admin|api)\b/);
});

test('Traffic excludes Chromium crawlers and distinguishes public sections from detail pages',async()=>{
  const points=[];
  const {POST}=createLoader({mocks:{'@/lib/influxFetch':{influxFetch:async (_,o)=>points.push(o.body)}}}).loadTS('app/api/analytics/track/route.ts');
  const track=(path,ua='Mozilla Chrome/140.0 Safari/537.36')=>POST(new Request('https://monad-tech.com/api/analytics/track',{
    method:'POST',headers:{'user-agent':ua},body:JSON.stringify({path,referrer:'https://bee-hive.work/'})}));
  for(const ua of ['Chrome/140.0 ExampleCrawler','Chrome/140.0 Googlebot/2.1','HeadlessChrome/150']) await track('/',ua);
  assert.equal(points.length,0);
  for(const path of ['/validators/registry?q=BeeHive','/validators/compare','/tools/validator-guide','/overview','/validators/123','/other/example'])await track(path);
  assert.deepEqual(points.map(x=>x.match(/path=([^,]+)/)[1]),['/validators/registry','/validators/compare','/tools/validator-guide','/overview','/validators/:addr','/other']);
  assert.match(points[0],/referrer=bee-hive.work,/);
});
