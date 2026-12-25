const assert=require('node:assert/strict')
const ble=require('../miniprogram/utils/bcac')
assert(ble.matches('BCAC-0AFE')&&!ble.matches('MHC-0AFE')&&!ble.matches('BCAC-0afe'))
const id='id1',serviceId=ble.serviceId,uuid=i=>serviceId.replace('FFF0','FFF'+i)
const writes=[],states=[],errors=[]
let event,lost,closed=false
global.wx={
 onBLECharacteristicValueChange(fn){event=fn},offBLECharacteristicValueChange(fn){assert.equal(fn,event)},
 onBLEConnectionStateChange(fn){lost=fn},offBLEConnectionStateChange(fn){assert.equal(fn,lost)},
 getBLEDeviceCharacteristics(p){p.success({characteristics:[1,2].map(i=>({uuid:uuid(i)}))})},
 readBLECharacteristicValue(p){assert.equal(p.characteristicId,uuid(1))},
 notifyBLECharacteristicValueChange(p){assert.equal(p.state,true)},
 writeBLECharacteristicValue(p){assert.equal(p.characteristicId,uuid(2));writes.push([...new Uint8Array(p.value)]);p.success()},
 closeBLEConnection(){closed=true}
}
const dev=ble.attach(id,(s,w)=>states.push([s,w]),e=>errors.push(e))
const emit=(data,deviceId=id)=>event({deviceId,serviceId,characteristicId:uuid(1),value:Uint8Array.from(data).buffer})
const frame=[182,32,1,1,25,3,3,4,1,58,0,0,0,0]
emit(frame);assert.equal(states.length,0)
emit(Buffer.from('{"fw":"2.2.7","mac":"AA:BB:CC:DD:EE:FF","type":32,"model":"BC7215-C3","seq":0}'))
emit(frame,'wrong');emit([181,...frame.slice(1)]);emit(frame.slice(1));assert.equal(states.length,0)
emit(frame);assert.equal(states[0][0].room,'26.0')
assert(dev.send([66,26]));assert(!dev.send([66,27]))
frame[11]=1;frame[12]=66;frame[4]=26;frame[7]=244;frame[8]=255;frame[9]=255
emit(frame);assert.equal(states[1][1],false);assert.equal(states[1][0].room,'-1.2');assert.equal(states[1][0].humidity,'—')
dev.close();dev.close();assert(closed);assert.deepEqual(writes,[[66,26],[8]]);assert(!errors.length)
console.log('PASS: route, metadata, notify, status, signed sensor, command, ack and disconnect')
