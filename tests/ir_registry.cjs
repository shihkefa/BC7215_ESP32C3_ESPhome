// Load the standalone file and local fixtures only. No HTTP listener or device.
const {chromium}=require(process.env.BC7215_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{pathToFileURL}=require('url');
const file=pathToFileURL(path.join(__dirname,'../tools/遙控器相容性資料庫.html')).href;
const obs={power:1,mode:1,temperature:24,fan:0,bits:273,segments:1,recovered:true};
const problem={result:'checksum',bits:272,segments:1,status:181,signature:53,count:3};
const r={schema:'bc7215.ir-compat.v1',firmware:'2.2.18',brand:'樣機',model:'Demo-1',source:0,profile:'AABBCCDD',observations:[obs],issues:[problem]};
const input=(data,name='sample.json')=>({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BC7215_CHROME});
 try{
  const page=await browser.newPage({viewport:{width:390,height:850}});
  const errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    if(route.request().url()===file)return route.continue();
    external.push(route.request().url());return route.abort();
  });
  page.setDefaultTimeout(6500);
  await page.goto(file);
  async function load(...items){
    await page.setInputFiles('#files',items);
    await page.waitForFunction(()=>!document.getElementById('files').disabled);
  }
  async function grab(selector){
    const next=page.waitForEvent('download');await page.click(selector);
    return fs.readFileSync(await (await next).path());
  }
  const more={...r,issues:[{...problem,count:5}],observations:[...r.observations,{...obs,fan:1},{...obs,bits:272}]};
  const danger={...r,brand:'=CMD()',model:'@x,<img src=x onerror="alert(1)">',observations:[]};
  const other={...r,profile:'1122CCDD',observations:[{...obs,power:0,mode:-1,temperature:-1,fan:-1}]};
  await load(input(r),input(more),input(danger),input(other),input(r));
  assert.equal(await page.locator('.entry').count(),3);assert.equal(await page.locator('.hit').count(),2);
  assert.equal(await page.locator('img').count(),0);
  await page.fill('#search','樣機 demo-1  AABB');assert.equal(await page.locator('.entry').count(),1);
  await page.click('summary');await page.waitForSelector('.detail');
  assert.match(await page.textContent('.detail'),/已接收設定 · 2 組/);
  assert.match(await page.textContent('.detail'),/校驗失敗/);
  for(const width of [320,390,1200]){
    await page.setViewportSize({width,height:900});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(width===390&&process.env.BC7215_TEST_OUTPUT)await page.screenshot({path:path.join(process.env.BC7215_TEST_OUTPUT,'registry.png'),fullPage:true});
  }
  const saved=JSON.parse((await grab('#save')).toString('utf8'));assert.equal(saved.records.length,3);
  assert.equal(saved.records.find(x=>x.brand===r.brand&&x.profile===r.profile).issues[0].count,5);
  const csv=await grab('#csv');assert.equal(csv.subarray(0,3).toString('hex'),'efbbbf');
  assert(csv.toString().includes('"\u0027=CMD()"'));assert(csv.toString().includes('"\u0027@x,'));
  assert(csv.toString().includes('未驗證'));assert(csv.toString().includes('已收到'));
  await page.reload();
  await load(input(saved),input(saved),input(more));
  assert.deepEqual(JSON.parse((await grab('#save')).toString()),saved);
  const invalid={...r,observations:[{...obs,fan:4}]};
  await load(input({schema:saved.schema,records:[{...r,brand:'other'},invalid]}),input({...r,issues:[{...problem,result:'__proto__'}]}),input(null,'<img>.json'),input({schema:'other'}));
  assert.match(await page.textContent('#status'),/略過 4 份/);
  assert.deepEqual(JSON.parse((await grab('#save')).toString()),saved);
  page.once('dialog',d=>d.accept());await page.click('#clear');assert.equal(await page.locator('.entry').count(),0);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log('PASS offline IR registry: 3 inputs/variants, search, mobile widths, reception-only summary, merged JSON roundtrip, duplicate-safe counts, CSV BOM/escaping, atomic malformed rejection, clear, zero external requests');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
