"""Compile the production BLE command/snapshot code with main-loop test doubles."""
import argparse
from pathlib import Path
import subprocess

p = argparse.ArgumentParser()
p.add_argument("--build-dir", type=Path, required=True)
p.add_argument("--cxx", default="g++")
p.add_argument("--cxx-arg", action="append", default=[])
args = p.parse_args()
src = Path(__file__).resolve().parents[1] / "components"
out = args.build_dir.resolve()
ac = out / "bc7215a"
ac.mkdir(parents=True, exist_ok=True)
for f in ("wechat_admin.h", "wechat_app.h", "gen2_brightness.h"):
    (ac / f).write_bytes((src / "bc7215a" / f).read_bytes())
for header in ("bc7215a_web/portal.h", "mijia_bc7215/mijia_bc7215.h", "matter/matter_component.h"):
    path = out / header
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("// SDK double in main.cpp\n", encoding="utf-8")
real = (src / "bc7215a/bc7215a_climate.h").read_text(encoding="utf-8")
getters = real[real.index("  bool ir_faulted() const"):real.index("  void panel_cancel_or_forget(")]
(ac / "bc7215a_climate.h").write_text(r'''
#pragma once
namespace esphome::bc7215a {
struct IRDiagnostics { uint32_t seq=0; unsigned bits=0, segments=0, status=0; const char *result="none"; };
struct BC7215AClimate {
 enum Phase {IDLE, PAIR, LEARN, FAULT} phase_=IDLE;
 bool paired_ok_=false, candidate_count_limited_=false, busy=false, saved=true, sample=false;
 uint8_t rx_recovery_stage_=0;
 uint16_t candidate_count_=0;
 struct { uint8_t match=0; struct { uint8_t count=0; } base; } candidate_;
 IRDiagnostics ir_event_{};
 uint32_t code_source_=0;
 unsigned count=0, writes=0;
 int temp=-1, mode=-1, fan=-1, power=-1;
''' + getters + r'''
 bool remote_selected() const { return paired_ok_; }
 bool remote_pairing() const { return phase_==PAIR; }
 bool is_learning() const { return phase_==LEARN; }
 bool is_pairing() const { return remote_pairing() || is_learning(); }
 bool can_manage_codes() const { return !busy && !rx_recovery_stage_ && phase_!=FAULT && phase_!=LEARN; }
 bool has_learning_sample() const { return sample; }
 unsigned learned_count() const { return count; }
 uint32_t code_source() const { return code_source_; }
 void start_pairing() { phase_=PAIR; ++writes; }
 void next_match() { if (candidate_.match+1 < candidate_count_) ++candidate_.match; ++writes; }
 void cancel_pairing() { phase_=IDLE; ++writes; }
 bool start_learning(int m,int t,int f,bool on) { mode=m; temp=t; fan=f; power=on; phase_=LEARN; ++writes; return true; }
 void cancel_learning() { phase_=IDLE; ++writes; }
 // Only this fixture has a factory profile. Use four distinct bytes to catch
 // truncation and byte-order errors in the app's extended source selector.
 struct Profile { uint32_t id; };
 static unsigned factory_profile_count() { return 1; }
 static Profile factory_profile(unsigned i) { assert(i==0); return {0x12345678u}; }
 bool select_code_source(uint32_t s) {
   if (!saved || (s && !(s==1 && count) && s!=factory_profile(0).id)) return false;
   code_source_=s; ++writes; return true;
 }
 void recover_reception() { if (!busy) rx_recovery_stage_=1; ++writes; }
 void retry_communication() { phase_=IDLE; ++writes; }
};
}
''', encoding="utf-8")
test = out / "main.cpp"
test.write_text(r'''
#include <array>
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <initializer_list>
#include <string>
#include <vector>
namespace esphome {
namespace bc7215a_web {
struct Portal {
 uint8_t state=0, profile=0, brightness=0;
 bool save=true;
 unsigned join_calls=0, settings=0;
 std::string ssid, psk;
 bool ble_join_wifi(const char *s,const char *p) {
   ++join_calls;
   assert(s && p && *s && std::strlen(s)<=32 && std::strlen(p)<=64);
   if (!save) return false;
   ssid=s; psk=p; return true;
 }
 uint8_t ble_wifi_status() const { return state; }
 uint8_t ble_profile() const { return profile; }
 uint8_t led_brightness() const { return brightness; }
 bool ble_set_power(uint8_t w,uint8_t b) { if(!save) return false; ++settings; profile=w+3*b; return true; }
 bool ble_set_brightness(uint8_t b) { if(!save) return false; ++settings; brightness=b; return true; }
};
}
namespace mijia_bc7215 {
struct MijiaBridge {
 uint8_t network=0; bool bound=false; unsigned requests=0;
 bool configured() const { return bound; }
 uint8_t network_state() const { return network; }
 void start_pairing() { ++requests; }
};
}
namespace matter {
struct MatterComponent {
 bool started=false, failed=false, window=false, fabric=false;
 unsigned requests=0, clears=0;
 bool stack_started() const { return started; }
 bool is_failed() const { return failed; }
 bool is_commissioning_window_open() const { return window; }
 bool has_committed_fabric() const { return fabric; }
 void open_commissioning_window() { ++requests; }
 void clear_fabrics() { ++clears; }
};
inline MatterComponent *global_matter_component=nullptr;
}
}
#include "bc7215a/wechat_admin.h"
#include "bc7215a/wechat_app.h"
using namespace esphome;
using namespace esphome::bc7215a;
using namespace esphome::bc7215a::wechat;
static void test_app_commands();
int main() {
 BC7215AClimate ac;
 auto command=[&](std::initializer_list<uint8_t> p){return admin_command(ac,p.begin(),uint8_t(p.size()));};
 uint8_t b[21]={0xb6,32,0x80}; b[20]=0xcd;
 admin_snapshot(ac,b);
 for(int i=3;i<20;++i) assert(!b[i]);
 assert(command({})==1 && command({0x80})==1);
 for(uint8_t op:{0x46,0x47,0x48,0x49,0x4a,0x4b,0x4c,0x4d,0x50,0x51,0x52,0x53}) {
   const unsigned length=op==0x49?5:op==0x52?3:op==0x4b||op==0x50||op==0x53?2:1;
   uint8_t packet[6]={op};
   for(unsigned n=0;n<=6;++n) if(n!=length) assert(admin_command(ac,packet,n)==1);
 }
 assert(command({0x50,0xa5})==6 && command({0x51})==6 && command({0x52,2,1})==6 && command({0x53,10})==6);
 assert(command({0x47})==3 && command({0x4c})==3 && command({0x48})==4 && command({0x4a})==4);
 assert(command({0x49,2,0,25,0})==2 && command({0x49,1,5,25,3})==2);
 assert(command({0x49,1,1,15,1})==2 && command({0x49,1,1,31,1})==2 && command({0x49,1,1,25,4})==2);
 assert(command({0x4b,2})==2 && command({0x4b,1})==6);
 ac.busy=true;
 assert(command({0x46})==4 && command({0x49,1,1,25,1})==4 && !ac.writes);
 ac.busy=false;
 assert(!command({0x46}) && command({0x46})==4 && command({0x49,1,1,25,1})==4 && command({0x4b,0})==4);
 admin_snapshot(ac,b); assert(b[3]==1);
 assert(!command({0x48}) && !ac.is_pairing());
 assert(!command({0x49,1,4,16,3}) && ac.mode==4 && ac.temp==16 && ac.fan==3 && ac.power==1);
 assert(command({0x46})==4 && command({0x48})==4);
 admin_snapshot(ac,b); assert(b[3]==2);
 ac.sample=true; admin_snapshot(ac,b); assert(b[3]==6);
 assert(!command({0x4a}) && !command({0x49,0,0,30,0}) && !ac.power && !command({0x4a}));
 ac.count=301; ac.saved=false;
 assert(command({0x4b,1})==7 && !ac.code_source_);
 ac.saved=ac.paired_ok_=true;
 assert(!command({0x4b,1}) && command({0x47})==6);
 admin_snapshot(ac,b); assert(b[8]==1);
 assert(!command({0x4b,0}));
 ac.candidate_.base.count=1; ac.candidate_count_=2;
 assert(!command({0x47}) && command({0x47})==6);
 admin_snapshot(ac,b); assert(b[4]==2 && b[5]==2);
 ac.candidate_count_=256; assert(!ac.match_total());
 ac.candidate_count_=4; ac.candidate_count_limited_=true; assert(!ac.match_total());
 assert(!command({0x4c}) && command({0x4c})==4 && command({0x4d})==4);
 ac.rx_recovery_stage_=0; ac.phase_=ac.FAULT;
 assert(command({0x46})==5 && command({0x49,1,3,30,3})==5);
 admin_snapshot(ac,b); assert(b[3]==8);
 bc7215a_web::Portal portal; admin_portal=&portal;
 mijia_bc7215::MijiaBridge mj; admin_mijia=&mj;
 matter::MatterComponent mt; matter::global_matter_component=&mt;
 assert(command({0x50,0})==2 && !mj.requests);
 mj.network=3; assert(command({0x50,0xa5})==4 && !mj.requests);
 mj.network=7; assert(command({0x50,0xa5})==4 && !mj.requests);
 mj.network=2; assert(!command({0x50,0xa5}) && mj.requests==1);
 assert(command({0x51})==6);
 mt.started=true;
 for(uint8_t w:{0,1,2,4}) { portal.state=w; assert(command({0x51})==6); }
 portal.state=3; mt.failed=true;
 assert(command({0x51})==6 && !mt.requests);
 mt.failed=false;
 assert(!command({0x51}) && mt.requests==1);
 admin_snapshot(ac,b); assert((b[3]&0xe0)==32);
 mt.window=true; assert(!command({0x51}) && mt.requests==1);
 assert(command({0x52,3,1})==2 && command({0x52,1,3})==2 && command({0x53,15})==2);
 portal.save=false;
 assert(command({0x52,1,1})==7 && command({0x53,25})==7);
 portal.save=true;
 for(uint8_t l:{0,10,25,50,100}) assert(!command({0x53,l}) && portal.brightness==l);
 assert(!command({0x52,2,1}) && portal.profile==5);
 assert(!command({0x4d}) && !ac.ir_faulted());
 mt.fabric=true; mj.bound=true; mj.network=4;
 ac.code_source_=256; ac.ir_event_={0x1234beefu,4096,4,0x80,"decoder"};
 admin_snapshot(ac,b);
 const uint8_t expected[]={0xb6,32,0x80,0xf0,0,0,45,1,255,4,3,5,100,0,16,4,128,0xef,0xbe,7,0xcd};
 assert(!std::memcmp(b,expected,sizeof expected));
 unsigned i=0;
 for(const auto result:{"none","ok","paired","sample","partial","unmatched","incomplete","parser"}) {
   ac.ir_event_.result=result; admin_snapshot(ac,b); assert(b[19]==i++);
 }
 std::puts("PASS BLE administration: lengths, 12 commands, busy/fault and unpaired states, storage failures, Matter and Mijia gates, exact 20-byte snapshot, IR outcomes");
 test_app_commands();
}

// Exercise the deployed app's wire bytes, independently of the internal
// command numbers above. Security and delayed restart belong to the transport.
static void test_app_commands() {
 using Bytes=std::vector<uint8_t>;
 BC7215AClimate ac;
 bc7215a_web::Portal portal; admin_portal=&portal; portal.state=3;
 mijia_bc7215::MijiaBridge mj; admin_mijia=&mj;
 matter::MatterComponent mt; matter::global_matter_component=&mt;
 mt.started=mt.fabric=true;
 enum Effect {IR, WIFI, SETTINGS, MIJIA, OPEN, CLEAR, NONE};
 auto counters=[&](){
   return std::array<unsigned,NONE>{ac.writes,portal.join_calls,portal.settings,
                                     mj.requests,mt.requests,mt.clears};
 };
 // Check both the return code the app will see and every dispatched action.
 // In particular, accepting 51 may never open a Matter commissioning window.
 auto check=[&](const Bytes &pkt,int expected,Effect effect=NONE) {
   auto wanted=counters();
   if(effect!=NONE) ++wanted[effect];
   assert(pkt.size()<=255);
   const auto rc=app_command(ac,pkt.data(),uint8_t(pkt.size()));
   if (rc>5 || (expected<0 ? rc==0 : rc!=expected) || counters()!=wanted) {
     std::fprintf(stderr,"app op=%02x n=%zu rc=%u expected=%d effect=%d\n",
                  pkt.empty()?0u:unsigned(pkt[0]),pkt.size(),unsigned(rc),expected,int(effect));
     assert(false);
   }
 };
 assert(app_command(ac,nullptr,1)==1);
 check({},1);
 for (unsigned op=0x45;op<=0x51;++op) {
   for (unsigned n=1;n<=100;++n) {
     if (op==0x4b ? n>=4 && n<=99 : op==0x4a ? n==2 || n==5 : n==(op==0x48?5u:1u)) continue;
     Bytes p(n,0); p[0]=uint8_t(op);
     check(p,1);
   }
 }
 // Reject frames from the previous sample, including its valid confirmation
 // byte for Mijia, power/brightness writes and fragmented Wi-Fi sequence.
 check({0x49,1,1,25,3},1); check({0x4b,1},1); check({0x50,0xa5},1);
 check({0x52,2,1},1); check({0x53,25},1); check({0x54,1,4,8},1);
 check({0x55,1,0,'x'},1); check({0x56,1},1); check({0x57,1},1);
 check({0x52},1); check({0xff},1);

 check({0x46},3); check({0x47},4); check({0x49},4); check({0x4f},3);
 ac.busy=true;
 check({0x45},4); check({0x48,1,25,3,1},4); check({0x4a,0},4);
 ac.busy=false;
 check({0x45},0,IR); assert(ac.remote_pairing());
 check({0x45},4); check({0x46},4); check({0x48,1,25,3,1},4);
 check({0x49},4); check({0x4a,0},4); check({0x51},4);
 check({0x47},0,IR); assert(!ac.is_pairing());
 ac.paired_ok_=true; ac.candidate_.base.count=1; ac.candidate_count_=2;
 check({0x46},0,IR); assert(ac.match_number()==2);
 check({0x46},4,IR); assert(ac.match_number()==2);  // Exhausted, no wrap.

 // Learn uses [mode,temperature,fan,power], unlike an all-settings command.
 check({0x48,5,25,1,1},2); check({0x48,1,15,1,1},2); check({0x48,1,31,1,1},2);
 check({0x48,1,25,4,1},2); check({0x48,1,25,1,2},2);
 check({0x48,4,16,3,1},0,IR);
 assert(ac.is_learning() && ac.mode==4 && ac.temp==16 && ac.fan==3 && ac.power==1);
 check({0x47},4); check({0x4a,0},4); check({0x51},4);
 check({0x49},0,IR); assert(!ac.is_learning());
 check({0x48,0,30,0,0},0,IR);
 assert(ac.is_learning() && ac.mode==0 && ac.temp==30 && ac.fan==0 && ac.power==0);
 check({0x49},0,IR);
 check({0x4a,1},2); ac.count=1;
 check({0x4a,1},0,IR); assert(ac.code_source()==1);
 check({0x4a,2},2); check({0x4a,0,0,0,0x80},2);
 check({0x4a,0x78,0x56,0x34,0x12},0,IR); assert(ac.code_source()==0x12345678u);
 ac.saved=false; check({0x4a,0},2); assert(ac.code_source()==0x12345678u);
 ac.saved=true; check({0x4a,0},0,IR); assert(ac.code_source()==0);

 // Reproduce encodeWifiPayload() using byte counts, never character counts.
 auto wifi=[](const std::string &s,const std::string &key) {
   Bytes p{0x4b,uint8_t(s.size())};
   p.insert(p.end(),s.begin(),s.end()); p.push_back(uint8_t(key.size()));
   p.insert(p.end(),key.begin(),key.end()); return p;
 };
 const std::string ssid=u8"\u5ba2\u5ef3\u7a7a\u8abf\u85cd\u7259\u914d\u7db2\u6e2c\u8a66AB";
 const std::string hex="0123456789aBcDeF", key=hex+hex+hex+hex;
 const Bytes full=wifi(ssid,key), open=wifi("a","");
 static_assert(APP_PACKET_MAX==99);
 assert(ssid.size()==32 && full.size()==99 && full[34]==64);
 check(full,0,WIFI); assert(portal.ssid==ssid && portal.psk==key);
 for(size_t n=1;n<full.size();++n) check(Bytes(full.begin(),full.begin()+n),-1);
 check(wifi("",key),2); check(wifi(ssid+"x",""),2);
 check(wifi("x",std::string(7,'a')),2); check(wifi("x",key+"a"),2);
 check(wifi("x",std::string(64,'g')),2);
 check(wifi(std::string("a\0b",3),""),2); check(wifi("a",std::string("1234\0abc",8)),2);
 check({0x4b,255,'x',0},2); check({0x4b,1,'x',255},1); check({0x4b,1,'x',0,0},1);
 assert(portal.ssid==ssid && portal.psk==key);
 portal.state=0;
 check(open,0,WIFI); assert(portal.ssid=="a" && portal.psk.empty());
 check(wifi("xyz","12345678"),0,WIFI); assert(portal.ssid=="xyz" && portal.psk=="12345678");
 const std::string key63(63,'!');
 check(wifi("xyz",key63),0,WIFI); assert(portal.psk==key63);
 portal.save=false; check(full,4,WIFI); assert(portal.psk==key63); portal.save=true;
 portal.state=2; check(open,4); check({0x51},4);
 admin_portal=nullptr;
 check(open,4); check({0x4d},4); check({0x4e},4); check({0x51},4);
 admin_portal=&portal;

 admin_mijia=nullptr; check({0x4c},4); admin_mijia=&mj;
 for (uint8_t state:{3,7}) { mj.network=state; check({0x4c},4); }
 mj.network=4; check({0x4c},0,MIJIA);
 for (uint8_t state:{0,1,2,4}) {
   portal.state=state; check({0x4d},4); check({0x4e},4);
 }
 portal.state=3;
 matter::global_matter_component=nullptr; check({0x4d},4); check({0x4e},4);
 matter::global_matter_component=&mt;
 mt.started=false; check({0x4d},4); check({0x4e},4); mt.started=true;
 mt.failed=true; check({0x4d},4); check({0x4e},4); mt.failed=false;
 mt.fabric=false; check({0x4e},4); check({0x4d},0,OPEN);
 mt.window=true; check({0x4d},0); mt.window=false;
 mt.fabric=true; check({0x4e},0,CLEAR);
 check({0x51},0); assert(mt.clears==1 && mt.requests==1 && mj.requests==1);
 check({0x4f},0,IR); assert(ac.recovering_reception());
 check({0x4f},4); check({0x51},4); ac.rx_recovery_stage_=0;
 check({0x50},4); ac.phase_=ac.FAULT;
 check({0x45},5); check({0x48,1,25,1,1},5); check({0x4a,0},5); check({0x4f},5);
 check({0x50},0,IR); assert(!ac.ir_faulted());
 admin_mijia=nullptr; admin_portal=nullptr; matter::global_matter_component=nullptr;
 std::puts("PASS WeChat app 45-51: routing, lengths, return codes, UTF-8 Wi-Fi up to 99 bytes, Matter, Mijia and restart gates");
}
''', encoding="utf-8")
exe = out / "admin.exe"
subprocess.run([args.cxx, *args.cxx_arg, "-std=c++17", str(test), "-o", str(exe)], check=True)
subprocess.run([str(exe)], check=True)
