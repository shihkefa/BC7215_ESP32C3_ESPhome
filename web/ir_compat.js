// Passive IR reception checks. Never send an IR command from this panel.
// Only the most recent frame is available. Baselines do not count as tests.
function addRemoteChecks(){
  const box=document.createElement('details');
  box.id='ir-test';
  box.innerHTML='<summary>遙控器相容性測試</summary>'+
    '<p class="hint">保持此區展開，對準模組按原廠遙控器，每次間隔 3 秒。測試只記錄接收結果，冷氣是否動作請另外確認。</p>'+
    '<div class="status-box" role="status"><span id="ir-status">等待新訊號</span><strong id="ir-value"></strong><small id="ir-frame"></small></div>'+
    '<p class="hint" id="ir-gap" hidden>有訊號未記錄，請放慢速度重試。</p>'+
    '<div id="ir-checks" hidden>'+
    '<h4>先測冷房 24°C 的風速</h4><div id="ir-fans"></div>'+
    '<p class="hint">再試其他溫度、模式和開關機。勾選代表已收到，空白表示尚未驗證。</p>'+
    '<div id="ir-modes"></div><div id="ir-list"></div>'+
    '<div class="ir-labels"><label>遙控器品牌<input id="ir-brand" maxlength="48" autocomplete="off"></label>'+
    '<label>遙控器型號<input id="ir-model" maxlength="64" autocomplete="off"></label></div>'+
    '<p class="hint" id="ir-storage"></p>'+
    '<div class="buttons"><button id="ir-export" type="button" disabled>匯出測試紀錄</button><button id="ir-reset" type="button">清除測試紀錄</button></div></div>';
  document.getElementById('pairing').append(box);
  return function init(){
    const el=id=>box.querySelector('#ir-'+id);
    const fans=['自動','低速','中速','高速'],modes=['自動','冷房','暖房','除濕','送風'];
    const reasons={
      none:'等待新訊號',ok:'已接收',partial:'只辨識到部分設定',decoder:'紅外晶片無法解碼',
      incomplete:'訊號不完整，請重新短按',length:'封包長度未通過檢查',header:'延伸格式標記不符',
      checksum:'校驗失敗，請重新短按',repeat:'重複傳送的內容不一致',segments:'訊號段數不符',
      unmatched:'碼庫找不到匹配',parser:'目前匹配無法解析',unknown_code:'這組設定尚未學習',
      ambiguous:'訊號符合多款遙控器',sample:'已收到取樣，請依配對或學碼提示繼續',paired:'已配對，請測試新訊號'
    };
    const validResult=k=>Object.hasOwn(reasons,k);
    const range=(x,end)=>Number.isInteger(x)&&x>=0&&x<=end;
    const num32=x=>range(x,4294967295);
    const metadata=d=>range(d.bits,65535)&&range(d.segments,255);
    const fields=d=>metadata(d)&&range(d.status,255)&&range(d.signature,255);
    function reading(d){
      if(!metadata(d)||!d.bits||!d.segments||typeof d.recovered!=='boolean')return;
      const {power,mode,fan,temperature,bits,segments,recovered}=d;
      if(power===0)return {power,mode:-1,temperature:-1,fan:-1,bits,segments,recovered};
      if(power===1&&range(mode,4)&&range(fan,3)&&range(temperature,30)&&temperature>=16)
        return {power,mode,temperature,fan,bits,segments,recovered};
    }
    const t=UI.t,put=(id,text)=>UI.put(el(id),text);
    const schema='bc7215.ir-compat.v1';
    const setting=o=>[o.power,o.mode,o.temperature,o.fan].join('/');
    const issue=o=>[o.result,o.status,o.signature,o.bits,o.segments].join('/');
    const excluded=['none','sample','paired','ok'];
    function problem(d){
      if(!fields(d)||!validResult(d.result)||excluded.includes(d.result))return;
      const {result,status,signature,bits,segments}=d;
      return {result,status,signature,bits,segments,count:1};
    }
    const records=new Map();
    let previous,active,record,recent,live=false,canStore=true;
    let observations=new Map(),issues=new Map();
    function store(){
      record.brand=el('brand').value;record.model=el('model').value;
      record.observations=[...observations.values()];record.issues=[...issues.values()];
      records.set(active,record);
      try{localStorage.setItem(active,JSON.stringify(record));canStore=true;}catch{canStore=false;}
      controls();
    }
    function controls(){
      put('storage',canStore?'紀錄只保存在此瀏覽器。填寫品牌與型號後即可匯出 JSON 檔。':'無法使用瀏覽器儲存空間，請在離開頁面前匯出紀錄。');
      el('export').disabled=!record||!record.brand.trim()||!record.model.trim()||(!observations.size&&!issues.size);
    }
    function load(key,d){
      active=key;
      el('checks').hidden=!key;
      observations.clear();issues.clear();
      record=null;
      if(!key)return;
      record={schema,firmware:'2.2.18',brand:'',model:'',source:d.source,profile:d.profile,observations:[],issues:[]};
      let item=records.get(key);
      if(!item)try{item=JSON.parse(localStorage.getItem(key));}catch{canStore=false;}
      if(item&&item.schema===schema&&item.firmware===record.firmware&&item.source===d.source&&item.profile===d.profile){
        if(typeof item.brand==='string')record.brand=item.brand.slice(0,48);
        if(typeof item.model==='string')record.model=item.model.slice(0,64);
        if(Array.isArray(item.observations))for(const sample of item.observations.slice(0,301)){
          const o=sample&&reading(sample);if(o)observations.set(setting(o),o);
        }
        if(Array.isArray(item.issues))for(const sample of item.issues.slice(0,32)){
          const p=sample&&problem(sample);
          if(p&&num32(sample.count)&&sample.count){p.count=sample.count;issues.set(issue(p),p);}
        }
        record.observations=[...observations.values()];record.issues=[...issues.values()];
      }
      el('brand').value=record.brand;el('model').value=record.model;
      controls();
    }
    function add(d){
      const o=d.result==='ok'&&reading(d);
      if(o)observations.set(setting(o),o);
      else{
        const p=problem(d);
        if(!p)return;
        const id=issue(p),old=issues.get(id);
        if(old)old.count=Math.min(old.count+1,4294967295);
        else if(issues.size<32)issues.set(id,p);
      }
      store();
    }
    function chips(id,labels,seen){
      el(id).replaceChildren(...labels.map((label,i)=>{
        const s=document.createElement('span');
        s.textContent=(seen(i)?'✓ ':'')+t(label);
        if(seen(i))s.className='ir-seen';
        return s;
      }));
    }
    const describe=o=>o.power===0?t('關機'):[t(modes[o.mode]),o.temperature+'°C',t(fans[o.fan])].join(' · ');
    function draw(){
      const d=recent;
      if(!d)return;
      const o=d.result==='ok'&&reading(d);
      const result=d.result==='ok'&&!o?'partial':d.result;
      const note=!d.seq||result==='none'?t(d.paired?'等待新訊號':'請先完成遙控器配對'):
        (live?'':t('上次訊號')+' · ')+t(reasons[result]);
      el('status').textContent=note;
      el('value').textContent=o?describe(o):'';
      const hex=x=>'0x'+x.toString(16).padStart(2,'0').toUpperCase();
      el('frame').textContent=!d.seq||result==='none'?'':[
        '#'+d.seq,d.bits+' bits',t('段數')+' '+d.segments,hex(d.status)+' / '+hex(d.signature),
        d.recovered?t('已還原延伸碼'):''].filter(Boolean).join(' · ');
      if(!record)return;
      const rows=[...observations.values()];
      chips('fans',fans,i=>rows.some(o=>o.mode===1&&o.temperature===24&&o.fan===i));
      chips('modes',['開機','關機',...modes],i=>rows.some(o=>i<2?o.power===1-i:o.mode===i-2));
      const list=el('list');
      list.replaceChildren();
      for(const item of rows.sort((a,b)=>a.mode-b.mode||a.temperature-b.temperature||a.fan-b.fan)){
        const entry=document.createElement('div');entry.textContent=describe(item);list.append(entry);
      }
      for(const p of issues.values()){
        const entry=document.createElement('div');
        entry.textContent=t(reasons[p.result])+' · '+p.bits+' bits × '+p.count;
        list.append(entry);
      }
    }
    function update(d){
      if(!d||!num32(d.seq)||!num32(d.uptime_ms)||!num32(d.source)||typeof d.paired!=='boolean'||
         !validResult(d.result)||!fields(d)||typeof d.profile!=='string'||(d.paired&&!/^[0-9a-f]{8}$/i.test(d.profile)))throw Error();
      const key=d.paired&&d.phase==='listen'?[schema,'2.2.18',d.source,d.profile].join('.'):null;
      const baseline=!previous||previous.uptime_ms>d.uptime_ms||d.seq<previous.seq||key!==active||previous.phase!==d.phase;
      const diff=baseline?0:d.seq-previous.seq;
      previous=d;
      if(!baseline&&!diff)return;
      if(key!==active)load(key,d);
      recent=d;
      live=diff>0;
      el('gap').hidden=diff<2;
      if(key&&live)add(d); // Only the latest observed event, never fill a gap.
      draw();
    }
    let epoch=0,timer;
    async function poll(id){
      try{
        const res=await fetch('/ir/diagnostics',{cache:'no-store',signal:AbortSignal.timeout(4000)});
        if(!res.ok)throw Error();
        const d=await res.json();
        if(epoch===id)update(d);
      }catch{
        if(epoch===id){
          recent=previous=null;
          put('status','無法讀取紅外診斷，正在重試');
          el('frame').textContent=el('value').textContent='';
        }
      }
      if(epoch===id)timer=setTimeout(()=>poll(id),previous?950:3000);
    }
    function restart(){
      clearTimeout(timer);epoch++;previous=recent=null;
      el('checks').hidden=true;active=undefined;record=null;
      el('gap').hidden=true;
      el('frame').textContent=el('value').textContent='';
      put('status','等待新訊號');
      if(box.open&&!document.hidden)poll(epoch);
    }
    box.addEventListener('toggle',restart);
    document.addEventListener('visibilitychange',restart);
    document.getElementById('language').addEventListener('change',draw);
    el('brand').oninput=el('model').oninput=()=>{if(record)store();};
    el('reset').onclick=()=>{
      if(!record||!confirm(t('清除此遙控器在本瀏覽器的測試紀錄？裝置配對會保留。')))return;
      records.delete(active);
      try{localStorage.removeItem(active);}catch{}
      restart();
    };
    el('export').onclick=()=>{
      if(!record||el('export').disabled)return;
      const a=document.createElement('a');
      a.download='ir-compat-'+record.profile+'.json';
      const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));
      a.href=url;box.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),10000);
    };
  };
}
