const assert=require('node:assert/strict')
const ble=require('../miniprogram/utils/bcac')
assert(ble.matches('BCAC-0AFE')&&!ble.matches('MHC-0AFE')&&!ble.matches('BCAC-0afe'))
const id='id1',serviceId=ble.serviceId,uuid=i=>serviceId.replace('FFF0','FFF'+i)
const writes=[],states=[],errors=[],wifi=[]
let subscriptions=0,reads=0
let event,lost,closed=false
global.wx={
 onBLECharacteristicValueChange(fn){event=fn},offBLECharacteristicValueChange(fn){assert.equal(fn,event)},
 onBLEConnectionStateChange(fn){lost=fn},offBLEConnectionStateChange(fn){assert.equal(fn,lost)},
 getBLEDeviceCharacteristics(p){p.success({characteristics:[1,2].map(i=>({uuid:uuid(i)}))})},
 readBLECharacteristicValue(p){assert.equal(p.characteristicId,uuid(1));reads++},
 notifyBLECharacteristicValueChange(p){assert.equal(p.state,true);subscriptions++},
 writeBLECharacteristicValue(p){assert.equal(p.characteristicId,uuid(2));writes.push([...new Uint8Array(p.value)]);p.success()},
 closeBLEConnection(){closed=true}
}
const dev=ble.attach(id,(s,w)=>states.push([s,w]),e=>errors.push(e),value=>wifi.push(value))
const emit=(data,deviceId=id)=>event({deviceId,serviceId,characteristicId:uuid(1),value:Uint8Array.from(data).buffer})
const frame=[182,32,1,1,25,3,3,4,1,58,0,0,0,0]
emit(frame);assert.equal(states.length,0)
emit(Buffer.from('{"fw":"2.2.14","mac":"AA:BB:CC:DD:EE:FF","type":32,"model":"BC7215-C3","seq":0}'))
emit(frame,'wrong');emit([181,...frame.slice(1)]);emit(frame.slice(1));assert.equal(states.length,0)
emit(frame);assert.equal(states[0][0].room,'26.0')
assert.equal(states[0][0].wifi,null);assert.deepEqual(wifi,[null])
assert(dev.send([66,26]));assert(!dev.send([66,27]))
frame[11]=1;frame[12]=66;frame[4]=26;frame[7]=244;frame[8]=255;frame[9]=255
emit(frame);assert.equal(states[1][1],false);assert.equal(states[1][0].room,'-1.2');assert.equal(states[1][0].humidity,'—')
dev.close();dev.close();assert(closed);assert.deepEqual(writes,[[66,26],[8]]);assert(!errors.length)
console.log('PASS: route, metadata, notify, status, signed sensor, command, ack and disconnect')

// Run the page with the actual decoder. Read and Notify may arrive at different times.
let page
global.Page=p=>page=p
require('../miniprogram/pages/bcac-control/index')
page.setData=values=>Object.assign(page.data,values)
const open=()=>page.onLoad({deviceId:id,name:'BCAC-0AFE'})
const read=(wifi,seq=0)=>emit(Buffer.from(JSON.stringify({fw:'2.2.18',type:32,model:'BC7215-C3',seq,wifi})))
const notify=(flags,seq=0)=>emit([182,32,1,1,25,3,flags,4,1,58,0,seq,66,0])
open();read(1)
assert.equal(page.data.fw,'2.2.18');assert.equal(page.data.deviceName,'BCAC-0AFE')
assert.equal(page.data.wifiText,'已連接');assert(page.data.lock)
notify(0x13);assert(page.data.s.wifi&&page.data.s.known&&page.data.s.paired&&!page.data.lock)
page.action({currentTarget:{dataset:{id:'1'}}});assert(page.data.lock)
notify(0x03) // Wi-Fi only, stale op=66 and same seq must not acknowledge the new command.
assert.equal(page.data.wifiText,'未連接');assert.equal(page.data.s.wifi,false)
assert(page.data.lock);assert(!page.dev.send([66,27]))
read(1,1);assert.equal(page.data.wifiText,'已連接');assert(page.data.lock)
assert.equal(subscriptions,2)
notify(0x13,1);assert(!page.data.lock)
notify(0x03,1);assert.equal(page.data.wifiText,'未連接')
notify(0x13,1);assert.equal(page.data.wifiText,'已連接')
page.onHide();assert.equal(page.data.wifiText,'未回報')
open();read(0);assert.equal(page.data.wifiText,'未連接')
notify(0x13);assert.equal(page.data.wifiText,'已連接');page.onUnload()
open();assert.equal(page.data.fw,'')
emit(Buffer.from(JSON.stringify({fw:'2.2.14',type:32,model:'BC7215-C3',seq:0})))
notify(0x03);assert.equal(page.data.wifiText,'未回報');assert.equal(page.data.fw,'2.2.14')
const legacyReads=reads,legacyWrites=writes.length
page.refresh();assert.equal(reads,legacyReads+1);assert.equal(writes.length,legacyWrites)
page.onUnload()
console.log('PASS: Wi-Fi on first read, same-seq STA changes, pending command, refresh, reconnect and legacy fallback')

const mgRead=(prov=0)=>emit(Buffer.from(JSON.stringify({fw:'2.2.18',type:32,model:'BC7215-C3',seq:0,wifi:1,mg:1,prov})))
const info=(flags=0x20,source=0,wifiState=3,profile=5)=>
 [182,32,128,flags,1,3,4,1,source,4,wifiState,profile,10,9,1,2,3,1,2,4]
const status=(seq,op,result=0,flags=0x13,err=0)=>emit([182,32,1,1,25,3,flags,4,1,58,err,seq,op,result])
const command=(cmd,value,field)=>page.manage({currentTarget:{dataset:{cmd,value,field}}})
const choose=(field,value)=>page.edit({currentTarget:{dataset:{field}},detail:{value:value+''}})
const checkWrite=data=>assert.deepEqual(writes[writes.length-1],data)
async function testManagement(){
 const before=writes.length
 open();mgRead()
 emit(info());assert.equal(page.data.m,null)
 assert.equal(writes.length,before)
 status(0,0,0,0x10,3);checkWrite([0x45]);assert(page.data.lock&&page.data.disabled)
 status(0,0,0,0x10,3);assert.equal(writes.length,before+1)
 emit(info(), 'wrong');assert.equal(page.data.m,null)
 emit(info());assert.equal(page.data.m,null) // Snapshot can precede acknowledgement.
 status(1,0x45,0,0x10,3);assert(!page.data.disabled&&page.data.lock)
 const m=page.data.m
 assert.equal(m.count,260);assert.equal(m.bits,265);assert.equal(m.irSeq,513)
 assert.equal(m.wifiPower,2);assert.equal(m.blePower,1);assert.equal(m.brightness,10)
 assert.equal(page.data.matterBlocked,false)
 assert.equal(ble.decodeManagement(info().slice(1)),null)
 assert.equal(ble.decodeManagement(info(0,0,3,9)),null)
 assert.equal(ble.decodeManagement(info(0,2)),null)
 assert.equal(ble.decodeManagement([181,...info().slice(1)]),null)
 assert.equal(ble.decode(info()),null)
 page.join({detail:{value:{ssid:'fixture',password:'not-a-user-secret'}}})
 assert(!page.data.joining);assert.equal(writes.length,before+1)
 command('next');assert.equal(writes.length,before+1)
 command('pair');checkWrite([0x46]);assert(page.data.disabled)
 command('mijia');checkWrite([0x46])
 emit(info(0x21));assert(page.data.disabled)
 status(2,0x46,0,0x18,4);assert(page.data.blocked&&!page.data.disabled)
 command('cancel');checkWrite([0x48]);status(3,0x48);emit(info())
 command('next');checkWrite([0x47]);status(4,0x47)
 const count=writes.length
 choose('mode',2);choose('fan',1);choose('temp',6)
 assert.deepEqual(page.data.draft,{mode:2,fan:1,temp:22,power:1})
 assert.equal(page.data.s.temp,25);assert.equal(page.data.s.mode,1)
 assert.equal(writes.length,count)
 command('learn');checkWrite([0x49,1,2,22,1]);status(5,0x49,0,0x1b,4);emit(info(0x26))
 assert(page.data.m.learning&&page.data.m.sample);assert(page.data.blocked)
 choose('temp',2);assert.equal(page.data.draft.temp,22)
 command('stop');checkWrite([0x4a]);status(6,0x4a);emit(info())
 command('source',1);checkWrite([0x4b,1]);status(7,0x4b);emit(info(0x20,1))
 command('source',0);checkWrite([0x4b,0]);status(8,0x4b)
 status(8,0x4b,0,0x13,5);emit(info(0x28))
 command('pair');checkWrite([0x4b,0])
 command('recover');checkWrite([0x4b,0])
 command('retry');checkWrite([0x4d]);status(9,0x4d);emit(info())
 command('retry');checkWrite([0x4d])
 command('recover');checkWrite([0x4c]);status(10,0x4c);emit(info())
 command('radio',0,'wifiPower');checkWrite([0x52,0,1]);status(11,0x52)
 const radioWrites=writes.length
 assert(page.data.radioPending)
 command('radio',2,'blePower');command('radio',1,'wifiPower')
 status(11,0x52);emit(info(),'wrong');emit(info().slice(1))
 assert.equal(writes.length,radioWrites);assert(page.data.radioPending)
 emit(info(0x20,0,3,3));assert(!page.data.radioPending)
 command('radio',2,'blePower');checkWrite([0x52,0,2]);status(12,0x52)
 // Simulate a lost management snapshot. A refresh may request another,
 // but its short ACK alone does not authorize a stale cross-radio write.
 const mgReads=reads
 page.refresh();checkWrite([0x45]);assert.equal(reads,mgReads)
 page.refresh();assert.equal(writes.length,radioWrites+2)
 status(13,0x45);assert(page.data.radioPending)
 command('radio',1,'wifiPower');checkWrite([0x45])
 emit(info(0x20,0,3,6));assert(!page.data.radioPending)
 command('radio',1,'wifiPower');checkWrite([0x52,1,2]);status(14,0x52,7)
 assert(!page.data.radioPending);assert.equal(page.data.m.wifiPower,0)
 command('light',0);checkWrite([0x53,0]);status(15,0x53)
 command('light',14);checkWrite([0x53,0])
 emit(info(0x30));let confirm=false
 wx.showModal=p=>p.success({confirm})
 command('mijia');checkWrite([0x53,0]);confirm=true
 command('mijia');checkWrite([0x50,0xa5]);status(16,0x50)
 emit(info(0x20,0,1));command('matter');checkWrite([0x50,0xa5])
 emit(info(0xe0));command('matter');checkWrite([0x50,0xa5])
 emit(info(0xa0));command('matter');checkWrite([0x51]);status(17,0x51)
 assert(!page.dev.send([0x54,1,1,0]))
 page.onUnload()
 open();mgRead(1);status(14,0);status(15,0x45);emit(info())
 const rejected=page.dev.sendAsync([0x54,1,1,0]);checkWrite([0x54,1,1,0])
 status(16,0x54,8);await assert.rejects(rejected,e=>e.rc===8)
 const pending=page.dev.sendAsync([0x54,2,1,0])
 await assert.rejects(page.dev.sendAsync([0x55,2,0,65]))
 emit(info());assert(!page.dev.send([0x51]))
 status(17,0x54);assert.equal((await pending).seq,17)
 const lostRequest=page.dev.sendAsync([0x56,2])
 lost({deviceId:id,connected:false})
 await assert.rejects(lostRequest)
 assert.equal(page.data.s,null);assert.equal(page.data.m,null);assert(page.data.disabled)
 open();mgRead(1);status(255,0);checkWrite([0x45]);status(0,0x45);emit(info())
 assert(page.data.prov&&!page.data.disabled)
 // The real provision helper sends lengths first. It must wait for the
 // encrypted-start ACK and keep credentials out of the render data.
 const tick=()=>new Promise(resolve=>setImmediate(resolve))
 const provision=()=>page.join({detail:{value:{ssid:'範例網路',password:'fixture1'}}})
 provision();await tick()
 assert(page.data.joining&&page.data.disabled)
 assert(!JSON.stringify(page.data).includes('fixture1'))
 const tid=writes.at(-1)[1]
 checkWrite([0x54,tid,12,8])
 status(1,0x54,9);await tick()
 checkWrite([0x54,tid,12,8])
 assert(!page.data.joining&&page.data.joinMessage.includes('藍牙配對')&&page.data.joinMessage.includes('路由器'))
 provision();await tick()
 const newTid=writes.at(-1)[1]
 checkWrite([0x54,newTid,12,8]);status(2,0x54);await tick()
 assert.equal(writes.at(-1).length,20)
 assert.deepEqual(writes.at(-1).slice(0,3),[0x55,newTid,0]);status(3,0x55);await tick()
 assert.equal(writes.at(-1).length,6)
 assert.deepEqual(writes.at(-1).slice(0,3),[0x55,newTid,17]);status(4,0x55);await tick()
 checkWrite([0x56,newTid]);status(5,0x56);await tick()
 assert(!page.data.joining&&page.data.joinMessage.includes('已送出')&&page.data.joinMessage.includes('連回原本的 Wi-Fi'))
 assert(!JSON.stringify(page.data).includes('fixture1'));page.onUnload()
 open();read(1);notify(0x13);emit(info());assert.equal(page.data.m,null)
 assert(!page.data.prov&&!page.data.mg&&!page.data.lock)
 assert(!page.dev.send([0x45]));page.onUnload()
 console.log('PASS: management opt-in, 20-byte state, IR, independent draft, 12G confirmation, Matter, TX levels, LED, ACK errors and stale-session guards')
}
testManagement().catch(err=>{console.error(err);process.exitCode=1})
