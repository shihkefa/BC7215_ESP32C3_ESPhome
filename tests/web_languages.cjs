// Exercise the real device bundle against the same loopback SSE fixture as run_web_tests.
const assert=require('node:assert/strict'), path=require('node:path');
module.exports=async function checkLanguages({browser,emit,entity,fixtures,server,output,requests}){
 const base='http://127.0.0.1:'+server.address().port;
 const external=[],errors=[];
 async function fresh(locale) {
   const page=await browser.newPage({locale,viewport:{width:390,height:844},deviceScaleFactor:1});
   page.setDefaultTimeout(20000);
   page.on('pageerror',e=>errors.push(e.message));
   page.on('request',r=>{if(!r.url().startsWith(base+'/'))external.push(r.url())});
   return page;
 }
 const page=await fresh('zh-CN');
 const by=id=>page.locator('#'+id);
 const get=id=>by(id).textContent();
 const wait=async(id,re)=>page.waitForFunction(([id,re])=>new RegExp(re).test(document.getElementById(id)?.textContent),[id,re]);
 const change=async lang=>{
   await by('language').selectOption(lang);
   assert.equal(await page.locator('html').getAttribute('lang'),lang);
 };
 async function size(name){
   for (const width of [320,375,390,768,1280]){
     await page.setViewportSize({width,height:width>700?960:844});
     const overflow=await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-innerWidth));
     assert.equal(overflow,0,name+' overflows at '+width);
     if(width===390||width===1280)await page.screenshot({path:path.join(output,name+width+'.png'),fullPage:true});
   }
   await page.setViewportSize({width:390,height:844});
 }
 async function scan(which){
   const left=await page.evaluate(()=>{
     const w=document.createTreeWalker(document.querySelector('esp-app'),NodeFilter.SHOW_TEXT);
     const miss=[];
     while(w.nextNode()){
       const n=w.currentNode;
       if(n.parentElement.closest('#language,svg'))continue;
       if(/[一-龥]/.test(n.data))miss.push(n.data);
     }
     return miss;
   });
   console.log('English coverage',which,[...new Set(left)].join(' | ').slice(0,900));
   assert.deepEqual(left,[],'Found untranslated strings');
   return left;
 }
 await page.goto(base+'/');
 await page.waitForSelector('#qr canvas');
 await wait('mijia-status','已联网');
 assert.equal(await by('language').inputValue(),'zh-Hans');
 assert.equal(await page.locator('h1').textContent(),'空调遥控器');
 assert.equal(await get('mode-label'),'制冷');
 const code=await get('manual-code');
 await page.waitForSelector('#led-options:not([disabled])');
 assert.equal(await get('led-save'),'保存亮度');
 assert.equal(await get('wc-power'),'固定低功率 · −6 dBm');
 assert.match(await get('wechat'),/全天开启.*附近任何手机.*无需按键/);
 assert.match(await get('wc-hint'),/BCAC-/);
 await size('dashboard-sc');
 await page.locator('#led-options input[value="10"]+span').click();
 const before=requests.length;
 await by('ssid').fill('冷房');
 await by('psk').fill('not-a-real-key');
 await by('show-password').click();
 await change('en');
 assert.equal(await get('led-save'),'Save brightness');
 assert.equal(await get('wc-power'),'Fixed low power · −6 dBm');
 assert.match(await get('wechat'),/always on.*nearby phone.*without pressing a button/);
 assert.equal(await page.locator('#wechat button, #wechat select, #radio-ble').count(),0);
 assert.equal(await page.inputValue('#led-options input:checked'),'10');
 await page.locator('#led').screenshot({path:path.join(output,'led-mobile-en.png')});
 assert.equal(await get('manual-code'),code);
 assert.equal(await by('show-password').getAttribute('aria-label'),'Hide password');
 assert.equal(await by('psk').inputValue(),'not-a-real-key');
 assert.equal(await by('ssid').inputValue(),'冷房');
 assert.equal(await page.locator('h1').textContent(),'AC remote');
 assert.equal(await get('mode-label'),'Cool');
 assert.equal(await get('match'),'Match 01 of 03');
 assert.equal(await get('mijia-status'),'Online');
 assert.match(await get('matter-status'),/Matter fabrics: 0/);
 assert.match(await get('status'),/Pairing saved/);
 assert.equal(requests.length,before,'Changing language sent a POST');
 await by('ssid').fill('');await by('psk').fill('');await by('show-password').click();
 await scan('dashboard');await size('dashboard-en');
 const push=(suffix,state)=>{
   const e=fixtures.find(e=>e.name?.endsWith('_'+suffix));
   assert.ok(e,suffix);emit({...e,state});
 };
 push('Status','探測1500ms內未收到UART資料；已恢復接收，可重試通訊');
 await wait('status','No UART data within 1,500 ms');
 push('Match','候選 02／總數未知');
 await wait('match','Match 02 / total unknown');
 push('MijiaStatus','待配網');
 await wait('mijia-status','Ready for setup');
 await change('zh-Hans');
 assert.match(await get('status'),/探测1500ms/);
 assert.equal(await get('mijia-status'),'待配网');
 push('MijiaStatus','已聯網');
 push('Status','配對已保存；請用原廠遙控器調溫確認同步');
 await change('en');
 push('SSID','冷房');await wait('network-name','冷房');
 push('MatterStatus','新增家庭可手動開放15分鐘；已完成 Matter 配對；配對紀錄 2 組');
 await wait('matter-status','Matter fabrics: 2');
 assert(await page.locator('#matter .qr-layout').isHidden());
 await change('zh-Hant');assert.equal(await get('network-name'),'冷房');
 await size('dashboard-tc');
 await change('zh-Hans');assert.equal(await get('network-name'),'冷房');
 assert(await page.locator('#matter .qr-layout').isHidden());
 assert.match(await get('matter-status'),/配对记录 2 组/);
 push('MatterStatus','配對視窗已開啟（手動15分鐘）；已完成 Matter 配對；配對紀錄 2 組');
 await page.waitForSelector('#qr canvas');
 await change('en');assert.equal(await get('manual-code'),code);
 const dialogs=[];
 page.on('dialog',async d=>{dialogs.push(d.message());await d.dismiss()});
 await page.locator('[data-button=ClearMatterFabrics]').click();
 assert.match(dialogs[0],/Remove all Matter homes/);
 assert.equal(requests.length,before,'Cancel sent a POST');
 await by('psk').fill('short');await by('ssid').fill('冷房');
 await by('wifi-form').evaluate(el=>el.dispatchEvent(new Event('submit',{cancelable:true})));
 assert.match(await get('wifi-message'),/8 bytes/);
 await change('zh-Hans');assert.match(await get('wifi-message'),/8 字节/);
 for (const lang of ['zh-Hant','zh-Hans','en']){
   await change(lang);
   await page.locator('[data-mode=heat]').click();
   await page.waitForFunction(()=>document.getElementById('toast').textContent.length>0);
 }
 await page.waitForTimeout(150);
 const heat=requests.slice(before).filter(r=>r.url.includes('mode=heat'));
 assert.equal(heat.length,3);assert.equal(new Set(heat.map(r=>r.url)).size,1);
 await page.reload();
 await wait('mijia-status','Online');
 assert.equal(await by('language').inputValue(),'en');
 await page.goto(base+'/learn/');
 await wait('connection','Connected');
 assert.equal(await by('language').inputValue(),'en');
 await scan('learn');await size('learn-en');
 await by('learn-name').fill('冷房');
 await by('learn-remote-id').fill('ac-tri');
 await change('zh-Hans');
 assert.equal(await by('learn-name').inputValue(),'冷房');
 assert.equal(await by('learn-remote-id').inputValue(),'ac-tri');
 await size('learn-sc');
 await page.route('**/learned/bind',route=>route.fulfill({status:403,body:''}),{times:1});
 await by('learn-identify-next').click();
 await wait('learn-action-error','HTTP 403.*设备首页');
 await change('en');
 await wait('learn-action-error','HTTP 403.*Open Learn codes');
 await change('zh-Hans');
 await by('learn-identify-next').click();
 await wait('learn-identity-status','已确认');
 await change('en');
 await wait('learn-identity-status','Confirmed 冷房');
 await page.locator('#learn-mode-capabilities input[value="1"]').check();
 await wait('learn-plan-summary','settings planned');
 await change('zh-Hant');
 await wait('learn-plan-summary','預計收錄');
 await change('en');
 await by('learn-plan-next').click();
 await wait('learn-coverage','saved');
 await wait('learn-target','On .* Cool|Separate off');
 assert((await page.locator('#learn-mode-capabilities input[value="1"]').isChecked()));
 assert.deepEqual(await page.locator('#learn-mode option').allTextContents(),['Auto','Cool','Heat','Dry','Fan']);
 assert.deepEqual(await page.locator('#learn-fan option').allTextContents(),['Auto fan','Low','Medium','High']);
 await change('zh-Hans');await wait('learn-coverage','已保存');
 await change('zh-Hant');await wait('learn-coverage','尚缺');
 await page.close();
 for(const [locale,lang] of [['zh-TW','zh-Hant'],['zh-HK','zh-Hant'],['zh-SG','zh-Hans'],['en-US','en'],['ja-JP','zh-Hant']]){
    const p=await fresh(locale);
    await p.addInitScript(()=>{Object.defineProperty(window,'localStorage',{get(){throw new Error('Storage unavailable')}})});
    await p.goto(base+'/learn');
    assert.equal(await p.locator('#language').inputValue(),lang);
    await p.locator('#language').selectOption('en');
    assert.equal(await p.locator('html').getAttribute('lang'),'en');
    await p.close();
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS Web3: live switch, locale selection, storage fallback, Wi-Fi privacy, Matter visibility and confirmation, raw API, remote draft and mobile layout');
};
