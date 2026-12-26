// Only use this client after matching the device name and discovering FFF0.
const u=x=>'0000FFF'+x+'-0000-1000-8000-00805F9B34FB'
const matches=name=>/^BCAC-[0-9A-F]{4}$/.test(name||'')
const errors=['','封包格式錯誤','數值超出範圍','請先配對遙控器','主機忙碌，請稍後再試','紅外線通訊異常','目前無法執行這項操作','儲存設定失敗','請等待系統藍牙配對','無法建立加密藍牙連線']
const errorText=rc=>errors[rc]||'主機未受理指令'

function decode(buf,wifiSupported=false){
 const b=new Uint8Array(buf)
 if(b.length!==14||b[0]!==182||b[1]!==32||b[2]>1||b[3]>4||b[4]<16||b[4]>30||b[5]>3)return null
 const t=new DataView(b.buffer,b.byteOffset,b.byteLength).getInt16(7,true)
 return {power:!!b[2],mode:b[3],temp:b[4],fan:b[5],paired:!!(b[6]&1),known:!!(b[6]&2),busy:!!(b[6]&4),
 learning:!!(b[6]&8),wifi:wifiSupported?!!(b[6]&0x10):null,room:t===-32768?'—':(t/10).toFixed(1),humidity:b[9]===255?'—':b[9],
 error:b[10],seq:b[11],op:b[12],result:b[13]}
}
function decodeManagement(buf){
 const b=new Uint8Array(buf)
 if(b.length!==20||b[0]!==182||b[1]!==32||b[2]!==128||b[10]>4||b[11]>8||
    ![0,1,255].includes(b[8])||![0,10,25,50,100].includes(b[12]))return null
 const f=b[3],word=i=>b[i]+256*b[i+1]
 return {pairing:!!(f&1),learning:!!(f&2),sample:!!(f&4),fault:!!(f&8),configured:!!(f&16),
  matterReady:!!(f&32),matterOpen:!!(f&64),matterPaired:!!(f&128),
  match:b[4],total:b[5],count:word(6),source:b[8],mijia:b[9],wifiState:b[10],
  wifiPower:b[11]%3,blePower:Math.floor(b[11]/3),brightness:b[12],
  bits:word(13),segments:b[15],status:b[16],irSeq:word(17),irResult:b[19]}
}
function fromRead(meta,wifiSupported){
 const {p,mode,temp,fan,flags,t10,rh,err,seq,op,rc}=meta
 const values=[p,mode,temp,fan,flags,rh,err,seq,op,rc]
 if(!values.every(v=>Number.isInteger(v)&&v>=0&&v<=255)||!Number.isInteger(t10)||t10<-32768||t10>32767)return null
 return decode([182,32,p,mode,temp,fan,flags,t10&255,t10>>8,rh,err,seq,op,rc],wifiSupported)
}

function attach(deviceId,onState,onError,onWifi,onManagement){
 let dead=false,failed=false,ready=false,first=true,timer,wait=null,last=-1
 let wifiSupported=false,lastWifi,caps={},opted=false,buffered=null
 const base={deviceId,serviceId:u(0)},state={...base,characteristicId:u(1)}
 function reportWifi(value,force=false){
  if(!force&&value===lastWifi)return
  lastWifi=value
  if(onWifi)onWifi(value,caps.fw,caps)
 }
 function abandon(reason){
  clearTimeout(timer)
  const pending=wait
  wait=null
  if(pending&&pending.reject)pending.reject(new Error(reason))
 }
 function error(msg){
  if(dead||failed)return
  failed=true
  abandon(msg);onError(msg)
 }
 function write(data,fail,success){
  wx.writeBLECharacteristicValue({...base,characteristicId:u(2),value:new Uint8Array(data).buffer,writeType:'write',success,fail})
 }
 function send(data,resolve,reject){
  if(dead||failed||!ready||first||wait||!data||!data.length||data.length>20)return false
  if(data[0]>=0x45&&(!caps.management||(!opted&&data[0]!==0x45)))return false
  if(data[0]>=0x54&&data[0]<=0x57&&!caps.provision)return false
  const request={op:data[0],seq:last,resolve,reject}
  wait=request
  const failure=()=>{if(wait===request)error('指令未確認，請核對主機狀態後重新連線')}
  clearTimeout(timer);timer=setTimeout(failure,3000)
  try{write(data,failure,()=>{})}catch(_){failure()}
  return true
 }
 function read(){
  if(dead||failed||wait)return false
  wx.readBLECharacteristicValue({...state,fail:()=>error('讀取失敗，請重新連線')})
  return true
 }
 function change(e){
  if(dead||failed||e.deviceId!==deviceId||e.serviceId.toUpperCase()!==u(0)||e.characteristicId.toUpperCase()!==u(1))return
  const b=new Uint8Array(e.value)
  if(b[0]===123){
   try{
    const meta=JSON.parse(String.fromCharCode(...b))
    if(meta.type!==32||meta.model!=='BC7215-C3')throw Error()
    if(!ready){
     caps={fw:typeof meta.fw==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9]+)?$/.test(meta.fw)?meta.fw:'',
      mac:typeof meta.mac==='string'&&/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(meta.mac)?meta.mac:'',
      management:meta.mg===1,provision:meta.mg===1&&meta.prov===1}
     wifiSupported=meta.wifi===0||meta.wifi===1
    }
    reportWifi(wifiSupported&&(meta.wifi===0||meta.wifi===1)?meta.wifi===1:null,true)
    if(ready){
     // Manual reads never acknowledge commands or subscribe a second time.
     const s=fromRead(meta,wifiSupported)
     if(s&&!wait&&!first)onState(s,false)
     return
    }
    ready=true
    wx.notifyBLECharacteristicValueChange({...state,state:true,fail:()=>error('訂閱失敗，請重新連線')})
   }catch(_){error('裝置識別或資料長度不符')}
   return
  }
  if(!ready)return
  if(b.length===20){
   if(!caps.management||!onManagement)return
   const m=decodeManagement(b)
   if(m&&opted)onManagement(m)
   else if(m&&wait&&wait.op===0x45)buffered=m
   return
  }
  const s=decode(b,wifiSupported)
  if(!s)return
  reportWifi(s.wifi)
  const ack=wait&&s.seq!==wait.seq&&s.op===wait.op?wait:null
  if(ack){
   wait=null
   if(ack.op===0x45)opted=!s.result
   if(s.result){if(ack.reject)ack.reject(Object.assign(new Error(errorText(s.result)),{rc:s.result}))}
   else if(ack.resolve)ack.resolve(s)
  }
  last=s.seq
  if(!wait)clearTimeout(timer)
  if(first){
   first=false
   if(caps.management&&onManagement)send([0x45])
  }
  if(dead||failed)return
  onState(s,!!wait,!!ack)
  if(ack&&ack.op===0x45){
   if(opted&&buffered)onManagement(buffered)
   buffered=null
  }
 }
 function lost(e){if(e.deviceId===deviceId&&!e.connected)error('連線已中斷，請返回重新連線')}
 wx.onBLEConnectionStateChange(lost)
 wx.onBLECharacteristicValueChange(change)
 timer=setTimeout(()=>error('讀取逾時，請返回重新連線'),8000)
 wx.getBLEDeviceCharacteristics({...base,success:r=>{
  if(dead||failed)return
  if(![u(1),u(2)].every(id=>r.characteristics.some(c=>c.uuid.toUpperCase()===id)))return error('缺少特徵值')
  read()
 },fail:()=>error('找不到服務')})
 return {
  send:data=>send(data),
  sendAsync:data=>new Promise((resolve,reject)=>{
   if(!send(data,resolve,reject))reject(new Error('主機忙碌或未支援這項操作'))
  }),
  // Management opt-in is repeatable and requests a new 14 and 20 byte pair.
  refresh:()=>caps.management&&onManagement?send([0x45]):read(),
  close(){
   if(dead)return
   dead=true;abandon('連線已結束');wx.offBLECharacteristicValueChange(change);wx.offBLEConnectionStateChange(lost)
   let closed=false
   function finish(){if(!closed){closed=true;wx.closeBLEConnection({deviceId})}}
   setTimeout(finish,450)
   if(ready&&!failed)write([8],finish,finish);else finish()
  }
 }
}
module.exports={matches,serviceId:u(0),decode,decodeManagement,attach,errorText}
