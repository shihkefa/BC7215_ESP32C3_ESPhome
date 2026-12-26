// Independent test entry only. Do not replace the partner's discovery page.
const b=require('../utils/bcac')
Page({
 data:{rows:[],hint:'只顯示 BCAC 測試裝置',busy:false,searching:false},
 onLoad(){
  this.found=r=>{
   if(!this.data.searching)return
   const rows=this.data.rows.slice()
   for(const d of r.devices||[]){
    const name=d.localName||d.name
    if(!b.matches(name)||!d.deviceId)continue
    const item={name,deviceId:d.deviceId,RSSI:d.RSSI}
    const i=rows.findIndex(x=>x.deviceId===d.deviceId)
    if(i<0)rows.push(item);else rows[i]=item
   }
   this.setData({rows})
  }
  wx.onBluetoothDeviceFound(this.found)
 },
 onShow(){this.visible=true;this.setData({busy:false,hint:'搜尋後選擇自己的主機'})},
 stop(){
  clearTimeout(this.timer)
  if(this.data.searching)wx.stopBluetoothDevicesDiscovery({})
  this.setData({searching:false})
 },
 onHide(){this.visible=false;this.stop()},
 onUnload(){this.stop();wx.offBluetoothDeviceFound(this.found)},
 scan(){
  this.setData({searching:true,rows:[],hint:'搜尋附近的主機…'})
  const fail=()=>{this.stop();this.setData({hint:'請檢查藍牙開關、微信權限與手機定位權限'})}
  wx.openBluetoothAdapter({fail,success:()=>{
   if(!this.visible||!this.data.searching)return
   wx.startBluetoothDevicesDiscovery({services:[b.serviceId],allowDuplicatesKey:false,fail,success:()=>{
    if(!this.visible||!this.data.searching){wx.stopBluetoothDevicesDiscovery({});return}
    this.timer=setTimeout(()=>{this.stop();this.setData({hint:this.data.rows.length?'點選主機以連線':'找不到主機，請確認已開放、沒有其他手機連線'})},10000)
   }})
  }})
 },
 open(e){
  if(this.data.busy)return
  const row=this.data.rows[+e.currentTarget.dataset.i]
  if(!row)return
  const {deviceId,name}=row
  this.stop();this.setData({busy:true,hint:'連線中…'})
  const fail=()=>{wx.closeBLEConnection({deviceId});this.setData({busy:false,hint:'連線失敗，請確認藍牙開放時間並重新搜尋'})}
  const enter=()=>{
   if(!this.visible)return fail()
   wx.navigateTo({url:'/pages/bcac-control/index?name='+name+'&deviceId='+encodeURIComponent(deviceId),fail})
  }
  wx.createBLEConnection({deviceId,timeout:9000,fail,success:()=>{
   wx.getBLEDeviceServices({deviceId,fail,success:r=>{
    if(!r.services.some(s=>s.uuid.toUpperCase()===b.serviceId))return fail()
    const platform=wx.getDeviceInfo?wx.getDeviceInfo().platform:wx.getSystemInfoSync().platform
    if(platform==='android'&&wx.setBLEMTU)wx.setBLEMTU({deviceId,mtu:247,complete:enter})
    else enter()
   }})
  }})
 }
})
