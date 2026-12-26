"""Compile production Portal with upstream save_wifi_sta lifecycle and HTTP doubles.

No hardware, radio, or network is accessed. The ESPHome method bodies are read
from the same local runtime used for the release build, not reimplemented here.
"""
from pathlib import Path
import argparse
import re
import subprocess

p=argparse.ArgumentParser()
p.add_argument('--cxx',required=True)
p.add_argument('--cxx-arg', action='append', default=[])
p.add_argument('--build-dir',type=Path,required=True)
p.add_argument('--source',type=Path,default=Path(__file__).resolve().parents[1])
p.add_argument('--esphome-root',type=Path,default=Path('work/esphome-runtime/esphome'),help='Path to the ESPHome Python package directory containing components/wifi')
a=p.parse_args()
b=a.build_dir.resolve();b.mkdir(parents=True,exist_ok=True)
portal=(a.source/'components/bc7215a_web').resolve()
upstream=(a.esphome_root/'components/wifi/wifi_component.cpp').read_text(encoding='utf-8')

def extract(signature, source=upstream):
    start=source.index(signature)
    end=source.index('{',start)+1;depth=1
    while depth:
        depth+=(source[end]=='{')-(source[end]=='}');end+=1
    return source[start:end]

# Use the pinned adapter's real wire status mapping. A permissive HTTP
# double used to accept 202 even though the ESP32 returned 500 to browsers.
idf=(a.esphome_root/'components/web_server_idf/web_server_idf.cpp').read_text(encoding='utf-8')
init_response=extract('void AsyncWebServerRequest::init_response_(',idf)
status_cases=re.findall(r'case (\d+):\s*status = HTTPD_(\d+);',init_response)
fallback=re.search(r'default:\s*status = HTTPD_(\d+);',init_response)
assert status_cases and fallback, 'unrecognized IDF status mapping; update HTTP double'
wire_status=''.join(f'case {code}: return {wire};' for code,wire in status_cases)
wire_status+='default: return '+fallback.group(1)+';'

host=r'''
#pragma once
#include <cassert>
#include <cstring>
#include <cstdint>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <vector>
#define ESP_LOGD(...)
enum {HTTP_GET,HTTP_POST};
constexpr uint8_t ESPHOME_WEBSERVER_INDEX_HTML[]="<link rel=stylesheet href=/0.css><script type=module src=/0.js></script><esp-app></esp-app>";
constexpr size_t ESPHOME_WEBSERVER_INDEX_HTML_SIZE=sizeof(ESPHOME_WEBSERVER_INDEX_HTML)-1;
struct AsyncWebServerResponse {int status;std::string content_type,body;std::map<std::string,std::string>headers;void addHeader(std::string k,std::string v){headers[k]=v;}};
inline unsigned active_json_documents=0;
struct AsyncWebServerRequest {
 static int wire_status(int code){switch(code){/* IDF_STATUS_MAPPING */}}
 static constexpr int URL_BUF_SIZE=128;
 std::string url;int method_=HTTP_GET,status=0;
 std::map<std::string,std::string>headers,args;
 AsyncWebServerResponse response{};
 std::string url_to(char*){return url;}
 int method(){return method_;}
 std::optional<std::string>get_header(std::string k){if(!headers.count(k))return{};return headers[k];}
 std::string arg(std::string k){return args.count(k)?args[k]:"";}
 AsyncWebServerResponse*beginResponse(int s,std::string type,std::string body=""){response={wire_status(s),type,body,{}};return &response;}
 AsyncWebServerResponse*beginResponse(int s,std::string type,const uint8_t*data,size_t len){return beginResponse(s,type,std::string(reinterpret_cast<const char*>(data),len));}
 void send(AsyncWebServerResponse*r){assert(!active_json_documents);status=r->status;}
 void send(int s,const char*type="",const char*body=""){send(beginResponse(s,type,body));}
 void redirect(const std::string&url){assert(!active_json_documents);status=302;response={302,"","",{{"Location",url}}};}
};
inline int httpd_resp_set_status(AsyncWebServerRequest &r,const char*line){r.response.status=std::atoi(line);return 0;}
struct AsyncWebHandler {virtual ~AsyncWebHandler()=default;virtual bool canHandle(AsyncWebServerRequest*)const=0;virtual void handleRequest(AsyncWebServerRequest*)=0;};
struct JsonArray;
inline std::optional<bool> emitted_ir_fault;
struct JsonValue {const char *key;template<typename T>JsonValue&operator=(const T&){return *this;}
 JsonValue&operator=(bool value){if(std::string_view(key)=="ir_fault")emitted_ir_fault=value;return *this;}
 template<typename T>T to(){return {};}};
struct JsonObject {JsonValue operator[](const char*key){return {key};}};
struct JsonArray {template<typename T>T add(){return {};}};
struct JsonDocument {
 JsonDocument(){++active_json_documents;}~JsonDocument(){--active_json_documents;}
 template<typename T>T to(){return {};} bool overflowed()const{return false;}
};
inline size_t measureJson(const JsonDocument&){return 2;}
inline void serializeJson(const JsonDocument&,std::string&body){body="{}";}
namespace esphome {
namespace setup_priority {constexpr float WIFI=250.0f;}
struct Component {
 std::map<std::string,std::function<void()>>timeouts;
 std::map<std::string,uint32_t>delays;
 virtual ~Component()=default;virtual void setup(){}virtual float get_setup_priority()const{return 0;}
 void set_timeout(std::string name,uint32_t ms,std::function<void()>fn){timeouts[name]=std::move(fn);delays[name]=ms;}
 void run_timeout(std::string name){auto fn=std::move(timeouts.at(name));timeouts.erase(name);fn();}
};
struct Application {uint32_t get_config_version_hash(){return 123;}std::string get_name(){return "bc7215-gen2-aabbcc";}};
inline Application App;
namespace web_server_base {struct WebServerBase {void add_handler(AsyncWebHandler*){}};}
namespace web_server {struct WebServer {void handleRequest(AsyncWebServerRequest*r){r->send(200);}};}
namespace json {struct JsonBuilder {JsonObject root(){return {};}std::string serialize(){return "{}";}};}
namespace wifi {
constexpr size_t SSID_BUFFER_SIZE=33;
enum {WIFI_COMPONENT_STATE_CONNECTED,WIFI_COMPONENT_STATE_CONNECTING,WIFI_COMPONENT_STATE_COOLDOWN,WIFI_COMPONENT_STATE_DISABLED};
struct SavedWifiSettings {char ssid[33];char password[65];};
struct WiFiAP {std::string ssid,password;std::string get_ssid() const {return ssid;} std::string get_password() const {return password;}void set_ssid(const char*s){ssid=s;}void set_password(const char*s){password=s;}};
struct Pref {SavedWifiSettings saved{}; bool fail=false; unsigned writes=0; bool load(SavedWifiSettings*o){*o=saved;return saved.ssid[0]!=0;}void save(const SavedWifiSettings*s){++writes;if(!fail)saved=*s;}};
struct WiFiScanResult {bool get_is_hidden()const{return false;}std::string get_ssid()const{return "fixture";}int get_rssi()const{return -45;}bool get_with_auth()const{return true;}};
struct WiFiComponent { float output_power=-1;void set_output_power(float dbm){output_power=dbm;}
 bool boot_sta=false;
 void set_enable_on_boot(bool enabled){boot_sta=enabled;}
 void setup(){
   if(!boot_sta){state_=WIFI_COMPONENT_STATE_DISABLED;return;}
   SavedWifiSettings saved{};
   assert(pref_.load(&saved));
   set_sta({saved.ssid,saved.password});
   start_connecting(get_sta());
 }
 WiFiAP get_ap()const{return {"","test12345"};}
 uint32_t ap_timeout_=0;void set_ap_timeout(uint32_t t){ap_timeout_=t;}
 int state_=WIFI_COMPONENT_STATE_CONNECTED,selected_sta_index_=0,starts=0,retries=0,disables=0,enables=0;
 bool ap_active=false,skip_cooldown_next_cycle_=false;
 std::string actual_ssid="Old Wi-Fi",requested_ssid,requested_password;
 std::vector<std::string>calls;
 std::vector<WiFiAP>sta_;std::vector<WiFiScanResult>scans;
 Pref pref_;
 bool is_connected(){return state_==WIFI_COMPONENT_STATE_CONNECTED;}
 bool is_disabled(){return state_==WIFI_COMPONENT_STATE_DISABLED;} bool is_ap_active(){return ap_active;}
 void clear_sta(){sta_.clear();selected_sta_index_=-1;}
 void init_sta(size_t n){sta_.reserve(n);}
 void add_sta(const WiFiAP&ap){sta_.push_back(ap);}
 WiFiAP get_sta(){return selected_sta_index_<0||size_t(selected_sta_index_)>=sta_.size()?WiFiAP{}:sta_[selected_sta_index_];}
 const char *wifi_ssid_to(char *buffer){auto &ssid=actual_ssid.empty()?requested_ssid:actual_ssid;assert(ssid.size()<33);std::strcpy(buffer,ssid.c_str());return buffer;}
 auto&get_scan_result(){return scans;}
 void disable(){calls.push_back("disable");disables++;state_=WIFI_COMPONENT_STATE_DISABLED;ap_active=false;actual_ssid.clear();}
 void enable(){calls.push_back("enable");enables++;start_connecting(get_sta());}
 void retry_connect(){retries++;start_connecting(get_sta());}
 void start_connecting(const WiFiAP&ap){calls.push_back("connect");starts++;requested_ssid=ap.ssid;requested_password=ap.password;state_=WIFI_COMPONENT_STATE_CONNECTING;actual_ssid.clear();}
 void set_sta(const WiFiAP&ap);
 void save_wifi_sta(const char*ssid,const char*password);
 void connect_soon_();
};
inline WiFiComponent*global_wifi_component=nullptr;
struct ScanResultsLock {explicit ScanResultsLock(WiFiComponent*){}};
}
struct PowerPref{
 uint32_t key;
 inline static uint32_t saved=0,led=0;inline static int led_writes=0;inline static bool fail_led=false;
 inline static int writes=0;
 bool load(uint32_t *v){*v=key==0x7215F202?led:saved;return *v!=0;}
 bool save(const uint32_t*v){if(key==0x7215F202){if(fail_led)return false;led=*v;++led_writes;return true;}saved=*v;++writes;return true;}
};
struct Preferences {int syncs=0;bool fail=false;
 bool load_from_key(uint32_t k,uint8_t* buf,size_t n){
   assert(k==123&&n==sizeof(wifi::SavedWifiSettings));auto &s=wifi::global_wifi_component->pref_.saved;
   std::memcpy(buf,&s,n);return s.ssid[0]!=0;
 }
 template<class T> auto make_preference(uint32_t k,bool flash){
   assert(flash);
   if constexpr (std::is_same_v<T,uint32_t>){assert(k==0x7215F201 || k==0x7215F202);return PowerPref{k};}
   else {assert(k==123);return wifi::global_wifi_component->pref_;}
 }
 bool sync(){syncs++;return !fail;}
};
inline Preferences preferences;
inline Preferences*global_preferences=&preferences;
namespace bc7215a {
constexpr unsigned LEARNED_CAPACITY=301;
struct LearnedKey{uint8_t temperature=25,mode=1,fan=0,power=1;};
struct LearnedSlot{LearnedKey key;bool present=false;};
struct LearnedRecord{
 LearnedKey key;struct {unsigned count=1;uint8_t status[4]{0x12};
 struct {uint16_t bitLen=8;uint8_t data[512]{42};}data[4];
 struct {uint8_t signature=0x12,format[32]{};}format[4];}raw;
};
struct FactoryProfile{unsigned id;const char*name;};
struct LearnedModel{char remote_id[65]{};};
struct LearnedStatus{unsigned source=0,revision=0,count=0;bool learning=false,sample_received=false,manageable=true,ir_fault=false;char slot_bits[77]{};LearnedModel model{};int learning_slot=-1;};
struct BC7215AClimate{
 struct Frame{
   unsigned seq=1,uptime_ms=10,source=0,bits=272,status=181,signature=53,segments=1;
   const char *phase="listen",*result="ok",*profile="01ABCDEF";
   bool paired=true,recovered=true;
   int temperature=24,mode=1,fan=2,power=1;
 };
 Frame ir_diagnostics()const{return {};}
 bool learning=false,manageable=true,read_ok=true,ir_fault=false;unsigned source=0,revision=0,starts=0,cancels=0,deletes=0;
 unsigned last_mode=0,last_temperature=0,last_fan=0,last_power=0,last_slot=0;
 LearnedSlot slot;LearnedModel model{};
 LearnedStatus learned_status(){LearnedStatus s;s.source=source;s.revision=revision;s.count=slot.present?1:0;s.learning=learning;s.manageable=manageable;s.ir_fault=ir_fault;s.model=model;return s;}
 unsigned code_source(){return source;}unsigned learned_count(){return slot.present?1:0;}
 unsigned learned_revision(){return revision;}bool is_learning(){return learning;}
 bool has_learning_sample(){return false;}bool can_manage_codes(){return manageable;}
 const LearnedSlot*learned_slot(unsigned){return &slot;}
 static unsigned factory_profile_count(){return 1;}
 static bool valid_remote_id(std::string_view id){return !id.empty()&&id.size()<=64;}
 void bind_learned_model(const std::string&id,bool){assert(valid_remote_id(id));model={};memcpy(model.remote_id,id.data(),id.size());}
 static const FactoryProfile&factory_profile(unsigned){static FactoryProfile p{0x10001234,"Factory"};return p;}
 bool read_learned_code(unsigned s,LearnedRecord&){last_slot=s;return read_ok;}
 void start_learning(unsigned m,unsigned t,unsigned f,unsigned p){starts++;last_mode=m;last_temperature=t;last_fan=f;last_power=p;learning=true;manageable=false;}
 void cancel_learning(){cancels++;learning=false;manageable=true;}
 void select_code_source(unsigned s){source=s;}
 void delete_learned_code(unsigned s){deletes++;last_slot=s;}
};
}
}
'''

(b/'host.h').write_text(host.replace('/* IDF_STATUS_MAPPING */',wire_status),encoding='utf-8')
for rel in ('core/component.h','core/application.h','components/web_server_base/web_server_base.h','components/web_server/web_server.h','components/wifi/wifi_component.h','components/json/json_util.h','components/bc7215a/bc7215a_climate.h'):
    dest=b/'esphome'/rel;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_text('#pragma once\n#include "host.h"\n')

(b/'esphome/components/bc7215a/gen2_brightness.h').write_bytes((portal.parent/'bc7215a/gen2_brightness.h').read_bytes())
(b/'esphome/components/bc7215a/radio_power.h').write_bytes((portal.parent/'bc7215a/radio_power.h').read_bytes())
methods='#include "esphome/components/bc7215a/radio_power.h"\nnamespace esphome::wifi {\n'+ '\n'.join(extract(sig) for sig in (
    'void WiFiComponent::set_sta(const WiFiAP &ap)',
    'void WiFiComponent::save_wifi_sta(const char *ssid, const char *password)',
    'void WiFiComponent::connect_soon_()'))+'\n}\n'

manual=(portal/'manual_ap.cpp').read_text('utf-8')
manual=manual[manual.index('namespace esphome::bc7215a_web'):]
sim=r'''
#define ESP_LOGW(...)
using wifi_mode_t = int;
constexpr int ESP_ERR_WIFI_NOT_INIT=33,WIFI_MODE_NULL=0,ESP_BT_CONTROLLER_STATUS_IDLE=0,ESP_BT_CONTROLLER_STATUS_INITED=1;
int esp_bt_controller_get_status(){return ESP_BT_CONTROLLER_STATUS_IDLE;}
static int tx_limit=-1;int esp_wifi_set_max_tx_power(int power){tx_limit=power;return 0;}
enum { ESP_OK=0, WIFI_MODE_STA=1, WIFI_MODE_AP=2, WIFI_MODE_APSTA=3,WIFI_IF_AP=5,WIFI_AUTH_WPA2_PSK=7,WIFI_CIPHER_TYPE_CCMP=8 };
struct wifi_config_t {struct {char ssid[32],password[64]; int ssid_len,authmode,pairwise_cipher,channel,max_connection,beacon_interval;} ap;};
static int radio=WIFI_MODE_STA; static uint32_t clock_ = 0xffffabcd;static bool fail_config=false;
uint32_t millis(){return clock_;}
int esp_wifi_get_mode(int *mode){*mode=radio;return 0;}
bool fail_stop=false;
int esp_wifi_set_mode(int mode){if(fail_stop && mode==WIFI_MODE_STA)return -1;radio=mode;return 0;}
int esp_wifi_set_config(int which,wifi_config_t *config){
 assert(which==WIFI_IF_AP && config->ap.authmode==WIFI_AUTH_WPA2_PSK && config->ap.pairwise_cipher==WIFI_CIPHER_TYPE_CCMP);
 assert(std::string(config->ap.password)=="test12345" && config->ap.ssid_len>0);
 return fail_config?-1:0;
}
namespace esphome::captive_portal {struct Auto{bool active=false;int stops=0;void start(){active=true;}void end(){active=false;++stops;}bool is_active()const{return active;}} instance;
inline Auto*global_captive_portal=&instance;}
'''
methods+=sim+manual
tests=r'''
using namespace esphome;
AsyncWebServerRequest save_request(std::string ssid="New Wi-Fi",std::string password="test12345") {
 AsyncWebServerRequest r;r.url="/provision/save";r.method_=HTTP_POST;
 r.headers={{"X-BC7215-Request","1"},{"Origin","http://bc7215-gen2-aabbcc.local"},{"Host","bc7215-gen2-aabbcc.local"}};
 r.args={{"ssid",ssid},{"psk",password}};return r;
}
void assert_accepted(const AsyncWebServerRequest& r) {
 assert(r.status==200 && r.response.content_type=="application/json" && r.response.body=="{\"accepted\":true}");
}
int main(){
 web_server_base::WebServerBase base;web_server::WebServer server;
 bc7215a_web::Portal portal(&base,&server);
 {
   wifi::WiFiComponent m;wifi::global_wifi_component=&m;m.state_=wifi::WIFI_COMPONENT_STATE_DISABLED;
   bc7215a_web::Portal p(&base,&server);p.setup();assert(p.led_brightness()==25);
   auto q=save_request();q.url="/panel/brightness";q.method_=HTTP_GET;
   assert(p.canHandle(&q));p.handleRequest(&q);
   assert(q.status==200 && q.response.body=="{\"level\":25,\"busy\":0,\"error\":0}");
   assert(q.response.headers["Cache-Control"]=="no-store");
   q.method_=HTTP_POST;p.handleRequest(&q);assert(q.status==400);
   q.args={{"level","10"}};q.headers.erase("X-BC7215-Request");p.handleRequest(&q);assert(q.status==403);
   q.headers["X-BC7215-Request"]="1";q.headers["Origin"]="http://bad";p.handleRequest(&q);assert(q.status==403);
   q.headers.erase("Origin");
   for(auto bad:{"", "5","20","99","101","-1"," 0","0.0","00","025","25%","4294967297"}){
      q.args["level"]=bad;p.handleRequest(&q);assert(q.status==400);
   }
   assert(p.timeouts.empty() && PowerPref::led_writes==0);
   int writes=0;
   for(auto val:{25,0,10,25,50,100,100,0}){
     auto old=p.led_brightness();q.args["level"]=std::to_string(val);
     p.handleRequest(&q);assert_accepted(q);assert(p.led_brightness()==old);
     assert(!p.ble_set_brightness(50)&&p.led_brightness()==old);
     p.handleRequest(&q);assert(q.status==409);
     auto get=q;get.method_=HTTP_GET;p.handleRequest(&get);assert(get.response.body.find("\"busy\":1")!=std::string::npos);
     p.run_timeout("save_led");if(old!=val)writes++;
     p.handleRequest(&get);assert(get.response.body=="{\"level\":"+std::to_string(val)+",\"busy\":0,\"error\":0}");
     assert(PowerPref::led_writes==writes && p.led_brightness()==val);
     bc7215a_web::Portal fresh(&base,&server);fresh.setup();assert(fresh.led_brightness()==val);
     assert(!m.enables && !PowerPref::writes && m.output_power==11 && tx_limit==-1);
   }
   for(bool fail_write:{true,false}){
     PowerPref::fail_led=fail_write;preferences.fail=!fail_write;
     q.args["level"]="10";p.handleRequest(&q);assert_accepted(q);p.run_timeout("save_led");
     auto get=q;get.method_=HTTP_GET;p.handleRequest(&get);assert(get.response.body=="{\"level\":0,\"busy\":0,\"error\":1}");
     PowerPref::fail_led=preferences.fail=false;
     q.args["level"]="0";p.handleRequest(&q);p.run_timeout("save_led");assert(PowerPref::led==0x4C450100);
   }
   for(auto bad:{0xffffffffU,0x5250010aU,0x4C45012AU}){
     PowerPref::led=bad;bc7215a_web::Portal reset(&base,&server);reset.setup();assert(reset.led_brightness()==25);
   }
   preferences=Preferences{};PowerPref::led=0;
   std::cout<<"PASS LED endpoint: default, validation, marker, origin, busy, save, restore, no-op, flash errors, isolated preferences\n";
 }
 {
   wifi::WiFiComponent m;wifi::global_wifi_component=&m;
   m.state_=wifi::WIFI_COMPONENT_STATE_DISABLED;
   bc7215a_web::Portal power(&base,&server);power.setup();
   auto q=save_request();q.url="/radio/power";q.method_=HTTP_GET;
   power.handleRequest(&q);assert(q.status==200 && q.response.body.find("\"wifi\":0,\"ble\":0")!=std::string::npos);
   assert(m.output_power==11&&bc7215a::radio_power::wifi_level==0&&tx_limit==-1&&bc7215a::radio_power::ble==0);
   q.method_=HTTP_POST;q.args={{"wifi","2"},{"ble","1"}};q.headers["Origin"]="http://other";
   power.handleRequest(&q);assert(q.status==403);
   q.headers.erase("Origin");
   for (auto bad:{"", "x", "-1", "3", "01", "2.0"}){ q.args["wifi"]=bad;power.handleRequest(&q);assert(q.status==400); }
   q.args["wifi"]="1";q.args["ble"]="3";power.handleRequest(&q);assert(q.status==400);
   q.args["ble"]="2";power.handleRequest(&q);assert_accepted(q);
   assert(!power.ble_set_power(2,0)&&power.ble_profile()==0);
   power.handleRequest(&q);assert(q.status==409);
   power.run_timeout("save_power");
   assert(!m.enables&&m.output_power==15&&bc7215a::radio_power::wifi_level==1&&bc7215a::radio_power::ble==0&&tx_limit==-1&&PowerPref::writes==1);
   power.handleRequest(&q);power.run_timeout("save_power");assert(PowerPref::writes==1);
   m.output_power=0;bc7215a::radio_power::wifi_level=0;PowerPref::saved=0x52500107u; // Legacy high BLE, medium Wi-Fi
   bc7215a_web::Portal reboot(&base,&server);reboot.setup();
   assert(!m.enables&&m.output_power==15&&bc7215a::radio_power::wifi_level==1&&bc7215a::radio_power::ble==0&&reboot.ble_profile()==1);
   m.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;reboot.ap_tick();assert(tx_limit==60);
   q.args["wifi"]="2";q.args["ble"]="0";reboot.handleRequest(&q);reboot.run_timeout("save_power");
   assert(m.output_power==20&&bc7215a::radio_power::wifi_level==2&&tx_limit==80&&bc7215a::radio_power::ble==0);
   preferences.fail=true;q.args["wifi"]="0";reboot.handleRequest(&q);reboot.run_timeout("save_power");
   q.method_=HTTP_GET;reboot.handleRequest(&q);assert(q.response.body.find("\"error\":1")!=std::string::npos&&tx_limit==80&&bc7215a::radio_power::wifi_level==2);
   preferences=Preferences{};PowerPref::saved=0xffffffff;
   bc7215a_web::Portal corrupt(&base,&server);corrupt.setup();
   assert(m.output_power==11&&bc7215a::radio_power::ble==0);
   std::cout<<"PASS radio: fixed low BLE, independent Wi-Fi, legacy restore, already-off radios, busy, invalid, origin, failure and corrupt preference\n";
 }
 wifi::WiFiComponent network;wifi::global_wifi_component=&network;
 network.set_sta({"Old Wi-Fi","original"});
 network.pref_.saved={"Old Wi-Fi","original"};portal.setup();
 portal.request_manual_ap();assert(radio==WIFI_MODE_APSTA);
 clock_+=899999;portal.ap_tick();assert(radio==WIFI_MODE_APSTA);
 portal.request_manual_ap();clock_+=899999;portal.ap_tick();assert(radio==WIFI_MODE_APSTA);
 ++clock_;portal.ap_tick();assert(radio==WIFI_MODE_STA);
 fail_config=true;portal.request_manual_ap();assert(radio==WIFI_MODE_STA);fail_config=false;
 portal.ap_tick();
 auto &dns=captive_portal::instance;
 portal.request_manual_ap();
 network.ap_active=true;auto saved=save_request("Manual AP");portal.handleRequest(&saved);
 assert(saved.status==200);portal.run_timeout("save_wifi");
 assert(network.disables==0 && network.enables==0 && network.requested_ssid=="Manual AP");
 assert(!network.pref_.writes);
 clock_+=15000;portal.ap_tick();assert(radio==WIFI_MODE_APSTA);
 network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;portal.ap_tick();assert(radio==WIFI_MODE_STA);
 std::cout<<"PASS manual AP timeout, renewal, credentials, WPA2 config failure and rollover\n";
 // Portal runs after credential migration and before Wi-Fi setup. A saved
 // network starts only the station. Provisioning is always manual.
 auto reset_sta=[&](const char *saved){
   network=wifi::WiFiComponent{};network.state_=wifi::WIFI_COMPONENT_STATE_DISABLED;
   radio=WIFI_MODE_STA;dns.active=false;clock_=0;network.set_sta({"YOUR_2.4G_WIFI","example"});
   if(saved)std::strcpy(network.pref_.saved.ssid,saved);
 };
 auto submit=[&](bc7215a_web::Portal &p,const char *name,const char *key="test12345"){
   auto r=save_request(name,key);p.handleRequest(&r);assert_accepted(r);p.run_timeout("save_wifi");
 };
 auto boot_online=[&](bc7215a_web::Portal &p){
   reset_sta("KnownGood");std::strcpy(network.pref_.saved.password,"old-pass");
   p.setup();network.setup();network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;
 };
 {
   bc7215a_web::Portal p(&base,&server);reset_sta(nullptr);p.setup();network.setup();
   assert(!p.ble_set_brightness(9)&&!p.ble_set_power(3,0)&&!p.ble_set_power(1,255));
   for (auto value:{0,10,25,50,100}) assert(p.ble_set_brightness(value)&&p.led_brightness()==value);
   for (int i=0;i<9;i++) assert(p.ble_set_power(i%3,i/3)&&p.ble_profile()==i%3&&bc7215a::radio_power::ble==0);
   preferences.fail=true;
   assert(!p.ble_set_brightness(25)&&!p.ble_set_power(0,2)&&p.led_brightness()==100&&p.ble_profile()==2);
   preferences.fail=false;
   assert(p.ble_set_brightness(25)&&p.ble_set_power(0,0));
   assert(!network.enables&&p.ble_wifi_status()==0);
   assert(!p.ble_join_wifi(nullptr,"")&&!p.ble_join_wifi("Home",nullptr));
   assert(!p.ble_join_wifi("","")&&!p.ble_join_wifi("YOUR_2.4G_WIFI",""));
   assert(!p.ble_join_wifi(std::string(33,'x').c_str(),"")&&!p.ble_join_wifi("Home","1234567"));
   assert(!p.ble_join_wifi("Home",std::string(64,'x').c_str())&&!p.ble_join_wifi("Home",std::string(65,'1').c_str()));
   assert(network.is_disabled()&&!network.enables);
   clock_=0xffffabcdU;assert(p.ble_join_wifi("First","bad-pass"));
   assert(network.enables==1&&radio==WIFI_MODE_STA&&!dns.active&&p.ble_wifi_status()==2);
   clock_+=59999;p.ap_tick();assert(p.ble_join_wifi("First","bad-pass"));
   ++clock_;p.ap_tick();assert(network.is_disabled()&&!network.pref_.writes&&p.ble_wifi_status()==4);
   assert(p.ble_join_wifi("Home",""));network.pref_.fail=true;
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;p.ap_tick();
   assert(network.is_disabled()&&p.ble_wifi_status()==4&&!network.pref_.saved.ssid[0]);
   network.pref_.fail=false;
   std::string name(32,'x'),psk(64,'f');assert(p.ble_join_wifi(name.c_str(),psk.c_str()));
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;network.actual_ssid="Other";p.ap_tick();
   assert(p.ble_wifi_status()==2&&!network.pref_.saved.ssid[0]);
   network.actual_ssid=name;p.ap_tick();
   assert(p.ble_wifi_status()==3&&network.pref_.saved.ssid==name&&network.pref_.saved.password==psk);
   assert(!dns.active&&radio==WIFI_MODE_STA&&!network.is_disabled());
 }
 {
   bc7215a_web::Portal p(&base,&server);boot_online(p);
   assert(p.ble_join_wifi("KnownGood","old-pass"));p.ap_tick();
   assert(p.ble_wifi_status()==3&&!network.pref_.writes);
   auto stale=save_request("OldSubmission");p.handleRequest(&stale);
   assert(p.ble_join_wifi("KnownGood","new-pass"));p.run_timeout("save_wifi");
   assert(network.requested_ssid=="KnownGood"&&network.requested_password=="new-pass");
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;p.ap_tick();
   assert(p.ble_wifi_status()==2&&!network.pref_.writes);
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTING;clock_+=60000;p.ap_tick();
   assert(p.ble_wifi_status()==4&&network.requested_password=="old-pass"&&!network.pref_.writes);
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;p.ap_tick();assert(p.ble_wifi_status()==3);
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTING;p.ap_tick();assert(p.ble_wifi_status()==1);
   p.request_manual_ap();clock_+=899999;assert(p.ble_join_wifi("Other",""));
   ++clock_;assert(!p.ble_join_wifi("Late",""));p.ap_tick();
   assert(network.requested_ssid=="KnownGood"&&network.requested_password=="old-pass"&&!network.pref_.writes);
   assert(!network.is_disabled()&&radio==WIFI_MODE_STA&&!dns.active);
 }
 std::cout<<"PASS BLE direct STA validation, verified save, timeout, AP deadline, rollback, status, deferred web races, LED and power controls\n";
 {
   bc7215a_web::Portal change(&base,&server);boot_online(change);
   clock_=0xffffabcdU;change.request_manual_ap();
   submit(change,"Wrong","bad-pass");assert(!network.pref_.writes);
   clock_+=899999;change.ap_tick();assert(radio==WIFI_MODE_APSTA&&network.requested_ssid=="Wrong");
   ++clock_;change.ap_tick();assert(radio==WIFI_MODE_STA&&!network.is_disabled());
   assert(network.requested_ssid=="KnownGood"&&network.requested_password=="old-pass"&&!network.pref_.writes);
 }
 {
   bc7215a_web::Portal change(&base,&server);boot_online(change);
   change.request_manual_ap();clock_+=899900;
   auto late=save_request("SubmittedLate");change.handleRequest(&late);
   clock_+=100;change.ap_tick();assert(radio==WIFI_MODE_STA&&!network.is_disabled());
   clock_+=200;change.run_timeout("save_wifi");
   assert(network.starts==1&&!network.disables&&!network.pref_.writes);
   change.request_manual_ap();change.handleRequest(&late);change.request_manual_ap();
   change.run_timeout("save_wifi");assert(network.starts==1&&!network.pref_.writes);
   clock_+=899900;change.handleRequest(&late);clock_+=300;
   change.run_timeout("save_wifi");change.ap_tick();assert(network.starts==1&&!network.pref_.writes);
 }
 {
   bc7215a_web::Portal change(&base,&server);boot_online(change);
   clock_=0xffffabcdU;submit(change,"Wrong");
   clock_+=59999;change.ap_tick();assert(network.requested_ssid=="Wrong"&&!network.pref_.writes);
   ++clock_;change.ap_tick();assert(network.requested_ssid=="KnownGood"&&!network.pref_.writes);
   assert(network.requested_password=="old-pass"&&network.starts==3&&radio==WIFI_MODE_STA&&!network.enables);
 }
 {
   bc7215a_web::Portal change(&base,&server);boot_online(change);change.request_manual_ap();
   submit(change,"KnownGood","new-pass");
   // Simulate stale is_connected() cache immediately after changing the password.
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;
   submit(change,"KnownGood","new-pass");change.ap_tick();
   assert(!network.pref_.writes&&radio==WIFI_MODE_APSTA);
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTING;change.ap_tick();
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;change.ap_tick();
   assert(network.pref_.writes==1&&radio==WIFI_MODE_STA&&std::string(network.pref_.saved.password)=="new-pass");
   submit(change,"Other");clock_+=60000;change.ap_tick();
   assert(network.requested_password=="new-pass"&&network.pref_.writes==1);
 }
 {
   bc7215a_web::Portal change(&base,&server);boot_online(change);
   submit(change,"Another");change.ap_tick();network.pref_.fail=true;
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;change.ap_tick();
   assert(network.pref_.writes==1&&network.requested_ssid=="KnownGood"&&network.requested_password=="old-pass");
   for(auto method:{HTTP_GET,HTTP_POST}){
     auto r=save_request("Ignored");r.url="/wifisave";r.method_=method;
     assert(change.canHandle(&r));change.handleRequest(&r);assert(r.status==405&&change.timeouts.empty());
   }
 }
 {
   bc7215a_web::Portal first(&base,&server);reset_sta(nullptr);first.setup();network.setup();
   first.request_manual_ap();submit(first,"Home");network.pref_.fail=true;
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;first.ap_tick();
   assert(network.pref_.writes==1&&!network.pref_.saved.ssid[0]&&network.is_disabled()&&!dns.active);
   first.ap_tick();assert(network.pref_.writes==1);
 }
 {
   bc7215a_web::Portal first(&base,&server);reset_sta(nullptr);first.setup();network.setup();
   first.request_manual_ap();submit(first,"Wrong");clock_+=900000;first.ap_tick();
   assert(network.is_disabled()&&!network.pref_.writes&&!dns.active);
   radio=WIFI_MODE_STA;first.request_manual_ap();assert(network.requested_ssid=="YOUR_2.4G_WIFI");
   std::string ssid(32,'x'),psk(64,'a');submit(first,ssid.c_str(),psk.c_str());
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;first.ap_tick();
   assert(network.pref_.writes==1&&ssid==network.pref_.saved.ssid&&psk==network.pref_.saved.password);
 }
 std::cout<<"PASS Wi-Fi rollback, LAN timeout, same-SSID password, persistence errors, stale AP callbacks and legacy save route\n";
 {
   bc7215a_web::Portal boot(&base,&server);reset_sta(nullptr);
   boot.setup();network.setup();assert(!network.boot_sta);
   for(uint32_t t:{1U,30001U,930002U,86400000U}){
     clock_=t;boot.ap_tick();assert(network.is_disabled()&&!network.enables&&!dns.active&&!network.starts);
   }
   boot.request_manual_ap();
   assert(!network.is_disabled()&&network.enables==1&&dns.active&&radio==WIFI_MODE_APSTA&&!network.ap_timeout_);
   clock_+=880000;
   auto bad=save_request("Bad password");boot.handleRequest(&bad);boot.run_timeout("save_wifi");
   assert(network.starts==2&&!network.pref_.saved.ssid[0]); // not confirmed
   clock_+=19999;boot.ap_tick();assert(dns.active && radio==WIFI_MODE_APSTA);
   auto late=save_request("Late submission");boot.handleRequest(&late);
   ++clock_;boot.ap_tick();assert(network.is_disabled()&&!dns.active && network.disables==1);
   boot.run_timeout("save_wifi");assert(network.is_disabled() && !network.pref_.saved.ssid[0] && network.enables==1);
   clock_+=86400000;boot.ap_tick();assert(network.is_disabled()&&!dns.active);
   radio=WIFI_MODE_STA;boot.request_manual_ap();assert(dns.active&&network.enables==2);
   auto good=save_request("Working");boot.handleRequest(&good);boot.run_timeout("save_wifi");
   assert(!network.pref_.saved.ssid[0]);
   clock_+=3000;network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;
   fail_stop=true;boot.ap_tick();assert(radio==WIFI_MODE_APSTA && dns.active);
   fail_stop=false;clock_+=100;boot.ap_tick();assert(!dns.active && radio==WIFI_MODE_STA && network.is_connected());
   assert(std::string(network.pref_.saved.ssid)=="Working");
   clock_+=900000;network.state_=wifi::WIFI_COMPONENT_STATE_COOLDOWN;
   boot.ap_tick();assert(!network.is_disabled() && !dns.active);
 }
 {
   bc7215a_web::Portal remembered(&base,&server);reset_sta("Stored");
   remembered.setup();network.setup();
   assert(network.boot_sta && network.requested_ssid=="Stored" && network.starts==1 && !network.enables);
   for (uint32_t ms:{30001U,905000U,86400000U}){
     clock_=ms;remembered.ap_tick();assert(!network.is_disabled() && radio==WIFI_MODE_STA && !dns.active);
   }
   remembered.request_manual_ap();assert(dns.active && !network.is_disabled());
   clock_+=900000;remembered.ap_tick();
   assert(!dns.active && !network.is_disabled() && radio==WIFI_MODE_STA && !network.disables);
   clock_+=86400000;remembered.ap_tick();assert(!dns.active && !network.is_disabled());
   network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;remembered.ap_tick();
   assert(!dns.active && network.is_connected());
   remembered.request_manual_ap();assert(radio==WIFI_MODE_APSTA);
   clock_+=900000;remembered.ap_tick();assert(radio==WIFI_MODE_STA && network.is_connected());
 }
 for (bool corrupt_password:{true,false}) {
   bc7215a_web::Portal invalid(&base,&server);reset_sta("Stored");
   auto &entry=network.pref_.saved;
   if(corrupt_password)std::memset(entry.password,'X',sizeof(entry.password));
   else std::memset(entry.ssid,'X',sizeof(entry.ssid));
   invalid.setup();network.setup();invalid.ap_tick();
   assert(!network.boot_sta && network.is_disabled() && !network.starts && !dns.active);
 }
 {
   bc7215a_web::Portal renewal(&base,&server);reset_sta("YOUR_2.4G_WIFI");
   renewal.setup();network.setup();assert(!network.boot_sta && network.is_disabled());
   clock_=0xffffaaaaU;renewal.request_manual_ap();assert(dns.active);
   clock_+=880000;renewal.request_manual_ap();clock_+=899999;renewal.ap_tick();
   assert(dns.active&&!network.is_disabled()&&network.enables==1);
   ++clock_;renewal.ap_tick();assert(!dns.active&&network.is_disabled());
 }
 {
   bc7215a_web::Portal success(&base,&server);reset_sta(nullptr);
   network.set_sta({"Compiled network","test-only"});success.setup();network.setup();
   success.request_manual_ap();assert(dns.active);
   clock_+=120000;network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;
   dns.end();radio=WIFI_MODE_STA;success.ap_tick();assert(!dns.active && radio==WIFI_MODE_STA);
   assert(std::string(network.pref_.saved.ssid)=="Compiled network"&&network.pref_.writes==1);
   clock_+=1200000;success.ap_tick();assert(!dns.active && network.is_connected());
 }
 {
   bc7215a_web::Portal bad(&base,&server);reset_sta(nullptr);
   fail_config=true;bad.request_manual_ap();fail_config=false;bad.ap_tick();
   assert(network.is_disabled()&&!dns.active);
 }
 std::cout<<"PASS saved STA auto boot, missing or invalid credentials off, SW2 AP only, 900s, no rearm, failed save, stale HTTP callback, rollover, DNS teardown\n";
 network=wifi::WiFiComponent{};
 // Prove the regression with the *upstream* save implementation first:
 network.save_wifi_sta("Stored only","test12345");
 assert(network.actual_ssid=="Old Wi-Fi"&&network.starts==0&&network.is_connected());
 auto request=save_request();assert(portal.canHandle(&request));portal.handleRequest(&request);
 assert(request.status==200&&network.starts==0&&network.is_connected()); // HTTP completes before disconnect.
 assert(portal.delays.at("save_wifi")>=300);
 portal.run_timeout("save_wifi");
 assert(network.disables==0&&network.enables==0&&network.starts==1&&!network.is_connected());
 assert(network.requested_ssid=="New Wi-Fi"&&network.requested_password=="test12345");
 assert(std::string(network.pref_.saved.ssid)=="Stored only");
 assert((network.calls==std::vector<std::string>{"connect"}));
 portal.ap_tick();network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;
 network.actual_ssid="Stored only";portal.ap_tick();assert(std::string(network.pref_.saved.ssid)=="Stored only");
 network.actual_ssid="New Wi-Fi";portal.ap_tick();assert(std::string(network.pref_.saved.ssid)=="New Wi-Fi");
 portal.ap_tick();assert(network.pref_.writes==2);

 // AP provisioning must not switch the fallback radio off, including failed
 // credentials or an already in-flight connection to a previous SSID.
 network=wifi::WiFiComponent{};network.ap_active=true;network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTING;
 request=save_request("Provisioned Wi-Fi");portal.handleRequest(&request);assert(request.status==200);
 portal.run_timeout("save_wifi");
 assert(network.ap_active&&network.disables==0&&network.enables==0&&network.starts==1);
 assert(network.requested_ssid=="Provisioned Wi-Fi");
 // Leave the failed attempt unconnected; AP remains available for corrections.
 assert(!network.is_connected()&&network.ap_active);
 request=save_request("Corrected Wi-Fi");portal.handleRequest(&request);portal.run_timeout("save_wifi");
 assert(network.ap_active&&network.starts==2&&network.requested_ssid=="Corrected Wi-Fi");
 network=wifi::WiFiComponent{};network.ap_active=true;network.state_=wifi::WIFI_COMPONENT_STATE_COOLDOWN;
 request=save_request("From cooldown");portal.handleRequest(&request);portal.run_timeout("save_wifi");
 assert(network.ap_active&&network.starts==1&&network.retries==0&&network.disables==0);
 assert(!network.pref_.writes);

 // Rapid submissions replace the same deferred job; only the last one applies.
 network=wifi::WiFiComponent{};
 request=save_request("First");portal.handleRequest(&request);
 request=save_request("Last");portal.handleRequest(&request);assert(portal.timeouts.size()==1);
 portal.run_timeout("save_wifi");assert(network.starts==1&&network.requested_ssid=="Last");
 // No response falsely claims a connection was established.
 assert(request.response.body=="{\"accepted\":true}");

 // Rejected submissions must never schedule a radio change or persist values.
 for(int which=0;which<10;which++){
  request=save_request();
  if(which==0)request.headers.erase("X-BC7215-Request");
  if(which==1)request.headers["Origin"]="http://unrelated.example";
  if(which==2)request.method_=HTTP_GET;
  if(which==3)request.args["ssid"]="";
  if(which==4)request.args["psk"]="short";
  if(which==5)request.args["ssid"]=std::string(33,'x');
  if(which==6)request.args["ssid"]="YOUR_2.4G_WIFI";
  if(which==7)request.args["psk"]=std::string(64,'z');
  if(which==8)request.args["ssid"]=std::string("ssid\0x",6);
  if(which==9)request.args["psk"]=std::string("pass\0word",9);
  portal.handleRequest(&request);assert(request.status==(which==2?405:which<2?403:400)&&portal.timeouts.empty());
 }
 request=save_request("Open network","");portal.handleRequest(&request);assert(request.status==200);portal.run_timeout("save_wifi");
 assert(network.requested_ssid=="Open network"&&network.requested_password.empty());
 // New learning APIs use atomic parameter sets and defer mutations to the loop.
 request={};request.url="/learned/config";portal.handleRequest(&request);assert(request.status==503);
 for(const char *url:{"/wifi","/generate_204","/hotspot-detect.html","/connecttest.txt","/ncsi.txt"}){
  request={};request.url=url;portal.handleRequest(&request);
  assert(request.status==302 && request.response.headers.at("Location")=="/#wifi");
 }
 bc7215a::BC7215AClimate climate;portal.set_climate(&climate);
 for(const char *page:{"/learn","/learn/"}){
  request={};request.url=page;assert(portal.canHandle(&request));portal.handleRequest(&request);
  assert(request.status==200&&request.response.content_type=="text/html; charset=utf-8");
  assert(request.response.body.find("src=/0.js")!=std::string::npos&&request.response.headers.at("Cache-Control")=="no-store");
  request.method_=HTTP_POST;portal.handleRequest(&request);assert(request.status==405);
 }
 request.url="/learn/other";assert(!portal.canHandle(&request));
 request={};request.url="/ir/diagnostics";assert(portal.canHandle(&request));portal.handleRequest(&request);
 assert(request.status==200 && request.response.headers.at("Cache-Control")=="no-store");
 request.method_=HTTP_POST;portal.handleRequest(&request);assert(request.status==405);
 std::cout<<"PASS IR diagnostic endpoint GET, no-store, POST blocked\n";
 request={};request.url="/learned/config";portal.handleRequest(&request);
 assert(request.status==200&&request.response.headers.at("Cache-Control")=="no-store");
 assert(emitted_ir_fault.has_value()&&!*emitted_ir_fault);
 climate.ir_fault=true;portal.handleRequest(&request);assert(request.status==200&&*emitted_ir_fault);
 climate.ir_fault=false;
 for(const char *url:{"/provision/config","/learned/config","/learned/code"}){
  request={};request.url=url;request.args={{"slot","0"}};assert(portal.canHandle(&request));portal.handleRequest(&request);
  assert(request.status==200&&request.response.content_type=="application/json"&&request.response.body=="{}");
  request.method_=HTTP_POST;portal.handleRequest(&request);assert(request.status==405);
 }
 for(const char *url:{"/","/0.css","/0.js"}){
  request={};request.url=url;assert(portal.canHandle(&request));portal.handleRequest(&request);assert(request.status==200);
 }
 request={};request.url="/learned/no-such-route";assert(!portal.canHandle(&request));portal.handleRequest(&request);
 assert(request.status==404&&portal.timeouts.empty());
 request=save_request();request.url="/learned/start";request.args={{"mode","2"},{"temperature","27"},{"fan","3"},{"power","1"}};
 assert(portal.canHandle(&request));portal.handleRequest(&request);
 assert_accepted(request);assert(climate.starts==0);
 auto duplicate=request;portal.handleRequest(&duplicate);assert(duplicate.status==409);
 portal.run_timeout("learned_command");
 assert(climate.starts==1&&climate.last_mode==2&&climate.last_temperature==27&&climate.last_fan==3&&climate.last_power==1);
 request=save_request();request.url="/learned/code";request.method_=HTTP_GET;request.args={{"slot","0"}};
 portal.handleRequest(&request);assert(request.status==409);
 request=save_request();request.url="/learned/cancel";portal.handleRequest(&request);assert_accepted(request);
 portal.run_timeout("learned_command");assert(climate.cancels==1&&climate.manageable);
 for(const char*value:{"-1","301","1x","4294967295","99999999999999",""}){
  request=save_request();request.url="/learned/delete";request.args={{"slot",value}};
  portal.handleRequest(&request);assert(request.status==400&&portal.timeouts.empty());
 }
 for(int which=0;which<7;which++){
  request=save_request();request.url="/learned/start";request.args={{"mode","1"},{"temperature","25"},{"fan","0"},{"power","1"}};
  if(which==0)request.headers.erase("X-BC7215-Request");
  if(which==1)request.headers["Origin"]="http://unrelated.example";
  if(which==2)request.args["mode"]="5";
  if(which==3)request.args["temperature"]="15";
  if(which==4)request.args["fan"]="4";
  if(which==5)request.args["power"]="true";
  if(which==6)request.method_=HTTP_GET;
  portal.handleRequest(&request);assert(request.status==(which==6?405:which<2?403:400)&&portal.timeouts.empty());
 }
 request=save_request();request.url="/learned/source";request.args={{"source","268440116"}};
 portal.handleRequest(&request);assert_accepted(request);portal.run_timeout("learned_command");assert(climate.source==268440116);
 request=save_request();request.url="/learned/delete";request.args={{"slot","300"}};
 portal.handleRequest(&request);assert_accepted(request);portal.run_timeout("learned_command");assert(climate.deletes==1&&climate.last_slot==300);
 request={};request.url="/learned/code";request.args={{"slot","300"}};
 portal.handleRequest(&request);assert(request.status==200&&climate.last_slot==300);
 climate.read_ok=false;portal.handleRequest(&request);assert(request.status==404);
 request=save_request();request.url="/learned/bind";request.args={{"remote_id","remote-a"},{"adopt","0"}};
 assert(portal.canHandle(&request));climate.slot.present=true;portal.handleRequest(&request);
 assert(request.status==409&&portal.timeouts.empty());
 request.args["adopt"]="1";portal.handleRequest(&request);assert_accepted(request);assert(climate.model.remote_id[0]=='\0');
 portal.run_timeout("learned_command");assert(std::string(climate.model.remote_id)=="remote-a");
 request.args["remote_id"]="remote-b";portal.handleRequest(&request);assert(request.status==409);
 request.args["remote_id"]="";portal.handleRequest(&request);assert(request.status==400);
 request=save_request();request.url="/learned/start";request.args={{"mode","1"},{"temperature","25"},{"fan","0"},{"power","1"},{"remote_id","remote-b"}};
 portal.handleRequest(&request);assert(request.status==409&&portal.timeouts.empty());
 request.args["remote_id"]="remote-a";portal.handleRequest(&request);assert_accepted(request);
 portal.run_timeout("learned_command");assert(climate.starts==2);
 std::cout<<"PASS dedicated page, model binding, adoption confirmation and stale-client capture rejection\n";
 std::cout<<"PASS native HTTP statuses and queued acknowledgement for all five learning actions\n";
 std::cout<<"PASS production Portal: connected/AP Wi-Fi lifecycle and validation; learning routes, atomic parameters, main-loop deferral, duplicate/busy guards, cancellation, range/origin checks and raw export\n";
}
'''
(b/'main.cpp').write_text('#include "portal.h"\n'+methods+tests,encoding='utf-8')
exe=b/'portal_test.exe'
subprocess.run([a.cxx,*(a.cxx_arg or ['c++']),'-std=c++17','-I'+str(b),'-I'+str(portal),str(portal/'portal.cpp'),str(b/'main.cpp'),'-o',str(exe)],check=True)
subprocess.run([str(exe)],check=True)
