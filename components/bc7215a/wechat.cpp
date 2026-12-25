#include "bc7215a_climate.h"
#include "wechat_protocol.h"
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
struct Packet {uint8_t len, data[5];};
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
    static char json[220];
    if(ctx->offset==0){
      Frame f;
      {Guard lock; f=link.frame;}
      auto b=f.bytes;
      snprintf(json,sizeof json,
        "{\"fw\":\"2.2.7\",\"mac\":\"%s\",\"type\":%u,\"model\":\"BC7215-C3\",\"p\":%u,\"mode\":%u,\"temp\":%u,\"fan\":%u,\"flags\":%u,\"t10\":%d,\"rh\":%u,\"err\":%u,\"seq\":%u,\"op\":%u,\"rc\":%u}",
        address,TYPE,b[2],b[3],b[4],b[5],b[6],int(int16_t(b[7]|(b[8]<<8))),b[9],b[10],b[11],b[12],b[13]);
    }
    if(ctx->offset>strlen(json))return BLE_ATT_ERR_INVALID_OFFSET;
    return os_mbuf_append(ctx->om,json,strlen(json))?BLE_ATT_ERR_INSUFFICIENT_RES:0;
  }
  if(ctx->op!=BLE_GATT_ACCESS_OP_WRITE_CHR)return BLE_ATT_ERR_UNLIKELY;
  unsigned len=OS_MBUF_PKTLEN(ctx->om);
  if(!len||len>5)return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
  Packet p{};p.len=len;
  if(os_mbuf_copydata(ctx->om,0,len,p.data))return BLE_ATT_ERR_UNLIKELY;
  if(len==1 && p.data[0]==8){
    Guard lock;link.closing=true;link.count=0;return 0;
  }
  if(p.data[0]<0x40 || p.data[0]>0x7f)return BLE_ATT_ERR_WRITE_NOT_PERMITTED;
  Guard lock;
  if(!link.enabled||link.conn!=conn||link.closing)return BLE_ATT_ERR_WRITE_NOT_PERMITTED;
  if(link.count>=6)return BLE_ATT_ERR_INSUFFICIENT_RES;
  link.queue[(link.head+link.count)%6]=p;
  ++link.count;
  return 0;
}
static void reset_link(){
  link.conn=NONE;link.count=0;link.notify=false;link.closing=false;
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
}  // namespace wechat

bool BC7215AClimate::wechat_tick(bool enabled){
  namespace w=wechat;
  static bool initialized=false, failed=false;
  static unsigned sync_ticks=0, adv_errors=0;
  if(!enabled) sync_ticks=adv_errors=0;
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
  auto &l=w::link;
  uint16_t conn;uint32_t session;bool close,has=false;
  w::Packet pkt{};
  {
    w::Guard guard;
    l.enabled=enabled;
    if(!l.ready){
      if(!enabled || ++sync_ticks<80)return true;
      l.enabled=false;
      return false;
    }
    sync_ticks=0;
    conn=l.conn;session=l.session;
    if(!enabled){l.count=0;if(conn!=w::NONE)l.closing=true;}
    close=l.closing;
    if(enabled && !close && conn!=w::NONE && l.count){
      pkt=l.queue[l.head];l.head=(l.head+1)%6;--l.count;has=true;
    }
  }
  if(!enabled && ble_gap_adv_active())ble_gap_adv_stop();
  if(close && conn!=w::NONE){ble_gap_terminate(conn,BLE_ERR_REM_USER_CONN_TERM);return true;}
  if(!enabled)return true;
  static uint8_t seq=0,op=0,rc=0;
  static uint32_t previous_session=0;
  if(previous_session!=session){previous_session=session;seq=op=rc=0;}
  w::Frame f;
  {
    std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
    bool pairing=is_pairing()||is_learning();
    auto err=phase_==FAULT?w::IR_FAULT:pairing||rx_recovery_stage_?w::BUSY:!paired_ok_?w::NO_REMOTE:w::OK;
    if(has){
      ++seq;op=pkt.data[0];w::Command c;
      rc=w::parse(pkt.data,pkt.len,c);
      if(!rc)rc=err;
      if(!rc&&!request_external_control(c.power,c.mode,c.temp<0?NAN:float(c.temp),c.fan))rc=w::BUSY;
    }
    const bool tx=phase_==TX_ON||phase_==TX_OFF||phase_==TX_SETTINGS||phase_==TX_LEARNED||phase_==TX_LEARNED_GAP;
    auto s=pending_?desired_:tx?active_:current_;
    auto b=f.bytes;
    b[2]=s.power;b[3]=s.mode;b[4]=s.temperature;b[5]=s.fan;
    b[6]=(paired_ok_?1:0)|(known_?2:0)|((tx||pending_)?4:0)|(pairing?8:0);
    f.set_environment(current_temperature,current_humidity);
    b[10]=err;b[11]=seq;b[12]=op;b[13]=rc;
  }
  bool notify;
  {
    w::Guard guard;
    if(l.session!=session||l.closing)return true;
    notify=l.notify&&(l.changed||memcmp(l.frame.bytes,f.bytes,sizeof f)!=0);
    l.frame=f;l.changed=false;
  }
  if(conn==w::NONE){
    // 100 ms check also covers the 5 s advertising watchdog.
    const int rc=ble_gap_adv_active()?0:w::advertise();
    if(!rc)adv_errors=0;
    else if(++adv_errors>=50){
      ESP_LOGE("wechat","BLE advertising failed rc=%d; closing gate",rc);
      w::Guard guard;l.enabled=false;
      return false;
    }
  }else if(notify){
    os_mbuf *om=ble_hs_mbuf_from_flat(f.bytes,sizeof f);
    if(!om||ble_gatts_notify_custom(conn,w::state_handle,om)){
      w::Guard guard;l.changed=true;
    }
  }
  return true;
}
}  // namespace esphome::bc7215a
