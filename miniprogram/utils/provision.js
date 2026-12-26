// Sequential, acknowledged FFF2 writes. No password in JSON, storage, or logs.
let transaction=0
function utf8(s) {
 if(typeof s!=='string'||s.includes('\0'))throw new Error('格式錯誤')
 const encoded=encodeURIComponent(s),bytes=[]
 for(let i=0;i<encoded.length;i++){
  if(encoded[i]==='%'){bytes.push(parseInt(encoded.slice(i+1,i+3),16));i+=2}
  else bytes.push(encoded.charCodeAt(i))
 }
 return bytes
}
async function join(ssid,password,send){
 const name=utf8(ssid),key=utf8(password)
 if(!name.length||name.length>32||ssid==='YOUR_2.4G_WIFI'||key.length>64||
    (key.length>0&&key.length<8)||(key.length===64&&!/^[a-fA-F0-9]{64}$/.test(password))){
  key.fill(0)
  throw new Error('請檢查 Wi-Fi 名稱或密碼長度')
 }
 const tid=transaction=transaction%255+1
 const bytes=name.concat(key)
 name.fill(0);key.fill(0)
 let started=false
 try {
  // The first request carries lengths only. Never send credentials until
  // the peripheral confirms that its current connection is encrypted.
  for(let i=0;;i++){
   try{await send([0x54,tid,name.length,key.length]);started=true;break}
   catch(e){
    if(!e||e.rc!==8||i>=29)throw e
    await new Promise(resolve=>setTimeout(resolve,1000))
   }
  }
  for(let pos=0;pos<bytes.length;pos+=17){
   const packet=[0x55,tid,pos,...bytes.slice(pos,pos+17)]
   try{await send(packet)}finally{packet.fill(0)}
  }
  await send([0x56,tid])
 }catch(e){
  if(started){try{await send([0x57,tid])}catch(_){}}
  throw e
 }finally{bytes.fill(0)}
}
module.exports={join}
