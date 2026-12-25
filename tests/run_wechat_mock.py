"""Native integration test. Compile the real BLE handlers with only the SDK I/O stubbed."""
import pathlib,sys,subprocess,tempfile
root=pathlib.Path(__file__).resolve().parents[1]/'components'/'bc7215a'
code=(root/'wechat.cpp').read_text(encoding='utf-8-sig')
code=code[code.index('namespace esphome::bc7215a'):]
h=r'''
#include "wechat_protocol.h"
#include <cstdio>
#include <cstring>
#include <cassert>
#include <mutex>
#include <array>
namespace esphome::bc7215a {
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
struct{void(*sync_cb)();void(*reset_cb)(int);}ble_hs_cfg;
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
int ble_gatts_notify_custom(int,int,os_mbuf*m){assert(m->n==14);notices++;return 0;}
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
int main(){
 BC7215AClimate ac;
 ac.wechat_tick(false);assert(!adv);ac.wechat_tick(true);assert(adv);
 adv=false;ac.wechat_tick(true);assert(adv);adv=false;event(BLE_GAP_EVENT_CONNECT);
 event(BLE_GAP_EVENT_SUBSCRIBE);ac.wechat_tick(true);assert(notices==1);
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
 assert(!send(0x42,29));assert(!send(8));ac.wechat_tick(true);assert(closing&&ac.commands==1);
 event(BLE_GAP_EVENT_DISCONNECT);ac.wechat_tick(true);assert(adv);
 adv=false;closing=false;event(BLE_GAP_EVENT_CONNECT);
 assert(!send(0x40,0));ac.wechat_tick(false);assert(closing&&ac.commands==1);
 event(BLE_GAP_EVENT_DISCONNECT);ac.wechat_tick(false);assert(!adv);
 adv_rc=7;for(int i=0;i<49;++i)assert(ac.wechat_tick(true));assert(!ac.wechat_tick(true));
 assert(!wechat::link.enabled);ac.wechat_tick(false);adv_rc=0;assert(ac.wechat_tick(true)&&adv);
 puts("PASS: GATT, watchdog, queue, status, failure, disconnect and gate");
}
'''
with tempfile.TemporaryDirectory() as td:
 file=pathlib.Path(td)/'ble.cpp'
 file.write_text(h+code+test,encoding='utf8')
 exe=file.with_suffix('.exe')
 subprocess.run([sys.argv[1],'c++','-std=c++17','-I',str(root),str(file),'-o',str(exe)],check=True)
 subprocess.run([str(exe)],check=True)
