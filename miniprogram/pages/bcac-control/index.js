const ble=require('../../utils/bcac')
const errors=['','封包格式錯誤','超出範圍','請先配對遙控器','主機忙碌','紅外通訊異常']
Page({
 data:{modes:['自動','冷房','暖房','除濕','送風'],fans:['自動','低','中','高'],hint:'讀取狀態中',lock:true},
 onLoad(q){
  if(!q.deviceId||!ble.matches(q.name)){this.setData({hint:'裝置識別不符'});return}
  this.dev=ble.attach(decodeURIComponent(q.deviceId),(s,waiting)=>{
   this.setData({s,lock:!!(waiting||s.busy||s.error||!s.paired),hint:errors[s.error]||errors[s.result]||(waiting||s.busy?'處理中':s.known?'顯示最後設定，請確認冷氣反應':'尚未同步，請先操作原廠遙控器')})
  },hint=>this.setData({hint,lock:true}))
 },
 action(e){
  const {s,lock}=this.data;if(!s||lock)return
  const id=e.currentTarget.dataset.id
  const p=id==='power'?[64,s.known&&s.power?0:1]:id==='mode'?[65,+e.detail.value]:id==='fan'?[67,+e.detail.value]:[66,s.temp+Number(id)]
  if(p[0]===66&&(p[1]<16||p[1]>30))return
  if(this.dev.send(p))this.setData({lock:true,hint:'等待回覆'})
 },
 onHide(){if(this.dev){this.dev.close();this.setData({lock:true,hint:'已中斷，請返回重新連線'})}},
 onUnload(){if(this.dev)this.dev.close()}
})
