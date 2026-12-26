// Run via run_wechat_mock.py <zig> <node>. Replay native GATT data without a radio.
const assert=require('node:assert/strict'),fs=require('node:fs')
const samples=JSON.parse(fs.readFileSync(0,'utf8'))
const ble=require('../miniprogram/utils/bcac')
const serviceId=ble.serviceId,id='test',uuid=i=>serviceId.replace('FFF0','FFF'+i)
let event,page
const writes=[]
global.Page=p=>page=p
global.wx={
 onBLECharacteristicValueChange(fn){event=fn},offBLECharacteristicValueChange(){},
 onBLEConnectionStateChange(){},offBLEConnectionStateChange(){},
 getBLEDeviceCharacteristics(p){p.success({characteristics:[1,2].map(i=>({uuid:uuid(i)}))})},
 readBLECharacteristicValue(){},notifyBLECharacteristicValueChange(){},
 writeBLECharacteristicValue(p){writes.push([...new Uint8Array(p.value)]);p.success()},
 closeBLEConnection(){}
}
require('../miniprogram/pages/bcac-control/index')
page.setData=values=>Object.assign(page.data,values)
const open=()=>page.onLoad({deviceId:id,name:'BCAC-ABAB'})
const send=data=>event({deviceId:id,serviceId,characteristicId:uuid(1),value:Uint8Array.from(data).buffer})
const read=meta=>send(Buffer.from(JSON.stringify(meta)))
const expected=['未連接','未連接','已連接','已連接','未連接','已連接','未連接']
assert.equal(samples.length,expected.length)
open()
read(samples[0][0])
const mg=samples[0][0].mg===1
assert.deepEqual(writes,[])
assert.equal(page.data.wifiText,expected[0])
samples.forEach(([meta,hex],i)=>{
 assert.equal(meta.fw,'2.2.16')
 assert.equal(meta.wifi,Number(expected[i]==='已連接'))
 assert.equal(meta.seq,0)
 const frame=Buffer.from(hex,'hex')
 assert.equal(frame[6],meta.flags)
 send(frame)
 assert.equal(page.data.wifiText,expected[i])
 assert.equal(page.data.s.temp,meta.temp)
 assert.equal(page.data.s.room,(meta.t10/10).toFixed(1))
 assert.equal(page.data.s.humidity,meta.rh)
 assert.equal(page.data.s.paired,true)
 assert.equal(page.data.s.known,true)
 assert.equal(page.data.lock,mg) // Opt-in is waiting. No Wi-Fi change can acknowledge it.
})
assert.deepEqual(writes,mg?[[0x45]]:[])
if(mg){
 // The native samples above all carry the pre-opt-in seq. Complete a
 // simulated acknowledgement only after checking them byte for byte.
 const ack=Buffer.from(samples[samples.length-1][1],'hex')
 ack[11]=1;ack[12]=0x45;ack[13]=0
 send(ack)
 assert.equal(page.data.lock,false)
}
page.onUnload()
assert.deepEqual(writes,mg?[[0x45],[8]]:[[8]])
open();read(samples[2][0])
assert.equal(page.data.fw,'2.2.16')
assert.equal(page.data.wifiText,'已連接')
assert.equal(page.data.m,null)
page.onUnload()
console.log('PASS firmware-to-mini-program replay: native read and seven snapshots in Wi-Fi transitions, initial STA on reconnect, actual firmware version, temperature and AC flags')
