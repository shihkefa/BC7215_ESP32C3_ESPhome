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
struct Application {std::string get_name(){return "bc7215-gen2-aabbcc";}};
inline Application App;
namespace web_server_base {struct WebServerBase {void add_handler(AsyncWebHandler*){}};}
namespace web_server {struct WebServer {void handleRequest(AsyncWebServerRequest*r){r->send(200);}};}
namespace json {struct JsonBuilder {JsonObject root(){return {};}std::string serialize(){return "{}";}};}
namespace wifi {
enum {WIFI_COMPONENT_STATE_CONNECTED,WIFI_COMPONENT_STATE_CONNECTING,WIFI_COMPONENT_STATE_COOLDOWN,WIFI_COMPONENT_STATE_DISABLED};
struct SavedWifiSettings {char ssid[33];char password[65];};
struct WiFiAP {std::string ssid,password; std::string get_password() const {return password;}void set_ssid(const char*s){ssid=s;}void set_password(const char*s){password=s;}};
struct Pref {SavedWifiSettings saved{};void save(const SavedWifiSettings*s){saved=*s;}};
struct WiFiScanResult {bool get_is_hidden()const{return false;}std::string get_ssid()const{return "fixture";}int get_rssi()const{return -45;}bool get_with_auth()const{return true;}};
struct WiFiComponent { WiFiAP get_ap()const{return {"","test12345"};}
 uint32_t ap_timeout_=30000;void set_ap_timeout(uint32_t t){ap_timeout_=t;}
 int state_=WIFI_COMPONENT_STATE_CONNECTED,selected_sta_index_=0,starts=0,retries=0,disables=0,enables=0;
 bool ap_active=false,skip_cooldown_next_cycle_=false;
 std::string actual_ssid="Old Wi-Fi",requested_ssid,requested_password;
 std::vector<std::string>calls;
 std::vector<WiFiAP>sta_;std::vector<WiFiScanResult>scans;
 Pref pref_;
 bool is_connected(){return state_==WIFI_COMPONENT_STATE_CONNECTED;}
 bool is_ap_active(){return ap_active;}
 void clear_sta(){sta_.clear();selected_sta_index_=-1;}
 void init_sta(size_t n){sta_.reserve(n);}
 void add_sta(const WiFiAP&ap){sta_.push_back(ap);}
 WiFiAP get_sta(){return sta_.at(selected_sta_index_);}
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
struct Preferences {int syncs=0;void sync(){syncs++;}};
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

methods='\nnamespace esphome::wifi {\n'+ '\n'.join(extract(sig) for sig in (
    'void WiFiComponent::set_sta(const WiFiAP &ap)',
    'void WiFiComponent::save_wifi_sta(const char *ssid, const char *password)',
    'void WiFiComponent::connect_soon_()'))+'\n}\n'

manual=(portal/'manual_ap.cpp').read_text('utf-8')
manual=manual[manual.index('namespace esphome::bc7215a_web'):]
sim=r'''
#define ESP_LOGW(...)
using wifi_mode_t = int;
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
 wifi::WiFiComponent network;wifi::global_wifi_component=&network;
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
 clock_+=15000;portal.ap_tick();assert(radio==WIFI_MODE_APSTA);
 network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;portal.ap_tick();assert(radio==WIFI_MODE_STA);
 std::cout<<"PASS manual AP timeout, renewal, credentials, WPA2 config failure and rollover\n";
 // Emulate the ESPHome fallback condition. Opening occurs after the first
 // complete 30s of STA startup. Use virtual milliseconds for the full 15 min.
 auto native=[&](uint32_t since){
  if (!network.is_connected() && !dns.active && network.ap_timeout_ && clock_-since>network.ap_timeout_) {
    radio=WIFI_MODE_APSTA;network.ap_active=true;dns.start();
  }
 };
 {
  bc7215a_web::Portal boot(&base,&server);
  network=wifi::WiFiComponent{};network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTING;
  const uint32_t start=clock_=0;
  clock_=29999;native(start);boot.ap_tick();assert(radio==WIFI_MODE_STA && !dns.active);
  clock_=30001;native(start);boot.ap_tick();assert(radio==WIFI_MODE_APSTA && dns.active && !network.ap_timeout_);
  clock_+=880000;auto bad=save_request("Wrong credentials");boot.handleRequest(&bad);boot.run_timeout("save_wifi");
  clock_+=19999;boot.ap_tick();assert(radio==WIFI_MODE_APSTA && dns.active && network.starts==1);
  ++clock_;fail_stop=true;boot.ap_tick();assert(radio==WIFI_MODE_APSTA && dns.active);
  fail_stop=false;clock_+=100;boot.ap_tick();assert(radio==WIFI_MODE_STA && !dns.active && dns.stops==1);
  clock_+=86400000;native(start);boot.ap_tick();assert(radio==WIFI_MODE_STA && !dns.active);
  boot.request_manual_ap();assert(radio==WIFI_MODE_APSTA && dns.active);
  clock_+=600;network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;boot.ap_tick();
  assert(!dns.active && radio==WIFI_MODE_STA && dns.stops==2);
 }
 {
  bc7215a_web::Portal ok(&base,&server);
  network=wifi::WiFiComponent{};clock_=10000;ok.ap_tick();assert(!network.ap_timeout_);
  network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTING;
  clock_=100000;native(0);ok.ap_tick();assert(!dns.active && radio==WIFI_MODE_STA);
 }
 {
  bc7215a_web::Portal renew(&base,&server);
  network=wifi::WiFiComponent{};network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTING;
  clock_=0xffffaaaaU;native(0);renew.ap_tick();assert(dns.active);
  clock_+=880000;renew.request_manual_ap();clock_+=899999;renew.ap_tick();assert(dns.active);
  ++clock_;renew.ap_tick();assert(!dns.active && radio==WIFI_MODE_STA);
 }
 {
  bc7215a_web::Portal success(&base,&server);
  network=wifi::WiFiComponent{};network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTING;
  clock_=30001;native(0);success.ap_tick();assert(dns.active);
  clock_+=120000;network.state_=wifi::WIFI_COMPONENT_STATE_CONNECTED;
  dns.end();radio=WIFI_MODE_STA;success.ap_tick();assert(!dns.active && radio==WIFI_MODE_STA);
  clock_+=1200000;success.ap_tick();assert(!dns.active && radio==WIFI_MODE_STA);
 }
 std::cout<<"PASS auto 30s / 900s AP, no rearm, early close, invalid credentials, retry shutdown, SW2 reopen, rollover and DNS teardown\n";
 network=wifi::WiFiComponent{};
 // Prove the regression with the *upstream* save implementation first:
 network.save_wifi_sta("Stored only","test12345");
 assert(network.actual_ssid=="Old Wi-Fi"&&network.starts==0&&network.is_connected());
 auto request=save_request();assert(portal.canHandle(&request));portal.handleRequest(&request);
 assert(request.status==200&&network.starts==0&&network.is_connected()); // HTTP completes before disconnect.
 assert(portal.delays.at("save_wifi")>=300);
 portal.run_timeout("save_wifi");
 assert(network.disables==1&&network.enables==1&&network.starts==1&&!network.is_connected());
 assert(network.requested_ssid=="New Wi-Fi"&&network.requested_password=="test12345");
 assert(std::string(network.pref_.saved.ssid)=="New Wi-Fi");
 assert((network.calls==std::vector<std::string>{"disable","enable","connect"}));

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
 assert(std::string(network.pref_.saved.ssid)=="From cooldown");

 // Rapid submissions replace the same deferred job; only the last one applies.
 network=wifi::WiFiComponent{};
 request=save_request("First");portal.handleRequest(&request);
 request=save_request("Last");portal.handleRequest(&request);assert(portal.timeouts.size()==1);
 portal.run_timeout("save_wifi");assert(network.starts==1&&network.requested_ssid=="Last");
 // No response falsely claims a connection was established.
 assert(request.response.body=="{\"accepted\":true}");

 // Rejected submissions must never schedule a radio change or persist values.
 for(int which=0;which<6;which++){
  request=save_request();
  if(which==0)request.headers.erase("X-BC7215-Request");
  if(which==1)request.headers["Origin"]="http://unrelated.example";
  if(which==2)request.method_=HTTP_GET;
  if(which==3)request.args["ssid"]="";
  if(which==4)request.args["psk"]="short";
  if(which==5)request.args["ssid"]=std::string(33,'x');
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
