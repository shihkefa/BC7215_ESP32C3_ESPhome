#include "bc7215a_climate.h"
#include "wechat_protocol.h"
#include "radio_power.h"
#include "wechat_admin.h"
#include "esphome/core/hal.h"
#include "esphome/components/wifi/wifi_component.h"
#include "esp_bt.h"
#include "esphome/core/log.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_hs.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"
#include <cstring>
#include "esp_heap_caps.h"
#include <cstdio>

namespace esphome::bc7215a {
namespace wechat {
constexpr uint16_t NONE=0xffff;
static portMUX_TYPE mux=portMUX_INITIALIZER_UNLOCKED;
struct Guard {
  Guard(){portENTER_CRITICAL(&mux);}
  ~Guard(){portEXIT_CRITICAL(&mux);}
};
static void wipe(void *ptr, size_t n) {
  auto *p=static_cast<volatile uint8_t *>(ptr);
  while(n--) *p++=0;
}
struct Packet {
  uint8_t len, data[20];
  ~Packet() { wipe(this,sizeof *this); }
};
static struct {
  bool ready{}, enabled{}, notify{}, closing{}, changed{};
  uint16_t conn{NONE};
  uint32_t session{};
  uint8_t head{}, count{};
  Packet queue[6]{};
  Frame frame{};
} link;
static uint8_t addr_type;
static char address[18], name[13];
static uint16_t state_handle;
static ble_uuid16_t uuid_service=BLE_UUID16_INIT(SERVICE);
static ble_uuid16_t uuid_read=BLE_UUID16_INIT(STATE);
static ble_uuid16_t uuid_write=BLE_UUID16_INIT(CMD);
static ble_gatt_chr_def chars[3]{};
static ble_gatt_svc_def svcs[2]{};

static int access_cb(uint16_t conn,uint16_t attr,ble_gatt_access_ctxt *ctx,void *) {
  if(ctx->op==BLE_GATT_ACCESS_OP_READ_CHR && attr==state_handle) {
    // NimBLE applies Read Blob offsets to the complete value.
    static char json[240];
    if(ctx->offset==0){
      Frame f;
      {Guard lock; f=link.frame;}
      auto b=f.bytes;
      snprintf(json,sizeof json,
        "{\"fw\":\"2.2.17\",\"mac\":\"%s\",\"type\":%u,\"model\":\"BC7215-C3\",\"p\":%u,\"mode\":%u,\"temp\":%u,\"fan\":%u,\"flags\":%u,\"t10\":%d,\"rh\":%u,\"err\":%u,\"seq\":%u,\"op\":%u,\"rc\":%u,\"mg\":1,\"prov\":1,\"wifi\":%u}",
        address,TYPE,b[2],b[3],b[4],b[5],b[6],int(int16_t(b[7]|(b[8]<<8))),b[9],b[10],b[11],b[12],b[13],unsigned((b[6]&WIFI_CONNECTED)!=0));
    }
    if(ctx->offset>strlen(json))return BLE_ATT_ERR_INVALID_OFFSET;
    return os_mbuf_append(ctx->om,json,strlen(json))?BLE_ATT_ERR_INSUFFICIENT_RES:0;
  }
  if(ctx->op!=BLE_GATT_ACCESS_OP_WRITE_CHR)return BLE_ATT_ERR_UNLIKELY;
  unsigned len=OS_MBUF_PKTLEN(ctx->om);
  if(!len||len>20)return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
  Packet p{};p.len=len;
  if(os_mbuf_copydata(ctx->om,0,len,p.data))return BLE_ATT_ERR_UNLIKELY;
  if(p.data[0]==0x55 || p.data[0]==0x56){
    ble_gap_conn_desc info{};
    if(ble_gap_conn_find(conn,&info) || !info.sec_state.encrypted || info.sec_state.key_size!=16)
      return BLE_ATT_ERR_WRITE_NOT_PERMITTED;
  }
  Guard lock;
  if(!link.enabled||link.conn!=conn||link.closing)return BLE_ATT_ERR_WRITE_NOT_PERMITTED;
  if(len==1 && p.data[0]==8){
    link.closing=true;link.count=0;wipe(link.queue,sizeof link.queue);return 0;
  }
  if(p.data[0]<0x40 || p.data[0]>0x7f)return BLE_ATT_ERR_WRITE_NOT_PERMITTED;
  if(link.count>=6)return BLE_ATT_ERR_INSUFFICIENT_RES;
  link.queue[(link.head+link.count)%6]=p;
  ++link.count;
  return 0;
}
static void reset_link(){
  link.conn=NONE;link.count=0;link.notify=false;link.closing=false;
  wipe(link.queue,sizeof link.queue);
  link.frame.bytes[11]=link.frame.bytes[12]=link.frame.bytes[13]=0;
  ++link.session;
}
static int gap(ble_gap_event *ev,void*){
  Guard lock;
  switch(ev->type){
    case BLE_GAP_EVENT_CONNECT:
      reset_link();
      if(!ev->connect.status){link.conn=ev->connect.conn_handle;link.closing=!link.enabled;}
      break;
    case BLE_GAP_EVENT_DISCONNECT:reset_link();break;
    case BLE_GAP_EVENT_SUBSCRIBE:
      if(ev->subscribe.attr_handle==state_handle){
        link.notify=ev->subscribe.cur_notify;link.changed=true;
      }break;
  }
  return 0;
}
static void sync_host(){
  uint8_t a[6];
  if(ble_hs_id_infer_auto(0,&addr_type)||ble_hs_id_copy_addr(addr_type,a,nullptr))return;
  snprintf(address,sizeof address,"%02X:%02X:%02X:%02X:%02X:%02X",a[5],a[4],a[3],a[2],a[1],a[0]);
  snprintf(name,sizeof name,"%s-%02X%02X",PREFIX,a[1],a[0]);
  ble_svc_gap_device_name_set(name);
  Guard lock;link.ready=true;
}
static void host(void*){nimble_port_run();nimble_port_freertos_deinit();}
static bool init(){
  const uint32_t caps=MALLOC_CAP_INTERNAL|MALLOC_CAP_8BIT;
  ESP_LOGW("wechat","Starting BLE: free=%u largest=%u",unsigned(heap_caps_get_free_size(caps)),unsigned(heap_caps_get_largest_free_block(caps)));
  const auto rc=nimble_port_init();
  if(rc!=ESP_OK){
    ESP_LOGE("wechat","NimBLE failed rc=%d free=%u largest=%u",int(rc),unsigned(heap_caps_get_free_size(caps)),unsigned(heap_caps_get_largest_free_block(caps)));
    return false;
  }
  // This board has no keyboard or display. Use non-bonded Secure Connections
  // for Wi-Fi transfers; older air-conditioner clients can still connect.
  ble_hs_cfg.sm_io_cap=BLE_SM_IO_CAP_NO_IO;
  ble_hs_cfg.sm_sc=1;ble_hs_cfg.sm_sc_only=1;
  ble_hs_cfg.sm_mitm=0;ble_hs_cfg.sm_bonding=0;
  ble_hs_cfg.sync_cb=sync_host;
  ble_hs_cfg.reset_cb=[](int){Guard lock;link.ready=false;reset_link();};
  ble_svc_gap_init();ble_svc_gatt_init();
  chars[0].uuid=&uuid_read.u;chars[0].flags=BLE_GATT_CHR_F_READ|BLE_GATT_CHR_F_NOTIFY;
  chars[0].access_cb=access_cb;chars[0].val_handle=&state_handle;
  chars[1].uuid=&uuid_write.u;chars[1].flags=BLE_GATT_CHR_F_WRITE|BLE_GATT_CHR_F_WRITE_NO_RSP;chars[1].access_cb=access_cb;
  svcs[0].type=BLE_GATT_SVC_TYPE_PRIMARY;svcs[0].uuid=&uuid_service.u;svcs[0].characteristics=chars;
  if(ble_gatts_count_cfg(svcs)||ble_gatts_add_svcs(svcs))return false;
  nimble_port_freertos_init(host);
  ESP_LOGW("wechat","Host started: free=%u largest=%u",unsigned(heap_caps_get_free_size(caps)),unsigned(heap_caps_get_largest_free_block(caps)));
  return true;
}
static int advertise(){
  ble_hs_adv_fields f{};
  f.flags=BLE_HS_ADV_F_DISC_GEN|BLE_HS_ADV_F_BREDR_UNSUP;
  f.name=(uint8_t*)name;f.name_len=strlen(name);f.name_is_complete=1;
  f.uuids16=&uuid_service;f.num_uuids16=1;f.uuids16_is_complete=1;
  ble_gap_adv_params ap{};
  ap.conn_mode=BLE_GAP_CONN_MODE_UND;ap.disc_mode=BLE_GAP_DISC_MODE_GEN;
  ap.itvl_min=160;ap.itvl_max=320;
  const int rc=ble_gap_adv_set_fields(&f);
  return rc ? rc : ble_gap_adv_start(addr_type,nullptr,BLE_HS_FOREVER,&ap,gap,nullptr);
}
// Wi-Fi is the only fragmented operation. The peer first sends lengths, then
// waits for a successful ACK. Require encryption again for every fragment.
// Only the main loop owns the staging buffer. Never echo the submitted data.
struct WifiTransfer {
  uint32_t touched;
  uint8_t id,ssid_len,total,used,bytes[96];
  void clear() { wipe(this,sizeof *this); }
  uint8_t fail(uint8_t status) { clear(); return status; }
  void expire(uint32_t now) { if(id && now-touched>=15000)clear(); }
  uint8_t receive(uint16_t conn,const Packet &pkt,bool &requested) {
    const auto *d=pkt.data;
    const auto n=pkt.len;
    if(n<2 || !d[1])return fail(FORMAT);
    if(d[0]==0x57)return fail(n==2 && id==d[1]?OK:FORMAT);
    if(d[0]==0x54){
      clear();
      if(n!=4)return FORMAT;
      if(!d[2] || d[2]>32 || d[3]>64 || (d[3] && d[3]<8))return RANGE;
      if(!admin_portal || admin_portal->ble_wifi_status()==2)return BUSY;
    }else if(!id || d[1]!=id)return fail(FORMAT);
    ble_gap_conn_desc info{};
    if(ble_gap_conn_find(conn,&info))return fail(9);
    if(!info.sec_state.encrypted){
      if(d[0]!=0x54)return fail(9);
      if(!requested){
        const int result=ble_gap_security_initiate(conn);
        if(result && result!=BLE_HS_EALREADY)return fail(9);
        requested=true;
      }
      return 8;
    }
    if(info.sec_state.key_size!=16)return fail(9);
    touched=millis();
    if(d[0]==0x54){
      id=d[1];ssid_len=d[2];total=d[2]+d[3];return OK;
    }
    if(d[0]==0x55){
      if(n<4 || d[2]!=used || used+n-3>total || memchr(d+3,0,n-3))return fail(FORMAT);
      memcpy(bytes+used,d+3,n-3);used+=n-3;return OK;
    }
    if(d[0]!=0x56 || n!=2 || used!=total)return fail(FORMAT);
    char name[33]{},pass[65]{};
    memcpy(name,bytes,ssid_len);memcpy(pass,bytes+ssid_len,total-ssid_len);
    clear();
    const bool ok=admin_portal && admin_portal->ble_wifi_status()!=2 && admin_portal->ble_join_wifi(name,pass);
    wipe(name,sizeof name);wipe(pass,sizeof pass);
    return ok?OK:BUSY;
  }
};
}  // namespace wechat

bool BC7215AClimate::wechat_tick(bool enabled){
  namespace w=wechat;
  radio_power::ble_active=false;
  static bool initialized=false, failed=false;
  static unsigned sync_ticks=0, adv_errors=0;
  static uint8_t last_power=0xff;
  static uint32_t power_session=0;
  if(!enabled) {
    sync_ticks=adv_errors=0;
    last_power=0xff;
    radio_power::ble_error=false;
  }
  if(!initialized){
    if(!enabled)return true;
    // Do not call init a second time over a partially constructed controller.
    if(failed)return false;
    if(!w::init()){
      failed=true;
      ESP_LOGE("wechat","BLE init failed, gate closed; restart required");
      return false;
    }
    initialized=true;
  }
  static w::WifiTransfer transfer{};
  static bool management=false,requested=false,refresh=false;
  static uint8_t last_admin[20]{};
  static uint32_t last_poll=0;
  transfer.expire(millis());
  auto &l=w::link;
  uint16_t conn;uint32_t session;bool close,has=false;
  w::Packet pkt{};
  {
    w::Guard guard;
    l.enabled=enabled;
    if(!l.ready){
      transfer.clear();
      if(!enabled || ++sync_ticks<80)return true;
      l.enabled=false;
      return false;
    }
    sync_ticks=0;
    conn=l.conn;session=l.session;
    if(!enabled){
      l.count=0;w::wipe(l.queue,sizeof l.queue);
      if(conn!=w::NONE)l.closing=true;
    }
    close=l.closing;
    if(enabled && !close && conn!=w::NONE && l.count){
      pkt=l.queue[l.head];w::wipe(&l.queue[l.head],sizeof pkt);l.head=(l.head+1)%6;--l.count;has=true;
    }
  }
  static uint8_t seq=0,op=0,rc=0;
  static uint32_t previous_session=0;
  if(previous_session!=session || !enabled || close){
    previous_session=session;seq=op=rc=0;
    management=requested=refresh=false;transfer.clear();
  }
  if(!enabled && ble_gap_adv_active())ble_gap_adv_stop();
  if(close && conn!=w::NONE){ble_gap_terminate(conn,BLE_ERR_REM_USER_CONN_TERM);return true;}
  if(!enabled)return true;
  radio_power::ble_active=true;
  if(has){
    ++seq;op=pkt.data[0];
    if(op==0x45){
      rc=pkt.len==1?w::OK:w::FORMAT;
      if(!rc)management=refresh=true;
    }else if(op>=0x46){
      if(!management)rc=w::PENDING;
      else if(op>=0x54 && op<=0x57)rc=transfer.receive(conn,pkt,requested);
      else rc=w::admin_command(*this,pkt.data,pkt.len);
      if(management && (op<0x54 || op==0x56))refresh=true;
    }
  }
  // Take the same STA snapshot as the web portal on the main loop. The
  // NimBLE thread only reads the locked frame, including for long reads.
  auto *network=wifi::global_wifi_component;
  const bool wifi_up=network && !network->is_disabled() && network->is_connected();
  // Apply on the main loop after sync, and again for every connection.
  // Never call a controller function while holding the NimBLE link spinlock.
  const uint8_t power=radio_power::ble;
  if (last_power!=power || power_session!=session) {
    constexpr esp_power_level_t levels[]={ESP_PWR_LVL_N6,ESP_PWR_LVL_N0,ESP_PWR_LVL_P9};
    const auto level=levels[power];
    const auto kind=conn==w::NONE ? ESP_BLE_ENHANCED_PWR_TYPE_ADV : ESP_BLE_ENHANCED_PWR_TYPE_CONN;
    const auto handle=conn==w::NONE ? 0 : conn;
    const int error=esp_ble_tx_power_set_enhanced(kind,handle,level);
    radio_power::ble_error=error!=ESP_OK;
    if (error!=ESP_OK) ESP_LOGW("wechat","BLE TX setting failed rc=%d",error);
    last_power=power;
    power_session=session;
  }
  w::Frame f;
  {
    std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
    bool pairing=is_pairing()||is_learning();
    auto err=phase_==FAULT?w::IR_FAULT:pairing||rx_recovery_stage_?w::BUSY:!paired_ok_?w::NO_REMOTE:w::OK;
    if(has && op<=0x44){
      w::Command c;
      rc=w::parse(pkt.data,pkt.len,c);
      if(!rc)rc=err;
      if(!rc&&!request_external_control(c.power,c.mode,c.temp<0?NAN:float(c.temp),c.fan))rc=w::BUSY;
    }
    const bool tx=phase_==TX_ON||phase_==TX_OFF||phase_==TX_SETTINGS||phase_==TX_LEARNED||phase_==TX_LEARNED_GAP;
    auto s=pending_?desired_:tx?active_:current_;
    auto b=f.bytes;
    b[2]=s.power;b[3]=s.mode;b[4]=s.temperature;b[5]=s.fan;
    b[6]=(paired_ok_?1:0)|(known_?2:0)|((tx||pending_)?4:0)|(pairing?8:0)|(wifi_up?w::WIFI_CONNECTED:0);
    f.set_environment(current_temperature,current_humidity);
    b[10]=err;b[11]=seq;b[12]=op;b[13]=rc;
  }
  bool notify,poll_admin;
  {
    w::Guard guard;
    if(l.session!=session||l.closing)return true;
    notify=l.notify&&(l.changed||memcmp(l.frame.bytes,f.bytes,sizeof f)!=0);
    if(l.changed && management)refresh=true;
    poll_admin=management && l.notify;
    l.frame=f;l.changed=false;
  }
  if(conn==w::NONE){
    // 100 ms check also covers the 5 s advertising watchdog.
    const int rc=ble_gap_adv_active()?0:w::advertise();
    radio_power::ble_active=(rc==0);
    if(!rc)adv_errors=0;
    else if(++adv_errors>=50){
      ESP_LOGE("wechat","BLE advertising failed rc=%d; closing gate",rc);
      w::Guard guard;l.enabled=false;
      return false;
    }
  }else if(notify){
    os_mbuf *om=ble_hs_mbuf_from_flat(f.bytes,sizeof f);
    if(!om||ble_gatts_notify_custom(conn,w::state_handle,om)){
      w::Guard guard;if(l.session==session)l.changed=true;
    }
  }else if(poll_admin && (refresh || millis()-last_poll>=500)){
    // ACKs take priority. Only send extended state to a client that opted
    // in on this connection. Never advance the command sequence for it.
    uint8_t status[20]{w::MAGIC,w::TYPE,0x80};
    w::admin_snapshot(*this,status);
    last_poll=millis();
    if(refresh || memcmp(status,last_admin,sizeof status)!=0){
      {w::Guard guard;if(l.session!=session || l.closing || !l.notify)return true;}
      os_mbuf *om=ble_hs_mbuf_from_flat(status,sizeof status);
      if(om && !ble_gatts_notify_custom(conn,w::state_handle,om)){
        memcpy(last_admin,status,sizeof status);refresh=false;
      }else refresh=true;
    }
  }
  return true;
}
}  // namespace esphome::bc7215a
