#include "bc7215a_climate.h"
#include <iostream>
#include <thread>
#include <atomic>
using namespace esphome;
using namespace esphome::bc7215a;
struct MemoryCodes : LearnedStorage {
  std::map<unsigned, std::vector<uint8_t>> codes;
  bool fail=false;
  int read_error=-1, writes=0;
  bool read(unsigned slot,uint8_t *data,size_t &size) override {
    if (int(slot)==read_error) return false;
    const auto it=codes.find(slot);
    if(it==codes.end()){size=0;return false;}
    if(it->second.size()>size)return false;
    size=it->second.size();memcpy(data,it->second.data(),size);return true;
  }
  bool write(unsigned slot,const uint8_t *data,size_t size) override {
    writes++;
    if(fail)return false;codes[slot]={data,data+size};return true;
  }
};
struct Fixture {
  uart::UARTComponent bus; UARTStream stream{&bus}; BC7215 driver{stream,0,1}; BC7215AC ac{driver};
  InternalGPIOPin mod,busy; text_sensor::TextSensor status,info;
  MemoryCodes storage; BC7215AClimate c;
  Fixture(bool clear=true) {
    if(clear)preferences.clear(); preference_save_ok=preference_sync_ok=true;ir_count=0;
    c.ac_=&ac;c.driver_=&driver;c.stream_=&stream;c.mod_=&mod;c.busy_=&busy;
    c.status_=&status;c.learned_info_=&info;c.learned_storage_=&storage;c.phase_=c.UNPAIRED;
    c.setup_learned_();
  }
  void sample(unsigned tag,int m=1,int t=25,int f=0,bool power=true,unsigned segments=1,unsigned bits=48,bool rev=false) {
    std::lock_guard<std::recursive_mutex> guard(c.learning_mutex_); // Same lock as production loop().
    ac.sampleCount=segments;
    for(unsigned s=0;s<segments;s++) {
      ac.sampleData[s]={};ac.sampleFormat[s]={};ac.sampleStatus[s]=rev?0x52:0x12;
      ac.sampleFormat[s].signature.inByte=0x12;
      for(unsigned j=0;j<32;j++)ac.sampleFormat[s].format[j]=j+1+s;
      ac.sampleData[s].bitLen=bits;
      uint8_t data[]={uint8_t(tag),uint8_t(tag>>8),uint8_t(t),uint8_t(m),uint8_t(f),uint8_t(power)};
      for(unsigned j=0;j<(bits+7)/8;j++) ac.sampleData[s].data[j]=(data[j%6]+s)^(rev?0xff:0);
    }
    c.received_();
  }
  void learn(int m,int t,int f,bool power,unsigned tag,unsigned segments=1,unsigned bits=48,bool rev=false) {
    assert(c.start_learning(m,t,f,power));
    sample(tag,m,t,f,power,segments,bits,rev);assert(c.phase_==c.LEARN&&c.learning_first_&&ir_count==0);
    sample(tag,m,t,f,power,segments,bits,rev);
    if (c.phase_!=c.LISTEN) std::cerr<<"learning failed: tag="<<tag<<", "<<status.state<<"\n";
    assert(c.phase_==c.LISTEN&&c.code_source_==1&&c.paired_ok_);
  }
  void command(int m,int t,int f,bool power=true) {
    static const climate::ClimateMode modes[]={climate::CLIMATE_MODE_AUTO,climate::CLIMATE_MODE_COOL,climate::CLIMATE_MODE_HEAT,climate::CLIMATE_MODE_DRY,climate::CLIMATE_MODE_FAN_ONLY};
    static const climate::ClimateFanMode fans[]={climate::CLIMATE_FAN_AUTO,climate::CLIMATE_FAN_LOW,climate::CLIMATE_FAN_MEDIUM,climate::CLIMATE_FAN_HIGH};
    auto call=c.make_call();call.set_mode(power?modes[m]:climate::CLIMATE_MODE_OFF);call.set_target_temperature(t);call.set_fan_mode(fans[f]);call.perform();
    assert(c.pending_);c.begin_command_();
  }
  void ack(){driver.ack=true;c.loop();}
};
int main(){
 {Fixture x;
  x.learn(1,25,0,true,17);
  const auto saved=x.storage.codes;
  const int writes=x.storage.writes;
  const auto revision=x.c.learned_revision();
  x.storage.read_error=97;
  for (int t : {25,26}) {
    assert(x.c.start_learning(1,t,0,true));
    // First fail to read the slot being replaced, then fail duplicate detection.
    const int tag=t==25?18:17;
    x.sample(tag);x.sample(tag);
    assert(!x.c.is_learning()&&x.c.learned_revision()==revision&&x.c.learned_count()==1);
    assert(x.storage.codes==saved&&x.storage.writes==writes);
    assert(x.status.state.find("讀取原有樣本失敗")!=std::string::npos);
  }
  x.c.setup_learned_(); // A read error during boot must not authorize a write either.
  assert(x.c.start_learning(1,25,0,true));x.sample(18);x.sample(18);
  assert(x.storage.codes==saved&&x.storage.writes==writes);
  x.storage.read_error=-1;x.c.setup_learned_();
  assert(x.c.delete_learned_code(97));
  x.learn(1,25,0,true,19); // A deliberate deletion may be learned again.
  assert(x.c.learned_count()==1&&x.storage.writes==writes+2);
  std::cout<<"PASS read failure protection: overwrite, duplicate, boot error and tombstone reuse\n";
 }
 {Fixture x;
  x.learn(0,25,0,false,0);x.learn(1,25,0,true,1);x.learn(1,26,0,true,2);
  x.c.matter_set_target_temperature(2500);assert(x.c.pending_);
  x.sample(0,0,25,0,false);test_time+=800;x.c.loop();
  assert(!x.c.pending_&&!x.c.current_.power&&!x.c.desired_.power&&ir_count==0);
  std::cout<<"PASS learned OFF cancels queued ON settings\n";
 }
 {Fixture x;
  assert(!x.c.learned_status().ir_fault);
  x.c.fault_("test probe timeout");
  const auto status = x.c.learned_status();
  assert(status.ir_fault && !status.manageable && !status.learning);
  assert(!x.c.start_learning(1,25,0,true) && ir_count==0);
  x.c.retry_communication();
  assert(!x.c.learned_status().ir_fault && !x.c.can_manage_codes() && ir_count==0);
 }
 {Fixture x;
  assert(x.c.learned_status().model.remote_id[0]=='\0');
  for(std::string id:{"", "-remote", "a/b", "a b", "UPPER"})
    assert(!x.c.bind_learned_model(id,false));
  assert(BC7215AClimate::valid_remote_id(std::string(64,'a'))&&!BC7215AClimate::valid_remote_id(std::string(65,'a')));
  // v2.0.0 could save samples before a model was named. Adoption must be explicit.
  x.learn(1,25,0,true,17);
  assert(!x.c.bind_learned_model("brand-a",false));
  assert(x.c.bind_learned_model("brand-a",true)&&x.c.bind_learned_model("brand-a",false));
  assert(!x.c.bind_learned_model("brand-b",true));
  Fixture next(false);next.storage.codes=x.storage.codes;next.c.setup_learned_();
  assert(std::string(next.c.learned_status().model.remote_id)=="brand-a"&&next.c.learned_count()==1);
  assert(next.c.start_learning(1,25,1,true));
  auto state=next.c.learned_status();assert(state.learning_slot==98&&!state.sample_received);
  next.sample(123);assert(next.c.learned_status().sample_received);
  assert(!next.c.bind_learned_model("brand-a",false));
  next.c.cancel_learning();assert(next.c.learned_status().learning_slot==-1);
  assert(next.c.delete_learned_code(97));
  preference_sync_ok=false;assert(!next.c.bind_learned_model("brand-b",false));preference_sync_ok=true;
  assert(std::string(next.c.learned_status().model.remote_id)=="brand-a");
  assert(next.c.bind_learned_model("brand-b",false)&&ir_count==0);
  std::cout<<"PASS model binding: legacy consent, conflict rejection, reboot persistence, active capture slot, rollback and empty-library reassignment\n";
 }
 {Fixture x;
  assert(!x.c.start_learning(5,25,0,true)&&!x.c.start_learning(1,31,0,true)&&ir_count==0);
  x.c.start_learning(1,25,0,true);x.sample(33);x.sample(34);
  assert(x.c.phase_==x.c.LEARN&&!x.c.learned_count());
  x.c.cancel_learning();assert(x.c.phase_==x.c.UNPAIRED&&x.storage.codes.empty());
  x.c.start_learning(1,25,0,true);test_time+=60001;x.c.loop();assert(x.c.phase_==x.c.UNPAIRED&&x.storage.codes.empty());
  x.learn(1,25,0,true,33);
  const auto saved=x.storage.codes;
  x.c.start_learning(1,26,0,true);x.sample(33);x.sample(33);
  assert(x.c.is_learning()&&x.c.learned_count()==1&&x.storage.codes==saved);
  x.c.cancel_learning();x.storage.fail=true;x.c.start_learning(1,26,0,true);x.sample(34);x.sample(34);
  assert(x.c.learned_count()==1&&x.storage.codes==saved&&x.c.phase_==x.c.LISTEN);
  x.storage.fail=false;x.command(1,26,0);assert(ir_count==0&&x.c.phase_==x.c.LISTEN&&x.c.current_.temperature==25);
  x.command(1,25,0);assert(x.c.phase_==x.c.TX_LEARNED&&ir_count==1);
  assert(!x.c.start_learning(1,25,0,true)&&!x.c.select_code_source(0));x.ack();assert(x.c.known_);
  assert(x.c.delete_learned_code(1+((1*15+9)*4))&&x.c.learned_count()==0&&!x.c.paired_ok_);
  std::cout<<"PASS learning: validation, two-sample confirmation, mismatch/cancel/timeout, duplicate-state rejection, write failure, exact-match gating and delete\n";
 }
 {Fixture x;
  x.learn(0,16,0,true,9,4,45,true);x.command(0,16,0);
  for(unsigned i=0;i<4;i++){
    assert(x.driver.learned_sent.size()==i+1&&x.driver.learned_formats[i].signature.inByte==0x12);
    assert(x.driver.learned_sent[i].bitLen==45&&x.driver.learned_sent[i].data[0]==uint8_t((9+i)^255));
    x.ack();if(i<3){assert(x.c.phase_==x.c.TX_LEARNED_GAP);test_time+=44;x.c.loop();assert(x.driver.learned_sent.size()==i+1);test_time++;x.c.loop();}
  }
  assert(x.c.phase_==x.c.LISTEN&&x.c.known_&&ir_count==4);
  x.command(0,16,0);const int before=ir_count;init_ok=false;test_time+=3001;x.c.loop();
  assert(ir_count==before&&!x.c.known_&&x.c.code_source_==1&&x.c.rx_recovery_stage_==1);init_ok=true;
  test_time+=40;x.c.loop();x.driver.ack=true;x.c.loop();assert(ir_count==before);
  std::cout<<"PASS raw replay: four segments, REV payload/format pairing, non-byte lengths, ACK-before-gap sequencing and timeout without retransmit\n";
 }
 {Fixture x;
  x.learn(0,25,0,false,0);
  for(int m=0;m<5;m++)for(int t=16;t<=30;t++)for(int f=0;f<4;f++)x.learn(m,t,f,true,1+((m*15+t-16)*4+f));
  assert(x.c.learned_count()==301&&ir_count==0);
  size_t bytes=0;for(auto &entry:x.storage.codes)bytes+=entry.second.size();assert(bytes<20000);
  for(int m=0;m<5;m++)for(int t=16;t<=30;t++)for(int f=0;f<4;f++){
    x.command(m,t,f);assert(x.c.phase_==x.c.TX_LEARNED);x.ack();
    assert(x.c.current_.mode==m&&x.c.current_.temperature==t&&x.c.current_.fan==f&&x.c.current_.power);
  }
  x.command(0,25,0,false);x.ack();assert(!x.c.current_.power&&ir_count==301);
  x.sample(1+((1*15+9)*4),1,25,0);assert(x.c.known_&&x.c.current_.temperature==25&&ir_count==301);
  x.sample(65530);assert(!x.c.known_&&ir_count==301);
  Fixture reboot(false);reboot.storage.codes=x.storage.codes;reboot.c.setup_learned_();reboot.c.phase_=reboot.c.PROBE;reboot.driver.ack=true;reboot.c.loop();
  assert(reboot.c.paired_ok_&&!reboot.c.known_&&reboot.c.learned_count()==301&&ir_count==0);
  LearnedRecord r;assert(reboot.c.read_learned_code(0,r));uint8_t encoded[2220];auto len=reboot.c.encode_record_(r,encoded);
  for(size_t n=0;n<len;n++){LearnedRecord bad;assert(!reboot.c.decode_record_(encoded,n,bad));}
  encoded[len-1]^=1;assert(!reboot.c.decode_record_(encoded,len,r));
  reboot.storage.codes[0][0]^=1;reboot.c.setup_learned_();assert(reboot.c.learned_count()==300);
  std::cout<<"PASS complete local library: 301 states, all power/mode/temp/fan commands, compact storage, reboot without IR, known/unknown RX and corrupt/truncated record rejection\n";
 }
 {Fixture x;
  x.learn(1,25,0,true,17);
  std::atomic<bool> running{true};std::atomic<unsigned> reads{0};
  std::thread http([&]{while(running){auto status=x.c.learned_status();assert(status.count==1);
    LearnedRecord record;assert(x.c.read_learned_code(97,record)&&x.c.valid_record_(record));reads++;}});
  while(reads==0)std::this_thread::yield();
  for(unsigned i=0;i<100;i++)x.learn(1,25,0,true,1000+i);
  running=false;http.join();assert(reads>0);
  std::cout<<"PASS concurrency: coherent HTTP status snapshots and raw exports during main-loop learning overwrites\n";
 }
 {Fixture x;
  assert(BC7215AClimate::factory_profile_count()==2);
  const auto source=BC7215AClimate::factory_profile(0).id;
  x.c.start_pairing();x.sample(1+((1*15+9)*4),1,25,0);
  assert(x.c.code_source_==source&&x.c.paired_ok_&&ir_count==0&&x.storage.codes.empty());
  for(int m=0;m<5;m++)for(int t=16;t<=30;t++)for(int f=0;f<4;f++){
    x.command(m,t,f);assert(x.c.phase_==x.c.TX_LEARNED);x.ack();
    const auto &sent=x.driver.learned_sent.back();assert(sent.data[2]==t&&sent.data[3]==m&&sent.data[4]==f&&sent.data[5]==1);
  }
  x.command(0,25,0,false);x.ack();assert(!x.c.current_.power&&ir_count==301);
  Fixture next(false);next.c.phase_=next.c.PROBE;next.driver.ack=true;next.c.loop();
  assert(next.c.code_source_==source&&next.c.paired_ok_&&!next.c.known_&&next.storage.codes.empty()&&ir_count==0);
  assert(!next.c.select_code_source(123));
  std::cout<<"PASS production reuse: generator-to-real-decoder, fresh-module recognition, all 301 factory commands, persisted profile and no per-module learning/IR on boot\n";
 }
 {Fixture x;
  const auto &profile = BC7215AClimate::factory_profile(1);
  assert(profile.complete_by_mode);
  // A second model has a distinct signal set and supports only COOL (adjustable) and DRY (fixed).
  x.c.start_pairing();
  x.sample(5000 + 1 + ((1 * 15 + 24 - 16) * 4 + 3), 1, 24, 3);
  assert(x.c.code_source_ == profile.id && x.c.paired_ok_ && ir_count == 0);

  // Explicit unsupported requests must survive Matter batching, including reversed write order.
  x.c.matter_set_system_mode(8);
  x.c.matter_set_fan_mode(3);
  x.c.begin_command_();
  assert(ir_count == 0 && x.c.phase_ == x.c.LISTEN && x.c.current_.mode == 1);
  x.c.matter_set_target_temperature(2400);
  x.c.matter_set_system_mode(8);
  x.c.begin_command_();
  assert(ir_count == 0 && x.c.phase_ == x.c.LISTEN && x.c.current_.mode == 1);

  x.c.matter_set_system_mode(8);
  x.c.begin_command_();
  assert(x.c.phase_ == x.c.TX_LEARNED && ir_count == 1);
  x.ack();
  const auto &dry = x.driver.learned_sent.back();
  assert(dry.data[2] == 25 && dry.data[3] == 3 && dry.data[4] == 0 && dry.data[5] == 1);
  assert(x.c.current_.temperature == 25 && x.c.current_.mode == 3 && x.c.current_.fan == 0);
  x.c.matter_set_system_mode(3);
  x.c.matter_set_fan_mode(3);
  x.c.matter_set_target_temperature(2400);
  x.c.begin_command_();
  assert(x.c.phase_ == x.c.TX_LEARNED && ir_count == 2);
  x.ack();
  const auto &cool = x.driver.learned_sent.back();
  assert(cool.data[2] == 24 && cool.data[3] == 1 && cool.data[4] == 3 && cool.data[5] == 1);
  x.c.matter_set_power(false);
  x.c.begin_command_();
  x.ack();
  assert(ir_count == 3 && !x.c.current_.power && x.driver.learned_sent.back().data[5] == 0);
  assert(x.storage.codes.empty());
  std::cout<<"PASS per-mode production control: fresh model recognition, fixed dry defaults, explicit batched fan/temperature guards, adjustable cooling and absolute OFF\n";
 }
}
