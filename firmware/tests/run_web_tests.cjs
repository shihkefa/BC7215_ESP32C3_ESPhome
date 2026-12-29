const {chromium}=require(process.env.BC7215_PLAYWRIGHT || 'playwright');
const fs=require('fs'),http=require('http'),assert=require('assert');
const path=require('path');
const {execFileSync,spawnSync}=require('child_process');
const root=path.resolve(__dirname,'../web');
const output=process.env.BC7215_TEST_OUTPUT || path.resolve(__dirname,'../.test-output/browser');fs.mkdirSync(output,{recursive:true});
const requests=[], clients=[];
const entity=(domain,name,state,extra={})=>({id:domain+'/'+name,domain,name,state,...extra});
const fixtures=[
 entity('binary_sensor','微信藍牙控制_WeChatBLE','ON',{value:true}),
 entity('climate','空調_AC','25',{mode:'COOL',target_temperature:'25',current_temperature:'26.4',current_humidity:'58',fan_mode:'AUTO'}),
 entity('sensor','室內溫度_Temperature','26.4 °C',{value:26.4}),entity('sensor','室內濕度_Humidity','58 %',{value:58}),
 entity('binary_sensor','已配對_Paired','ON',{value:true}),entity('binary_sensor','本次已同步_StateKnown','ON',{value:true}),
 entity('text_sensor','運作狀態_Status','配對已保存；請用原廠遙控器調溫確認同步'),entity('text_sensor','候選序號_Match','候選 01／共 03 個'),
 entity('text_sensor','配對資料識別碼_PairingID','P-1234ABCD'),entity('text_sensor','碼庫版本_LibraryVersion','BC7215 AC library'),
 entity('text_sensor','WiFi名稱_SSID','Home Wi-Fi'),entity('text_sensor','IP位址_Address','192.0.2.143'),
 entity('text_sensor','Matter配對狀態_MatterStatus','配對視窗已開啟；配對紀錄 0 組'),
 entity('text_sensor','Matter配對碼','MT:Y.K9042C00KA0648G00'),entity('text_sensor','Matter手動配對碼','3497-011-2332'),
 ...['Pair','NextMatch','CancelPair','RecoverReception','RetryCommunication','Restart','MatterPair','ClearMatterFabrics'].map(n=>entity('button','操作_'+n,''))
];
const observed=[{"id": "binary_sensor/連線狀態_Online", "domain": "binary_sensor", "name": "連線狀態_Online", "icon": "", "entity_category": 2, "value": true, "state": "ON"}, {"id": "binary_sensor/已配對_Paired", "domain": "binary_sensor", "name": "已配對_Paired", "icon": "", "entity_category": 0, "value": false, "state": "OFF"}, {"id": "binary_sensor/本次已同步_StateKnown", "domain": "binary_sensor", "name": "本次已同步_StateKnown", "icon": "", "entity_category": 0, "value": false, "state": "OFF"}, {"id": "sensor/室內溫度_Temperature", "domain": "sensor", "name": "室內溫度_Temperature", "icon": "mdi:thermometer", "entity_category": 0, "value": 25.46731, "state": "25.5 °C", "uom": "°C"}, {"id": "sensor/室內濕度_Humidity", "domain": "sensor", "name": "室內濕度_Humidity", "icon": "mdi:water-percent", "entity_category": 0, "value": 56.79469, "state": "56.8 %", "uom": "%"}, {"id": "sensor/WiFi訊號_RSSI", "domain": "sensor", "name": "WiFi訊號_RSSI", "icon": "", "entity_category": 2, "value": -54, "state": "-54 dBm", "uom": "dBm"}, {"id": "sensor/運作時間_Uptime", "domain": "sensor", "name": "運作時間_Uptime", "icon": "mdi:timer-outline", "entity_category": 2, "value": 2463.091, "state": "2463 s", "uom": "s"}, {"id": "button/重整紅外接收_RecoverReception", "domain": "button", "name": "重整紅外接收_RecoverReception", "icon": "", "entity_category": 0}, {"id": "button/重新檢查通訊_RetryCommunication", "domain": "button", "name": "重新檢查通訊_RetryCommunication", "icon": "", "entity_category": 0}, {"id": "button/開始配對_Pair", "domain": "button", "name": "開始配對_Pair", "icon": "", "entity_category": 0}, {"id": "button/下一個匹配_NextMatch", "domain": "button", "name": "下一個匹配_NextMatch", "icon": "", "entity_category": 0}, {"id": "button/取消配對_CancelPair", "domain": "button", "name": "取消配對_CancelPair", "icon": "", "entity_category": 0}, {"id": "button/重新啟動_Restart", "domain": "button", "name": "重新啟動_Restart", "icon": "mdi:restart", "entity_category": 1}, {"id": "text_sensor/Matter手動配對碼", "domain": "text_sensor", "name": "Matter手動配對碼", "icon": "mdi:key", "entity_category": 2, "value": "fixture", "state": "fixture"}, {"id": "text_sensor/Matter配對碼", "domain": "text_sensor", "name": "Matter配對碼", "icon": "mdi:qrcode", "entity_category": 2, "value": "fixture", "state": "fixture"}, {"id": "text_sensor/WiFi名稱_SSID", "domain": "text_sensor", "name": "WiFi名稱_SSID", "icon": "", "entity_category": 2, "value": "fixture", "state": "fixture"}, {"id": "text_sensor/WiFi基地台_BSSID", "domain": "text_sensor", "name": "WiFi基地台_BSSID", "icon": "", "entity_category": 2, "value": "fixture", "state": "fixture"}, {"id": "text_sensor/裝置MAC_Address", "domain": "text_sensor", "name": "裝置MAC_Address", "icon": "", "entity_category": 2, "value": "fixture", "state": "fixture"}, {"id": "text_sensor/IP位址_Address", "domain": "text_sensor", "name": "IP位址_Address", "icon": "", "entity_category": 2, "value": "fixture", "state": "fixture"}, {"id": "text_sensor/運作狀態_Status", "domain": "text_sensor", "name": "運作狀態_Status", "icon": "", "entity_category": 0, "value": "fixture", "state": "fixture"}, {"id": "text_sensor/候選序號_Match", "domain": "text_sensor", "name": "候選序號_Match", "icon": "", "entity_category": 0, "value": "fixture", "state": "fixture"}, {"id": "text_sensor/配對資料識別碼_PairingID", "domain": "text_sensor", "name": "配對資料識別碼_PairingID", "icon": "", "entity_category": 0, "value": "fixture", "state": "fixture"}, {"id": "text_sensor/碼庫版本_LibraryVersion", "domain": "text_sensor", "name": "碼庫版本_LibraryVersion", "icon": "", "entity_category": 0, "value": "fixture", "state": "fixture"}, {"id": "climate/空調_AC", "domain": "climate", "name": "空調_AC", "icon": "", "entity_category": 0, "modes": ["OFF", "COOL", "HEAT", "FAN_ONLY", "DRY", "AUTO"], "fan_modes": ["AUTO", "LOW", "MEDIUM", "HIGH"], "max_temp": "30", "min_temp": "16", "step": 1, "mode": "COOL", "fan_mode": "AUTO", "current_temperature": "25", "current_humidity": "57", "target_temperature": "27", "state": "27"}];
for (const e of observed){
  const suffix=e.name.includes('_')?e.name.split('_').pop():e.name;
  const existing=fixtures.find(x=>x.domain===e.domain && (x.name===e.name||x.name.endsWith('_'+suffix)));
  if(existing){existing.id=e.id;existing.name=e.name;}else fixtures.push(e);
}
fixtures.push(entity('text_sensor','米家模組狀態_MijiaStatus','已聯網'),entity('binary_sensor','米家模組最近有回覆_MijiaRecentResponse','ON',{value:true}),entity('button','米家模組開始配網_MijiaPair',''));
fixtures.push(entity('text_sensor','米家串口診斷_MijiaDiagnostic','TX=5 RX=7 frames=1 accept=1 reject=0 outside=0 late=0 timeout=4'));
let failSave=false;
function emit(data){
 const current=fixtures.find(item=>item.id===data.id);
 if(current)Object.assign(current,data);
 for(const client of clients)if(!client.destroyed)client.write('event: state\ndata: '+JSON.stringify(data)+'\n\n');
}

fixtures.push(entity('text_sensor','學碼庫資訊_LearnedInfo','本機碼庫'));
const learnedRecords=new Map(), learnTargets=[];
const lc={source:0,count:0,capacity:301,revision:0,remote_id:'',learning_slot:-1,learning:false,sample_received:false,manageable:true,
 profiles:[{source:268440116,name:'<img src=x onerror=alert(1)> Factory'}]};
let target=null,changeDuringExport=false;
function config(){const bits=Array(76).fill(0);for(const slot of learnedRecords.keys())bits[Math.floor(slot/4)]|=1<<(slot%4);return {...lc,slot_bits:bits.map(v=>v.toString(16)).join('')};}
function slotOf(params){
 return params.power==='1'?1+((Number(params.mode)*15+Number(params.temperature)-16)*4+Number(params.fan)):0;
}
function putSample(params){
 const code={power:params.power==='1',mode:+params.mode,temperature:+params.temperature,fan:+params.fan,
 segments:[{status:18,bits:48,format:'12'+'00'.repeat(32)}]};
 const slot=code.power?1+((code.mode*15+code.temperature-16)*4+code.fan):0;
 code.segments[0].data=Buffer.from([slot&255,slot>>8,code.temperature,code.mode,code.fan,Number(code.power)]).toString('hex');
 learnedRecords.set(slot,code);lc.count=learnedRecords.size;lc.revision++;
}
function stopLearning(message){
 Object.assign(lc,{learning:false,learning_slot:-1,sample_received:false,manageable:true});
 emit(entity('text_sensor','運作狀態_Status',message));
}
function receiveFirst(){
 assert(lc.learning&&!lc.sample_received);
 lc.sample_received=true;
 emit(entity('text_sensor','運作狀態_Status','學碼 2／2：請再次發送完全相同的完整設定'));
}
function completeLearn(){
 assert(lc.learning&&lc.sample_received);
 putSample(target);lc.source=1;
 emit(entity('binary_sensor','已配對_Paired','ON',{value:true}));
 stopLearning('學碼已保存；本機碼庫已啟用');
}
const server=http.createServer((req,res)=>{
 if(['/', '/learn','/learn/'].includes(req.url)){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="/0.css"></head><body><esp-app></esp-app><script type="module" src="/0.js"></script></body></html>');}
 if(req.url==='/0.js'||req.url==='/0.css'){res.setHeader('Content-Type',req.url.endsWith('js')?'application/javascript':'text/css');return res.end(fs.readFileSync(root+(req.url.endsWith('js')?'/dashboard.bundle.js':'/dashboard.css')));}
 if(req.url==='/events'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});clients.push(res);for(const e of fixtures)res.write('event: state\ndata: '+JSON.stringify(e)+'\n\n');return;}
 if(req.url==='/sensor/temperature-offset'&&req.method==='GET'){
   server.offsetReads=(server.offsetReads||0)+1;
   res.setHeader('Content-Type','application/json');
   const busy=Number(!!server.offsetBusy);server.offsetBusy=false;
   return res.end(JSON.stringify({centi:server.offset??-350,default_centi:-350,busy,error:Number(!!server.offsetError)}));
 }
 if(req.url==='/panel/brightness'&&req.method==='GET'){
   res.setHeader('Content-Type','application/json');
   const busy=server.ledBusy?1:0;server.ledBusy=false;
   return res.end(JSON.stringify({level:server.ledLevel??25,busy,error:server.ledError?1:0}));
 }
 if(req.url==='/radio/power'&&req.method==='GET'){
    res.setHeader('Content-Type','application/json');
    return res.end(JSON.stringify(server.tx??{wifi:1,ble:0}));
 }
 if(req.url==='/provision/config'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({connected:true,local_url:'http://bc7215-gen2-aabbcc.local/',aps:[{ssid:'Home Wi-Fi',rssi:-52},{ssid:'<img src=x onerror=alert(1)>',rssi:-70}]}));}

 if(req.url==='/learned/config'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(config()));}
 if(req.url.startsWith('/learned/code?')){
  const slot=Number(new URL(req.url,'http://localhost').searchParams.get('slot'));
  res.setHeader('Content-Type','application/json');
  if(!learnedRecords.has(slot)){res.statusCode=404;return res.end('{}');}
  if(changeDuringExport){lc.revision++;changeDuringExport=false;}
  return res.end(JSON.stringify(learnedRecords.get(slot)));
 }
 if(req.method==='POST'&&req.url.startsWith('/learned/')){let body='';req.on('data',d=>body+=d);req.on('end',()=>{
  requests.push({url:req.url,body,headers:req.headers});const p=Object.fromEntries(new URLSearchParams(body));
  const reject=(status)=>{res.statusCode=status;res.end('{}');};
  if(req.headers['x-bc7215-request']!=='1')return reject(403);
  if(req.url==='/learned/bind'){
   if(!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(p.remote_id))return reject(400);
   if(lc.learning||(lc.count&&lc.remote_id!==p.remote_id&&(lc.remote_id||p.adopt!=='1')))return reject(409);
   lc.remote_id=p.remote_id;
  }
  if(req.url==='/learned/start'){
   if(lc.learning||p.remote_id!==lc.remote_id)return reject(409);
   target=p;learnTargets.push(p);lc.learning=true;lc.learning_slot=slotOf(p);lc.sample_received=false;lc.manageable=false;
   emit(entity('text_sensor','運作狀態_Status','學碼 1／2：請發送指定設定'));
  }
  if(req.url==='/learned/cancel')stopLearning('學習已取消');
  if(req.url==='/learned/source')lc.source=Number(p.source);
  if(req.url==='/learned/delete'){learnedRecords.delete(Number(p.slot));lc.count=learnedRecords.size;lc.revision++;}
  res.writeHead(200,{'Content-Type':'application/json'});res.end('{"accepted":true}');});return;}
 if(req.method==='POST'){let body='';req.on('data',d=>body+=d);req.on('end',()=>{requests.push({url:req.url,body,headers:req.headers});
 const decoded=decodeURIComponent(req.url.split('?')[0]);
 if(req.url==='/sensor/temperature-offset'){
   const value=new URLSearchParams(body).get('centi');
   if(req.headers['x-bc7215-request']!=='1'||!/^[-]?\d+$/.test(value)||Math.abs(+value)>1000){res.statusCode=400;return res.end('{}');}
   if(!server.offsetError&&!server.ignoreOffset)server.offset=Number(value);
   server.offsetBusy=true;
   return res.end('{"accepted":true}');
 }
 if(req.url==='/panel/brightness'){
   const data=new URLSearchParams(body);
   if(req.headers['x-bc7215-request']!=='1'){res.statusCode=403;return res.end('{}');}
   if(!server.ledError)server.ledLevel=Number(data.get('level'));
   server.ledBusy=true;
   return res.end('{"accepted":true}');
 }
 if(req.url==='/radio/power'){
   const data=new URLSearchParams(body);
   if(req.headers['x-bc7215-request']!=='1'){res.statusCode=403;return res.end('{}');}
   server.tx={wifi:Number(data.get('wifi')),ble:Number(data.get('ble'))};
   return res.end('{"accepted":true}');
 }
 const valid=req.url==='/provision/save' ||fixtures.some(e=>decoded==='/'+e.id+'/'+(e.domain==='climate'?'set':'press'));
 if(!valid){res.statusCode=404;return res.end('Unknown entity');}
 res.statusCode=failSave&&req.url==='/provision/save'?500:200;res.end('{}');});return;}
 res.statusCode=404;res.end();
});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath:process.env.BC7215_CHROME});
 const page=await browser.newPage({locale:"zh-TW",viewport:{width:1440,height:1200},deviceScaleFactor:1});const errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:'))external.push(r.url());});
 try{
 if(process.env.BC7215_TEST_I18N) return await require("./web_languages.cjs")({browser,emit,entity,fixtures,server,output,requests});
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('#qr canvas');await page.waitForFunction(()=>document.querySelector('#connection').textContent==='裝置已連線');
 await page.waitForFunction(()=>document.querySelector('#mijia-status').textContent==='已聯網');
 assert.equal(await page.locator('#mijia-response').textContent(),'有');
 assert((await page.locator('#mijia-diagnostic').textContent()).includes('RX=7'));
 emit(entity('text_sensor','米家串口診斷_MijiaDiagnostic','TX=8 RX=0 frames=0 accept=0 reject=0 outside=0 late=0 timeout=8'));
 await page.waitForFunction(()=>document.querySelector('#mijia-diagnostic').textContent.includes('TX=8 RX=0'));

 emit(entity('binary_sensor','微信藍牙控制_WeChatBLE','OFF',{value:false}));
 await page.waitForSelector('#radio-wifi:enabled');
 const startCount=requests.length;
 assert.equal(await page.inputValue('#radio-wifi'),'1');
 assert.equal(await page.locator('#radio-wifi option:checked').textContent(),'中 · 15 dBm');
 assert.match(await page.locator('#radio .hint').textContent(),/預設為中功率.*15 dBm/);
 assert.equal(await page.locator('#radio-ble').count(),0);
 assert.equal(await page.locator('#wc-power').textContent(),'固定低功率 · −6 dBm');
 assert(await page.locator('#radio-save').isDisabled());
 await page.selectOption('#radio-wifi','2');
 assert.equal(requests.length,startCount);
 await page.click('#radio-save');
 await page.waitForFunction(()=>document.querySelector('#radio-message').textContent.includes("已儲存 Wi-Fi 功率"));
 assert.equal(requests.length,startCount+1);assert.equal(requests.at(-1).url,'/radio/power');
 assert.equal(requests.at(-1).body,'wifi=2&ble=0');
 await page.selectOption('#radio-wifi','0');await page.click('#radio-refresh');
 await page.waitForFunction(()=>document.querySelector('#radio-wifi').value==='2');
 assert.equal(await page.locator('#wc-power').textContent(),'固定低功率 · −6 dBm');
 assert.equal(await page.locator('#wechat button, #wechat select, #wechat input').count(),0);
 requests.splice(startCount);
 console.log('PASS Web radio power: Wi-Fi default, changes, reload and BLE fixed at low power');
 const beforeLed=requests.length;
 await page.waitForSelector('#led-options:not([disabled])');
 const checked=()=>page.inputValue('#led-options input:checked');
 assert.equal(await checked(),'25');
 assert(await page.locator('#led-save').isDisabled());
 await page.locator('#led').screenshot({path:path.join(output,'brightness.png')});
 for(const n of [10,0,100,50,25]){
   const count=requests.length;
   await page.locator('#led-options input[value="'+n+'"]+span').click();
   assert.equal(requests.length,count);
   await page.click('#led-save');
   await page.waitForFunction(()=>document.querySelector('#led-message').textContent.includes('已儲存亮度'));
   assert.equal(requests.length,count+1);assert.equal(requests.at(-1).url,'/panel/brightness');
   assert.equal(requests.at(-1).body,'level='+n);
   assert.equal(await checked(),String(n));
   assert(await page.locator('#led-save').isDisabled());
   assert.equal(await page.inputValue('#radio-wifi'),'2');assert.equal(await page.locator('#wc-power').textContent(),'固定低功率 · −6 dBm');
   if(n===0){
      await page.locator('#led-options input[value="10"]+span').click();await page.click('#led-refresh');
      await page.waitForFunction(()=>document.querySelector('#led-options input:checked').value==='0');
   }
 }
 server.ledError=true;await page.locator('#led-options input[value="10"]+span').click();await page.click('#led-save');
 await page.waitForFunction(()=>document.querySelector('#led-message').textContent.includes('無法確認'));
 assert(await page.locator('#led-save').isDisabled());
 server.ledError=false;await page.click('#led-refresh');
 await page.waitForFunction(()=>document.querySelector('#led-options input:checked').value==='25');
 assert.equal(requests.length,beforeLed+6);requests.splice(beforeLed);
 console.log('PASS LED browser: all levels, busy readback, failure, reload, isolated writes');
 const beforeOffset=requests.length;
 const val=page.locator('#offset-value'),saveOffset=page.locator('#offset-save');
 const maintenance=page.locator('details.advanced > summary');
 assert.equal(await maintenance.textContent(),'裝置資訊與維護');
 assert.equal(await page.locator('details.advanced:not([open]) > summary + #temperature-offset').count(),1);
 assert.equal(await page.locator('#temperature-offset').count(),1);
 assert(await val.isHidden());assert.equal(server.offsetReads??0,0);
 await maintenance.click();
 await page.waitForSelector('#offset-value:enabled');
 assert.equal(await val.inputValue(),'-3.50');
 assert(await saveOffset.isDisabled());
 assert.equal(server.offsetReads,1);
 await val.fill('-1.25');await maintenance.click();assert(await val.isHidden());
 await maintenance.click();assert(await val.isVisible());
 assert.equal(await val.inputValue(),'-1.25');assert.equal(server.offsetReads,1);
 assert.equal(requests.length,beforeOffset);
 await page.locator('#temperature-offset').screenshot({path:path.join(output,'offset.png')});
 for(const s of ['', 'abc', '1e0', '1.001', '10.01','-10.01','--1','1.2.3']){
   await val.fill(s);assert(await saveOffset.isDisabled());
   assert.equal(await val.getAttribute('aria-invalid'),'true');
 }
 await val.fill('2.13');await page.click('#offset-sign');
 assert.equal(await val.inputValue(),'-2.13');assert.equal(requests.length,beforeOffset);
 const setpoint=await page.locator('#setpoint').textContent();
 for(const [s,centi] of [['-2.13',-213],['0',0],['+0,01',1],['−10',-1000],['10',1000],['default',-350]]){
   const count=requests.length;
   if(s==='default')await page.click('#offset-reset');else await val.fill(s);
   assert.equal(requests.length,count);
   await saveOffset.click();
   await page.waitForFunction(()=>document.querySelector('#offset-message').textContent.includes('已儲存溫度補償'));
   assert.equal(requests.length,count+1);assert.equal(requests.at(-1).url,'/sensor/temperature-offset');
   assert.equal(requests.at(-1).body,'centi='+centi);
   assert.equal(await val.inputValue(),(centi/100).toFixed(2));assert(await saveOffset.isDisabled());
   assert.equal(await page.locator('#setpoint').textContent(),setpoint);
 }
 for(const reason of ['offsetError','ignoreOffset']){
   server[reason]=true;await val.fill('1.23');await saveOffset.click();
   await page.waitForFunction(()=>document.querySelector('#offset-message').textContent.includes('無法確認'));
   assert(await saveOffset.isDisabled());assert.equal(await page.locator('#offset-current').textContent(),'—');
   server[reason]=false;await page.click('#offset-refresh');await page.waitForSelector('#offset-value:enabled');
   assert.equal(await val.inputValue(),'-3.50');
 }
 server.offset=1100;await page.click('#offset-refresh');
 await page.waitForFunction(()=>document.querySelector('#offset-message').textContent.includes('無法讀取'));
 assert(await val.isDisabled());assert(await saveOffset.isDisabled());
 server.offset=-350;await page.click('#offset-refresh');await page.waitForSelector('#offset-value:enabled');
 assert.equal(requests.length,beforeOffset+8);requests.splice(beforeOffset);
 await maintenance.click();assert(await val.isHidden());
 console.log('PASS temperature control hidden by default, first open reads once and reopening preserves edits');
 console.log('PASS temperature offset: signed input, range, precision, zero, reset, readback, mismatched and failed writes');
 const wcCount=requests.length;
 assert.equal(await page.locator('#wc-open').count(),0);
 assert.equal(await page.locator('#wc-close').count(),0);
 assert.equal(await page.locator('#wc-hint').textContent(),'藍牙暫時無法使用');
 assert.match(await page.locator('#wechat .hint').textContent(),/全天開啟.*附近任何手機.*無需按鍵/);
 assert((await page.locator('#wifi').innerText()).includes("SW2"));
 assert(!(await page.locator('#wifi').innerText()).includes("30 秒"));
 assert((await page.locator('body').innerText()).includes('SW2'));
 emit(entity('binary_sensor','微信藍牙控制_WeChatBLE','ON',{value:true}));
 await page.waitForFunction(()=>document.querySelector('#wc-hint').textContent.includes('BCAC-'));
 assert.equal(await page.locator('#wechat button, #wechat select, #wechat input').count(),0);
 assert.equal(requests.length,wcCount);
 console.log('PASS WeChat always on, read-only status, nearby pairing notice, no remote controls');
 let mijiaRequests=requests.length;
 page.once('dialog',d=>d.dismiss());await page.locator('[data-button="MijiaPair"]').click();
 assert.equal(requests.length,mijiaRequests);
 page.once('dialog',d=>d.accept());await page.locator('[data-button="MijiaPair"]').click();
 await page.waitForTimeout(100);assert.equal(requests.length,mijiaRequests+1);
 assert(requests.at(-1).url.includes('MijiaPair'));
 emit(entity('binary_sensor','米家模組最近有回覆_MijiaRecentResponse','OFF',{value:false}));
 await page.waitForFunction(()=>document.querySelector('#mijia-response').textContent.includes('不代表米家離線'));
 assert.equal(await page.locator('#mijia-status').textContent(),'已聯網');
 await page.locator('#mijia').screenshot({path:path.join(output,'mijia-card.png')});
 console.log('PASS Mijia web: network vs recent UART response, confirmed pairing request, no unsolicited browser request');
 requests.splice(0);

 assert.equal(await page.locator('#local-address').getAttribute('href'),'http://bc7215-gen2-aabbcc.local/');
 assert.equal(await page.locator('#network-address').textContent(),'192.0.2.143');
 emit(entity('text_sensor','Matter配對狀態_MatterStatus','已配對，新增家庭請使用原家庭 App 分享；配對紀錄 1 組'));
 await page.waitForFunction(()=>document.querySelector('#matter .qr-layout').hidden);
 assert.equal(await page.locator('#qr canvas').count(),0);assert(await page.locator('#copy-code').isDisabled());
 assert(!(await page.locator('#manual-code').isVisible()));assert(!(await page.locator('#matter .qr-extra').isVisible()));
 assert(await page.locator('#matter-joined-note').isVisible());
 assert(await page.locator('#matter [data-button="MatterPair"]').isVisible());
 emit(entity('text_sensor','Matter配對狀態_MatterStatus','配對視窗已開啟（手動15分鐘）；配對紀錄 1 組'));
 await page.waitForSelector('#qr canvas');assert(await page.locator('#manual-code').isVisible());
 emit(entity('text_sensor','Matter配對狀態_MatterStatus','已配對，新增家庭可手動開放15分鐘；配對紀錄 1 組'));
 await page.waitForFunction(()=>document.querySelector('#matter .qr-layout').hidden);
 assert(await page.locator('#matter-joined-note').isVisible());
 await page.locator('#matter').screenshot({path:output+'/BC7215A_v2.0.3_已加入家庭.png'});
 emit(entity('text_sensor','Matter配對狀態_MatterStatus','配對視窗已開啟（手動15分鐘）；配對紀錄 1 組'));
 await page.waitForSelector('#qr canvas');
 emit(entity('text_sensor','Matter配對狀態_MatterStatus','已配對，新增家庭可手動開放15分鐘；配對紀錄 2 組'));
 await page.waitForFunction(()=>document.querySelector('#matter .qr-layout').hidden);
 assert.equal(await page.locator('#qr canvas').count(),0);

 emit(entity('text_sensor','Matter配對狀態_MatterStatus','配對視窗準備中，將自動開啟；配對紀錄 0 組'));
 await page.waitForSelector('#qr canvas');assert(await page.locator('#manual-code').isVisible());
 assert.equal(requests.length,0);
 assert.equal(await page.locator('#swing-toggle, #swing-status, [data-button="LearnVertical"], [data-button="CancelSwing"]').count(),0);
 assert(!/擺風|擺葉|swing/i.test(await page.locator('body').textContent()));
 assert.equal(await page.locator('#matter [data-button="ClearMatterFabrics"]').count(),1);
 assert.equal(await page.locator('.diag-actions [data-button="ClearMatterFabrics"]').count(),0);
 let before=requests.length;page.once('dialog',d=>d.dismiss());
 await page.locator('[data-button="ClearMatterFabrics"]').click();await page.waitForTimeout(100);assert.equal(requests.length,before);
 page.once('dialog',d=>d.accept());await page.locator('[data-button="ClearMatterFabrics"]').click();await page.waitForTimeout(100);
 assert.equal(requests.length,before+1);assert(requests.at(-1).url.includes('ClearMatterFabrics/press'));
 await page.locator('details.advanced > summary').click();
 before=requests.length;page.once('dialog',d=>d.dismiss());
 await page.locator('#all-entities [data-entity$="ClearMatterFabrics"] button').click();await page.waitForTimeout(100);assert.equal(requests.length,before);
 await page.locator('details.advanced > summary').click();

 assert(!(await page.locator('#copy-code').isDisabled()));
 assert.equal(await page.locator('#all-entities > div').count(),fixtures.filter(e=>!e.name.includes('Matter配對碼')&&!e.name.includes('Matter手動配對碼')).length);
 for(const suffix of ['Pair','NextMatch','CancelPair','MatterPair']){
   await page.locator('[data-button="'+suffix+'"]').click();
 }
 await page.waitForTimeout(100);
 for(const suffix of ['Pair','NextMatch','CancelPair','MatterPair']){
   const e=fixtures.find(e=>e.domain==='button'&&e.name.endsWith('_'+suffix));
   assert(requests.some(r=>decodeURIComponent(r.url)==='/'+e.id+'/press'));
 }
 assert.equal(await page.locator('#temperature').textContent(),'26.4');assert.equal(await page.locator('#humidity').textContent(),'58.0');
 await page.locator('#temp-up').click();await page.waitForTimeout(100);assert(requests.some(r=>r.url.includes('target_temperature=26')));
 await page.locator('[data-mode="heat"]').click();await page.locator('#fan').selectOption('High');await page.waitForTimeout(100);
 assert(requests.some(r=>r.url.includes('mode=heat')));assert(requests.some(r=>r.url.includes('fan_mode=High')));
 // Real climate SSE updates must also reach a focused native select. Keeping
 // focus after a user selection is normal for keyboard and desktop browsers.
 await page.locator('#fan').focus();
 emit(entity('climate','空調_AC','25',{mode:'COOL',target_temperature:'25',fan_mode:'LOW'}));
 await page.waitForFunction(()=>document.querySelector('#fan').value==='Low');
 assert.equal(await page.locator('#fan').inputValue(),'Low');
 await page.locator('#ssid').focus();
 assert.equal(await page.locator('#fan').inputValue(),'Low');

 await page.locator('#wifi-list').selectOption('Home Wi-Fi');assert.equal(await page.locator('#ssid').inputValue(),'Home Wi-Fi');
 await page.locator('#psk').fill('test12345');await page.locator('#wifi-save').click();await page.waitForFunction(()=>document.querySelector('#wifi-message').textContent.includes('尚未確認成功'));
 const save=requests.find(r=>r.url==='/provision/save');assert(save.body.includes('psk=test12345'));assert.equal(save.headers['x-bc7215-request'],'1');assert(!save.url.includes('test12345'));assert.equal(await page.locator('#psk').inputValue(),'');
 failSave=true;await page.locator('#psk').fill('test12345');await page.locator('#wifi-save').click();await page.waitForFunction(()=>document.querySelector('#wifi-message').textContent.includes('未能確認'));
 assert.equal(await page.locator('#wifi-list img').count(),0);
 await page.locator('#psk').fill('');await page.evaluate(()=>document.querySelector('#wifi-message').textContent='');
 await page.evaluate(()=>document.querySelector('#toast').textContent='');
 await page.screenshot({path:output+'/BC7215A_v2.0.3_控制頁預覽.png',fullPage:true});
 const canvas=await page.locator('#qr canvas').evaluate(c=>c.toDataURL());fs.writeFileSync(output+'/v203_test_qr.png',Buffer.from(canvas.split(',')[1],'base64'));
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:output+'/BC7215A_v2.0.3_手機頁預覽.png',fullPage:true});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

 const learningLink=page.locator('#pairing a[href="/learn/"]');
 assert(await learningLink.isVisible());
 assert.equal(await page.locator('#learn-capture').count(),0);
 emit(entity('binary_sensor','已配對_Paired','OFF',{value:false}));await page.waitForFunction(()=>document.querySelector('#temp-up').disabled);
 for(const c of clients)c.destroy();await page.waitForFunction(()=>document.querySelector('#connection').textContent==='連線中斷');assert(await page.locator('[data-button="Pair"]').isDisabled());
 assert(!requests.some(r=>/swing|LearnVertical/i.test(r.url)));
 assert(!/擺風|擺葉/i.test(await page.locator('body').textContent()));
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS browser: focused fan state synchronization, removed swing UI/requests, Matter pairing-record count, offline assets/QR, SSE states, climate/fan/buttons, Wi-Fi POST + errors, injection-safe SSIDs, unpaired/offline gating, mobile layout');
 await verifyLearning(page);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 }catch(e){console.log('PAGE ERRORS',errors);console.error('ORIGINAL FAILURE',e);throw e;}finally{await browser.close();for(const c of clients)c.destroy();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});

async function waitUntil(predicate,description){
 const deadline=Date.now()+12000;
 while(!predicate()){
  if(Date.now()>deadline)throw Error('Timed out waiting for '+description);
  await new Promise(resolve=>setTimeout(resolve,40));
 }
}

async function waitText(page,selector,pattern){
 await page.waitForFunction(({selector,source})=>new RegExp(source).test(document.querySelector(selector)?.textContent||''),{selector,source:pattern.source},{timeout:12000});
}

async function setRange(page,mode,low,high,fans){
 await page.locator('#learn-mode-capabilities input[value="'+mode+'"]').check();
 const prefix='#learn-mode-'+mode;
 for(const input of await page.locator(prefix+'-fans input').all()){
  await input.setChecked(fans.includes(Number(await input.inputValue())));
 }
 for(const [id,value] of [['-min',low],['-max',high]]){
  await page.locator(prefix+id).fill(String(value));
  await page.locator(prefix+id).dispatchEvent('change');
 }
}

async function verifyLearning(page){
 const origin='http://127.0.0.1:'+server.address().port;
 const model='synthetic-browser-test';
 const first={power:'1',mode:'1',temperature:'24',fan:'1'};
 const outOfPlan={power:'1',mode:'1',temperature:'29',fan:'3'};
 putSample(first);putSample(outOfPlan);
 const before=requests.length;
 await page.locator('#pairing a[href="/learn/"]').click();
 assert.equal(page.url(),origin+'/learn/');
 const stages=['learn-identify','learn-capabilities','learn-capture','learn-deliver'];
 assert.deepEqual(await page.locator(stages.map(id=>'#'+id).join(',')).evaluateAll(items=>items.map(item=>item.id)),stages);
 assert.equal(await page.locator('#matter,#wifi,#control').count(),0);
 assert.equal(await page.locator('#code-source img').count(),0);
 await page.waitForSelector('#learn-adopt',{state:'visible'});
 await page.locator('#learn-name').fill('Synthetic browser test');
 await page.locator('#learn-remote-id').fill(model);
 assert(await page.locator('#learn-identify-next').isDisabled());
 assert(await page.locator('#learn-export').isDisabled());
 assert.equal(requests.length,before);
 await page.locator('#learn-adopt').check();
 // The real portal declines a form missing its page marker. Retrying from the
 // same form must keep the typed name and ID and confirm the persisted result.
 const bindRoute='**/learned/bind';
 await page.route(bindRoute,async route=>{
  const headers={...route.request().headers()};
  delete headers['x-bc7215-request'];
  await route.continue({headers});
 },{times:1});
 await page.locator('#learn-identify-next').click();
 await waitText(page,'#learn-action-error',/確認型號.*403.*模塊首頁/);
 assert.equal(lc.remote_id,'');
 assert.equal(learnedRecords.size,2);
 assert.equal(await page.locator('#learn-name').inputValue(),'Synthetic browser test');
 assert.equal(await page.locator('#learn-remote-id').inputValue(),model);
 const ack=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/learned/bind'));
 await page.locator('#learn-identify-next').click();
 const accepted=await ack;
 assert.equal(accepted.status(),200);
 assert.equal((await accepted.json()).accepted,true);
 await waitUntil(()=>lc.remote_id===model,'confirmed device library identity');
 await waitText(page,'#learn-identity-status',/已確認/);
 assert(await page.locator('#learn-action-error').isHidden());
 await setRange(page,1,24,25,[0,1]);
 await setRange(page,3,25,25,[0]);
 await page.locator('#learn-plan-next').click();
 await waitText(page,'#learn-coverage',/1\s*[／/]\s*6/);
 assert(await page.locator('#learn-export').isDisabled());
 const compiler=path.resolve(__dirname,'../tools/build_factory_library.py');
 const python=process.env.BC7215_PYTHON||'python';
 const partialPath=path.join(output,'synthetic-partial.json');
 const partialDownload=page.waitForEvent('download');
 await page.locator('#learn-export-samples').click();
 const partial=await partialDownload;
 assert.equal(partial.suggestedFilename(),model+'.samples.bc7215.json');
 await partial.saveAs(partialPath);
 const samples=JSON.parse(fs.readFileSync(partialPath,'utf8'));
 assert.equal(samples.appliance_tested,false);
 assert.equal(samples.remote_id,model);
 assert.deepEqual(samples.capabilities.modes,[1,3]);
 assert.equal(samples.codes.length,1);
 assert.equal(slotOf({...samples.codes[0],power:'1'}),slotOf(first));
 const rejectedHeader=path.join(output,'refused-partial.h');
 fs.writeFileSync(rejectedHeader,'Existing factory library');
 const rejection=spawnSync(python,[compiler,partialPath,'--require-complete','--output',rejectedHeader],{encoding:'utf8'});
 if(rejection.error)throw rejection.error;
 assert.notEqual(rejection.status,0);
 assert.match(rejection.stderr,/missing|appliance.tested|untested/i);
 assert.equal(fs.readFileSync(rejectedHeader,'utf8'),'Existing factory library');
 await page.locator('#learn-guide-start').click();
 await waitUntil(()=>learnTargets.length===1,'first missing setting');
 await waitText(page,'#learn-live-status',/1\s*[／/]\s*2/);
 const attempted=slotOf(target);
 assert.notEqual(attempted,slotOf(first));
 assert.equal(target.remote_id,model);
 assert.equal(await page.locator('#learn-target').isVisible(),true);
 receiveFirst();
 await waitText(page,'#learn-live-status',/2\s*[／/]\s*2/);
 await page.reload();
 await waitText(page,'#learn-live-status',/2\s*[／/]\s*2/);
 assert(await page.locator('#learn-guide-start').isDisabled());
 assert.equal(await page.locator('#learn-remote-id').inputValue(),model);
 assert.equal(learnTargets.length,1);
 await page.locator('#learn-cancel').click();
 await waitUntil(()=>!lc.learning,'cancelled two-sample capture');
 assert.equal(lc.count,2);

 // A fresh page can recover the device binding, plan and saved bitmap without
 // starting a capture by itself. Also exercise the no-trailing-slash entry.
 await page.goto(origin+'/learn');
 await waitText(page,'#learn-coverage',/1\s*[／/]\s*6/);
 assert.equal(await page.locator('#learn-remote-id').inputValue(),model);
 assert.equal(await page.locator('#learn-name').inputValue(),'Synthetic browser test');
 assert.equal(learnTargets.length,1);
 await page.locator('#learn-guide-start').click();
 await waitUntil(()=>learnTargets.length===2,'resume after reload');
 assert.equal(slotOf(target),attempted);
 const savedSlots=new Set([slotOf(first)]);
 for(let count=1;count<6;count++){
  await waitUntil(()=>lc.learning,'next physical capture '+count);
  await waitText(page,'#learn-live-status',/1\s*[／/]\s*2/);
  const slot=slotOf(target);
  assert(!savedSlots.has(slot),'wizard asked to relearn slot '+slot);
  assert.equal(target.remote_id,model);
  assert.equal(slot===0,count===5,'independent power-off is the final step');
  if(slot===0)assert.match(await page.locator('#learn-target').textContent(),/關機/);
  receiveFirst();
  await waitText(page,'#learn-live-status',/2\s*[／/]\s*2/);
  assert.equal(learnTargets.length,count+1);
  if(count===2)await page.screenshot({path:output+'/BC7215A_v2.0.3_學碼頁預覽.png',fullPage:true});
  completeLearn();savedSlots.add(slot);
 }
 await waitText(page,'#learn-coverage',/6\s*[／/]\s*6/);
 assert.equal(savedSlots.size,6);
 assert(await page.locator('#learn-export').isDisabled());
 assert(requests.slice(before).every(req=>req.url.startsWith('/learned/')),'learning transmitted a climate command');
 await page.locator('#learn-test-send').click();
 await waitUntil(()=>requests.slice(before).some(req=>decodeURIComponent(req.url).startsWith('/climate/')),'user-initiated appliance test');
 await page.locator('#learn-tested').check();

 // A record read from a concurrently edited library cannot be packaged.
 changeDuringExport=true;
 let downloads=0;
 page.on('download',()=>downloads++);
 await page.locator('#learn-export').click();
 await waitText(page,'#learn-export-status',/改變|變更|重試|重新/);
 assert.equal(changeDuringExport,false);
 assert.equal(downloads,0);
 await page.waitForFunction(()=>!document.getElementById('learn-tested').checked);
 await page.locator('#learn-tested').check();
 const pendingDownload=page.waitForEvent('download');
 await page.locator('#learn-export').click();
 const download=await pendingDownload;
 const targetPath=path.join(output,'synthetic-export.json');
 await download.saveAs(targetPath);
 const pack=JSON.parse(fs.readFileSync(targetPath,'utf8'));
 assert.equal(pack.schema,'bc7215a.learned-library/1');
 assert.equal(pack.appliance_tested,true);
 assert.equal(pack.remote_id,model);assert.equal(pack.name,'Synthetic browser test');
 assert.deepEqual(pack.capabilities.by_mode,[
  {mode:1,fans:[0,1],temperatures:[24,25]},
  {mode:3,fans:[0],temperatures:[25]}
 ]);
 assert.equal(pack.codes.length,6);
 assert.deepEqual(new Set(pack.codes.map(c=>slotOf({...c,power:c.power?'1':'0'}))),savedSlots);
 assert.equal(new Set(pack.codes.map(c=>c.segments[0].data)).size,6);
 assert(!JSON.stringify(pack).includes('test12345'));
 const header=path.join(output,'synthetic-factory.h');
 execFileSync(python,[compiler,targetPath,'--require-complete','--output',header],{encoding:'utf8'});
 assert.match(fs.readFileSync(header,'utf8'),/FACTORY_CODE_COUNT\s*=\s*6;/);
 assert.match(fs.readFileSync(header,'utf8'),/FACTORY_PROFILE_COUNT\s*=\s*1;/);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.locator('#learn-source-tools > summary').click();
 assert(await page.locator('#code-source option').filter({hasText:'<img src=x onerror=alert(1)> Factory'}).count());
 assert.equal(await page.locator('#code-source img').count(),0);
 await page.locator('#code-source').selectOption('268440116');
 await page.locator('#use-code-source').click();
 await waitUntil(()=>lc.source===268440116,'selecting a compiled factory profile');
 await page.locator('#learn-power').selectOption('1');
 await page.locator('#learn-mode').selectOption('1');
 await page.locator('#learn-fan').selectOption('1');
 await page.locator('#learn-temperature').fill('24');
 page.once('dialog',dialog=>dialog.dismiss());
 await page.locator('#learn-start').click();
 assert(!lc.learning,'declining a recapture must preserve the stored signal');
 assert.equal(learnedRecords.size,7);
 const otherSession=await page.context().browser().newContext();
 try {
  const fresh=await otherSession.newPage();
  await fresh.goto(origin+'/learn/');
  await fresh.waitForFunction(()=>document.getElementById('learn-remote-id').readOnly&&document.getElementById('learn-remote-id').value);
  assert.equal(await fresh.locator('#learn-remote-id').inputValue(),model);
  assert.equal(await fresh.locator('#learn-name').inputValue(),'');
  assert(await fresh.locator('#learn-guide-start').isDisabled());
  assert(await fresh.locator('#learn-export').isDisabled());
  // A prior request (including v2.0.2's misleading 500) may already have
  // registered the model. Recover from the reported ID without recapturing.
  const existingSamples=learnedRecords.size,revision=lc.revision;
  await waitText(fresh,'#learn-identity-status',/模塊已登記.*填寫品牌與型號/);
  await fresh.locator('#learn-name').fill('Synthetic browser test');
  await fresh.locator('#learn-identify-next').click();
  await waitText(fresh,'#learn-identity-status',/已確認/);
  assert.equal(learnedRecords.size,existingSamples);
  assert.equal(lc.revision,revision);
  assert.equal(lc.remote_id,model);
 } finally {await otherSession.close();}
 console.log('PASS learning browser: both direct paths, ordered wizard, adoption, persisted model and per-mode plan, cancellation, two-sample progress, power-off, appliance test, revision-safe export, mobile layout and actual factory build tool');
}
