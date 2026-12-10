// Dedicated device-local remote commissioning page. The dashboard has its own entry point.
function initLearningPage() {
  const el = id => document.getElementById(id);
  const modes = ['自動', '冷房', '暖房', '除濕', '送風'];
  const fans = ['自動風', '低風', '中風', '高風'];
  const modeApi = ['auto', 'cool', 'heat', 'dry', 'fan_only'];
  const fanApi = ['Auto', 'Low', 'Medium', 'High'];
  const validId = /^[a-z0-9][a-z0-9._-]{0,63}$/;
  const rows = input => input.map((name, i) =>
    `<label><input type="checkbox" value="${i}">${name}</label>`).join('');
  const options = labels => labels.map((name, i) => `<option value="${i}">${name}</option>`).join('');
  const heading = (number, title) => `<h2><span class="step-number">${number}</span>${title}</h2>`;

  document.title = '遙控器型號學碼 · BC7215A';
  document.documentElement.lang = 'zh-Hant';
  if (!document.querySelector('meta[name=viewport]')) {
    const meta = document.createElement('meta');
    meta.name = 'viewport'; meta.content = 'width=device-width,initial-scale=1';
    document.head.append(meta);
  }
  document.querySelector('esp-app').innerHTML = `<main id="learning" class="learn-page">
    <header><a href="/">← 返回空調控制</a><span id="connection" class="badge offline" role="status">連線中</span></header>
    <h1>為遙控器型號建立碼庫</h1>
    <p id="learn-ir-fault" class="status-box" role="status" hidden>模塊網頁已連線，BC7215A 紅外控制器尚未就緒。請查看下方運作狀態；若顯示 UART 沒有回覆，請檢查紅外板供電、共地及收發線，再到控制首頁的「裝置資訊與維護」按「重新檢查通訊」。</p>
    <p class="learn-intro">用一台模塊依序收錄原遙控器的完整設定。實測後，下載碼包交給韌體開發者，讓後續生產的模塊也能配對這個型號。</p>
    <section id="learn-identify" class="learn-step">${heading(1, '確認手上的遙控器')}
      <div class="learn-range"><label>品牌與遙控器型號<input id="learn-name" maxlength="64" placeholder="照遙控器背面或電池蓋上的標示填寫"></label>
      <label>固定型號識別<input id="learn-remote-id" maxlength="64" autocapitalize="none" spellcheck="false" placeholder="例如 ac-rm23"></label></div>
      <p class="hint">型號識別請用小寫英文字母或數字開頭，可含連字號、底線或小數點。同一型號以後沿用相同識別。</p>
      <label id="learn-adoption" class="check-confirm" hidden><input id="learn-adopt" type="checkbox">我已核對本機所有舊樣本，都來自手上這個型號。</label>
      <p id="learn-identity-status" class="hint" role="status"></p>
      <div class="buttons"><button id="learn-identify-next" class="primary" disabled>確認型號</button><button id="learn-edit-model" hidden>編輯型號資料</button></div>
    </section>
    <section id="learn-capabilities" class="learn-step">${heading(2, '選擇這個型號實際支援的設定')}
      <fieldset id="learn-mode-capabilities"><legend>支援的模式</legend>${rows(modes)}</fieldset>
      <p class="hint">每個模式可分別指定風速及溫度。固定風速只選一項，固定溫度把上下限填成同一值。若遙控器在某模式不顯示溫度，可約定單一代表值（例如 25°C）。</p>
      <div id="learn-by-mode"></div><p id="learn-plan-summary" class="hint"></p>
      <div class="buttons"><button id="learn-plan-next" class="primary" disabled>確認收錄範圍</button><button id="learn-edit-plan" hidden>調整收錄範圍</button></div>
    </section>
    <section id="learn-capture" class="learn-step">${heading(3, '依照提示發送遙控訊號')}
      <p class="hint">準備設定時先遮住模塊的接收頭，調到目標的前一格。對準接收頭短按一次，讓遙控器顯示指定的完整狀態。要重送時，遮住接收頭調回前一格，再對準重做。每組接收兩次，保存成功才會進入下一組。</p>
      <progress id="learn-progress" value="0" max="1" aria-label="收錄進度"></progress>
      <p id="learn-coverage"></p>
      <div class="learn-prompt"><p class="label">本次目標</p><h3 id="learn-target">請先確認型號及收錄範圍</h3>
      <p id="learn-instruction"></p><p id="learn-live-status" role="status" aria-live="polite"></p></div>
      <div class="buttons"><button id="learn-guide-start" class="primary" disabled>開始逐組學碼</button><button id="learn-cancel" disabled>暫停學碼</button></div>
      <p id="learn-summary" class="hint"></p>
    </section>
    <section id="learn-deliver" class="learn-step">${heading(4, '實測冷氣並下載型號碼包')}
      <p class="hint">把模塊的發射頭對準冷氣。先從關機狀態測試開機，再測模式、升降溫、風速，最後連續兩次測關機，確認第二次仍保持關機。可反覆選取下方的已學設定進行實測。</p>
      <label for="learn-test-setting">要實測的設定</label><div class="field-row"><select id="learn-test-setting" disabled></select><button id="learn-test-send" disabled>發送到冷氣</button></div>
      <p id="learn-test-status" role="status" class="hint"></p>
      <label class="check-confirm"><input type="checkbox" id="learn-tested" disabled>我已用這台冷氣實測開關、所選模式、溫度與風速。</label>
      <div class="buttons"><button id="learn-export" class="primary" disabled>下載量產用型號碼包</button><button id="learn-export-samples" disabled>下載目前樣本供分析</button></div>
      <p class="hint">若手邊只有遙控器，或某組訊號一直學不起來，可先把已保存的樣本下載交回專案分析。</p>
      <p id="learn-export-status" class="hint" role="status"></p>
      <p class="learn-handoff">下載後，把 <strong>.bc7215.json</strong> 檔案交回這個專案。開發者會將此型號加入 components 的內建碼庫，重新編譯量產 BIN。新模塊燒錄該 BIN 後，即可配對此型號。</p>
    </section>
    <details id="learn-source-tools" class="learn-step learn-tools"><summary>碼庫管理與單組重學</summary>
      <label for="code-source">目前控制使用的碼庫</label><div class="field-row"><select id="code-source" disabled></select><button id="use-code-source" disabled>使用</button></div>
      <form id="learn-form"><div class="learn-fields">
        <label>電源<select id="learn-power"><option value="1">開機完整設定</option><option value="0">獨立關機</option></select></label>
        <label>模式<select id="learn-mode">${options(modes)}</select></label><label>溫度 °C<input id="learn-temperature" type="number" min="16" max="30" value="25" required></label>
        <label>風速<select id="learn-fan">${options(fans)}</select></label></div><div class="buttons"><button id="learn-start" disabled>重學或新增這一組</button></div></form>
      <div id="learn-slots"></div>
    </details>
    <footer><span>BC7215A</span><span>v2.1.3</span></footer></main><div id="toast" class="toast" role="status"></div>`;

  for (const [i, mode] of modes.entries()) {
    const box = document.createElement('div');
    box.id = 'learn-plan-mode-' + i; box.className = 'learn-mode-plan'; box.hidden = true;
    box.innerHTML = `<h3>${mode}</h3>
      <fieldset id="learn-mode-${i}-fans"><legend>風速</legend>${rows(fans)}</fieldset>
      <div class="learn-range"><label>最低溫 °C<input id="learn-mode-${i}-min" type="number" min="16" max="30" value="16"></label>
      <label>最高溫 °C<input id="learn-mode-${i}-max" type="number" min="16" max="30" value="30"></label></div>`;
    box.querySelectorAll('input[type=checkbox]').forEach(input => input.checked = true);
    el('learn-by-mode').append(box);
  }

  let state = null, online = false, busy = false, polling = false;
  let name = '', model = '', plan = null, boundBefore, pendingBind = null;
  let awaiting = null, guiding = false, lastStatus = '', climatePath = '', instruction = '';
  let sourceSignature = '', lastSource, slotSignature = '', testSignature = '', statusEntityId = '', toastTimer;
  const draftKey = id => 'bc7215a.learn-model/1/' + id;
  const modelInput = () => el('learn-remote-id').value.trim();
  const nameInput = () => el('learn-name').value.trim();
  const checked = fieldset => [...el(fieldset).querySelectorAll('input:checked')].map(input => +input.value);
  const off = {power:false, mode:0, temperature:25, fan:0};
  const slotOf = c => c.power ? 1 + ((c.mode * 15 + c.temperature - 16) * 4 + c.fan) : 0;
  const fromSlot = n => n === 0 ? off : {power:true, mode:Math.floor((n - 1) / 60), temperature:16 + Math.floor((n - 1) / 4) % 15, fan:(n - 1) % 4};
  const label = c => c.power ? `開機 · ${modes[c.mode]} ${c.temperature}°C · ${fans[c.fan]}` : '獨立關機';
  const has = (s, slot) => !!(parseInt(s?.slot_bits?.[Math.floor(slot / 4)], 16) & (1 << (slot % 4)));
  const known = () => [...Array(301).keys()].filter(n => has(state, n));
  const bound = () => !!model && state?.remote_id === model;
  const ready = () => online && !!state?.manageable && !busy && !awaiting && !state.learning;
  function toast(message) {
    el('toast').textContent = message; clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el('toast').textContent = '', 4500);
  }
  function readPlan() {
    const byMode = [];
    for (const mode of checked('learn-mode-capabilities')) {
      const selected = checked(`learn-mode-${mode}-fans`);
      const low = el(`learn-mode-${mode}-min`).valueAsNumber, high = el(`learn-mode-${mode}-max`).valueAsNumber;
      if (!selected.length || !Number.isInteger(low) || !Number.isInteger(high) || low < 16 || high > 30 || low > high) return null;
      byMode.push({mode, fans:selected, temperatures:Array.from({length:high - low + 1}, (_, i) => low + i)});
    }
    return byMode.length ? byMode : null;
  }
  function restorePlan(byMode) {
    const toggles = el('learn-mode-capabilities').querySelectorAll('input');
    toggles.forEach(input => input.checked = false);
    for (const p of byMode || []) {
      if (!Number.isInteger(p.mode) || p.mode < 0 || p.mode >= modes.length || !Array.isArray(p.fans) || !p.temperatures?.length) return false;
      toggles[p.mode].checked = true;
      el(`learn-mode-${p.mode}-fans`).querySelectorAll('input').forEach(input => input.checked = p.fans.includes(+input.value));
      el(`learn-mode-${p.mode}-min`).value = p.temperatures[0];
      el(`learn-mode-${p.mode}-max`).value = p.temperatures[p.temperatures.length - 1];
    }
    return true;
  }
  function curriculum(byMode) {
    if (!byMode) return [];
    const result = [];
    for (const {mode, fans, temperatures} of byMode) for (const fan of fans) for (const temperature of temperatures)
      result.push({power:true, mode, fan, temperature});
    result.push(off); return result;
  }
  function remember() {
    if (model) try { localStorage.setItem(draftKey(model), JSON.stringify({name, plan})); } catch {}
  }
  function syncIdentity() {
    const id = state.remote_id;
    if (pendingBind && id === pendingBind.id) {
      model = id; name = pendingBind.name; pendingBind = null; remember();
      el('learn-identity-status').textContent = '型號已確認。'; boundBefore = id; return;
    }
    if (pendingBind && Date.now() > pendingBind.until) {
      pendingBind = null; toast('模塊未確認型號，請核對後再試。');
    }
    if (boundBefore === id) return;
    if (boundBefore !== undefined) {
      awaiting = null; guiding = false; el('learn-tested').checked = false;
    }
    boundBefore = id; name = ''; model = ''; plan = null; pendingBind = null;
    el('learn-remote-id').value = id; el('learn-name').value = ''; el('learn-adopt').checked = false;
    restorePlan(null);
    if (!id) return;
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey(id)));
      if (typeof saved?.name !== 'string' || !saved.name.trim()) return;
      name = saved.name; model = id; el('learn-name').value = name;
      if (Array.isArray(saved.plan) && restorePlan(saved.plan)) plan = readPlan();
    } catch {}
  }
  function render() {
    const identified = bound(), manageable = ready(), active = !!state?.learning || !!awaiting;
    const locked = active || busy || !!pendingBind, existing = !!state?.count;
    const adopting = existing && !state.remote_id;
    const canBind = validId.test(modelInput()) && nameInput() && (!adopting || el('learn-adopt').checked);
    el('connection').textContent = online ? '裝置已連線' : state ? '連線中斷' : '等待裝置連線';
    el('connection').classList.toggle('offline', !online);
    el('learn-ir-fault').hidden = !online || !state?.ir_fault;
    el('learn-adoption').hidden = !adopting;
    el('learn-name').readOnly = identified || locked;
    el('learn-remote-id').readOnly = identified || locked || (existing && !!state.remote_id);
    el('learn-identify-next').hidden = identified;
    el('learn-identify-next').disabled = !manageable || !canBind || !!pendingBind;
    el('learn-edit-model').hidden = !identified;
    el('learn-edit-model').disabled = locked || !manageable;
    el('learn-identity-status').textContent = identified ? `已確認 ${name}（${model}）。` : adopting ? '模塊已有尚未標記型號的樣本。請核對來源，或在下方碼庫管理逐筆移除。' :
      state?.remote_id ? `模塊已登記型號識別 ${state.remote_id}。填寫品牌與型號後按「確認型號」，即可繼續收錄。` : '一台學習模塊一次收錄一個型號。';
    const modesSelected = checked('learn-mode-capabilities');
    for (const i of modes.keys()) el('learn-plan-mode-' + i).hidden = !modesSelected.includes(i);
    el('learn-capabilities').querySelectorAll('input').forEach(input => input.disabled = !identified || !!plan || locked);
    const provisional = readPlan(), planned = curriculum(plan), missing = planned.filter(c => !has(state, slotOf(c)));
    const learned = planned.length - missing.length, complete = planned.length > 0 && !missing.length && !!state;
    el('learn-plan-next').hidden = !!plan; el('learn-edit-plan').hidden = !plan;
    el('learn-plan-next').disabled = !manageable || !identified || !provisional;
    el('learn-edit-plan').disabled = !manageable || !identified;
    el('learn-plan-summary').textContent = provisional ? `預計收錄 ${curriculum(provisional).length} 組，含一組獨立關機。` : '請勾選支援的模式，並為每個模式選擇至少一種風速及有效的溫度範圍。';
    el('learn-coverage').textContent = plan && state ? `已保存 ${learned}／${planned.length} 組，尚缺 ${missing.length} 組。` : '確認收錄範圍後顯示進度。';
    el('learn-progress').max = planned.length || 1; el('learn-progress').value = learned;
    const liveSlot = state?.learning && Number.isInteger(state.learning_slot) && state.learning_slot >= 0 ? state.learning_slot : null;
    const current = liveSlot !== null ? fromSlot(liveSlot) : awaiting?.target || missing[0];
    el('learn-target').textContent = current ? label(current) : complete ? '收錄範圍已學齊' : '請先確認型號及收錄範圍';
    el('learn-instruction').textContent = active && current ?
      current.power ? '每次準備好指定設定後對準接收頭短按。請使用能從關機直接開到這個設定的訊號。' :
      '對準接收頭送出關機指令。準備第二次時先遮住接收頭，把遙控器調回開機，再對準送出關機。' :
      instruction || (complete ? '請在下一步實測冷氣。' : '準備好遙控器後開始；頁面會跳過已保存的設定。');
    el('learn-live-status').textContent = state?.learning ?
      (state.sample_received ? '2／2　請再發送一次相同設定。' : '1／2　請發送指定設定。') + (lastStatus ? ' ' + lastStatus : '') :
      awaiting ? '等待模塊開始接收…' : lastStatus;
    el('learn-guide-start').disabled = !manageable || !identified || !missing.length;
    el('learn-guide-start').textContent = learned && missing.length ? '繼續收錄缺少的設定' : '開始逐組學碼';
    el('learn-cancel').disabled = !online || busy || !active;
    el('learn-summary').textContent = state ? `本機共保存 ${state.count} 組。重新開啟頁面後，可從缺少的設定繼續。` : '讀取模塊的學碼進度…';
    const testSlots = planned.filter(c => has(state, slotOf(c))).map(slotOf);
    const testKey = testSlots.join(',');
    if (testSignature !== testKey) {
      const prior = el('learn-test-setting').value;
      el('learn-test-setting').replaceChildren(...testSlots.map(n => new Option(label(fromSlot(n)), String(n))));
      if (prior && testSlots.includes(+prior)) el('learn-test-setting').value = prior;
      testSignature = testKey;
    }
    el('learn-test-setting').disabled = !testSlots.length || !manageable || !identified;
    el('learn-test-send').disabled = el('learn-test-setting').disabled || !climatePath || state?.source !== 1;
    el('learn-test-status').textContent = testSlots.length && state?.source !== 1 ? '請先在下方碼庫管理選用「本機學碼庫」，再發送實測。' : '';
    el('learn-tested').disabled = !complete || !identified || locked;
    el('learn-export').disabled = !manageable || !identified || !complete || !el('learn-tested').checked;
    el('learn-export-samples').disabled = !manageable || !identified || !learned;
    const profiles = [{source:0, name:'原有規則碼庫'}, {source:1, name:'本機學碼庫'}, ...(state?.profiles || [])];
    const signature = JSON.stringify(profiles);
    if (sourceSignature !== signature) {
      sourceSignature = signature;
      el('code-source').replaceChildren(...profiles.map(p => new Option(p.name, String(p.source))));
      lastSource = undefined;
    }
    if (lastSource !== state?.source) {
      lastSource = state?.source; el('code-source').value = String(lastSource ?? 0);
    }
    el('use-code-source').disabled = el('code-source').disabled = !manageable;
    el('learn-form').querySelectorAll('input,select,button').forEach(input => input.disabled = !identified || !manageable);
    const listKey = `${state?.slot_bits}/${manageable}`;
    if (slotSignature !== listKey) {
      slotSignature = listKey;
      el('learn-slots').replaceChildren(...known().map(n => {
        const row = document.createElement('div'), title = document.createElement('span'), button = document.createElement('button');
        row.className = 'detail-line'; title.textContent = label(fromSlot(n)); button.textContent = '移除'; button.disabled = !manageable;
        button.onclick = () => { if (confirm(`移除「${title.textContent}」的本機樣本？`)) action('delete', {slot:n}); };
        row.append(title, button); return row;
      }));
    }
  }


  const actionLabels = {bind:'確認型號', start:'開始學碼', cancel:'暫停學碼', source:'選用碼庫', delete:'移除樣本'};
  const actionError = document.createElement('p');
  actionError.id = 'learn-action-error'; actionError.setAttribute('role', 'alert');
  function rejectionMessage(endpoint, status) {
    if (status === 400 || status === 422) {
      return {bind:'請核對固定型號識別和舊樣本歸屬選項。', start:'請核對模式、溫度和風速後再試。',
        source:'請重新選擇清單中的碼庫。', delete:'請重新選擇要移除的樣本。'}[endpoint] || '請核對目前的學碼狀態。';
    }
    if (status === 403 || status === 401) return '請直接從模塊首頁進入「遙控器學碼」，再送出操作。';
    if (status === 409) return endpoint === 'bind' ? '模塊忙碌或現有樣本已綁定型號。請核對第一步的型號與樣本歸屬後再試。' :
      '操作與模塊目前的狀態衝突，請核對顯示的型號與學碼進度後再試。';
    if (status === 404 || status === 405) return '請從模塊首頁重新開啟學碼頁，載入與韌體相符的頁面。';
    if (status === 503) return '學碼服務暫時無法使用，請等裝置就緒後再試。';
    return '請先查看模塊目前的型號與學碼進度，再決定是否重試。';
  }
  async function action(endpoint, params, accepted) {
    if (busy || !online) return false;
    const section = document.activeElement?.closest('.learn-step') || el(endpoint === 'bind' ? 'learn-identify' : 'learn-capture');
    actionError.hidden = true;
    busy = true; render();
    try {
      const response = await fetch('/learned/' + endpoint, {
        method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded', 'X-BC7215-Request':'1'},
        body:new URLSearchParams(params), signal:AbortSignal.timeout(8000)
      });
      if (!response.ok) throw Error(`HTTP ${response.status}。${rejectionMessage(endpoint, response.status)}`);
      const reply = await response.json().catch(() => null);
      if (reply?.accepted !== true) throw Error('未收到模塊的操作確認，請先查看目前進度。');
      if (accepted) accepted();
      return true;
    } catch (error) {
      const detail = ['TypeError','TimeoutError','AbortError'].includes(error.name) ?
        '連線中斷或回覆逾時。請等候裝置重新連線，再核對目前進度。' : error.message;
      actionError.textContent = `${actionLabels[endpoint]}：${detail}`;
      section.append(actionError); actionError.hidden = false; return false;
    } finally { busy = false; render(); }
  }
  async function begin(target, guide) {
    if (!bound() || !ready()) return false;
    if (has(state, slotOf(target)) && !confirm(`重新學習「${label(target)}」？保存成功後會取代原樣本。`)) return false;
    const revision = state.revision;
    return action('start', {...target, power:target.power ? 1 : 0, remote_id:model}, () => {
      guiding = guide; awaiting = {target, revision, observed:false, since:Date.now()}; instruction = '';
      el('learn-tested').checked = false; el('learn-export-status').textContent = '';
    });
  }
  el('learn-identify-next').onclick = () => {
    const id = modelInput(), title = nameInput();
    if (!validId.test(id) || !title || (state.count && !state.remote_id && !el('learn-adopt').checked)) return;
    action('bind', {remote_id:id, adopt:el('learn-adopt').checked ? 1 : 0}, () => {
      pendingBind = {id, name:title, until:Date.now()+8000};
      instruction = '';
    });
  };
  el('learn-edit-model').onclick = () => {
    model = ''; name = ''; plan = null; el('learn-tested').checked = false;
    el('learn-export-status').textContent = ''; render(); el('learn-name').focus();
  };
  el('learn-plan-next').onclick = () => {
    if (!bound() || !ready()) return;
    plan = readPlan(); remember(); instruction = ''; render();
    el('learn-capture').scrollIntoView({block:'start'});
  };
  el('learn-edit-plan').onclick = () => {
    plan = null; instruction = ''; el('learn-tested').checked = false;
    el('learn-export-status').textContent = ''; remember(); render();
  };
  el('learn-guide-start').onclick = () => {
    const target = curriculum(plan).find(c => !has(state, slotOf(c)));
    if (target) begin(target, true);
  };
  el('learn-cancel').onclick = () => {
    // Once a start was accepted the device can enter learning between any two polls.
    guiding = false;
    action('cancel', {}, () => {
      awaiting = null; instruction = '已暫停。下次會從尚未保存的設定繼續。';
    });
  };
  el('learn-form').onsubmit = event => {
    event.preventDefault();
    const target = el('learn-power').value === '0' ? off : {
      power:true, mode:+el('learn-mode').value, fan:+el('learn-fan').value, temperature:el('learn-temperature').valueAsNumber
    };
    if (Number.isInteger(target.temperature) && target.temperature >= 16 && target.temperature <= 30)
      begin(target, false);
  };
  el('learn-mode').value = 1;
  el('use-code-source').onclick = () => action('source', {source:el('code-source').value});
  el('learn-test-send').onclick = async () => {
    if (!bound() || !ready() || !climatePath || state.source !== 1 || !el('learn-test-setting').value) return;
    const target = fromSlot(+el('learn-test-setting').value);
    const params = new URLSearchParams(target.power ? {mode:modeApi[target.mode], target_temperature:target.temperature, fan_mode:fanApi[target.fan]} : {mode:'off'});
    busy = true; render();
    try {
      const current = await getConfig();
      if (current.source !== 1 || current.remote_id !== model || current.revision !== state.revision || !current.manageable || !has(current, slotOf(target)))
        throw Error('碼庫已改變，請核對後再實測。');
      const response = await fetch(climatePath + '/set?' + params, {method:'POST', signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw Error('測試指令未送達。');
      toast(`已要求發送「${label(target)}」，請觀察冷氣反應。`);
    } catch (error) { toast(error.message || '無法發送實測指令。'); }
    finally { busy = false; render(); }
  };
  for (const id of ['learn-identify', 'learn-capabilities', 'learn-tested']) el(id).addEventListener('input', render);
  for (const id of ['learn-capabilities', 'learn-adopt', 'learn-tested']) el(id).addEventListener('change', render);

  function exportCaps(plan) {
    const total = name => [...new Set(plan.flatMap(p => p[name]))].sort((a, b) => a - b);
    return {modes:plan.map(p => p.mode), fans:total('fans'), temperatures:total('temperatures'), by_mode:plan};
  }
  async function downloadPack(forProduction) {
    if (!ready() || !bound() || !plan) return;
    const declared = curriculum(plan), revision = state.revision;
    const settings = declared.filter(c => has(state, slotOf(c)));
    if (!settings.length || (forProduction && (settings.length !== declared.length || !el('learn-tested').checked))) return;
    busy = true; render();
    try {
      const codes = [];
      for (const [i, setting] of settings.entries()) {
        el('learn-export-status').textContent = `讀取第 ${i+1}／${settings.length} 組…`;
        const response = await fetch('/learned/code?slot='+slotOf(setting), {cache:'no-store', signal:AbortSignal.timeout(8000)});
        if (!response.ok) throw Error('樣本讀取失敗，請確認連線後重新下載。');
        const code = await response.json();
        if (code.power !== setting.power || slotOf(code) !== slotOf(setting) || !Array.isArray(code.segments) || !code.segments.length)
          throw Error('樣本與指定設定不符，請檢查該組樣本。');
        codes.push(code);
      }
      const actual = await getConfig();
      if (actual.remote_id !== model || actual.revision !== revision || actual.slot_bits !== state.slot_bits)
        throw Error('匯出期間碼庫改變，請核對設定後重新下載。');
      const pack = {schema:'bc7215a.learned-library/1', name, remote_id:model, capabilities:exportCaps(plan), appliance_tested:forProduction, codes};
      const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], {type:'application/json'}));
      const link = document.createElement('a');
      link.href = url; link.download = model + (forProduction ? '.bc7215.json' : '.samples.bc7215.json'); link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      el('learn-export-status').textContent = forProduction ?
        `已匯出 ${codes.length} 組。請交回 ${link.download}，以便編製內建此型號的量產 BIN。` :
        `已匯出 ${codes.length}／${declared.length} 組待分析樣本。請交回 ${link.download}，並告知缺少或操作異常的設定。`;
    } catch (error) { el('learn-export-status').textContent = error.message || '匯出失敗，請重試。'; }
    finally { busy = false; render(); }
  }
  el('learn-export').onclick = () => downloadPack(true);
  el('learn-export-samples').onclick = () => downloadPack(false);
  async function getConfig() {
    const response = await fetch('/learned/config', {cache:'no-store', signal:AbortSignal.timeout(5000)});
    if (!response.ok) throw Error('無法讀取模塊狀態。');
    const config = await response.json();
    if (typeof config.remote_id !== 'string' || !/^[0-9a-f]{76}$/.test(config.slot_bits))
      throw Error('模塊的學碼庫資料無效。');
    return config;
  }
  async function poll() {
    if (polling || busy) return;
    polling = true;
    try {
      const updated = await getConfig();
      if (busy) return;
      if (state && (state.revision !== updated.revision || state.slot_bits !== updated.slot_bits)) {
        el('learn-tested').checked = false;
        el('learn-export-status').textContent = '';
      }
      state = updated; online = true;
      syncIdentity();
      if (awaiting) {
        const targetSlot = slotOf(awaiting.target);
        if (state.learning && state.learning_slot === targetSlot) awaiting.observed = true;
        else if (state.learning || (state.remote_id !== model)) {
          awaiting = null; guiding = false; instruction = '模塊正進行其他操作。請核對型號及進度。';
        } else if (state.revision > awaiting.revision && has(state, targetSlot)) {
          awaiting = null;
          const next = guiding && curriculum(plan).find(c => !has(state, slotOf(c)));
          if (!next || !await begin(next, true)) {
            guiding = false; instruction = next ? '引導已暫停。請從缺少的設定繼續。' : '設定已保存。可在下方實測冷氣反應。';
          }
        } else if (awaiting.observed || Date.now() - awaiting.since > 8000) {
          awaiting = null; guiding = false; instruction = '本次未確認保存。請查看模塊提示，再次開始目前缺少的設定。';
        }
      }
    } catch {
      if (online) instruction = '連線中斷，引導已暫停。重新連線後可繼續缺少的設定。';
      online = false; guiding = false; awaiting = null;
    } finally { polling = false; render(); }
  }
  const events = new EventSource('/events');
  events.addEventListener('state', event => {
    try {
      const entity = JSON.parse(event.data);
      if (/^climate[/-]/.test(entity.id)) {
        const tail = entity.id.slice('climate/'.length);
        climatePath = '/climate/' + encodeURIComponent(tail);
      }
      if (entity.name?.endsWith('運作狀態_Status') || entity.id?.endsWith('運作狀態_Status')) statusEntityId = entity.id;
      if (statusEntityId && entity.id === statusEntityId) {
        lastStatus = entity.state || '';
      }
    } catch {}
  });
  // Wait for the previous poll to settle, even during slow Wi-Fi reconnects.
  // Keep capture feedback prompt; give an unavailable module time to rejoin.
  let retryDelay = 1100;
  async function refresh() {
    await poll();
    retryDelay = online ? 1100 : Math.min(retryDelay * 2, 10000);
    setTimeout(refresh, online && document.hidden && !awaiting && !state?.learning ? 5000 : retryDelay);
  }
  render(); refresh();
}
if (/^\/learn\/?$/.test(location.pathname)) initLearningPage();
