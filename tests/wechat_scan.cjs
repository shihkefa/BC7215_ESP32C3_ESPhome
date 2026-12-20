const assert=require('node:assert/strict')
const b=require('../miniprogram/utils/bcac')
let page,found,nav,mtu,closed
global.Page=p=>page=p
global.wx={
 onBluetoothDeviceFound:f=>found=f,offBluetoothDeviceFound:f=>assert.equal(found,f),
 openBluetoothAdapter:o=>o.success(),startBluetoothDevicesDiscovery:o=>{assert.deepEqual(o.services,[b.serviceId]);o.success()},
 stopBluetoothDevicesDiscovery(){},createBLEConnection:o=>o.success(),closeBLEConnection:()=>closed=true,
 getBLEDeviceServices:o=>o.success({services:[{uuid:b.serviceId.toLowerCase()}]}),
 setBLEMTU:o=>{mtu=o.mtu;o.complete()},getDeviceInfo:()=>({platform:'android'}),
 navigateTo:o=>nav=o.url
}
require('../miniprogram/pages/scan')
page.setData=x=>Object.assign(page.data,x)
page.onLoad();page.onShow();page.scan()
const a={deviceId:'AA:BB:CC:DD:EE:FF',name:'BCAC-EEFF',RSSI:-75}
found({devices:[a,{...a,name:'MHC-1122',deviceId:'foreign'},{...a,RSSI:-55}]})
assert.equal(page.data.rows.length,1);assert.equal(page.data.rows[0].RSSI,-55)
page.open({currentTarget:{dataset:{i:0}}})
assert.equal(mtu,247);assert.equal(nav,'/pages/bcac-control/index?name=BCAC-EEFF&deviceId=AA%3ABB%3ACC%3ADD%3AEE%3AFF')
page.onHide();page.onUnload();assert(!closed)
console.log('PASS: scan filtering, deduplication, MTU and routing')
