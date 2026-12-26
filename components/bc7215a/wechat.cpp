#include "bc7215a_climate.h"
#include "wechat_protocol.h"
#include "radio_power.h"
#include "wechat_app.h"
#include "wechat_view.h"
#include "esphome/core/application.h"
#include "host/ble_att.h"
#include "esphome/core/hal.h"
#include "esphome/components/wifi/wifi_component.h"
#include "esp_bt.h"
#include "esphome/core/log.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_hs.h"
#include "host/ble_store.h"
#include "host/ble_sm.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"
#include <cstring>
#include "esp_heap_caps.h"
#include <cstdio>

// ESP-IDF NimBLE initializes the bond store at privacy startup in this build.
// Refuse a build that could fall back to Legacy pairing or lose the store.
#if CONFIG_BT_NIMBLE_SM_LEGACY || !CONFIG_BT_NIMBLE_SM_SC || !CONFIG_BT_NIMBLE_NVS_PERSIST || CONFIG_BT_NIMBLE_SM_SC_ONLY
#error "Gen2 requires encrypted LE Secure Connections Just Works and a persistent bond store"
#endif
#if !CONFIG_BT_NIMBLE_HS_PVCY || !CONFIG_BT_NIMBLE_STATIC_TO_DYNAMIC
extern "C" void ble_store_config_init(void);
#endif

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
  uint8_t len, data[APP_PACKET_MAX];
  ~Packet() { wipe(this,sizeof *this); }
};
static struct {
  bool ready{}, enabled{}, notify{}, closing{}, changed{}, restarting{}, initial_read{};
  uint32_t connected_at{};
  uint16_t conn{NONE};
  uint32_t session{};
  uint8_t head{}, count{};
  Packet queue[6]{};
  Frame frame{};
  AppView view{};
} link;
static uint8_t addr_type;
static char address[18], name[13];
static uint16_t state_handle;
static ble_uuid16_t uuid_service=BLE_UUID16_INIT(SERVICE);
static ble_uuid16_t uuid_read=BLE_UUID16_INIT(STATE);
static ble_uuid16_t uuid_write=BLE_UUID16_INIT(CMD);
static ble_gatt_chr_def chars[3]{};
static ble_gatt_svc_def svcs[2]{};

static bool secure(uint16_t conn) {
  ble_gap_conn_desc info{};
  return conn!=NONE && ble_gap_conn_find(conn,&info)==0 &&
         info.sec_state.encrypted && info.sec_state.key_size==16;
}
static int access_cb(uint16_t conn,uint16_t attr,ble_gatt_access_ctxt *ctx,void *) {
  // The existing client sends one Wi-Fi write, with no encryption preflight.
  // Require encryption at the first read, before the page can accept input.
  if(!secure(conn))return BLE_ATT_ERR_INSUFFICIENT_ENC;
  if(ctx->op==BLE_GATT_ACCESS_OP_READ_CHR && attr==state_handle) {
    // NimBLE applies offsets to the complete value. Pin each long read to one
    // snapshot and session so an interrupted read cannot leak into a new link.
    static char json[513];
    static uint32_t read_session;
    static int length=0;
    const auto offset=ctx->offset;
    if(offset==0){
      AppView view;
      Frame f;
      {
        Guard g;
        if(!link.enabled||link.conn!=conn||link.closing)return BLE_ATT_ERR_UNLIKELY;
        f=link.frame;view=link.view;read_session=link.session;
      }
      wipe(json,sizeof json);
      length=view.format(json,sizeof json,address,f,true);
      if(length<=0)return BLE_ATT_ERR_INSUFFICIENT_RES;
    }else{
      Guard g;
      if(!link.enabled||link.closing||link.conn!=conn||link.session!=read_session||
          length<=0 || offset>length)return BLE_ATT_ERR_INVALID_OFFSET;
    }
    if(os_mbuf_append(ctx->om,json,length))return BLE_ATT_ERR_INSUFFICIENT_RES;
    // Bonded phones can restore CCCD before the app has read its initial
    // JSON. Do not send any shorter metadata in place of the full response.
    const unsigned mtu=ble_att_mtu(conn);
    if(mtu>=23 && unsigned(length-offset)<=mtu-1){
      bool first=false;
      {
        Guard g;
        if(link.conn!=conn || link.session!=read_session || link.closing || !link.enabled)
          return BLE_ATT_ERR_UNLIKELY;
        if(!link.initial_read)first=link.initial_read=link.changed=true;
      }
      if(first)ESP_LOGW("wechat","BLE state read bytes=%d",length);
    }
    return 0;
  }
  if(ctx->op!=BLE_GATT_ACCESS_OP_WRITE_CHR)return BLE_ATT_ERR_UNLIKELY;
  const unsigned len=OS_MBUF_PKTLEN(ctx->om);
  if(!len||len>APP_PACKET_MAX)return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
  Packet p{};p.len=len;
  if(os_mbuf_copydata(ctx->om,0,len,p.data))return BLE_ATT_ERR_UNLIKELY;
  if(p.data[0]!=0x4B && len>5)return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
  Guard lock;
  if(!link.enabled||link.conn!=conn||link.closing)return BLE_ATT_ERR_WRITE_NOT_PERMITTED;
  if(len==1 && p.data[0]==8){
    link.closing=true;link.count=0;wipe(link.queue,sizeof link.queue);return 0;
  }
  if(p.data[0]<0x40 || p.data[0]>0x51 || !link.notify || !link.initial_read)return BLE_ATT_ERR_WRITE_NOT_PERMITTED;
  if(link.count>=6)return BLE_ATT_ERR_INSUFFICIENT_RES;
  link.queue[(link.head+link.count)%6]=p;
  ++link.count;
  return 0;
}
static void reset_link(){
  link.conn=NONE;link.count=0;link.notify=false;link.closing=false;
  link.initial_read=false;link.changed=false;
  wipe(link.queue,sizeof link.queue);
  link.frame.bytes[11]=link.frame.bytes[12]=link.frame.bytes[13]=0;
  ++link.session;
}
static int gap(ble_gap_event *ev,void*){
  if(ev->type==BLE_GAP_EVENT_CONNECT){
    {
      Guard lock;
      reset_link();
      if(ev->connect.status)return 0;
      link.conn=ev->connect.conn_handle;
      link.connected_at=millis();
      link.closing=!link.enabled || link.restarting;
      if(link.closing)return 0;
    }
    // The app always reads encrypted FFF1 first. Let the phone initiate
    // security on that read instead of sending a concurrent security request.
    ESP_LOGW("wechat","BLE link connected");
    return 0;
  }
  if(ev->type==BLE_GAP_EVENT_REPEAT_PAIRING){
    // No silent deletion of a phone's existing bond or retry loop.
    ESP_LOGW("wechat","BLE link repeat pairing rejected");
    return BLE_GAP_REPEAT_PAIRING_IGNORE;
  }
  if(ev->type==BLE_GAP_EVENT_ENC_CHANGE){
    ble_gap_conn_desc desc{};
    if(!ev->enc_change.status && !ble_gap_conn_find(ev->enc_change.conn_handle,&desc) &&
        desc.sec_state.encrypted && desc.sec_state.key_size==16)
      ESP_LOGW("wechat","BLE secure ok bonded=%d",int(desc.sec_state.bonded));
    else ESP_LOGW("wechat","BLE link encryption status=%d",ev->enc_change.status);
  }
  if(ev->type==BLE_GAP_EVENT_DISCONNECT)
    ESP_LOGW("wechat","BLE disconnect reason=%d",ev->disconnect.reason);
  Guard lock;
  switch(ev->type){
    case BLE_GAP_EVENT_ENC_CHANGE:
      if(ev->enc_change.conn_handle==link.conn && ev->enc_change.status)link.closing=true;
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
  // No keyboard/display. SC-only mode in this NimBLE release additionally
  // demands authenticated MITM, impossible with Just Works. Legacy pairing
  // is compiled out; ATT and callbacks both require 128-bit encryption.
  ble_hs_cfg.sm_io_cap=BLE_SM_IO_CAP_NO_IO;
  ble_hs_cfg.sm_sc=1;ble_hs_cfg.sm_sc_only=0;
  ble_hs_cfg.sm_mitm=0;ble_hs_cfg.sm_bonding=1;
  ble_hs_cfg.sm_our_key_dist=BLE_SM_PAIR_KEY_DIST_ENC|BLE_SM_PAIR_KEY_DIST_ID;
  ble_hs_cfg.sm_their_key_dist=BLE_SM_PAIR_KEY_DIST_ENC|BLE_SM_PAIR_KEY_DIST_ID;
  ble_hs_cfg.store_status_cb=ble_store_util_status_rr;
#if !CONFIG_BT_NIMBLE_HS_PVCY || !CONFIG_BT_NIMBLE_STATIC_TO_DYNAMIC
  ble_store_config_init();
#endif
  ble_hs_cfg.sync_cb=sync_host;
  ble_hs_cfg.reset_cb=[](int){Guard lock;link.ready=false;reset_link();};
  ble_svc_gap_init();ble_svc_gatt_init();
  chars[0].uuid=&uuid_read.u;chars[0].flags=BLE_GATT_CHR_F_READ|BLE_GATT_CHR_F_NOTIFY|BLE_GATT_CHR_F_READ_ENC|BLE_GATT_CHR_F_NOTIFY_INDICATE_ENC;
  chars[0].min_key_size=16;
  chars[0].access_cb=access_cb;chars[0].val_handle=&state_handle;
  chars[1].uuid=&uuid_write.u;chars[1].flags=BLE_GATT_CHR_F_WRITE|BLE_GATT_CHR_F_WRITE_NO_RSP|BLE_GATT_CHR_F_WRITE_ENC;
  chars[1].min_key_size=16;chars[1].access_cb=access_cb;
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
static void read_view(BC7215AClimate &ac,AppView &v,bool online) {
  v.match=ac.match_number();v.total=ac.match_total();
  v.count=ac.learned_count();v.source=ac.code_source();
  v.mijia=admin_mijia?admin_mijia->network_state():0;
  auto *mt=matter::global_matter_component;
  if(mt && mt->stack_started() && !mt->is_failed()){
    const bool open=online && mt->is_commissioning_window_open();
    v.matter=1|(open?2:0)|(mt->has_committed_fabric()?4:0);
    if(open){
      const char *digits=mt->ble_manual_code();
      const auto len=std::strlen(digits);
      if((len==11 || len==21) && std::strspn(digits,"0123456789")==len)
        std::memcpy(v.code,digits,len+1);
    }
  }
}
static void read_network(AppView &v) {
  auto *sta=wifi::global_wifi_component;
  if(!sta)return;
  char name[wifi::SSID_BUFFER_SIZE]{},address_buf[network::IP_ADDRESS_BUFFER_SIZE]{};
  v.set_name(sta->wifi_ssid_to(name));
  const auto ip=sta->wifi_sta_ip_addresses()[0];
  if(ip.is_set() && ip.is_ip4()){
    ip.str_to(address_buf);
    if(std::strlen(address_buf)<sizeof v.ip)std::memcpy(v.ip,address_buf,std::strlen(address_buf)+1);
  }
  v.rssi=sta->wifi_rssi();
}
}  // namespace wechat

bool BC7215AClimate::wechat_active() const {return radio_power::ble_active;}

bool BC7215AClimate::wechat_tick(bool enabled){
  namespace w=wechat;
  radio_power::ble_active=false;
  static bool initialized=false, failed=false;
  static unsigned sync_ticks=0, adv_errors=0;
  static bool level_applied=false,default_applied=false;
  static uint32_t last_power_attempt=0;
  static uint32_t power_session=0;
  if(!enabled) {
    sync_ticks=adv_errors=0;
    level_applied=false;
    radio_power::ble_error=false;
  }
  if(!initialized){
    if(!enabled)return true;
    // Do not call init a second time over a partially constructed controller.
    if(failed)return false;
    if(!w::init()){
      failed=true;
      ESP_LOGE("wechat","BLE init failed, restart required");
      return false;
    }
    initialized=true;
  }
  static bool meta_dirty=false,reboot_pending=false;
  static uint32_t last_poll=0;
  static w::AppView view{};
  auto &l=w::link;
  uint16_t conn;uint32_t session,connected_at;bool close,has=false;
  w::Packet pkt{};
  {
    w::Guard guard;
    if(l.restarting)enabled=false;
    l.enabled=enabled;
    if(!l.ready){
      if(!enabled || ++sync_ticks<80)return true;
      l.enabled=false;
      return false;
    }
    sync_ticks=0;
    conn=l.conn;session=l.session;connected_at=l.connected_at;
    if(!enabled){
      l.count=0;w::wipe(l.queue,sizeof l.queue);
      if(conn!=w::NONE)l.closing=true;
    }
    close=l.closing;
    if(enabled && !close && conn!=w::NONE && !reboot_pending && l.count){
      pkt=l.queue[l.head];w::wipe(&l.queue[l.head],sizeof pkt);l.head=(l.head+1)%6;--l.count;has=true;
    }
  }
  static uint8_t seq=0,op=0,rc=0;
  static uint32_t previous_session=0;
  const bool fresh=previous_session!=session;
  if(fresh || !enabled || close){
    previous_session=session;seq=op=rc=0;
    meta_dirty=reboot_pending=false;
  }
  if(!enabled && ble_gap_adv_active())ble_gap_adv_stop();
  if(close && conn!=w::NONE){ble_gap_terminate(conn,BLE_ERR_REM_USER_CONN_TERM);return true;}
  if(!enabled)return true;
  radio_power::ble_active=true;
  // Set the controller default before the first advertisement, then check
  // each new advertising instance and connection using its actual handle.
  if(!default_applied){
    default_applied=esp_ble_tx_power_set_enhanced(ESP_BLE_ENHANCED_PWR_TYPE_DEFAULT,0,ESP_PWR_LVL_N6)==ESP_OK;
  }
  const bool protected_link=w::secure(conn);
  if(conn!=w::NONE && !protected_link && millis()-connected_at>=10000U){
    // Free our single connection after abandoned/failed pairing.
    w::Guard guard;
    if(l.session==session)l.closing=true;
    return true;
  }
  if(has && !protected_link)has=false;
  if(has){
    ++seq;op=pkt.data[0];
    if(op>=0x45){
      if(op==0x51 && (pending_ || phase_==TX_ON || phase_==TX_OFF || phase_==TX_SETTINGS ||
                     phase_==TX_LEARNED || phase_==TX_LEARNED_GAP))rc=w::BUSY;
      else rc=w::app_command(*this,pkt.data,pkt.len);
      if(op==0x51 && !rc)reboot_pending=true;
    }
  }
  // Take the same STA snapshot as the web portal on the main loop. The
  // NimBLE thread only reads the locked frame, including for long reads.
  auto *network=wifi::global_wifi_component;
  const bool wifi_up=network && !network->is_disabled() && network->is_connected();
  w::Frame f;
  w::AppView next{};
  {
    std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
    const bool learning=is_learning(),matching=remote_pairing(),pairing=matching||learning;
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
    b[6]=(paired_ok_?1:0)|(known_?2:0)|((tx||pending_||pairing)?4:0)|(learning?8:0)|
         (matching?16:0)|(wifi_up?w::WIFI_CONNECTED:0)|((learning&&has_learning_sample())?64:0);
    f.set_environment(current_temperature,current_humidity);
    // The client checks err before it checks pairing and learning.
    b[10]=pairing && err==w::BUSY ? uint8_t(w::OK) : uint8_t(err);
    b[11]=seq;b[12]=op;b[13]=rc;
    w::read_view(*this,next,wifi_up);
  }
  const bool refresh_net=fresh || has || !last_poll || millis()-last_poll>=2000;
  if(wifi_up){
    if(refresh_net || !view.ssid[0]){
      w::read_network(next);last_poll=millis();
    }else{
      std::memcpy(next.ssid,view.ssid,sizeof next.ssid);
      std::memcpy(next.ip,view.ip,sizeof next.ip);next.rssi=view.rssi;
    }
  }
  if(!fresh && protected_link && (next.source!=view.source || next.count!=view.count ||
      next.match!=view.match || next.total!=view.total || next.mijia!=view.mijia ||
      next.matter!=view.matter || std::strcmp(next.ip,view.ip) || std::strcmp(next.ssid,view.ssid)))meta_dirty=true;
  view=next;
  bool notify,subscribed;
  {
    w::Guard guard;
    if(l.session!=session||l.closing)return true;
    subscribed=l.initial_read && l.notify && protected_link;
    notify=subscribed&&(l.changed||memcmp(l.frame.bytes,f.bytes,sizeof f)!=0);
    if ((l.frame.bytes[6]^f.bytes[6])&0x19 || l.frame.bytes[10]!=f.bytes[10])meta_dirty=subscribed;
    l.frame=f;l.view=view;if(subscribed)l.changed=false;
  }
  const bool new_adv=conn==w::NONE && !ble_gap_adv_active();
  if(conn==w::NONE){
    const int adv_rc=new_adv?w::advertise():0;
    if(adv_rc){
      radio_power::ble_active=false;
      if(++adv_errors>=50){
        ESP_LOGE("wechat","BLE advertising failed rc=%d, retrying",adv_rc);
        adv_errors=0;
        return false;
      }
      return true;
    }
    adv_errors=0;
  }
  const bool new_target=new_adv || session!=power_session;
  if(new_target || (!level_applied && (!radio_power::ble_error || millis()-last_power_attempt>=1000U))){
    power_session=session;
    last_power_attempt=millis();
    const auto kind=conn==w::NONE ? ESP_BLE_ENHANCED_PWR_TYPE_ADV : ESP_BLE_ENHANCED_PWR_TYPE_CONN;
    const uint16_t handle=conn==w::NONE ? 0 : conn;
    const int error=esp_ble_tx_power_set_enhanced(kind,handle,ESP_PWR_LVL_N6);
    const auto actual=esp_ble_tx_power_get_enhanced(kind,handle);
    level_applied=error==ESP_OK && actual==ESP_PWR_LVL_N6;
    const bool prior_error=radio_power::ble_error.exchange(!level_applied);
    if(level_applied){
      if(conn==w::NONE) ESP_LOGW("wechat","BLE ready advertising level=-6");
      else ESP_LOGW("wechat","BLE connected level=-6");
    }else if(!prior_error || new_target){
      ESP_LOGW("wechat","BLE TX setting failed rc=%d index=%d",error,int(actual));
    }
  }
  if(conn==w::NONE)return true;
  if(notify){
    os_mbuf *om=ble_hs_mbuf_from_flat(f.bytes,sizeof f);
    if(!om||ble_gatts_notify_custom(conn,w::state_handle,om)){
      w::Guard guard;if(l.session==session)l.changed=true;
    }else if(reboot_pending){
      // No reset before the acknowledgement. Use normal ESPHome shutdown,
      // preserving saved settings. BLE starts again at boot.
      {w::Guard guard;if(l.session!=session || l.closing)return true;l.closing=l.restarting=true;}
      reboot_pending=false;
      set_timeout("wx_restart",800,[](){App.safe_reboot();});
    }
  }else if(subscribed && meta_dirty){
    // The client parses a JSON notification as a refresh, not as an ACK.
    // Never send a partial object. Small MTUs can still use the Refresh button.
    const uint16_t mtu=ble_att_mtu(conn);
    char json[384];
    const int len=mtu>=128?view.format(json,mtu-2<sizeof json?mtu-2:sizeof json,w::address,f,false):-1;
    meta_dirty=false;
    if(len>0){
      os_mbuf *om=ble_hs_mbuf_from_flat(json,len);
      if(!om || ble_gatts_notify_custom(conn,w::state_handle,om))meta_dirty=true;
      w::wipe(json,sizeof json);
    }
  }
  return true;
}
}  // namespace esphome::bc7215a
