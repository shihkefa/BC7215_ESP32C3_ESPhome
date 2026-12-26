// All resources are bundled locally. Only presentation strings pass through
// this module. Keep command values, entity names used for lookups and exports raw.
const UI = (() => {
  const languages = ['zh-Hant','zh-Hans','en'];
  const storageKey = 'bc7215.web.language';
  function initial() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (languages.includes(saved)) return saved;
    } catch {} // storage can be unavailable in a captive portal
    for (const lang of navigator.languages || [navigator.language]) {
      if (/^zh(?:-|$)/i.test(lang))
        return /^zh-(?:Hans|CN|SG|MY)(?:-|$)/i.test(lang) ? 'zh-Hans' : 'zh-Hant';
      if (/^en(?:-|$)/i.test(lang)) return 'en';
    }
    return 'zh-Hant';
  }
  let language = initial();
  const original = new WeakMap();
  const attrs = [];
  let root, title, select;
  const choose = (sc,en) => language === 'en' ? en : sc;
  const entry = key => Object.prototype.hasOwnProperty.call(BC_MESSAGES,key) ? BC_MESSAGES[key][language==='en'?1:0] : key;
  function t(text) {
    if (language==='zh-Hant' || !text) return text;
    if (Object.prototype.hasOwnProperty.call(BC_MESSAGES,text)) return entry(text);
    let m;
    if ((m=/^(.+?)；配對紀錄\s*(\d+)\s*組$/.exec(text))) {
      const prefix=m[1].split('；').map(entry).join(choose('，','. '));
      return prefix+choose('，配对记录 '+m[2]+' 组','. Matter fabrics: '+m[2]);
    }
    if ((m=/^候選 (\d+)／(共|至少) (\d+) 個$/.exec(text)))
      return choose('候选 '+m[1]+' / '+(m[2]==='共'?'共':'至少')+' '+m[3]+' 个',
                    'Match '+m[1]+' of '+(m[2]==='至少'?'at least ':'')+m[3]);
    if ((m=/^候選 (\d+)／總數未知$/.exec(text))) return choose('候选 '+m[1]+' / 总数未知','Match '+m[1]+' / total unknown');
    if ((m=/^(.+)；本機已學 (\d+)／(\d+) 組；量產碼庫 (\d+) 款$/.exec(text))) {
      const name=['原有規則碼庫','本機學碼庫','量產碼庫'].includes(m[1]) ? entry(m[1]) : m[1];
      return name+choose('，已学习 '+m[2]+'/'+m[3]+' 组，量产码库 '+m[4]+' 款',
                         ' · Learned '+m[2]+'/'+m[3]+' · Production profiles '+m[4]);
    }
    if ((m=/^開機 · (.+?) (\d+)°C · (.+)$/.exec(text)))
      return choose('开机','On')+' · '+entry(m[1])+' '+m[2]+'°C · '+entry(m[3]);
    if ((m=/^已確認 (.*)（([a-z0-9._-]+)）。$/.exec(text))) return choose('已确认 '+m[1]+'（'+m[2]+'）。','Confirmed '+m[1]+' ('+m[2]+').');
    if ((m=/^模塊已登記型號識別 (\S+)。/.exec(text)))
      return choose('已登记型号 ID '+m[1]+'。填写品牌和型号后，点击“确认型号”继续采集。',
                    'Registered model ID '+m[1]+'. Enter the brand and model, then select Confirm model to continue.');
    if ((m=/^預計收錄 (\d+) 組/.exec(text))) return choose('预计采集 '+m[1]+' 组，含一组单独的关机指令。',m[1]+' settings planned, including a separate off command.');
    if ((m=/^已保存 (\d+)／(\d+) 組，尚缺 (\d+) 組。$/.exec(text))) return choose('已保存 '+m[1]+'/'+m[2]+' 组，还缺 '+m[3]+' 组。',m[1]+' of '+m[2]+' saved, '+m[3]+' remaining.');
    if ((m=/^本機共保存 (\d+) 組。/.exec(text))) return choose('本地已保存 '+m[1]+' 组。重新打开页面后可以继续采集。','Saved on this device: '+m[1]+'. Reopen this page to resume missing settings.');
    if ((m=/^(移除|重新學習|已要求發送)「(.+)」/.exec(text))) {
      const setting=t(m[2]);
      if (m[1]==='移除') return choose('删除“'+setting+'”的本地样本？','Remove the local sample for “'+setting+'”?');
      if (m[1]==='重新學習') return choose('重新学习“'+setting+'”？保存后会替换原样本。','Relearn “'+setting+'”? Saving replaces the existing sample.');
      return choose('已请求发送“'+setting+'”，请观察空调反应。','Requested “'+setting+'”. Check the AC for a response.');
    }
    if ((m=/^讀取第 (\d+)／(\d+) 組…$/.exec(text))) return choose('正在读取第 '+m[1]+'/'+m[2]+' 组…','Reading '+m[1]+' of '+m[2]+'…');
    if ((m=/^已匯出 (\d+)(?:／(\d+))? 組.*?請交回 (.+?)，/.exec(text))) {
      return m[2] ? choose('已导出 '+m[1]+'/'+m[2]+' 组样本。请将 '+m[3]+' 和缺失或异常的设置发给开发者。','Exported '+m[1]+' of '+m[2]+'. Send '+m[3]+' and details of any missing or faulty settings for review.') :
        choose('已导出 '+m[1]+' 组。请将 '+m[3]+' 发给开发者制作量产固件。','Exported '+m[1]+' settings. Send '+m[3]+' to the developer for production firmware.');
    }
    if ((m=/^([12]／2　.+?。) (.+)$/.exec(text))) return entry(m[1])+' '+t(m[2]);
    if ((m=/^(HTTP \d+)。(.*)$/.exec(text))) return m[1]+choose('。',' · ')+t(m[2]);
    if ((m=/^(確認型號|開始學碼|暫停學碼|選用碼庫|移除樣本)：(.+)$/.exec(text))) return entry(m[1])+choose('：',': ')+t(m[2]);
    if ((m=/^([^_]+)(_\w+)$/.exec(text))) return entry(m[1])+m[2];
    return text;
  }
  // Keep the source on the text node so replaced rows can be garbage-collected.
  function bind(node, raw) {
    if (!node || !/[一-龥]/.test(raw)) return;
    original.set(node, raw);
    const msg=raw.trim();
    node.data=raw.replace(msg,()=>t(msg));
  }
  function put(el,raw) {
    const s=String(raw ?? '');
    el.textContent=s;
    bind(el.firstChild,s);
  }
  function option(raw,value) {
    const el=new Option(raw,value);
    bind(el.firstChild,raw);
    return el;
  }
  function setAttribute(el,name,raw) {
    el.setAttribute(name,t(raw));
    const old=attrs.find(a=>a.el===el&&a.name===name);
    if (old) old.raw=raw;
    else attrs.push({el,name,raw});
  }
  function refresh() {
    document.documentElement.lang=language;
    document.title=t(title);
    select.value=language;
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node=walker.currentNode;
      if (original.has(node)) bind(node,original.get(node));
    }
    for (const {el,name,raw} of attrs) el.setAttribute(name,t(raw));
  }
  // Bind only static markup once, before network data and user input arrive.
  function mount() {
    root=document.querySelector('esp-app');
    title=document.title;
    const holder=document.createElement('label');
    holder.className='locale-choice';
    holder.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg><select id="language" aria-label="語言"></select>';
    select=holder.querySelector('select');
    for (const [index,label] of ['繁體中文','简体中文','English'].entries()) {
      const o=new Option(label,languages[index]);o.lang=languages[index];select.add(o);
    }
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) bind(walker.currentNode,walker.currentNode.data);
    root.querySelector('header').append(holder);
    for (const name of ['aria-label','placeholder','title','alt']) {
      root.querySelectorAll('['+name+']').forEach(el=>{
        const raw=el.getAttribute(name);
        if (/[一-龥]/.test(raw)) setAttribute(el,name,raw);
      });
    }
    select.addEventListener('change',()=>{
      if (!languages.includes(select.value)) return;
      language=select.value;
      try {localStorage.setItem(storageKey,language);} catch {}
      refresh();
    });
    refresh();
  }
  return {t,put,option,setAttribute,mount};
})();
