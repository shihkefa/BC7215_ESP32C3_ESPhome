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
for name in ["core/component.h","core/hal.h","core/log.h","components/sensor/sensor.h",
             "components/sensirion_common/i2c_sensirion.h"]:
    p=b/'esphome'/name
    p.parent.mkdir(exist_ok=True,parents=True)
    p.write_text("// Test doubles declared in test.cpp\n",encoding="utf8")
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
static int warnings=0;
static uint32_t tick, start, wake, writes, reads, tail, measurements;
static const char *scenario;
static bool sampling;
static uint32_t micros(){return tick;}
static uint32_t millis(){return tick/1000;}
static void delay(uint32_t ms){assert(ms==10); tick+=wake;}
static void delayMicroseconds(uint32_t us){assert(us==10000-wake); tick+=us;++tail;}
namespace esphome {
namespace sensor {struct Sensor {float last=-1000; int count=0; void publish_state(float f){ last=f;++count; }};}
struct PollingComponent {
  virtual void setup()=0;virtual void update()=0;virtual void dump_config()=0;
  bool is_failed(){return false;}
  void status_set_warning(const char* =nullptr){assert(false);}
  void status_clear_warning(){}
  template<class F> void set_timeout(uint32_t t, F cb){assert(t==10);tick+=10000;cb();}
};
namespace sensirion_common {struct SensirionI2CDevice {
 int last_error_=0;
 bool write_command(uint8_t cmd){
  if(cmd==0xfd){sampling=true;++measurements;return true;}
  assert(cmd==0x89 && !sampling && writes<3 && writes<strlen(scenario));
  if(writes)assert(uint32_t(tick-start)>=10000);
  start=tick;return scenario[writes++]!='W';
 }
 bool read_data(uint16_t *p,uint8_t n){
  assert(n==2);
  if(sampling){p[0]=26214;p[1]=32768;return true;}
  ++reads;assert(uint32_t(tick-start)>=10000 && p[0]==0 && p[1]==0);
  const char c=scenario[writes-1];
  assert(c!='W');
  if(c=='N')return false;
  p[0]=0x1234; if(c=='C')return false; // second-word failure, partial first word
  p[1]=0xabcd;return c=='S';
 }
};}
}
#include "sht4x.cpp"
using namespace esphome;
using namespace esphome::sht4x;
static void test(const char* order,unsigned attempts,unsigned responses,bool ok,uint32_t first_wake=9050){
 tick=0xfffffe00u;start=0;wake=first_wake;writes=reads=measurements=tail=warnings=0;
 scenario=order;sampling=false;
 SHT4XComponent d{}; sensor::Sensor t,h;
 d.set_temp_sensor(&t);d.set_humidity_sensor(&h);d.set_heater_duty_value(0);
 d.set_precision_value(SHT4X_PRECISION_HIGH);
 d.setup();d.dump_config();
 assert(writes==attempts && reads==responses && tail==(first_wake<10000?attempts:0));
 assert(warnings==(ok?0:1));assert(!sampling);
 for(int i=1;i<=4;++i){
  d.update(); assert(t.count==i && h.count==i && measurements==unsigned(i));
  assert(std::fabs(t.last-25)<0.01f && std::fabs(h.last-56.5f)<0.01f);
 }
}
int main(){
 test("S",1,1,true,10000);test("S",1,1,true,10300);test("S",1,1,true);
 test("WS",2,1,true);test("NS",2,2,true);test("CS",2,2,true);
 test("NCS",3,3,true);test("WWS",3,1,true);test("WNS",3,2,true);
 test("WWW",3,0,false);test("CCC",3,3,false);test("NNN",3,3,false);test("WNC",3,2,false);
 for(uint32_t serial : {0u,0x1234abcdu,0xffffffffu}) {
  auto r=gen2_sht::read_serial([](uint8_t cmd){return cmd==0x89;},micros,delay,delayMicroseconds,
    [serial](uint16_t* p){p[0]=serial>>16;p[1]=uint16_t(serial);return true;});
  assert(r.valid && r.attempts==1 && r.wait_us==10000 && r.value==serial);
 }
 std::puts("PASS SHT40 production setup + polling: 13 timing/error cases, rollover, bounded retries, partial data discarded, 3 serial values, measurements after failure");
}
''',encoding='utf8')
exe=b/"sht40.exe"
run([opts.cxx,*opts.cxx_arg,"-std=c++17","-I"+str(b),"-I"+str(base),str(cpp),"-o",str(exe)],check=True)
run([str(exe)],check=True)
