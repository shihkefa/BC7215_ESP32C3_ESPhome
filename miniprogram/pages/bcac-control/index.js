const ble=require('../../utils/bcac')
const modes=['自動','冷房','暖房','除濕','送風'],fans=['自動','低風','中風','高風']
const powerLevels=['低','中','高'],lights=[0,10,25,50,100]
const mjStates=['未回報','配網逾時','待配網','配網中','已配網','網路異常','正在重新連線','更新中']
const wiStates=['已關閉','尚未連接','正在連線','已連接','連線失敗，請確認網路名稱和密碼']
const irResults=['尚未收到訊號','解碼成功','已匹配','收到學碼樣本','收到部分訊號','未匹配','訊號不完整','解碼錯誤']
const actions={pair:0x46,next:0x47,cancel:0x48,learn:0x49,stop:0x4a,source:0x4b,
 recover:0x4c,retry:0x4d,mijia:0x50,matter:0x51,radio:0x52,light:0x53}
function ui(data){
 const {s,m,waiting,joining,linked}=data
 const busy=!linked||!s||waiting||joining||s.busy
 const working=busy||!m
 const taking=!!((s&&s.learning)||(m&&(m.pairing||m.learning)))
 const fault=!!((s&&s.error===5)||(m&&m.fault))
 const blocked=working||taking||fault||s.error===4
 return {
  lock:!!(busy||taking||fault||s.error||!s.paired),
  disabled:!!working,blocked:!!blocked,
  recoverBlocked:!!(working||taking||fault||!s.paired||s.error===4),
  retryBlocked:!!(working||taking||!fault),
  nextBlocked:!!(blocked||!s.paired||!m.match||m.source!==0||(m.total&&m.match>=m.total)),
  matterBlocked:!!(working||!s.wifi||m.wifiState!==3||!m.matterReady||m.matterOpen)
 }
}
function hint(data){
 const {s,m,waiting,joining}=data
 if(joining)return '正在傳送配網設定，請保持藍牙連線'
 if(waiting)return '等待主機回覆…'
 if(m&&m.learning)return m.sample?'已收到第一筆，請再送出相同的設定':'請對準接收頭，短按一次原廠遙控器'
 if(m&&m.pairing)return '請設冷房 25°C，對準接收頭短按風速鍵'
 if(!s)return '正在讀取主機狀態…'
 if(s.error)return ble.errorText(s.error)
 if(!s.paired)return '請先到「配對與設定」配對遙控器'
 if(s.busy)return '正在處理指令…'
 return s.known?'已同步最近設定，請以冷氣實際反應為準':'請用原廠遙控器同步冷氣狀態'
}
function initial(){
 return {deviceName:'',fw:'',mac:'',wifiText:'讀取中',tab:0,linked:false,waiting:false,joining:false,
  s:null,m:null,mg:false,prov:false,lock:true,disabled:true,blocked:true,retryBlocked:true,recoverBlocked:true,
  nextBlocked:true,matterBlocked:true,radioPending:false,hint:'正在讀取主機狀態…',message:'',joinMessage:'',draft:null,formVisible:true}
}
Page({
 data:{...initial(),modes,fans,powerLevels,lights,temperatures:Array.from({length:15},(_,i)=>i+16),powerOptions:['關機','開機']},
 update(values){
  const data={...this.data,...values}
  this.setData({...values,...ui(data),hint:hint(data)})
 },
 onLoad(q){
  this.active=true
  this.setData(initial())
  if(!q.deviceId||!ble.matches(q.name)){this.setData({hint:'裝置識別不符'});return}
  let id
  try{id=decodeURIComponent(q.deviceId)}catch(_){this.setData({hint:'裝置識別不符'});return}
  this.setData({deviceName:q.name})
  this.dev=ble.attach(id,(s,waiting,ack)=>{
   const changes={s,linked:true,waiting}
   if(!this.data.draft)changes.draft={power:1,mode:s.mode,temp:s.temp,fan:s.fan}
   if(ack)changes.message=s.result?ble.errorText(s.result):''
   // 0x52 writes both levels. Its short ACK carries neither new value.
   if(ack&&s.op===actions.radio&&!s.result)changes.radioPending=true
   this.update(changes)
  },reason=>this.end(reason),(wifi,fw,meta)=>{
   this.setData({fw,mac:meta.mac,mg:meta.management,prov:meta.provision,
    wifiText:wifi===null?'未回報':wifi?'已連接':'未連接'})
  },m=>{
   const match=m.match?String(m.match)+(m.total?' / '+m.total:''):'—'
   this.update({m,match,radioPending:false,mjText:mjStates[m.mijia]||'未回報',wiText:wiStates[m.wifiState],
    irText:irResults[m.irResult]||'未知結果',
    matterText:m.matterOpen?'配對視窗已開啟':m.matterPaired?'已加入家庭':m.matterReady?'尚未配對':'等待網路或服務就緒'})
  })
 },
 end(reason){
  if(!this.active)return
  this.active=false
  if(this.dev)this.dev.close()
  this.setData({...initial(),wifiText:'未回報',hint:reason})
 },
 disconnect(){this.end('已中斷藍牙連線');wx.navigateBack({delta:1})},
 onHide(){this.end('已中斷，請返回重新連線')},
 onUnload(){this.end('連線已結束')},
 refresh(){
  if(this.data.waiting||this.data.joining||!this.data.linked)return
  this.setData({message:''})
  if(this.dev.refresh()&&this.data.mg&&this.active)this.update({waiting:true})
 },
 tab(e){this.setData({tab:Number(e.currentTarget.dataset.tab)})},
 dispatch(payload){
  if(this.dev&&this.dev.send(payload)&&this.active)this.update({waiting:true,message:''})
 },
 action(e){
  const {s,lock}=this.data
  if(!s||lock)return
  const {id,value}=e.currentTarget.dataset
  const n=Number(value)
  if(id==='power'&&(n===0||n===1))this.dispatch([64,n])
  else if(id==='mode'&&modes[n])this.dispatch([65,n])
  else if(id==='fan'&&fans[n])this.dispatch([67,n])
  else{
   const t=id==='slider'?Number(e.detail.value):s.temp+Number(id)
   if(Number.isInteger(t)&&t>=16&&t<=30&&t!==s.temp)this.dispatch([66,t])
  }
 },
 edit(e){
  const {draft,blocked}=this.data
  if(!draft||blocked)return
  const field=e.currentTarget.dataset.field,n=Number(e.detail.value)
  const ranges={mode:5,temp:15,fan:4,power:2}
  if(!Number.isInteger(n)||n<0||n>=ranges[field]||!Object.prototype.hasOwnProperty.call(ranges,field))return
  this.setData({draft:{...draft,[field]:field==='temp'?n+16:n}})
 },
 manage(e){
  const {m,draft,disabled,blocked,retryBlocked,recoverBlocked,nextBlocked,matterBlocked}=this.data
  const {cmd,value,field}=e.currentTarget.dataset,n=Number(value)
  const op=actions[cmd]
  if(disabled||!m||!op)return
  if(cmd==='cancel'){if(m.pairing)this.dispatch([op]);return}
  if(cmd==='stop'){if(m.learning)this.dispatch([op]);return}
  if(cmd==='matter'){if(!matterBlocked)this.dispatch([op]);return}
  if(cmd==='mijia'){
   if(m.mijia===3||m.mijia===7)return
   const session=this.dev
   wx.showModal({title:'重新開放米家配網？',content:'現有的米家連線可能中斷，之後可能需要重新加入家庭。若已顯示待配網，可直接在米家新增裝置。',confirmText:'開始配網',
    success:r=>{if(r.confirm&&this.active&&this.dev===session&&!this.data.disabled)this.dispatch([op,0xa5])}})
   return
  }
  if(cmd==='radio'){
   if(this.data.radioPending||!powerLevels[n]||!['wifiPower','blePower'].includes(field)||m[field]===n)return
   this.dispatch([op,field==='wifiPower'?n:m.wifiPower,field==='blePower'?n:m.blePower]);return
  }
  if(cmd==='light'){if(lights.includes(n)&&n!==m.brightness)this.dispatch([op,n]);return}
  if(cmd==='retry'||cmd==='recover'){if(cmd==='retry'?!retryBlocked:!recoverBlocked)this.dispatch([op]);return}
  if(blocked)return
  if(cmd==='pair'||(cmd==='next'&&!nextBlocked))this.dispatch([op])
  if(cmd==='source'&&n!==m.source&&(n===0||(n===1&&m.count)))this.dispatch([op,n])
  if(cmd==='learn'&&draft)this.dispatch([op,draft.power,draft.mode,draft.temp,draft.fan])
 },
 join(e){
  const {disabled,mg,prov,m}=this.data
  if(disabled||!mg||!prov||!m||m.wifiState===2)return
  const {ssid,password}=e.detail.value
  if(!ssid){this.setData({joinMessage:'請輸入 Wi-Fi 名稱'});return}
  const session=this.dev
  this.update({joining:true,joinMessage:'',message:'',formVisible:false})
  // Keep credentials out of page data, local storage and diagnostics.
  const finish=message=>{
   if(this.active&&this.dev===session)this.update({joining:false,formVisible:true,joinMessage:message})
  }
  Promise.resolve().then(()=>require('../../utils/provision').join(ssid,password,data=>session.sendAsync(data)))
   .then(()=>finish('已送出設定。若配網失敗，主機可能連回原本的 Wi-Fi。請在路由器確認主機已加入新網路。'),
    ()=>finish('無法確認配網成功，主機可能連回原本的 Wi-Fi。請先檢查藍牙配對和路由器的連線清單，再決定是否重試。'))
 }
})
