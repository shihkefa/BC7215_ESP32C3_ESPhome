"""Native BLE test. Optional second argument: Node executable to replay the actual frames through the mini program."""
import pathlib,sys,subprocess,tempfile,json
root=pathlib.Path(__file__).resolve().parents[1]/'components'/'bc7215a'
code=(root/'wechat.cpp').read_text(encoding='utf-8-sig')
code=code[code.index('namespace esphome::bc7215a'):]
h=r'''
#include "wechat_protocol.h"
#include "radio_power.h"
enum esp_power_level_t {ESP_PWR_LVL_N6=-6,ESP_PWR_LVL_N0=0,ESP_PWR_LVL_P9=9};
enum{ESP_BLE_ENHANCED_PWR_TYPE_ADV=0,ESP_BLE_ENHANCED_PWR_TYPE_CONN=1};
static int power_calls,tx_mode=-1,tx_handle=-1,level;
int esp_ble_tx_power_set_enhanced(int mode,int handle,esp_power_level_t n){
 ++power_calls;tx_mode=mode;tx_handle=handle;level=n;return 0;
}
#include <cstdio>
#include <cstring>
#include <cassert>
#include <mutex>
#include <array>
namespace esphome::wifi {
struct Station {
 bool disabled=true,connected=false;
 bool is_disabled() const{return disabled;}
 bool is_connected() const{return connected;}
} station;
Station *global_wifi_component=&station;
}
namespace esphome::bc7215a {
namespace wechat {
struct Portal {
 int calls=0;
 uint8_t ble_wifi_status(){return 0;}
 bool ble_join_wifi(const char *name,const char *key){
  ++calls;
  if(calls==1)return !strcmp(name,"abc") && !key[0];
  if(calls==2)return strlen(name)==16 && !memcmp(name,u8"測試網路🏠",16) &&
   strlen(key)==64 && strspn(key,"A")==64;
  return false;
 }
} portal;
Portal *admin_portal=&portal;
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
 bool is_pairing(){return false;} bool is_learning(){return false;}
 bool request_external_control(int power,int mode,float temp,int fan){
  ++commands;desired_=current_;pending_=true;
  if(power>=0)desired_.power=power;if(mode>=0)desired_.mode=mode;
  if(!std::isnan(temp))desired_.temperature=temp;if(fan>=0)desired_.fan=fan;return true;
 }
};
}
namespace esphome::bc7215a::wechat {
static uint8_t brightness=25;
void admin_snapshot(BC7215AClimate &,uint8_t *d){d[12]=brightness;}
uint8_t admin_command(BC7215AClimate &,const uint8_t *d,uint8_t n){
 if(d[0]==0x53&&n==2){brightness=d[1];return 0;}
 return 1;
}
}
struct ble_gap_conn_desc{struct {bool encrypted;int key_size;}sec_state;};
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
struct os_mbuf{uint8_t v[256];int n;};
struct ble_gatt_access_ctxt{int op,offset;os_mbuf *om;};
struct ble_gap_event{int type;struct{int status;uint16_t conn_handle;}connect;struct{int attr_handle,cur_notify;}subscribe;};
struct ble_gatt_chr_def{int *uuid;int flags;int(*access_cb)(uint16_t,uint16_t,ble_gatt_access_ctxt*,void*);uint16_t *val_handle;};
struct ble_gatt_svc_def{int type;int*uuid;ble_gatt_chr_def *characteristics;};
struct ble_hs_adv_fields{int flags;uint8_t *name;int name_len,name_is_complete;ble_uuid16_t *uuids16;int num_uuids16,uuids16_is_complete;};
struct ble_gap_adv_params{int conn_mode,disc_mode,itvl_min,itvl_max;};
struct{void(*sync_cb)();void(*reset_cb)(int);int sm_io_cap,sm_sc,sm_sc_only,sm_mitm,sm_bonding;}ble_hs_cfg;
enum{ESP_OK=0,BLE_GATT_ACCESS_OP_READ_CHR,BLE_GATT_ACCESS_OP_WRITE_CHR,BLE_ATT_ERR_INVALID_OFFSET,
BLE_ATT_ERR_INSUFFICIENT_RES,BLE_ATT_ERR_UNLIKELY,BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN,BLE_ATT_ERR_WRITE_NOT_PERMITTED,
BLE_GAP_EVENT_CONNECT,BLE_GAP_EVENT_DISCONNECT,BLE_GAP_EVENT_SUBSCRIBE,BLE_GATT_CHR_F_READ,BLE_GATT_CHR_F_NOTIFY,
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
int ble_gatts_notify_custom(int,int,os_mbuf*m){assert(m->n==14||(m->n==20&&m->v[2]==128));if(refuse)return 1;notices++;return 0;}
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
int main(){
 BC7215AClimate ac;
 ac.wechat_tick(false);assert(!adv&&!power_calls&&!radio_power::ble_active);
 assert(radio_power::temperature_offset_c(false)==0.0f);
 ac.wechat_tick(true);assert(adv&&level==-6&&tx_mode==0&&tx_handle==0);
 assert(radio_power::temperature_offset_c(false)==-1.0f);
 adv=false;ac.wechat_tick(true);assert(adv);adv=false;event(BLE_GAP_EVENT_CONNECT);
 event(BLE_GAP_EVENT_SUBSCRIBE);ac.wechat_tick(true);assert(notices==1);
 assert(tx_mode==1&&tx_handle==5&&level==-6&&radio_power::ble_active);
 assert(radio_power::temperature_offset_c(false)==-1.0f);
 auto &sta=esphome::wifi::station;
 auto check=[&](bool online,int n){
   ac.wechat_tick(true);
   assert(notices==n && packet.n==14 && packet.v[6]==(online?19:3) && packet.v[11]==0);
   os_mbuf buf{};ble_gatt_access_ctxt ctx{BLE_GATT_ACCESS_OP_READ_CHR,0,&buf};
   assert(!wechat::access_cb(5,100,&ctx,nullptr));assert(buf.n<240&&buf.v[buf.n-1]=='}');
   assert(strstr((char*)buf.v,online?"\"wifi\":1":"\"wifi\":0"));
   assert(strstr((char*)buf.v,online?"\"flags\":19":"\"flags\":3"));
   assert(strstr((char*)buf.v,"\"fw\":\"2.2.17\""));
   assert(strstr((char*)buf.v,"\"mg\":1,\"prov\":1,"));
   std::printf("VECTOR %s ",(char*)buf.v);
   for (int i=0;i<packet.n;++i)std::printf("%02x",unsigned(packet.v[i]));
   std::puts("");
 };
 check(false,1);sta.disabled=false;check(false,1); // AP alone
 sta.connected=true;check(true,2);check(true,2);
 sta.connected=false;check(false,3);sta.connected=true;check(true,4);
 sta.disabled=true;check(false,5); // even with a stale connected cache
 sta.connected=false;
 puts("PASS BLE Wi-Fi Read + Notify: offline / AP / STA / unchanged / reconnect / disabled, 14 bytes, no fake ACK");
 radio_power::ble=2;ac.wechat_tick(true);assert(tx_mode==1&&level==9&&tx_handle==5);
 assert(radio_power::temperature_offset_c(false)==-1.0f);
 radio_power::ble=1;ac.wechat_tick(true);assert(level==0);
 assert(radio_power::temperature_offset_c(false)==-1.0f);
 puts("PASS BLE power: no initialization while off, adv, connected handle, live setting");
 os_mbuf m{};ble_gatt_access_ctxt ctx{BLE_GATT_ACCESS_OP_READ_CHR,0,&m};
 assert(!wechat::access_cb(5,100,&ctx,nullptr));assert(m.n<240&&strstr((char*)m.v,"BC7215-C3"));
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
 assert(put({})&&put({0x55,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20}));
 cmd({0x53,50},6);
 assert(wechat::brightness==25);
 now+=1000;int before=notices;ac.wechat_tick(true);assert(notices==before); // no opt-in
 cmd({0x45,0},1);cmd({0x45},0);
 refuse=true;before=notices;ac.wechat_tick(true);assert(notices==before);
 refuse=false;ac.wechat_tick(true);
 assert(packet.n==20&&packet.v[0]==182&&packet.v[1]==32&&packet.v[12]==25&&notices==before+1);
 now+=1000;ac.wechat_tick(true);assert(notices==before+1);
 ac.paired_ok_=false;cmd({0x53,10},0);ac.wechat_tick(true);assert(packet.n==20&&packet.v[12]==10);
 cmd({0x45},0);ac.wechat_tick(true);assert(packet.n==20&&packet.v[12]==10);
 assert(ac.commands==1);ac.paired_ok_=true;
 puts("PASS management opt-in, 14-byte ACK priority, 20-byte status, failed notification retry and resync");
 cmd({0x54,1,33,0},2);cmd({0x54,1,1,7},2);cmd({0x54,1,3,0},8);cmd({0x54,1,3,0},8);
 assert(initiations==1&&put({0x55,1,0,1})&&put({0x56,1}));
 encrypted=true;key_size=12;cmd({0x54,1,3,0},9);assert(put({0x55,1,0,1}));
 key_size=16;cmd({0x54,1,3,0},0);cmd({0x55,1,1,3},1);cmd({0x56,1},1);
 cmd({0x54,1,3,0},0);cmd({0x55,1,0,0},1);cmd({0x56,1},1);
 cmd({0x54,1,3,0},0);cmd({0x55,1,0,1,2,3,4},1);
 cmd({0x54,1,3,0},0);cmd({0x55,1,0,1,2},0);cmd({0x56,1},1);
 cmd({0x54,1,3,0},0);cmd({0x57,1},0);cmd({0x56,1},1);
 now=0xfffffff0u;
 cmd({0x54,1,3,0},0);cmd({0x55,1,0,1},0);now+=15000;cmd({0x55,1,1,2,3},1);cmd({0x56,1},1);
 assert(!wechat::portal.calls);
 cmd({0x54,1,3,0},0);cmd({0x55,1,0,'a','b','c'},0);cmd({0x56,1},0);cmd({0x56,1},1);
 assert(wechat::portal.calls==1);cmd({0x54,1,3,0},0);cmd({0x55,1,0,'a','b','c'},0);
 event(BLE_GAP_EVENT_DISCONNECT);event(BLE_GAP_EVENT_CONNECT);event(BLE_GAP_EVENT_SUBSCRIBE);
 ac.wechat_tick(true);assert(packet.v[11]==0);
 cmd({0x56,1},6);cmd({0x45},0);cmd({0x56,1},1);assert(wechat::portal.calls==1);
 puts("PASS Wi-Fi encryption requirement, key size, fragments, expiry, abort, commit, no replay after disconnect");
 // REPLAY-MINI-PROGRAM
 assert(!send(0x42,29));assert(!send(8));ac.wechat_tick(true);assert(closing&&ac.commands==1);
 event(BLE_GAP_EVENT_DISCONNECT);ac.wechat_tick(true);assert(adv);
 adv=false;closing=false;event(BLE_GAP_EVENT_CONNECT);
 assert(!send(0x40,0));ac.wechat_tick(false);assert(closing&&ac.commands==1);
 event(BLE_GAP_EVENT_DISCONNECT);ac.wechat_tick(false);assert(!adv&&!radio_power::ble_active);
 assert(radio_power::temperature_offset_c(false)==0.0f);
 adv_rc=7;for(int i=0;i<49;++i)assert(ac.wechat_tick(true));assert(!ac.wechat_tick(true));
 assert(radio_power::temperature_offset_c(false)==0.0f);
 assert(!wechat::link.enabled&&!radio_power::ble_active);ac.wechat_tick(false);adv_rc=0;assert(ac.wechat_tick(true)&&adv);
 assert(radio_power::temperature_offset_c(false)==-1.0f);
 puts("PASS BLE advertising, connection, closing and recovery after advertising failure");
 puts("PASS: GATT, watchdog, queue, status, failure, disconnect and gate");
}
'''
if len(sys.argv)>2:
 packets=json.loads(subprocess.check_output([sys.argv[2],str(root.parents[1]/'tests/wechat_provision.cjs'),'--vectors']))
 assert all(0<len(p)<=20 and all(type(i)==int and 0<=i<=255 for i in p) for p in packets)
 test=test.replace('// REPLAY-MINI-PROGRAM', '\n'.join(
    'cmd({'+','.join(str(i) for i in p)+'},0);' for p in packets)
    +'\nassert(wechat::portal.calls==2);puts("PASS JS-to-firmware Wi-Fi UTF-8 replay, 20-byte fragments and 64-byte test key");')
with tempfile.TemporaryDirectory() as td:
 file=pathlib.Path(td)/'ble.cpp'
 file.write_text(h+code+test,encoding='utf8')
 exe=file.with_suffix('.exe')
 subprocess.run([sys.argv[1],'c++','-std=c++17','-I',str(root),str(file),'-o',str(exe)],check=True)
 run=subprocess.run([str(exe)],capture_output=True,text=True)
 if run.returncode:print(run.stderr);run.check_returncode()
 samples=[]
 for line in run.stdout.splitlines():
  if line.startswith("VECTOR "):
   _,read,notify=line.split()
   assert len(read)<240 and len(notify)==28
   samples.append([json.loads(read),notify])
  else:print(line)
 assert [s[0]["wifi"] for s in samples]==[0,0,1,1,0,1,0]
 if len(sys.argv)>2:
  subprocess.run([sys.argv[2],str(root.parents[1]/'tests/wechat_vectors.cjs')],input=json.dumps(samples),text=True,check=True)
