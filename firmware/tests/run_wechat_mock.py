"""Native BLE test. Arguments: zig executable and optional JSON vector output path."""
import pathlib,sys,subprocess,tempfile,json
root=pathlib.Path(__file__).resolve().parents[1]/'components'/'bc7215a'
code=(root/'wechat.cpp').read_text(encoding='utf-8-sig')
config=(root.parents[1]/'bc7215-gen2.yaml').read_text('utf8')
for k,v in [('SM_SC','y'),('SM_LEGACY','n'),('SM_SC_ONLY','0'),('NVS_PERSIST','y'),('MAX_BONDS','3')]:
 assert 'CONFIG_BT_NIMBLE_'+k+': "'+v+'"' in config
assert 'ble_gap_security_initiate(' not in code
code=code[code.index('namespace esphome::bc7215a'):]
h=r'''
#include "wechat_view.h"
#include "radio_power.h"
enum esp_power_level_t {ESP_PWR_LVL_N6=-6,ESP_PWR_LVL_N0=0,ESP_PWR_LVL_P9=9};
enum{ESP_BLE_ENHANCED_PWR_TYPE_DEFAULT=2,ESP_BLE_ENHANCED_PWR_TYPE_ADV=0,ESP_BLE_ENHANCED_PWR_TYPE_CONN=1};
static bool mismatch=false;
static int power_calls,tx_mode=-1,tx_handle=-1,level;
int esp_ble_tx_power_set_enhanced(int mode,int handle,esp_power_level_t n){
 ++power_calls;tx_mode=mode;tx_handle=handle;level=n;return 0;
}
esp_power_level_t esp_ble_tx_power_get_enhanced(int,int){return mismatch?ESP_PWR_LVL_P9:static_cast<esp_power_level_t>(level);}
#include <cstdio>
#include <cstring>
#include <cassert>
#include <mutex>
#include <array>

static int reboots=0,scheduled=0;
struct MockApp { void safe_reboot(){++reboots;} } App;
static void (*deferred)()=nullptr;
static int mtu=185;
int ble_att_mtu(int conn){return mtu;}
namespace esphome::network {
constexpr int IP_ADDRESS_BUFFER_SIZE=40;
struct Addr {
 bool is_set()const{return true;}
 bool is_ip4()const{return true;}
 void str_to(char *out)const{std::strcpy(out,"192.0.2.10");}
};
}
namespace esphome::matter {
struct Stub {
 bool on=false,fabric=false,open=false;
 bool stack_started()const{return on;}
 bool is_failed()const{return false;}
 bool is_commissioning_window_open()const{return open;}
 bool has_committed_fabric()const{return fabric;}
 const char* ble_manual_code()const{return "00000000000";}
} mt;
auto *global_matter_component=&mt;
}
namespace esphome::wifi {
constexpr int SSID_BUFFER_SIZE=33;
struct Station {
 bool disabled=true,connected=false;
 const char *wifi_ssid_to(char *p)const{return u8"測試 \"room\"\\A";}
 std::array<network::Addr,1> wifi_sta_ip_addresses(){return {};}
 int8_t wifi_rssi()const{return -67;}
 bool is_disabled() const{return disabled;}
 bool is_connected() const{return connected;}
} station;
Station *global_wifi_component=&station;
}
namespace esphome::bc7215a {
namespace wechat {
constexpr unsigned APP_PACKET_MAX=99;
struct MJ { uint8_t value=4; uint8_t network_state(){return value;} } mj;
auto *admin_mijia=&mj;
}
struct S{int power=1,mode=1,temperature=25,fan=3;};
struct BC7215AClimate {
 std::recursive_mutex learning_mutex_;
 enum P {LISTEN,FAULT,TX_ON,TX_OFF,TX_SETTINGS,TX_LEARNED,TX_LEARNED_GAP} phase_=LISTEN;
 bool paired_ok_=true,known_=true,pending_=false,rx_recovery_stage_=false;
 float current_temperature=26,current_humidity=58;
 S current_,desired_,active_;
 int commands=0;
 bool wechat_tick(bool);
 bool wechat_active() const;
 bool learning=false,pairing=false,sample=false;
 bool remote_pairing(){return pairing;}
 bool is_learning(){return learning;}
 bool has_learning_sample(){return sample;}
 unsigned learned_count(){return 2;}
 unsigned code_source(){return 0;}
 int match_number(){return 1;}
 int match_total(){return 6;}
 void set_timeout(const char*,int ms,void(*fn)()){assert(ms>=500);++scheduled;deferred=fn;}
 bool request_external_control(int power,int mode,float temp,int fan){
  ++commands;desired_=current_;pending_=true;
  if(power>=0)desired_.power=power;if(mode>=0)desired_.mode=mode;
  if(!std::isnan(temp))desired_.temperature=temp;if(fan>=0)desired_.fan=fan;return true;
 }
};
}
namespace esphome::bc7215a::wechat {
int executed=0;
uint8_t app_command(BC7215AClimate &,const uint8_t *d,uint8_t n){
 ++executed;
 if (d[0]==0x4b) {assert(n==99 && d[1]==32 && d[34]==64);return 0;}
 return n==1?0:1;
}
}
struct ble_gap_conn_desc{struct {bool encrypted;int key_size;unsigned bonded;}sec_state;};
#define CONFIG_BT_NIMBLE_HS_PVCY 1
#define CONFIG_BT_NIMBLE_STATIC_TO_DYNAMIC 1
enum {BLE_SM_PAIR_KEY_DIST_ENC=1,BLE_SM_PAIR_KEY_DIST_ID=2,BLE_GAP_EVENT_REPEAT_PAIRING=99,BLE_GAP_REPEAT_PAIRING_IGNORE=2,BLE_GATT_CHR_F_NOTIFY_INDICATE_ENC=0x8000};
static void ble_store_util_status_rr(){}
static bool encrypted=false;
static int initiations=0,key_size=16;
enum{BLE_HS_EALREADY=2,BLE_SM_IO_CAP_NO_IO=3};
int ble_gap_conn_find(int handle,ble_gap_conn_desc*info){
 assert(handle==5);info->sec_state={encrypted,key_size};return 0;
}
static int ble_gap_security_initiate(int h){assert(h==5);initiations++;return 0;}
static uint32_t now=100;
static uint32_t millis(){return now;}
#define ESP_LOGE(...)
#define ESP_LOGW(...)
enum{MALLOC_CAP_INTERNAL=1,MALLOC_CAP_8BIT=2};
#define BLE_UUID16_INIT(x) {x}
using portMUX_TYPE=int;
const int portMUX_INITIALIZER_UNLOCKED=0;
void portENTER_CRITICAL(int*){}void portEXIT_CRITICAL(int*){}
struct ble_uuid16_t{int u;};
struct os_mbuf{uint8_t v[550];int n;};
struct ble_gatt_access_ctxt{int op,offset;os_mbuf *om;};
struct ble_gap_event{int type;struct{int status;uint16_t conn_handle;}connect;struct{int attr_handle,cur_notify;}subscribe;struct{int status;uint16_t conn_handle;}enc_change;};
struct ble_gatt_chr_def{int *uuid;int flags;int min_key_size;int(*access_cb)(uint16_t,uint16_t,ble_gatt_access_ctxt*,void*);uint16_t *val_handle;};
struct ble_gatt_svc_def{int type;int*uuid;ble_gatt_chr_def *characteristics;};
struct ble_hs_adv_fields{int flags;uint8_t *name;int name_len,name_is_complete;ble_uuid16_t *uuids16;int num_uuids16,uuids16_is_complete;};
struct ble_gap_adv_params{int conn_mode,disc_mode,itvl_min,itvl_max;};
struct{void(*sync_cb)();void(*reset_cb)(int);int sm_io_cap,sm_sc,sm_sc_only,sm_mitm,sm_bonding,sm_our_key_dist,sm_their_key_dist;void(*store_status_cb)();}ble_hs_cfg;
constexpr int BLE_GATT_CHR_F_READ_ENC=512,BLE_GATT_CHR_F_WRITE_ENC=4096;
enum{ESP_OK=0,BLE_ATT_ERR_INSUFFICIENT_ENC,BLE_GATT_ACCESS_OP_READ_CHR,BLE_GATT_ACCESS_OP_WRITE_CHR,BLE_ATT_ERR_INVALID_OFFSET,
BLE_ATT_ERR_INSUFFICIENT_RES,BLE_ATT_ERR_UNLIKELY,BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN,BLE_ATT_ERR_WRITE_NOT_PERMITTED,
BLE_GAP_EVENT_CONNECT,BLE_GAP_EVENT_DISCONNECT,BLE_GAP_EVENT_SUBSCRIBE,BLE_GAP_EVENT_ENC_CHANGE,BLE_GATT_CHR_F_READ,BLE_GATT_CHR_F_NOTIFY,
BLE_GATT_CHR_F_WRITE,BLE_GATT_CHR_F_WRITE_NO_RSP,BLE_GATT_SVC_TYPE_PRIMARY,BLE_HS_ADV_F_DISC_GEN,
BLE_HS_ADV_F_BREDR_UNSUP,BLE_GAP_CONN_MODE_UND,BLE_GAP_DISC_MODE_GEN,BLE_HS_FOREVER,BLE_ERR_REM_USER_CONN_TERM};
int OS_MBUF_PKTLEN(os_mbuf*m){return m->n;}
int os_mbuf_append(os_mbuf*m,const void*p,int n){memcpy(m->v,p,n);m->n=n;return 0;}
int os_mbuf_copydata(os_mbuf*m,int,int n,void*p){memcpy(p,m->v,n);return 0;}
bool adv=false,closing=false;
static int notices=0;
os_mbuf packet;
os_mbuf* ble_hs_mbuf_from_flat(void*d,int n){os_mbuf_append(&packet,d,n);return &packet;}
bool refuse=false;
int ble_gatts_notify_custom(int,int,os_mbuf*m){assert(m->n==14||(m->n<=mtu-3 && m->v[0]==123 && m->v[m->n-1]==125));if(refuse)return 1;notices++;return 0;}
int ble_hs_id_infer_auto(int,uint8_t*){return 0;}
int ble_hs_id_copy_addr(int,uint8_t*a,void*){memset(a,0xab,6);return 0;}
void ble_svc_gap_device_name_set(char*s){assert(!strcmp(s,"BCAC-ABAB"));}
int nimble_port_init(){return 0;} void nimble_port_run(){} void nimble_port_freertos_deinit(){}
void nimble_port_freertos_init(void(*)(void*)){ble_hs_cfg.sync_cb();}
void ble_svc_gap_init(){} void ble_svc_gatt_init(){}
int ble_gatts_count_cfg(ble_gatt_svc_def*s){assert(*s->uuid==0xfff0);return 0;}
int ble_gatts_add_svcs(ble_gatt_svc_def*s){*s->characteristics->val_handle=100;return 0;}
bool ble_gap_adv_active(){return adv;}void ble_gap_adv_stop(){adv=false;}
void ble_gap_terminate(int,int){closing=true;}
int ble_gap_adv_set_fields(ble_hs_adv_fields*f){assert(f->uuids16->u==0xfff0);return 0;}
int adv_rc=0;
int ble_gap_adv_start(int,void*,int,ble_gap_adv_params*,int(*)(ble_gap_event*,void*),void*){adv=!adv_rc;return adv_rc;}
'''
test=r'''
using namespace esphome::bc7215a;
void event(int n){
 ble_gap_event e{n,{0,5},{100,1}};wechat::gap(&e,nullptr);
}
int send(int a,int b=-1){
 os_mbuf m{{uint8_t(a),uint8_t(b)},b<0?1:2};
 ble_gatt_access_ctxt ctx{BLE_GATT_ACCESS_OP_WRITE_CHR,0,&m};return wechat::access_cb(5,101,&ctx,nullptr);
}
int put(std::initializer_list<uint8_t> d){
 os_mbuf m{}; m.n=d.size();memcpy(m.v,d.begin(),m.n);
 ble_gatt_access_ctxt ctx{BLE_GATT_ACCESS_OP_WRITE_CHR,0,&m};return wechat::access_cb(5,101,&ctx,nullptr);
}
// Mirror the ESP-IDF ATT pre-callback check for an encrypted characteristic.
// Just Works establishes encryption but cannot provide numeric comparison.
bool att_ok(bool authenticated){
 return encrypted && key_size==wechat::chars[0].min_key_size &&
   (!ble_hs_cfg.sm_sc_only || authenticated);
}
void first_read(BC7215AClimate& ac){
 assert(!wechat::link.initial_read && att_ok(false));
 int start=notices;
 os_mbuf buf{};
 ble_gatt_access_ctxt ctx{BLE_GATT_ACCESS_OP_READ_CHR,0,&buf};
 do {
   assert(!wechat::access_cb(5,100,&ctx,nullptr));
   ctx.offset+=mtu-1;
   if(ctx.offset<buf.n){
     assert(!wechat::link.initial_read && send(0x51));ac.wechat_tick(true);assert(notices==start);
   }
 }while(ctx.offset<buf.n);
 assert(wechat::link.initial_read && buf.n<=512);
}
int main(){
 BC7215AClimate ac;
 ac.wechat_tick(false);assert(!adv&&!power_calls&&!radio_power::ble_active);
 ac.wechat_tick(true);assert(adv&&level==-6&&tx_mode==0&&tx_handle==0);
 now+=900001;ac.wechat_tick(true);assert(adv&&ac.wechat_active()&&level==-6);
 adv=false;mismatch=true;ac.wechat_tick(true);assert(adv&&radio_power::ble_error);
 const int count=power_calls;mismatch=false;now+=999;ac.wechat_tick(true);assert(power_calls==count);
 now+=1;ac.wechat_tick(true);assert(!radio_power::ble_error&&power_calls==count+1&&level==-6);
 adv=false;event(BLE_GAP_EVENT_CONNECT);
 assert(initiations==0 && ble_hs_cfg.sm_sc && !ble_hs_cfg.sm_sc_only && !ble_hs_cfg.sm_mitm);
 assert(ble_hs_cfg.sm_bonding && ble_hs_cfg.sm_our_key_dist==3 && ble_hs_cfg.sm_their_key_dist==3);
 assert(ble_hs_cfg.store_status_cb && (wechat::chars[0].flags&BLE_GATT_CHR_F_NOTIFY_INDICATE_ENC));
 event(BLE_GAP_EVENT_SUBSCRIBE);ac.wechat_tick(true);assert(notices==0 && initiations==0);
 assert((wechat::chars[0].flags & BLE_GATT_CHR_F_READ_ENC) && wechat::chars[0].min_key_size==16);
 assert((wechat::chars[1].flags & BLE_GATT_CHR_F_WRITE_ENC) && wechat::chars[1].min_key_size==16);
 os_mbuf early{};ble_gatt_access_ctxt first{BLE_GATT_ACCESS_OP_READ_CHR,0,&early};
 assert(wechat::access_cb(5,100,&first,nullptr)==BLE_ATT_ERR_INSUFFICIENT_ENC);
 assert(send(0x4E)&&send(0x51)&&put({0x4B,1,65,0}));
 encrypted=true;key_size=12;assert(send(0x45)&&wechat::access_cb(5,100,&first,nullptr));
 assert(!att_ok(false));key_size=16;
 ble_hs_cfg.sm_sc_only=1;assert(!att_ok(false));ble_hs_cfg.sm_sc_only=0;
 assert(att_ok(false));ac.wechat_tick(true);assert(!notices && send(0x51));
 first_read(ac);ac.wechat_tick(true);assert(notices==1);
 puts("PASS encrypted Just Works, protected subscription, store configuration, no duplicate pairing or early notification");
 puts("PASS encrypted bootstrap, key size, no unprotected notifications or configuration writes");
 assert(tx_mode==1&&tx_handle==5&&level==-6&&radio_power::ble_active);
 auto &sta=esphome::wifi::station;
 auto check=[&](bool online,int n){
   ac.wechat_tick(true);
   assert(notices==n && packet.n==14 && packet.v[6]==(online?35:3) && packet.v[11]==0);
   os_mbuf buf{};ble_gatt_access_ctxt ctx{BLE_GATT_ACCESS_OP_READ_CHR,0,&buf};
   assert(!wechat::access_cb(5,100,&ctx,nullptr));assert(buf.n<=512&&buf.v[buf.n-1]=='}');
   assert(strstr((char*)buf.v,online?"\"flags\":35":"\"flags\":3"));
   assert(strstr((char*)buf.v,"\"fw\":\"2.2.29\""));
   assert(!strstr((char*)buf.v,"\"mg\"") && !strstr((char*)buf.v,"\"wifi\""));
   assert(!strstr((char*)buf.v,"\"prov\"") && strstr((char*)buf.v,"\"m_code\":\"\""));
   std::printf("VECTOR %s ",(char*)buf.v);
   for (int i=0;i<packet.n;++i)std::printf("%02x",unsigned(packet.v[i]));
   std::puts("");
 };
 mtu=23;check(false,1);sta.disabled=false;check(false,1); // AP alone
 sta.connected=true;check(true,2);check(true,2);
 sta.connected=false;check(false,3);sta.connected=true;check(true,4);
 sta.disabled=true;check(false,5); // even with a stale connected cache
 sta.connected=false;
 puts("PASS BLE Wi-Fi Read + Notify: offline / AP / STA / unchanged / reconnect / disabled, 14 bytes, no fake ACK");
 static_assert(radio_power::ble==0);
 now+=86400000U;ac.wechat_tick(true);assert(tx_mode==1&&level==-6&&tx_handle==5&&!closing);
 puts("PASS BLE power: fixed low at boot, after 15 min advertising and after 24h connected, with readback retry");
 os_mbuf m{};ble_gatt_access_ctxt ctx{BLE_GATT_ACCESS_OP_READ_CHR,0,&m};
 assert(!wechat::access_cb(5,100,&ctx,nullptr));assert(m.n<=512&&strstr((char*)m.v,"BC7215-C3"));
 assert(send(0x02));assert(!send(0x42,31));ac.wechat_tick(true);
 assert(!ac.commands&&packet.v[13]==2);
 ac.paired_ok_=false;assert(!send(0x40,1));ac.wechat_tick(true);
 assert(!ac.commands&&packet.v[13]==3);
 ac.paired_ok_=true;assert(!send(0x42,26));ac.wechat_tick(true);
 assert(ac.commands==1&&packet.v[4]==26&&packet.v[6]==7&&packet.v[13]==0);
 ac.pending_=false;ac.current_.temperature=24;ac.wechat_tick(true);
 assert(packet.v[4]==24&&packet.v[6]==3);
 auto cmd=[&](std::initializer_list<uint8_t> d,int result){
  assert(!put(d));uint8_t seq=wechat::link.frame.bytes[11];
  ac.wechat_tick(true);
  assert(packet.n==14&&packet.v[11]==uint8_t(seq+1)&&packet.v[12]==*d.begin()&&packet.v[13]==result);
 };
 assert(put({}) && put({0x55,1}) && put({0x54}) && put({0x49,1,2,3,4,5}));
 cmd({0x45},0);cmd({0x46},0);cmd({0x47},0);
 assert(wechat::executed==3 && ac.commands==1);
 ac.pairing=true;ac.paired_ok_=false;ac.wechat_tick(true);
 assert((packet.v[6]&0x7c)==20 && packet.v[10]==0);
 ac.pairing=false;ac.learning=true;ac.wechat_tick(true);
 assert((packet.v[6]&0x7c)==12 && packet.v[10]==0);
 ac.sample=true;ac.wechat_tick(true);assert((packet.v[6]&0x78)==72);
 ac.paired_ok_=true;ac.sample=ac.learning=false;ac.wechat_tick(true);
 assert(packet.v[6]==3);
 os_mbuf config{};config.v[0]=0x4b;config.v[1]=32;config.v[34]=64;
 config.n=100;ble_gatt_access_ctxt write{BLE_GATT_ACCESS_OP_WRITE_CHR,0,&config};
 assert(wechat::access_cb(5,101,&write,nullptr));config.n=99;
 assert(!wechat::access_cb(5,101,&write,nullptr));ac.wechat_tick(true);
 assert(packet.v[12]==0x4b && packet.v[13]==0);
 assert(wechat::link.count==0);
 for(auto &item:wechat::link.queue)for(auto byte:item.data)assert(!byte);
 puts("PASS original opcode acknowledgements, pairing/learning/sample flags and 99-byte Wi-Fi transport");
 mtu=247;sta.disabled=false;sta.connected=true;auto &mt=esphome::matter::mt;mt.on=mt.open=true;
 ac.wechat_tick(true);assert(packet.n==14);
 ac.wechat_tick(true);assert(packet.n<=244 && packet.v[0]==123);
 packet.v[packet.n]=0;assert(strstr((char*)packet.v,"\"ip\"") && strstr((char*)packet.v,"\"ssid\""));
 char compact[512]{};
 assert(wechat::link.view.format(compact,190,"AB:AB:AB:AB:AB:AB",wechat::link.frame,false)==-1);
 puts("PASS compact metadata preserves Wi-Fi details, no partial notification at small MTUs");
 os_mbuf manual{};ctx.om=&manual;assert(!wechat::access_cb(5,100,&ctx,nullptr));
 assert(strstr((char*)manual.v,"00000000000"));mt.open=false;mt.fabric=true;
 ac.wechat_tick(true);
 os_mbuf part{};ctx.offset=120;ctx.om=&part;assert(!wechat::access_cb(5,100,&ctx,nullptr));
 assert(part.n==manual.n && !memcmp(manual.v,part.v,part.n));
 ctx.offset=0;part={};assert(!wechat::access_cb(5,100,&ctx,nullptr));
 assert(strstr((char*)part.v,"\"m_code\":\"\"") && !strstr((char*)part.v,"00000000000"));
 assert(!send(0x42,29));assert(!send(8));ac.wechat_tick(true);assert(closing&&ac.commands==1);
 event(BLE_GAP_EVENT_DISCONNECT);ac.wechat_tick(true);assert(adv);
 adv=false;closing=false;event(BLE_GAP_EVENT_CONNECT);
 ctx.offset=64;assert(wechat::access_cb(5,100,&ctx,nullptr)==BLE_ATT_ERR_INVALID_OFFSET);
 assert(send(0x51));event(BLE_GAP_EVENT_SUBSCRIBE);ac.wechat_tick(true);assert(send(0x51));first_read(ac);ac.wechat_tick(true);
 assert(packet.n==14 && packet.v[11]==0);
 puts("PASS Matter visibility, long-read isolation, early writes refused and disconnect cancels queued command");
 refuse=true;assert(!send(0x51));ac.wechat_tick(true);assert(!scheduled && !reboots);
 refuse=false;ac.wechat_tick(true);assert(scheduled==1 && !reboots && deferred && packet.v[12]==0x51);
 ac.wechat_tick(true);assert(closing);
 event(BLE_GAP_EVENT_DISCONNECT);ac.wechat_tick(true);assert(!adv && !radio_power::ble_active);
 deferred();assert(reboots==1);wechat::link.restarting=false;closing=false;
 ac.wechat_tick(true);assert(adv);adv=false;
 event(BLE_GAP_EVENT_CONNECT);event(BLE_GAP_EVENT_SUBSCRIBE);first_read(ac);ac.wechat_tick(true);
 assert(!send(0x40,0));ac.wechat_tick(false);assert(closing&&ac.commands==1);
 event(BLE_GAP_EVENT_DISCONNECT);ac.wechat_tick(false);assert(!adv&&!radio_power::ble_active);
 puts("PASS reboot deferred until successful ACK and shutdown cancels pending writes");
 adv_rc=7;for(int i=0;i<49;++i)assert(ac.wechat_tick(true));assert(!ac.wechat_tick(true));
 assert(wechat::link.enabled&&!radio_power::ble_active);adv_rc=0;assert(ac.wechat_tick(true)&&adv&&level==-6);
 puts("PASS fixed low BLE, advertising, connected, reboot, advertising failure and automatic recovery");
 encrypted=false;adv=closing=false;event(BLE_GAP_EVENT_CONNECT);
 ble_gap_event enc{};enc.type=BLE_GAP_EVENT_REPEAT_PAIRING;
 assert(wechat::gap(&enc,nullptr)==BLE_GAP_REPEAT_PAIRING_IGNORE);
 enc.type=BLE_GAP_EVENT_ENC_CHANGE;enc.enc_change={7,3};
 wechat::gap(&enc,nullptr);assert(!wechat::link.closing);
 enc.enc_change={0,5};wechat::gap(&enc,nullptr);assert(!wechat::link.closing);
 enc.enc_change.status=7;wechat::gap(&enc,nullptr);ac.wechat_tick(true);assert(closing);
 event(BLE_GAP_EVENT_DISCONNECT);ac.wechat_tick(true);assert(adv);
 adv=closing=false;now=0xfffffff0u;event(BLE_GAP_EVENT_CONNECT);
 now+=9999;ac.wechat_tick(true);assert(!wechat::link.closing);
 now+=1;ac.wechat_tick(true);ac.wechat_tick(true);assert(closing);
 event(BLE_GAP_EVENT_DISCONNECT);ac.wechat_tick(true);assert(adv);
 puts("PASS phone-initiated encryption, failed and abandoned pairing, timer wrap and re-advertising");
 puts("PASS: GATT, watchdog, queue, status, failure, disconnect and gate");
}
'''
with tempfile.TemporaryDirectory() as td:
 file=pathlib.Path(td)/'ble.cpp'
 file.write_text(h+code+test,encoding='utf8')
 exe=file.with_suffix('.exe')
 subprocess.run([sys.argv[1],'c++','-std=c++17','-I',str(root),str(file),'-o',str(exe)],check=True)
 run=subprocess.run([str(exe)],capture_output=True,text=True,encoding="utf8")
 if run.returncode:print(run.stderr);run.check_returncode()
 samples=[]
 for line in run.stdout.splitlines():
  if line.startswith("VECTOR "):
   read,notify=line[7:].rsplit(' ',1)
   assert len(read.encode("utf8"))<=512 and len(notify)==28
   samples.append([json.loads(read),notify])
  else:print(line)
 assert [bool(s[0]["flags"]&32) for s in samples]==[0,0,1,1,0,1,0]
 assert samples[2][0]["ssid"]=='測試 "room"\\A' and samples[0][0]["ssid"]==""
 if len(sys.argv)>2:pathlib.Path(sys.argv[2]).write_text(json.dumps(samples),encoding='utf8')
