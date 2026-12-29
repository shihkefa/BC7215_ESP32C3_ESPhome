"""Run both production YAML lambdas against deterministic GPIO, timer and output doubles."""
import argparse, subprocess, textwrap
from pathlib import Path
p=argparse.ArgumentParser()
p.add_argument('--cxx',default='g++')
p.add_argument('--cxx-arg',action='append',default=[])
p.add_argument('--build-dir',type=Path,required=True)
a=p.parse_args()
root=Path(__file__).resolve().parents[1]
b=a.build_dir.resolve();b.mkdir(parents=True,exist_ok=True)
def body(name):
    s=(root/name).read_text('utf8').split('lambda: |-\n',1)[1]
    return textwrap.dedent(s.split('\n  - interval:',1)[0])
code=r'''
#include <cassert>
#include <cstdio>
#include <initializer_list>
#include "gen2_panel.h"
using namespace esphome;
#define id(x) x
#define ESP_LOGW(...) ((void)0)
uint32_t ms=0xfffff000; uint32_t millis(){return ms;}
struct In {
 bool state=false;bool has_state(){return true;}
 void publish_state(bool v){state=v;}
} ir_pair_key,smart_home_pair_key,wechat_gate;
struct Out {
 bool lit=false;void turn_on(){lit=true;}void turn_off(){lit=false;}
} ir_red,ir_green,wifi_red,wifi_green;
struct Script {int n=0;void execute(){++n;}} wechat_timeout,open_matter_from_pair_key;
struct Portal {
 uint8_t level=gen2::DEFAULT_BRIGHTNESS;uint8_t led_brightness(){return level;}
 int n=0,toggles=0;
 void request_manual_ap(){++n;}
 void toggle_wifi(){++toggles;}
} gen2_portal;
struct Mijia {
 bool saved=false;uint8_t state=0;uint8_t network_state(){return state;}
 bool configured(){return saved;}
 void set_panel_diagnostic(const char*,uint32_t,uint32_t){}
} mijia_controller;
struct Network {bool off=true;bool is_disabled(){return off;}bool wifi=false;bool is_connected(){return wifi;}} network_wifi;
int sensor_i2c=0;
uint32_t result=0;
namespace esphome::gen2 {
struct PanelDriver {
 void update(int,Mode m,bool p,bool r,bool j,uint8_t l){result=requested_bits(m,p,r,j,l);}
 const char* label(){return "";}
 uint32_t writes() const{return 0;}
 uint32_t errors() const{return 0;}
};
}
struct AC {
 bool selected=true,pairing=false;int pairs=0,next=0,holds=0;
 bool remote_selected(){return selected;}bool remote_pairing(){return pairing;}bool is_pairing(){return pairing;}
 void next_match(){++next;}void start_pairing(){++pairs;}
 void panel_cancel_or_forget(bool can_clear){assert(can_clear==selected);++holds;}
} ac_controller;
void buttons(){
'''+body('pair-keys.yaml')+r'''
}
void lights(){
'''+body('panel-lights.yaml')+r'''
}
void event(In &button,bool pressed,unsigned delay){ms+=delay;button.state=pressed;buttons();}
void clicks(In &button,int count,unsigned gap=120){
 for(int i=0;i<count;i++){event(button,true,gap);event(button,false,95);}
}
void rest(){ms+=700;buttons();}
int main(){
 auto &a=ac_controller;
 auto &one=ir_pair_key; auto &two=smart_home_pair_key;
 one.state=two.state=true;buttons();ms+=14000;buttons();
 one.state=two.state=false;buttons();rest();assert(!a.holds && !wechat_gate.state);
 for(int i=1;i<=12;i++) {
   int before=a.next, paired=a.pairs;
   clicks(one,i,600);
   ms+=649;buttons();assert(a.next==before && a.pairs==paired);
   ms++;buttons();assert(a.next==before+(i==3) && a.pairs==paired+(i==10));
 }
 assert(a.next==1 && a.pairs==1);
 // Holding the smart key in isolation must not start STA, AP or Matter.
 event(two,true,100);event(two,true,9999);assert(!wechat_gate.state);
 event(two,true,1);event(two,false,200);rest();
 assert(!gen2_portal.n && !wechat_gate.state && !wechat_timeout.n && !open_matter_from_pair_key.n);
 assert(!wechat_gate.state);
 assert(!gen2_portal.toggles);
 clicks(two,3);ms+=649;buttons();assert(!gen2_portal.toggles);
 ++ms;buttons();rest();assert(!gen2_portal.n && gen2_portal.toggles==1);
 clicks(two,3);rest();assert(gen2_portal.toggles==2);
 clicks(two,4);rest();assert(gen2_portal.toggles==2);
 clicks(two,9);rest();clicks(two,11);rest();assert(!gen2_portal.n && !wechat_gate.state);
 clicks(two,10);rest();assert(gen2_portal.n==1 && !wechat_gate.state);
 network_wifi.off=false;
 clicks(one,3);event(one,true,100);event(one,true,9999);
 assert(a.holds==0 && a.next==1);event(one,true,1);assert(a.holds==1);
 event(one,true,18000);event(one,false,20);rest();assert(a.holds==1 && a.next==1);
 event(two,true,100);event(two,true,10000);
 assert(!wechat_gate.state && open_matter_from_pair_key.n==1 && gen2_portal.n==1);
 event(two,false,9000);rest();assert(open_matter_from_pair_key.n==1);
 event(two,true,100);event(two,false,10000);
 assert(wechat_timeout.n==0 && open_matter_from_pair_key.n==2);
 for(int i=0;i<10;++i){event(one,true,90);event(two,true,0);event(one,false,95);event(two,false,0);}
 rest();assert(a.pairs==2 && a.next==1 && gen2_portal.n==2);
 assert(gen2_portal.toggles==2); // SW2 ten-click and hold must never toggle.
 a.pairing=true;clicks(one,10);rest();assert(a.pairs==2);
 gen2::Key roll;roll.sample(false,0xfffff010);roll.sample(true,0xfffff050);
 assert(roll.sample(true,uint32_t(0xfffff050u+10000))==gen2::Gesture::HOLD);
 lights();assert((result>>8)==25); // normal boot
 for (auto level:{0,10,25,50,100}) for(int n=0;n<=4;++n)
 for(int wifi=0;wifi<2;wifi++)for(int paired=0;paired<2;paired++)
 for(int selected=0;selected<2;selected++) for(int pairing=0;pairing<2;pairing++){
    gen2_portal.level=level;
    mijia_controller.state=n;mijia_controller.saved=paired;
    network_wifi.wifi=wifi;a.selected=selected;a.pairing=pairing;lights();
    const int net=(wifi || paired) ? (n==3?100:level) : 0;
    const int ir=pairing?100:level;
    assert((result>>8)==level && bool(result&16)==(n==3));
    uint32_t sum[2]={};
    for(uint32_t i=0;i<500;i++){
      unsigned ir_on=0, net_on=0;
      const uint64_t tick=uint64_t(i)*8000;
      unsigned transitions=0;
      for(unsigned sub=0;sub<8000;){
        const auto d=gen2::drive(result,tick+sub,tick+sub);
        const uint8_t on=uint8_t(~d.port);
        assert(!(on&0xf0) && (on&3)!=3 && (on&12)!=12);
        if(on&12)assert(bool(on&8)==(pairing ? bool(((tick+sub)/500000)&1):bool(selected)));
        if(on&3)assert((on&3)==(wifi&&paired?(i<250?1:2):(wifi?1:2)));
        assert(d.next_us>=gen2::MIN_EDGE_US && d.next_us<=20000);
        unsigned len=d.next_us>8000-sub ? 8000-sub : d.next_us;
        if(on&12)ir_on+=len;
        if(on&3)net_on+=len;
        sub+=len;transitions++;
      }
      assert(transitions<=3);
      assert(ir_on==ir*80U);
      if(wifi&&paired){
        assert(net_on<=net*80U);
        if(i%250==125)assert(net_on==net*80U);
        if(i%250==0)assert(!net_on);
        sum[i/250]+=net_on;
      }else assert(net_on==net*80U);
    }
    if(wifi&&paired){
      assert(sum[0]==sum[1]);
      const int deviation=int(sum[0])-net*10000;
      assert(deviation<5000 && deviation>-5000);
    }
 }
 puts("PASS duty: 400 combinations, steady, pairing overrides, restored level, zero, non-overlap, edge spacing and breathing peaks");
 gen2_portal.level=100;mijia_controller.state=0;
 for (int wifi=0;wifi<2;wifi++)for(int paired=0;paired<2;paired++)
 for(int selected=0;selected<2;selected++)for(int pairing=0;pairing<2;pairing++){
   network_wifi.wifi=wifi; mijia_controller.saved=paired;
   a.selected=selected; a.pairing=pairing; lights();
   assert((result&3)==(wifi | paired<<1));
   int red=0,green=0,ir=0;
   for(unsigned t=0;t<4000000;t+=100){
     auto f=gen2::drive(result,t,t);
     assert(f.next_us>0&&f.next_us<=20000);
     const unsigned on=(~f.port)&255;
     assert((on&0xf0)==0 && (on&3)!=3 && ((on&12)==4 || (on&12)==8));
     bool r=on&1,g=on&2;
     assert(bool(on&8)==bool(pairing?((t/500000)&1):selected));
     if(wifi && paired) {
       if (t<2000000)assert(!g);else assert(!r);
       assert(f.next_us<=8000);
     } else {assert(r==bool(wifi) && g==bool(paired));}
     red+=r;green+=g;ir+=bool(on&8);
   }
   if(wifi && paired)assert(red==green && red>=9700 && red<10600);
   assert(ir==(pairing?20000:selected?40000:0));
 }
 for(uint64_t origin : {0ULL,4294967000ULL,864000000000ULL}){
  uint32_t prev=0;int levels=0;
  for(uint32_t j=0;j<250;j++){
   auto f=gen2::drive(gen2::requested_bits(gen2::Mode::BOTH,false,false,false,100),origin+j*8000,j*8000);
   uint32_t duty=(f.port&1)?0:f.next_us;
   assert(j<=125?duty>=prev:duty<=prev);
   if (duty!=prev)levels++;
   prev=duty;
  }
  assert(levels>130);
 }
 puts("PASS all 16 WiFi/Mijia/IR combinations, 4s red/green PWM, non-overlap, ramp, IR cadence, long uptime and gestures");
}
'''
file=b/'panel.cpp';file.write_text(code,'utf8')
exe=b/'panel.exe'
subprocess.run([a.cxx,*a.cxx_arg,'-std=c++17','-I'+str(root/'components/bc7215a'),str(file),'-o',str(exe)],check=True)
subprocess.run([str(exe)],check=True)

