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
for f in ("wechat_admin.h", "gen2_brightness.h"):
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
 bool select_code_source(uint8_t s) { if (!saved) return false; code_source_=s; ++writes; return true; }
 void recover_reception() { if (!busy) rx_recovery_stage_=1; ++writes; }
 void retry_communication() { phase_=IDLE; ++writes; }
};
}
''', encoding="utf-8")
test = out / "main.cpp"
test.write_text(r'''
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <initializer_list>
namespace esphome {
namespace bc7215a_web {
struct Portal {
 uint8_t state=0, profile=0, brightness=0;
 bool save=true;
 uint8_t ble_wifi_status() const { return state; }
 uint8_t ble_profile() const { return profile; }
 uint8_t led_brightness() const { return brightness; }
 bool ble_set_power(uint8_t w,uint8_t b) { if(!save) return false; profile=w+3*b; return true; }
 bool ble_set_brightness(uint8_t b) { if(!save) return false; brightness=b; return true; }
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
 unsigned requests=0;
 bool stack_started() const { return started; }
 bool is_failed() const { return failed; }
 bool is_commissioning_window_open() const { return window; }
 bool has_committed_fabric() const { return fabric; }
 void open_commissioning_window() { ++requests; }
};
inline MatterComponent *global_matter_component=nullptr;
}
}
#include "bc7215a/wechat_admin.h"
using namespace esphome;
using namespace esphome::bc7215a;
using namespace esphome::bc7215a::wechat;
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
}
''', encoding="utf-8")
exe = out / "admin.exe"
subprocess.run([args.cxx, *args.cxx_arg, "-std=c++17", str(test), "-o", str(exe)], check=True)
subprocess.run([str(exe)], check=True)
