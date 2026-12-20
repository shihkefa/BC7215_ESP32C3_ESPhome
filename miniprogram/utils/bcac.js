// Called after connection, getBLEDeviceServices and optional MTU negotiation.
const u=x=>'0000FFF'+x+'-0000-1000-8000-00805F9B34FB'
const matches=name=>/^BCAC-[0-9A-F]{4}$/.test(name||'')
function decode(buf){
 const b=new Uint8Array(buf)
 if(b.length!==14||b[0]!==182||b[1]!==32||b[2]>1||b[3]>4||b[4]<16||b[4]>30||b[5]>3)return null
 const t=new DataView(b.buffer,b.byteOffset,b.byteLength).getInt16(7,true)
 return {power:!!b[2],mode:b[3],temp:b[4],fan:b[5],paired:!!(b[6]&1),known:!!(b[6]&2),busy:!!(b[6]&4),
 learning:!!(b[6]&8),room:t===-32768?'—':(t/10).toFixed(1),humidity:b[9]===255?'—':b[9],
 error:b[10],seq:b[11],op:b[12],result:b[13]}
}
function attach(deviceId,onState,onError){
 let dead=false,ready=false,timer,wait=null,last=-1
 const base={deviceId,serviceId:u(0)},state={...base,characteristicId:u(1)}
 function error(msg){if(!dead){ready=false;clearTimeout(timer);onError(msg)}}
 function write(data,fail,success){
  wx.writeBLECharacteristicValue({...base,characteristicId:u(2),value:new Uint8Array(data).buffer,writeType:'write',success,fail})
 }
 function change(e){
  if(dead||e.deviceId!==deviceId||e.serviceId.toUpperCase()!==u(0)||e.characteristicId.toUpperCase()!==u(1))return
  const b=new Uint8Array(e.value)
  if(!ready&&b[0]===123){
   try{
    const meta=JSON.parse(String.fromCharCode(...b))
    if(meta.type!==32||meta.model!=='BC7215-C3')throw Error()
    last=meta.seq;ready=true
    wx.notifyBLECharacteristicValueChange({...state,state:true,fail:()=>error('訂閱失敗，請重新連線')})
   }catch(_){error('裝置識別或資料長度不符')}
   return
  }
  const s=decode(e.value)
  if(!s||!ready)return
  if(wait!==null&&s.seq!==last&&s.op===wait)wait=null
  if(wait===null)clearTimeout(timer)
  last=s.seq;onState(s,wait!==null)
 }
 function lost(e){if(e.deviceId===deviceId&&!e.connected)error('連線已中斷，請返回重新連線')}
 wx.onBLEConnectionStateChange(lost)
 wx.onBLECharacteristicValueChange(change)
 timer=setTimeout(()=>error('讀取逾時，請返回重新連線'),8000)
 wx.getBLEDeviceCharacteristics({...base,success:r=>{
  if(dead)return
  if(![u(1),u(2)].every(id=>r.characteristics.some(c=>c.uuid.toUpperCase()===id)))return error('缺少特徵值')
  wx.readBLECharacteristicValue({...state,fail:()=>error('讀取失敗')})
 },fail:()=>error('找不到服務')})
 return {
  send(data){
   if(dead||!ready||wait!==null)return false
   wait=data[0]
   const failure=()=>error('指令未確認，請檢查冷氣後重新連線')
   timer=setTimeout(failure,3000);write(data,failure,()=>{});return true
  },
  close(){
   if(dead)return
   dead=true;clearTimeout(timer);wx.offBLECharacteristicValueChange(change);wx.offBLEConnectionStateChange(lost)
   let closed=false
   function finish(){if(!closed){closed=true;wx.closeBLEConnection({deviceId})}}
   setTimeout(finish,450)
   if(ready)write([8],finish,finish);else finish()
  }
 }
}
module.exports={matches,serviceId:u(0),decode,attach}
