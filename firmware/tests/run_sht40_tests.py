"""Run the Gen2 SHT4x production setup and measurement code with a scripted I2C bus."""
from pathlib import Path
from argparse import ArgumentParser
from subprocess import run
a = ArgumentParser()
a.add_argument("--build-dir", type=Path, required=True)
a.add_argument("--cxx", default="g++")
a.add_argument("--cxx-arg", action="append", default=[])
opts = a.parse_args()
base = Path(__file__).resolve().parents[1]/"components/sht4x"
b = opts.build_dir.resolve()
b.mkdir(parents=True,exist_ok=True)
for name in ["components/wifi/wifi_component.h","core/component.h","core/hal.h","core/log.h","components/sensor/sensor.h","core/preferences.h",
             "components/sensirion_common/i2c_sensirion.h"]:
    p=b/'esphome'/name
    p.parent.mkdir(exist_ok=True,parents=True)
    p.write_text("// Test doubles declared in test.cpp\n",encoding="utf8")
(b/'driver').mkdir(exist_ok=True)
(b/'driver/usb_serial_jtag.h').write_text('// USB test doubles in test.cpp\n',encoding='utf8')
cpp=b/"test.cpp"
cpp.write_text(r'''
#include <cassert>
#include <initializer_list>
#include <cstdint>
#include <cmath>
#include <cstdio>
#include <cstring>
#define ESP_LOGD(...) ((void)0)
#define ESP_LOGCONFIG(...) ((void)0)
#define ESP_LOGW(...) ++warnings
#define ESP_LOGE(...) assert(false)
#define LOG_I2C_DEVICE(...) ((void)0)
#define LOG_STR(s) s
#define USE_LOGGER_UART_SELECTION_USB_SERIAL_JTAG
static bool installed=true, usb_connected=true;
static unsigned usb_lines;
static char last_line[104];
bool usb_serial_jtag_is_driver_installed(){return installed;}
bool usb_serial_jtag_is_connected(){return usb_connected;}
int usb_serial_jtag_write_bytes(const char *s, size_t n, uint32_t timeout){
  assert(n>2 && n<sizeof(last_line) && s[n-1]=='\n' && s[n-2]=='\r' && timeout==0);
  std::memcpy(last_line,s,n); last_line[n]=0;
  ++usb_lines; return int(n);
}
static int warnings=0;
static uint32_t tick, start, wake, writes, reads, tail, measurements;
static const char *scenario;
static bool sampling;
static uint16_t raw_word=26214;
static unsigned failed_measurement; // 1=command NACK, 2=data/CRC failure
static uint32_t micros(){return tick;}
static uint32_t millis(){return tick/1000;}
static void delay(uint32_t ms){assert(ms==10); tick+=wake;}
static void delayMicroseconds(uint32_t us){assert(us==10000-wake); tick+=us;++tail;}
namespace esphome {
struct OffsetPrefs {
 template<class T> OffsetPrefs& make_preference(uint32_t key,bool flash) { assert(key==0x7215F204 && flash); return *this; }
 bool load(uint32_t *v){*v=prefs_word;return prefs_word!=0;}
 bool save(const uint32_t *v){prefs_word=*v;return true;}
 bool sync(){return true;}
 inline static uint32_t prefs_word=0;
} prefs;
OffsetPrefs *global_preferences=&prefs;
namespace sensor {struct Sensor {float last=-1000; int count=0; float get_state() const{return last;} void publish_state(float f){ last=f;++count; }};}
struct PollingComponent {
  virtual void setup()=0;virtual void update()=0;virtual void dump_config()=0;
  bool is_failed(){return false;}
  void status_set_warning(const char* =nullptr){assert(failed_measurement);}
  void status_clear_warning(){}
  template<class F> void set_timeout(uint32_t t, F cb){assert(t==10);tick+=10000;cb();}
};
namespace sensirion_common {struct SensirionI2CDevice {
 int last_error_=0;
 bool write_command(uint8_t cmd){
  if(cmd==0xfd){sampling=true;++measurements;return failed_measurement!=1;}
  assert(cmd==0x89 && !sampling && writes<3 && writes<strlen(scenario));
  if(writes)assert(uint32_t(tick-start)>=10000);
  start=tick;return scenario[writes++]!='W';
 }
 bool read_data(uint16_t *p,uint8_t n){
  assert(n==2);
  if(sampling){p[0]=raw_word;p[1]=32768;return failed_measurement!=2;}
  ++reads;assert(uint32_t(tick-start)>=10000 && p[0]==0 && p[1]==0);
  const char c=scenario[writes-1];
  assert(c!='W');
  if(c=='N')return false;
  p[0]=0x1234; if(c=='C')return false; // second-word failure, partial first word
  p[1]=0xabcd;return c=='S';
 }
};}
}
namespace esphome::wifi {
struct Sta {bool disabled=true;bool is_disabled() const{return disabled;}} radio;
Sta *global_wifi_component=&radio;
}
#include "sht4x.cpp"
#include "../bc7215a/radio_power.h"
using namespace esphome;
using namespace esphome::sht4x;
static void test(const char* order,unsigned attempts,unsigned responses,bool ok,uint32_t first_wake=9050){
 OffsetPrefs::prefs_word=0;
 tick=0xfffffe00u;start=0;wake=first_wake;writes=reads=measurements=tail=warnings=0;
 scenario=order;sampling=false;installed=usb_connected=true;usb_lines=0;
 SHT4XComponent d{}; sensor::Sensor t,h;
 d.set_temp_sensor(&t);d.set_humidity_sensor(&h);d.set_heater_duty_value(0);
 d.set_precision_value(SHT4X_PRECISION_HIGH);
 d.setup();d.dump_config();
 assert(writes==attempts && reads==responses && tail==(first_wake<10000?attempts:0));
 assert(warnings==(ok?0:1));assert(!sampling);
 assert(usb_lines==(ok?1u:0u));
 if(ok)assert(std::strstr(last_line,"serial OK crc=2/2") && !std::strstr(last_line,"1234abcd"));
 for(int i=1;i<=46;++i){
  // Test a late USB host and reconnect. No extra I2C reads induced by logging.
  installed=i!=5;
  usb_connected=i>2 && i!=6;
  const unsigned before=usb_lines;
  tick+=30000000u;
  d.update(); assert(t.count==i && h.count==i && measurements==unsigned(i));
  assert(std::fabs(t.last-21.50f)<0.01f && std::fabs(h.last-56.5f)<0.01f);
  if (installed && usb_connected) {
    char expected[104];
    std::snprintf(expected,sizeof(expected),"[SHT40] sample=%d ms=%u T=21.50 RH=56.50 crc=2/2 serial_ok=%u raw_T=25.00\r\n",i,millis(),unsigned(ok));
    assert(usb_lines==before+1 && std::strcmp(last_line,expected)==0);
  } else { assert(usb_lines==before); }
 }
 // Raw 25 C, fixed BLE and every Wi-Fi tier.
 namespace radio=bc7215a::radio_power;
 for(int wifi_on:{0,1})for(int ble_on:{0,1})for(int wi:{0,1,2}){
  wifi::radio.disabled=!wifi_on;
  radio::wifi_level=wi;static_assert(radio::ble==0);radio::ble_active=ble_on;
  int prev=t.count;
  const float expected=21.50f;
  tick+=30000000u;d.update();
  assert(t.count==prev+1 && h.count==t.count && std::fabs(t.last-expected)<0.01f);
  assert(std::fabs(h.last-56.5f)<0.01f && std::strstr(last_line,"raw_T=25.00"));
  char value[20];
  std::snprintf(value,sizeof(value)," T=%.2f ",double(expected));
  assert(std::strstr(last_line,value));
  for (uint16_t word : {0,16384,26214,27634,32123,65535}) {
   raw_word=word;
   tick+=30000000u;d.update();
   const float celsius=float(175.0 * word / 65535.0 - 45.0);
   assert(std::fabs(t.last-(celsius-3.50f))<0.001f && std::fabs(h.last-56.5f)<0.01f);
   float sent,raw;
   const char *out=std::strstr(last_line," T=");
   const char *source=std::strstr(last_line," raw_T=");
   assert(out && source && std::sscanf(out," T=%f",&sent)==1 && std::sscanf(source," raw_T=%f",&raw)==1);
   assert(std::fabs(raw-celsius)<0.0051f && std::fabs(sent-t.last)<0.0051f);
  }
  raw_word=26214;
 }
 // Reuse the same sensor when Wi-Fi stops, the BLE stack restarts, and Wi-Fi returns.
 auto expect_sample=[&](bool wifi_on,bool ble_on,float want) {
  wifi::radio.disabled=!wifi_on;radio::ble_active=ble_on;
  tick+=30000000u;d.update();
  assert(std::fabs(t.last-want)<0.01f && std::fabs(h.last-56.5f)<0.01f);
 };
 radio::wifi_level=0;
 expect_sample(true,true,21.50f);
 expect_sample(false,true,21.50f);
 radio::wifi_level=2;
 expect_sample(false,false,21.50f);
 expect_sample(true,false,21.50f);
 expect_sample(false,false,21.50f);
 d.update();assert(std::fabs(t.last-21.50f)<0.01f);
 // No stale values indefinitely, no repeated NaN callbacks during an
 // outage. A successful sample resets the counter even after a short fault.
 for(unsigned misses:{2U,6U,3U}){
  const int good=t.count;
  for(unsigned j=1;j<=misses;++j){
   failed_measurement=1+(j%2); tick+=30000000u; d.update();
   assert(t.count==good+(j>=3) && h.count==t.count);
   assert(std::isnan(t.last)==(j>=3) && std::isnan(h.last)==(j>=3));
  }
  failed_measurement=0; tick+=30000000u; d.update();
  assert(t.count==good+1+(misses>=3) && h.count==t.count);
  assert(std::fabs(t.last-21.50f)<0.01f && std::fabs(h.last-56.5f)<0.01f);
 }
 // Save against the raw sample, publish immediately without an extra I2C
 // transaction, and keep future polls, USB notes and humidity consistent.
 auto *room=d.room_temperature();
 for (int centi : {0,1000,-1000,123,-111,-350}) {
  int tc=t.count,hc=h.count;
  const unsigned n=measurements;
  const float want=25.0f+centi/100.0f;
  assert(room->save(centi) && room->offset_centi()==centi);
  assert(std::fabs(t.last-want)<0.001f && t.count==tc+1 && h.count==hc && measurements==n);
  tick+=30000000u;d.update();
  assert(std::fabs(t.last-want)<0.001f && std::fabs(h.last-56.5f)<0.01f && std::strstr(last_line,"raw_T=25.00"));
  char expected[24];std::snprintf(expected,sizeof(expected)," T=%.2f ",double(want));assert(std::strstr(last_line,expected));
 }
 failed_measurement=2;
 for(int i=0;i<3;i++){tick+=30000000u;d.update();}
 int tc=t.count,hc=h.count;
 assert(std::isnan(t.last) && room->save(-50) && t.count==tc && h.count==hc && std::isnan(t.last));
 failed_measurement=0;tick+=30000000u;d.update();
 assert(std::fabs(t.last-24.50f)<0.001f && std::fabs(h.last-56.5f)<0.01f);
}
int main(){
 std::puts("SHT40 test includes stale invalidation, intermittent reads and recovery");
 test("S",1,1,true,10000);test("S",1,1,true,10300);test("S",1,1,true);
 test("WS",2,1,true);test("NS",2,2,true);test("CS",2,2,true);
 test("NCS",3,3,true);test("WWS",3,1,true);test("WNS",3,2,true);
 test("WWW",3,0,false);test("CCC",3,3,false);test("NNN",3,3,false);test("WNC",3,2,false);
 for(uint32_t serial : {0u,0x1234abcdu,0xffffffffu}) {
  auto r=gen2_sht::read_serial([](uint8_t cmd){return cmd==0x89;},micros,delay,delayMicroseconds,
    [serial](uint16_t* p){p[0]=serial>>16;p[1]=uint16_t(serial);return true;});
  assert(r.valid && r.attempts==1 && r.wait_us==10000 && r.value==serial);
 }
 std::puts("PASS SHT40 polling, live transitions, USB diagnostics and humidity across 12 test cases");
 std::puts("PASS SHT40 offset edits, single application from raw, immediate republish, humidity isolation and outage recovery");
 std::puts("PASS SHT40 production setup + polling: 13 timing/error cases, rollover, bounded retries, partial data discarded, 3 serial values, measurements after failure, 46 polls per case including offline USB and reconnect");
}
''',encoding='utf8')
exe=b/"sht40.exe"
run([opts.cxx,*opts.cxx_arg,"-std=c++17","-I"+str(b),"-I"+str(base),str(cpp),"-o",str(exe)],check=True)
run([str(exe)],check=True)
