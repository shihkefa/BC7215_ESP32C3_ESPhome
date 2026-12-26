// Browser tests for IR diagnostics. Route every request in memory. No hardware required.
const {chromium}=require(process.env.BC7215_PLAYWRIGHT || 'playwright');
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const web=path.resolve(__dirname,'../web'),output=process.env.BC7215_TEST_OUTPUT;
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BC7215_CHROME});
 const page=await browser.newPage({viewport:{width:355,height:900},locale:'zh-TW'});
 const errors=[],requests=[],polls=[];
 let state={seq:17,uptime_ms:130000,paired:true,profile:'AABB9901',source:0,phase:'listen',result:'ok',bits:273,status:181,signature:53,segments:1,recovered:true,temperature:24,mode:1,fan:1,power:1};
 const endpoint='http://192.0.2.1';
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(9000);
 try{
  await page.route('**/*',route=>{
    const req=route.request(),url=req.url(),p=new URL(url).pathname;
    if(!url.startsWith(endpoint+'/')||req.method()!=='GET'){requests.push(url);return route.abort();}
    const json=d=>route.fulfill({json:d});
    if(p==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="UTF-8"><link rel="stylesheet" href="/0.css"><esp-app></esp-app><script type="module" src="/0.js"></script>'});
    if(p==='/0.js')return route.fulfill({contentType:'application/javascript',path:path.join(web,'dashboard.bundle.js')});
    if(p==='/0.css')return route.fulfill({contentType:'text/css',path:path.join(web,'dashboard.css')});
    if(p==='/ir/diagnostics'){polls.push(state.seq);return json(state);}
    if(p==='/radio/power')return json({wifi:0,ble:0});
    if(p==='/panel/brightness')return json({level:25,busy:0,error:0});
    if(p==='/provision/config')return json({local_url:'http://bc7215-gen2-faeabc.local/',connected:true,aps:[]});
    return route.abort();
  });
  await page.addInitScript(()=>{
    window.EventSource=class extends EventTarget{
      constructor(){super();queueMicrotask(()=>this.onopen?.());}
    };
    const timeout=window.setTimeout;
    window.setTimeout=(fn,ms,...args)=>timeout(fn,ms===950?65:ms,...args);
  });
  const el=id=>page.locator('#ir-'+id);
  const wait=(id,text)=>page.waitForFunction(([id,text])=>document.getElementById('ir-'+id).textContent.includes(text),[id,text]);
  const tick=async patch=>{
    state={...state,uptime_ms:state.uptime_ms+3000,seq:state.seq+1,...patch};
    if(state.seq)await wait('frame','#'+state.seq+' ');
    else await wait('status','等待新訊號');
  };
  const count=()=>el('list').locator('div').count();
  const open=()=>page.locator('#ir-test summary').click();
  const lang=t=>page.selectOption('#language',t);
  const reset=async()=>{
    page.once('dialog',d=>d.accept());
    await el('reset').click();
    await wait('frame','#'+state.seq+' ');
    assert.equal(await count(),0);
  };
  await page.goto(endpoint+'/');
  assert.equal(polls.length,0);
  await open();await wait('status','上次訊號');
  assert.equal(await count(),0);
  for(const fan of [1,2,3,0])await tick({fan});
  assert.equal(await el('fans').locator('.ir-seen').count(),4);
  await tick({result:'checksum'});
  await tick({result:'length',bits:269});
  assert.equal(await count(),6);
  await lang('zh-Hans');await wait('status','数据包长度未通过检查');
  await lang('en');await wait('status','Unexpected packet length');
  await tick({seq:29,result:'ok',bits:134,power:0,mode:-1,fan:-1,temperature:-1});
  assert.equal(await count(),7);
  assert.equal(await el('modes').locator('.ir-seen').count(),3);
  assert(await el('gap').isVisible());
  await wait('value','Off');
  assert(!/[一-龥]/.test(await el('test').textContent()));
  await el('brand').fill('<img src=x onerror=alert(1)>');await el('model').fill('Test');
  for(const width of [320,390,768,1280]){
    await page.setViewportSize({width,height:900});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(output&&width===390)await el('test').screenshot({path:path.join(output,'ir-checks-en.png')});
  }
  const download=page.waitForEvent('download');await el('export').click();
  const data=JSON.parse(fs.readFileSync(await (await download).path(),'utf8'));
  assert.equal(data.schema,'bc7215.ir-compat.v1');assert.equal(data.observations.length,5);
  assert.equal(data.issues.length,2);
  assert(!/192\.0\.2|SSID|faeabc/.test(JSON.stringify(data)));
  await open();await page.waitForTimeout(150);const before=polls.length;await page.waitForTimeout(180);assert.equal(before,polls.length);
  await page.reload();await open();await wait('frame','#29 ');
  assert.equal(await el('brand').inputValue(),data.brand);
  assert.equal(await el('test').locator('img').count(),0);
  assert.equal(await count(),7);
  await tick({uptime_ms:100,seq:3,result:'ok',mode:2,temperature:26,fan:3,power:1});
  assert.equal(await count(),7);
  await tick({seq:5,profile:'BBCC9902'});
  assert.equal(await count(),0);assert.equal(await el('model').inputValue(),'');
  await tick({seq:6,phase:'pair',paired:false,result:'sample',profile:''});
  assert(!(await el('checks').isVisible()));
  await tick({seq:7,phase:'listen',paired:true,result:'ok',profile:'BBCC9903'});
  assert.equal(await count(),0);await tick({});assert.equal(await count(),1);
  await reset();
  await page.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw Error('no storage')}}));
  await page.reload();await open();await wait('storage','儲存空間');
  await tick({fan:2});await el('brand').fill('brand');await el('model').fill('model');
  assert(await el('export').isEnabled());await reset();
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('PASS IR UI: active-only polling, 3 locales, mobile, fresh samples, gap, power off, checksum, length, JSON, persistence, injection, reset, reboots, pairing changes, no storage, no commands');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
