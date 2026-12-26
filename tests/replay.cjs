'use strict';
// node replay.cjs [samples.json|-]   (- reads UTF-8 JSON from stdin)
// samples.json is an array of 7 [FFF1 JSON object, 28 hexadecimal digits] pairs.
// No path means an in-memory smoke test. Only the two reviewed JS files run.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
if(!process.env.BCAC_MINIPROGRAM) throw new Error('Set BCAC_MINIPROGRAM to a trusted local copy of the original mini program.');
const root = path.resolve(process.env.BCAC_MINIPROGRAM);
const expectedWifi = [0, 0, 1, 1, 0, 1, 0];

function example() {
  return expectedWifi.map((wifi, seq) => {
    const flags = 3 | (wifi << 5);
    const meta = {
      type: 32, model: 'BC7215-C3', fw: '2.2.20', mac: '', p: 1, mode: 1, temp: 25,
      fan: 3, flags, t10: 260, rh: 58, err: 0, seq, op: 0, rc: 0, mg: 1, prov: 1, wifi,
      ssid: wifi ? '測試' : '', ip: '', rssi: wifi ? -65 : 0, status: '正常', match: '',
      src: 0, lcnt: 2, mijia: '測試', m_stat: '測試', m_code: ''
    };
    const bytes = [0xb6,32,1,1,25,3,flags,4,1,58,0,seq,0,0];
    return [meta, Buffer.from(bytes).toString('hex')];
  });
}

// Run every callback inside its own VM realm. No host require, filesystem,
// timers, network, BLE, clipboard or console functions are passed into it.
async function replay(loadDriver, loadPage, rows, wifi, platform) {
  const check = (ok, label) => { if (!ok) throw new Error('CHECK ' + label); };
  const utf8 = s => Array.from(unescape(encodeURIComponent(s)), c => c.charCodeAt(0));
  const asBuffer = a => Uint8Array.from(a).buffer;
  const dataset = data => ({currentTarget: {dataset: data}});
  const detail = value => ({detail: {value}});
  const deviceId = 'virtual';
  const uuid = id => platform === 'ios' ? id : ('0000'+id+'-0000-1000-8000-00805F9B34FB').toLowerCase();
  const serviceId = uuid('FFF0'), state = uuid('FFF1'), control = uuid('FFF2');
  const timers = new Map(), writes = [], reads = [];
  let timerId = 0, mtu = 0, subscriptions = 0, stateCount = 0, confirmed = true, closed = 0;
  let page, lost, change, toast = 0, modal = 0, nav = 0, clipboard = '';
  const setTimeout = (fn, ms) => (timers.set(++timerId, {fn, ms}), timerId);
  const clearTimeout = id => timers.delete(id);
  function fire(ms) {
    const list = [...timers].filter(([, t]) => t.ms === ms);
    check(list.length === 1, 'timer ' + ms);
    timers.delete(list[0][0]);
    list[0][1].fn();
  }
  const addressed = (o, chr) =>
    o.deviceId === deviceId && o.serviceId === serviceId && o.characteristicId === chr;
  const wx = {
    getDeviceInfo: () => ({platform}),
    createBLEConnection(o) { check(o.deviceId === deviceId, 'connect'); o.success(); },
    getBLEDeviceServices(o) { o.success({services: [{uuid: '1800'}, {uuid: serviceId}]}); },
    setBLEMTU(o) { mtu = o.mtu; o.complete(); },
    getBLEDeviceCharacteristics(o) {
      check(addressed(o, undefined), 'characteristic discovery');
      o.success({characteristics: [{uuid: control}, {uuid: state}]});
    },
    onBLEConnectionStateChange(fn) { lost = fn; },
    onBLECharacteristicValueChange(fn) { change = fn; },
    offBLEConnectionStateChange(fn) { check(fn === lost, 'off connection'); lost = null; },
    offBLECharacteristicValueChange(fn) { check(fn === change, 'off change'); change = null; },
    readBLECharacteristicValue(o) { check(addressed(o, state), 'read target'); reads.push(o); },
    notifyBLECharacteristicValueChange(o) {
      check(addressed(o, state) && o.state, 'notify target');
      subscriptions++;
    },
    writeBLECharacteristicValue(o) {
      check(addressed(o, control) && o.writeType === 'write', 'write target');
      writes.push([...new Uint8Array(o.value)]);
      o.success();
    },
    closeBLEConnection(o) { closed++; o.complete(); },
    showModal(o) { modal++; o.success({confirm: confirmed}); },
    showToast() { toast++; },
    setClipboardData(o) { clipboard = o.data; o.success(); },
    navigateBack() { nav++; }
  };
  const mod = {exports: {}};
  loadDriver(mod, wx, setTimeout, clearTimeout);
  const driver = mod.exports;
  loadPage(name => {
    check(name === '../../utils/bcac', 'unexpected import');
    return driver;
  }, p => { page = p; }, wx, setTimeout, clearTimeout);
  page.setData = function(patch) {
    if (patch.s) stateCount++;
    Object.assign(this.data, patch);
  };
  check(await driver.connectAndPrepare(deviceId) === serviceId, 'service discovery');
  check(mtu === (platform === 'android' ? 247 : 0), 'MTU request');
  page.onLoad({name: 'BCAC-0000', deviceId, serviceId});
  const d = page.data;
  const emit = (bytes, override) =>
    change({deviceId, serviceId, characteristicId: state, value: asBuffer(bytes), ...override});
  function read(meta) {
    check(reads.length === 1, 'one pending read');
    reads.shift();
    emit(utf8(JSON.stringify(meta)));
  }
  check(d.lock && d.debugLock && !d.s && subscriptions === 0, 'locked before first read');
  check(Array.isArray(rows) && rows.length === wifi.length, 'expected seven samples');
  const diagnostics = ['ssid','ip','rssi','status','match','src','lcnt','mijia','m_stat','m_code'];
  let maxJson = 0;
  for (const [i, row] of rows.entries()) {
    const test = (ok, label) => check(ok, 'sample ' + (i+1) + ' ' + label);
    test(Array.isArray(row) && row.length === 2, 'pair shape');
    const [m, hex] = row;
    test(m && m.model === 'BC7215-C3' && m.type === 32 && m.fw === '2.2.20', 'identity');
    test(typeof hex === 'string' && /^[a-f0-9]{28}$/i.test(hex), '14-byte hex');
    const b = hex.match(/../g).map(h => parseInt(h, 16));
    const fields = ['p','mode','temp','fan','flags','t10','rh','err','seq','op','rc'];
    const values = [...b.slice(2,7), new DataView(asBuffer(b)).getInt16(7,true), ...b.slice(9)];
    test(fields.every((key,k) => m[key] === values[k]), 'JSON and frame fields');
    test((m.flags >> 5 & 1) === wifi[i] && !(m.flags & 16), 'Wi-Fi or false pairing');
    if ('wifi' in m) test(Number(m.wifi) === wifi[i], 'legacy Wi-Fi field');
    test(!Object.keys(m).some(k => /psk|pass|pwd|secret/i.test(k)), 'unexpected private field');
    const size = utf8(JSON.stringify(m)).length;
    maxJson = Math.max(size, maxJson);
    test(size <= 512, 'JSON size');
    if (i === 0) {
      emit(b);
      test(!stateCount && !subscriptions, 'ignored early notify');
    } else {
      page.onRefresh();
    }
    read(m);
    test(stateCount === 2*i+1 && subscriptions === 1 && d.connected, 'JSON read');
    test(d.meta.fw === m.fw && d.meta.type === m.type && d.meta.model === m.model, 'page identity');
    for (const key of diagnostics) {
      test(Object.hasOwn(m,key) && d.meta[key] === m[key], 'diagnostic ' + key);
    }
    const expected = JSON.stringify(d.s);
    test(d.s.wifiOk === !!wifi[i] && !d.s.pairing, 'JSON display');
    emit(b);
    test(stateCount === 2*i+2 && expected === JSON.stringify(d.s), 'notification display');
    test(d.s.wifiOk === !!wifi[i] && !d.s.pairing, 'notify flags');
    test(!d.debugLock && d.lock === !!(d.s.busy || d.s.error || !d.s.paired), 'page locks');
  }
  // From here on ACKs are explicitly synthetic, independent of the firmware samples.
  const frame = [0xb6,32,1,1,25,3,3,0,128,255,0,254,0,0];
  emit(frame,{deviceId: 'other'});
  emit(frame,{serviceId: '1800'});
  emit(frame,{characteristicId: control});
  emit(frame.slice(0,13));
  emit([0,...frame.slice(1)]);
  check(stateCount === 14, 'foreign and malformed frames');
  emit(frame);
  check(d.s.room === '--' && d.s.humidity === '--', 'sensor sentinels');
  for (const flag of [0,4,8,16,32,64]) {
    const b = frame.slice();
    b[6] = flag ? flag | 3 : 0;
    emit(b);
    check(d.s.pairing === (flag === 16) && d.s.learning === (flag === 8) &&
          d.s.wifiOk === (flag === 32) && d.s.sampleRx === (flag === 64), 'independent flags');
    if (flag === 0 || flag === 4) page.onSetPower(dataset({val: 1}));
  }
  check(writes.length === 0, 'unpaired and busy lock');
  emit(frame);
  let actions = 0;
  function command(method, payload, event) {
    const n = writes.length, op = payload[0];
    if (method) page[method](event);
    else check(page.dev.send(payload), 'driver ALL');
    check(writes.length === n+1 && writes[n].join() === payload.join(), method || 'ALL');
    if (method) {
      actions++;
      check(d.lock && d.debugLock && d.pendingKey, 'pending ' + method);
    }
    if (method) page.onPairStart();
    else check(!page.dev.send([0x45]), 'busy driver');
    check(writes.length === n+1, 'duplicate command guard');
    frame[12] = op;
    emit(frame);
    check(d.debugLock, 'same seq cannot release command');
    frame[11] = (frame[11]+1) & 255;
    frame[12] = 0;
    emit(frame);
    check(d.debugLock, 'wrong opcode cannot release command');
    frame[11] = (frame[11]+1) & 255;
    frame[12] = op;
    if (op >= 0x40 && op <= 0x43) frame[op-0x40+2] = payload[1];
    if (op === 0x44) frame.splice(2,4,...payload.slice(1));
    emit(frame);
    check(!d.lock && !d.debugLock && !d.pendingKey, 'matching ACK ' + (method || 'ALL'));
    if (op >= 0x45) {
      fire(350);
      const m = {...rows[0][0],p:frame[2],mode:frame[3],temp:frame[4],fan:frame[5],
                 flags:3,t10:-32768,rh:255,err:0,rc:0,op,seq:frame[11],m_code:'00-00 00'};
      read(m);
      check(d.s.seq === frame[11] && d.s.op === op, 'debug refresh');
    }
    check(!reads.length && !timers.size, 'no unexpected read or timeout');
  }
  for (const val of [0,1]) command('onSetPower',[0x40,val],dataset({val}));
  for (let val = 0; val < 5; val++) command('onSetMode',[0x41,val],dataset({val}));
  command('onTempStep',[0x42,26],dataset({delta:1}));
  command('onTempStep',[0x42,25],dataset({delta:-1}));
  command('onTempSlider',[0x42,16],detail(16));
  page.onTempStep(dataset({delta:-1}));
  command('onTempSlider',[0x42,30],detail(30));
  page.onTempStep(dataset({delta:1}));
  page.onSetMode(dataset({val:5}));
  page.onSetFan(dataset({val:4}));
  check(writes.length === actions, 'bounds');
  for (let val = 0; val < 4; val++) command('onSetFan',[0x43,val],dataset({val}));
  check(driver.OP.ALL === 0x44, 'ALL opcode');
  command(null,[0x44,1,2,24,3]);
  page.onSwitchTab(dataset({tab:'debug'}));
  check(d.activeTab === 'debug', 'debug tab');
  command('onPairStart',[0x45]);
  command('onPairNext',[0x46]);
  command('onPairCancel',[0x47]);
  command('onLearnStart',[0x48,2,24,3,1]);
  command('onLearnCancel',[0x49]);
  for (const src of [0,1]) command('onSelectCodeSource',[0x4a,src],dataset({src}));
  check([...driver.encodeCodeSource(0x12345678)].join() === '74,120,86,52,18', '32-bit source');
  const n = writes.length;
  page.onWifiSsidInput(detail(''));
  page.onSaveWifi();
  page.onWifiSsidInput(detail(' 測試 '));
  page.onWifiPskInput(detail('x'));
  page.onSaveWifi();
  check(toast === 2 && writes.length === n, 'invalid Wi-Fi rejected');
  page.onWifiPskInput(detail(''));
  command('onSaveWifi',[0x4b,6,...utf8('測試'),0]);
  page.onWifiPskInput(detail('x'.repeat(8)));
  command('onSaveWifi',[0x4b,6,...utf8('測試'),8,...Array(8).fill(120)]);
  for (const [method,op] of [['onMijiaPair',0x4c],['onMatterPair',0x4d],['onMatterClear',0x4e],
                            ['onIrRecover',0x4f],['onIrRetry',0x50],['onRestartDevice',0x51]]) {
    if ([0x4c,0x4e,0x51].includes(op)) {
      const before = writes.length;
      confirmed = false;
      page[method]();
      check(writes.length === before, 'cancel ' + method);
      confirmed = true;
    }
    command(method,[op]);
  }
  page.onCopyMatterCode();
  check(clipboard === '000000' && modal === 6, 'mock clipboard and confirmation');
  page.onSetPower(dataset({val:0}));
  const pending = writes.length;
  fire(3500);
  check(writes.length === pending && !d.debugLock && d.hintLevel === 'err', 'timeout without retry');
  page.onDisconnectAndBack();
  fire(450);
  page.onUnload();
  check(!lost && !change && nav === 1 && closed === 1 && writes.at(-1).join() === '8', 'disconnect');
  return {platform, reads:rows.length, notifications:rows.length, maxJson, actions};
}

try {
  if (process.argv.length > 3) throw new Error('usage');
  const input = process.argv[2];
  const rows = input ? JSON.parse(fs.readFileSync(input === '-' ? 0 : input, 'utf8').replace(/^\uFEFF/,'')) : example();
  const source = file => fs.readFileSync(path.join(root,file),'utf8');
  const driver = 'function(module, wx, setTimeout, clearTimeout){\n'+source('utils/bcac.js')+'\n}';
  const page = 'function(require, Page, wx, setTimeout, clearTimeout){\n'+source('pages/bcac-control/index.js')+'\n}';
  const payload = JSON.stringify(JSON.stringify(rows));
  for (const platform of ['ios','android']) {
    const context = vm.createContext(Object.create(null), {
      codeGeneration: {strings:false,wasm:false}, microtaskMode:'afterEvaluate'
    });
    const run = '('+replay+')('+driver+','+page+',JSON.parse('+payload+'),'+
                JSON.stringify(expectedWifi)+','+JSON.stringify(platform)+')';
    vm.runInContext(run+'.then(r=>globalThis.report=JSON.stringify(r),e=>globalThis.failure=e.message)',
                    context,{timeout:2500,displayErrors:false});
    if (!context.report) {
      const label = String(context.failure);
      console.error(platform, /^CHECK [\w .-]+$/.test(label) ? label : 'client replay error');
      process.exitCode = 1;
      break;
    }
    console.log(input ? 'PASS file' : 'PASS synthetic',context.report,
      'Wi-Fi=0011010 no false pairing, UI=40-43/45-51/08, driver=44, synthetic ACKs');
  }
} catch {
  console.error('Replay failed. Use node replay.cjs [samples.json] with UTF-8 pairs of [meta,hex].');
  process.exitCode = 1;
}
