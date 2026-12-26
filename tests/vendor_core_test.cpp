#include "bc7215a_climate.h"
#include "pairing_fingerprint.h"
#include <iostream>
#include <deque>
using namespace esphome;
using namespace esphome::bc7215a;
struct TestStream : UARTStream {
  using UARTStream::UARTStream;
  std::deque<uint8_t> rx;
  std::vector<uint8_t> tx;
  int available() override {return int(rx.size());}
  int read() override {
    if(rx.empty())return -1;
    const auto value=rx.front();rx.pop_front();rx_count++;return value;
  }
  size_t write(uint8_t value) override {tx.push_back(value);return 1;}
  unsigned commands() const {
    unsigned n=0;
    for(size_t i=1;i<tx.size();i++) if(tx[i-1]==0xf5&&tx[i]==2)n++;
    return n;
  }
};
int main() {
  uart::UARTComponent bus;TestStream stream(&bus);BC7215 driver(stream,0,1);BC7215AC ac(driver);
  BC7215AClimate c;c.ac_=&ac;c.driver_=&driver;c.stream_=&stream;
  InternalGPIOPin mod,busy;c.mod_=&mod;c.busy_=&busy;
  text_sensor::TextSensor status;c.status_=&status;
  // Real 2026-10-29 capture: unknown fan must not strand normal reception.
  bc7215FormatPkt_t fmt{};fmt.signature.inByte=0x30;
  const uint8_t fbytes[]={0x14,0xfd,0x0c,0x5d,0x14,0xfd,0x3d,0xfd,0x1e,0x98,0x62,0xa2,0x05,0x92,0x05,0xff,0,0,0x23,0x90,0x43,0xa0,0x43,0,0x66,0x90,0x2f,0x11,0x59,0x11,0x1f,0xe9};memcpy(fmt.format,fbytes,32);
  bc7215DataMaxPkt_t base{134,{0x79,0x09,0x20,0x50,0x0a,0,1,0,0xcf,0x4b,0,0x81,0x13,0,0,0x14,0x04}};
  c.candidate_.magic=0xBC720103;strncpy(c.candidate_.version,ac.getLibVer(),23);
  c.candidate_.base.count=1;c.candidate_.base.status[0]=0x30;
  c.candidate_.base.data[0]=base;c.candidate_.base.format[0]=fmt;
  assert(c.apply_pairing_(c.candidate_));c.paired_ok_=true;c.phase_=c.LISTEN;
  const auto fingerprint=pairing_fingerprint(c.candidate_);
  // Real driver, timer and production command queue. Only GPIO/UART transport
  // is simulated. A partial RX cannot indefinitely prevent its own recovery.
  for(bool manual : {false,true}) {
    c.known_=true;c.current_.power=true;c.current_.mode=1;c.current_.temperature=25;
    ac.startCapture();stream.tx.clear();
    stream.rx={0x55};c.loop();assert(driver.receiveIncomplete());
    c.matter_set_target_temperature(2600);
    test_time+=1499;c.loop();c.recover_reception();
    assert(!c.rx_recovery_stage_&&c.pending_&&stream.tx.empty());
    test_time++;c.loop();assert(c.rx_watch_&&c.pending_&&stream.tx.empty());
    if(manual)c.recover_reception();
    else {test_time+=1500;c.loop();}
    if (c.rx_recovery_stage_!=1)std::cerr<<"recovery failed: manual="<<manual<<" "<<status.state<<"\n";
    assert(c.rx_recovery_stage_==1&&c.pending_&&!driver.receiveIncomplete());
    test_time+=40;c.loop();assert(c.rx_recovery_stage_==2&&stream.commands()==0);
    stream.rx={0x7a};c.loop();assert(!c.rx_recovery_stage_&&c.pending_);
    c.loop();assert(c.phase_==c.TX_SETTINGS&&!c.pending_&&stream.commands()==1);
    c.recover_reception();assert(!c.rx_recovery_stage_);
    stream.rx={0x7a};c.loop();test_time+=60000;c.loop();
    assert(c.phase_==c.LISTEN&&c.current_.temperature==26&&stream.commands()==1);
    assert(pairing_fingerprint(c.candidate_)==fingerprint);
  }
  c.matter_set_target_temperature(2500);assert(c.pending_);
  auto off=bc7215_ac_off();assert(off);
  if(!off->bitLen)off=reinterpret_cast<const bc7215CombinedMsg_t*>(off)->body.msg.datPkt;
  assert(off&&off->bitLen==base.bitLen);
  ac.sampleCount=1;ac.sampleStatus[0]=0x30;ac.sampleData[0]=base;ac.sampleFormat[0]=fmt;
  memcpy(ac.sampleData[0].data,off->data,(off->bitLen+7)/8);
  stream.tx.clear();c.received_();test_time+=750;c.loop();
  assert(!c.current_.power&&!c.desired_.power&&!c.pending_&&c.phase_==c.LISTEN&&stream.commands()==0);
  assert(c.apply_pairing_(c.candidate_));ac.resumeCapture();
  std::cout<<"PASS UART partial RX automatic/manual recovery, exactly one TX and physical OFF priority\n";
  auto receive=[&](bc7215DataMaxPkt_t data) {
    ac.sampleCount=1;ac.sampleStatus[0]=0x30;ac.sampleData[0]=data;ac.sampleFormat[0]=fmt;
    c.received_();
  };
  auto unknown=base;unknown.data[15]=0x10;unknown.data[16]=0;
  c.current_.fan=3;receive(unknown);
  assert(c.phase_==c.LISTEN&&c.paired_ok_&&!c.known_&&c.current_.fan==3);
  assert(status.state.find("部分設定無法辨識")!=std::string::npos);
  bc7215DataMaxPkt_t low{134,{0x59,0x09,0x20,0x50,0x0a,0,1,0,0xcf,0x4a,0,0x81,0x13,0,0,0x04,0x34}};
  receive(low);
  assert(c.phase_==c.LISTEN&&c.paired_ok_&&c.known_&&c.current_.fan==1);
  const auto *generated=bc7215_ac_set(9,1,1,KEY_FAN);
  if(generated&&!generated->bitLen)generated=reinterpret_cast<const bc7215CombinedMsg_t*>(generated)->body.msg.datPkt;
  assert(generated&&generated->bitLen==low.bitLen&&memcmp(generated->data,low.data,(low.bitLen+7)/8)==0);
  for(int n=0;n<100;n++){receive(unknown);receive(low);assert(c.phase_==c.LISTEN&&c.known_);}
  assert(pairing_fingerprint(c.candidate_)==fingerprint);
  assert(c.traits().swings.empty());

  // Gen2 extended PWM captures. Reject broken checksum, foreign tail, wrong pairing temperature.
  auto ext=[&](bc7215DataMaxPkt_t d,bool pairing){
    ac.sampleCount=1;ac.sampleStatus[0]=0xb5;ac.sampleData[0]=d;
    ac.sampleFormat[0]={};ac.sampleFormat[0].signature.inByte=0x35;
    if(pairing){c.phase_=c.PAIR;c.paired_ok_=false;}
    c.received_();
  };
  const bc7215DataMaxPkt_t samples[]={
    {275,{0x9,0x9,0x20,0x50,0x2,0x0,0x0,0x0,0x4e,0x48,0x0,0x81,0x13,0x0,0x0,0x0,0x70,0x42,0x2,0x8,0x0,0x94,0x0,0x0,0x0,0x0,0x0,0x0,0x4,0x80,0x0,0x0,0x81,0x14,0x1}},
    {273,{0x19,0x9,0x20,0x50,0x2,0x0,0x0,0x0,0xce,0x48,0x0,0x81,0x13,0x0,0x0,0x4,0x74,0x46,0x2,0x8,0x0,0x94,0x0,0x0,0x0,0x0,0x0,0x0,0x3,0x20,0x0,0x40,0x20,0x45,0x0}},
    {274,{0x29,0x9,0x20,0x50,0x2,0x0,0x0,0x0,0x4e,0x49,0x0,0x81,0x13,0x0,0x0,0xc,0x7c,0x4a,0x2,0x8,0x0,0x94,0x0,0x0,0x0,0x0,0x0,0x0,0xa,0x40,0x0,0x80,0x40,0x8a,0x0}},
    {274,{0x39,0x9,0x20,0x50,0x2,0x0,0x0,0x0,0xce,0x49,0x0,0x81,0x13,0x0,0x0,0x14,0x44,0x4e,0x2,0x8,0x0,0x94,0x0,0x0,0x0,0x0,0x0,0x0,0xe,0x40,0x0,0x80,0x40,0x8a,0x0}},
    {273,{0x29,0xa,0x20,0x50,0x2,0x0,0x0,0x80,0x4e,0x51,0x0,0x81,0x13,0x0,0x0,0xc,0x40,0x8a,0x2,0x8,0x0,0x94,0x0,0x0,0x0,0x0,0x0,0x0,0x5,0x20,0x0,0x40,0x40,0x45,0x0}},
    {273,{0x9,0x8,0x20,0x50,0x2,0x0,0x0,0x80,0x4d,0x40,0x0,0x81,0x13,0x0,0x0,0x0,0x6c,0x2,0x2,0x8,0x0,0x94,0x0,0x0,0x0,0x0,0x0,0x0,0x1,0x20,0x0,0x40,0x0,0x45,0x0}},
    {274,{0x9,0xa,0x20,0x50,0x2,0x0,0x0,0x80,0x4e,0x50,0x0,0x81,0x13,0x0,0x0,0x0,0x74,0x82,0x2,0x8,0x0,0x94,0x0,0x0,0x0,0x0,0x0,0x0,0x2,0x40,0x0,0x80,0x80,0x8a,0x0}}
  };
  auto bad=samples[0];bad.data[7]^=0x80;ext(bad,true);assert(!c.paired_ok_);
  bad=samples[0];bad.data[16]^=0x04;ext(bad,true);assert(!c.paired_ok_);
  bad=samples[0];bad.data[17]^=1;ext(bad,true);assert(!c.paired_ok_);
  bad=samples[0];bad.bitLen=272;ext(bad,true);assert(!c.paired_ok_);
  for(auto d:samples){
    const int temp=16+(d.data[1]&15), fan=(d.data[0]>>4)&3;
    ext(d,true);
    if(temp!=25){assert(!c.paired_ok_);continue;}
    assert(c.paired_ok_ && c.phase_==c.LISTEN && c.candidate_.base.data[0].bitLen==134);
    assert(c.apply_pairing_(c.saved_));
    for(auto v:samples){
      ext(v,false);
      assert(c.known_ && c.current_.temperature==16+(v.data[1]&15) && c.current_.fan==((v.data[0]>>4)&3));
    }
  }
  std::cout<<"PASS extended PWM pairing, restore, checksum rejection and sync, samples="<<sizeof(samples)/sizeof(samples[0])<<"\n";
  // Native library coverage: retain its documented match/temperature/fan pipeline.
  unsigned tested=0,skipped=0;
  for(unsigned i=0;i<ac.cntPredef();i++) {
    if(!ac.initPredef(i)){skipped++;continue;}
    int8_t t,m,f,p;
    if(!bc7215_ac_parse(&t,&m,&f,&p)||f<0||f>3){skipped++;continue;}
    const auto *changed=bc7215_ac_set(12,m,f,KEY_PLUS);
    assert(changed&&bc7215_ac_parse(&t,&m,&f,&p)&&t==12);
    tested++;
  }
  assert(tested>0);
  // Compatibility with existing main pairing preference is deliberate.
  static_assert(sizeof(PairingData)==4420,"PairingData storage layout changed");
  std::cout<<"PASS actual V8.1 library: unknown fan -> LOW recovery x100, real LOW command match, "
           <<tested<<" predefined temperature cases ("<<skipped<<" unsuitable samples skipped); pairing bytes="<<sizeof(PairingData)<<"\n";
}
