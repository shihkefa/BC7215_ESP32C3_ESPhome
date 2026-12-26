#include "mijia_bc7215/mijia_bc7215.h"
#include "mijia_bc7215/wifi_migration.h"
using namespace esphome::mijia_bc7215;
static std::vector<uint8_t> packet(std::initializer_list<uint8_t> bytes) {
  std::vector<uint8_t> out(bytes); out.push_back(add8(out.data(),out.size())); return out;
}
struct BridgeFixture : Fixture {
  uart::UARTComponent mbus;
  MijiaBridge bridge;
  text_sensor::TextSensor ms;
  binary_sensor::BinarySensor recent;
  BridgeFixture(bool reboot=false) {
    if (!reboot) preferences.erase(MijiaBridge::HISTORY_KEY);
    bridge.parent_=&mbus;bridge.set_climate(&c);
    bridge.set_status_sensor(&ms);bridge.set_connected_sensor(&recent);
    bridge.setup();c.publish_settings_();
  }
  void poll() { test_time+=1000;bridge.loop();assert(bridge.waiting_); }
  void reply(std::vector<uint8_t> bytes,unsigned after=1,bool settle=true) {
    test_time+=after;mbus.rx.insert(mbus.rx.end(),bytes.begin(),bytes.end());bridge.loop();
    if(settle){test_time+=6;bridge.loop();}
  }
};
static void network_poll(BridgeFixture &x,uint8_t state) {
  x.poll();x.reply(packet({1,0xaa,1,state}));
  test_time+=151;x.bridge.loop();
}
static void check_auto_pairing() {
  const auto pair=pairing_frame();
  {BridgeFixture x;
   for(unsigned i=0;i<2;i++)network_poll(x,1);
   assert(x.bridge.auto_pair_count_==0);
   network_poll(x,1);
   assert(x.bridge.auto_pair_count_==1&&x.mbus.tx.size()==38);
   assert(std::equal(pair.begin(),pair.end(),x.mbus.tx.end()-8)&&ir_count==0);
   for(int i=0;i<25;i++)network_poll(x,1);
   assert(x.bridge.auto_pair_count_==1);
   for(int i=0;i<3;i++)network_poll(x,2);
   assert(x.ms.state=="待配網");
   test_time+=1800000;
   for(int i=0;i<3;i++)network_poll(x,1);
   assert(x.bridge.auto_pair_count_==2&&ir_count==0);}
  for(uint8_t state=2;state<=7;state++){
    BridgeFixture x;network_poll(x,1);network_poll(x,1);
    for(int i=0;i<5;i++)network_poll(x,state);
    assert(x.bridge.auto_pair_count_==0);
    if(state>=4){
      for(int i=0;i<5;i++)network_poll(x,1);
      assert(x.bridge.auto_pair_count_==0&&x.bridge.protected_network_);
      for(int i=0;i<3;i++)network_poll(x,2);
      for(int i=0;i<3;i++)network_poll(x,1);
      assert(x.bridge.auto_pair_count_==1);
    }
  }
  for(int issue=0;issue<9;issue++){
    BridgeFixture x;network_poll(x,1);network_poll(x,1);x.poll();
    auto r=packet({1,0xaa,1,1});
    if(issue==0)r.back()^=1;
    if(issue==1)r=packet({1,0xaa,1,8});
    if(issue==2)r.clear();
    if(issue==3)r.resize(3);
    if(issue==4)r.insert(r.begin(),0);
    if(issue==5){auto duplicate=r;r.insert(r.end(),duplicate.begin(),duplicate.end());}
    if(issue==6){auto joined=packet({1,0xaa,1,4});r.insert(r.end(),joined.begin(),joined.end());}
    x.reply(r,issue==7?151:1);
    if(issue==8)x.reply({1},10);
    test_time+=170;x.bridge.loop();
    network_poll(x,1);
    assert(!x.bridge.auto_pair_count_&&ir_count==0);
  }
  {BridgeFixture x; x.poll();x.reply(packet({1,1,27,1,3,0xff}));
   x.c.pending_=false;
   for(int i=0;i<4;i++)network_poll(x,1);
   assert(x.bridge.auto_pair_count_==0);}
  {BridgeFixture x; x.bridge.start_pairing();x.bridge.loop();
   for(int i=0;i<4;i++)network_poll(x,1);
   assert(x.bridge.auto_pair_count_==0);}
  {BridgeFixture x;test_time=0xfffff000U;x.bridge.next_poll_=test_time;
   for(int i=0;i<3;i++)network_poll(x,1);
   for(int i=0;i<4;i++)network_poll(x,1);
   assert(x.bridge.auto_pair_count_==1);
   test_time+=60000;for(int i=0;i<3;i++)network_poll(x,1);
   assert(x.bridge.auto_pair_count_==2&&ir_count==0);}
  {BridgeFixture x;network_poll(x,1);network_poll(x,1);x.poll();x.reply(packet({1,0xaa,1,1}));
   x.mbus.flush_result=uart::UARTFlushResult::FAIL;
   test_time+=151;x.bridge.loop();
   assert(!x.bridge.auto_pair_count_&&x.bridge.pairing_cooldown_&&x.ms.state=="配網指令傳送失敗");}
  std::cout<<"PASS renewal, cooldown, joined/abnormal guards, invalid/mixed/silent frames, manual, rollover, failed TX, no IR\n";
}

static void check_provisioning_memory() {
  {BridgeFixture x;
   auto before=preferences;
   assert(!x.bridge.configured_ && x.bridge.network_state()==0);
   x.poll();x.reply(packet({1,255,255,255,255,255}));
   x.poll();x.reply(packet({1,255,255,255,255}));
   x.poll();x.reply(packet({1,255,255,255,255,19}));
   x.poll();x.reply(packet({1,0xa0,4,255,255,255,255}));
   x.poll();x.reply(packet({1,1,31,1,0,255}));
   assert(preferences==before&&!x.bridge.configured_&&ir_count==0);
   x.poll();x.reply(packet({1,255,22,255,255}));
   assert(x.bridge.configured_ && x.bridge.network_state()==4 && x.bridge.accepted_controls_==1);
   assert(!x.bridge.history_dirty_ && preferences.size()==before.size()+1);
   BridgeFixture restart(true);
   assert(restart.bridge.network_state()==4 && restart.bridge.protected_network_ && !restart.recent.state);
   assert(restart.ms.state.find("上次記錄")!=std::string::npos && !restart.c.pending_ && ir_count==0);
   restart.poll();restart.reply(packet({1,255,255,255,255,255}));
   test_time+=35000;restart.bridge.loop();
   assert(!restart.recent.state && restart.bridge.network_state()==4 && restart.bridge.auto_pair_count_==0);}
  for(int condition=1;condition<=2;condition++){
   BridgeFixture x; network_poll(x,4);const auto saved=preferences;
   preference_save_ok=false;network_poll(x,4);
   assert(!x.bridge.history_dirty_); // no duplicate write per poll
   preference_save_ok=true;
   for(uint8_t state:{5,6,7,3}){network_poll(x,state);assert(x.bridge.network_state()==state&&x.bridge.configured_);}
   network_poll(x,4);
   for(int i=0;i<2;i++)network_poll(x,condition);
   assert(preferences==saved && x.bridge.network_state()==4);
   x.poll();x.reply(packet({1,0xaa,1,(uint8_t)condition}));x.reply({0xff},12);
   test_time+=170;x.bridge.loop();
   assert(x.bridge.configured_ && preferences==saved);
   network_poll(x,condition);network_poll(x,condition);
   x.poll();auto mixed=packet({1,0xaa,1,(uint8_t)condition});mixed.insert(mixed.begin(),0);x.reply(mixed);
   test_time+=160;x.bridge.loop();network_poll(x,condition);network_poll(x,condition);
   assert(preferences==saved&&x.bridge.configured_);
   network_poll(x,condition);
   assert(!x.bridge.configured_ && x.bridge.network_state()==condition && !x.bridge.auto_pair_count_ && !ir_count);
   BridgeFixture restart(true);
   assert(!restart.bridge.configured_ && restart.bridge.network_state()==0 && !restart.bridge.auto_pair_count_);}
  {BridgeFixture x;preference_save_ok=false;network_poll(x,4);
   assert(x.bridge.configured_ && x.bridge.history_dirty_);
   preference_save_ok=true;network_poll(x,4);assert(x.bridge.history_dirty_);
   test_time+=30001;x.bridge.loop();assert(!x.bridge.history_dirty_);
   BridgeFixture restart(true);assert(restart.bridge.network_state()==4);}
  {BridgeFixture x;preference_sync_ok=false;network_poll(x,4);
   assert(x.bridge.history_dirty_);preference_sync_ok=true;test_time+=31000;x.bridge.loop();
   assert(!x.bridge.history_dirty_);}
  {BridgeFixture x;preferences[MijiaBridge::HISTORY_KEY]={1,2,3,4};BridgeFixture corrupt(true);
   assert(!corrupt.bridge.configured_);}
  std::cout<<"PASS Mijia provision history: live status, command, reboot, silence, ACK, faults, clean removal, no duplicate writes, failed save/sync, corrupt marker\n";
}

static void check_reboot_guard() {
  for (uint8_t state : {4, 5, 6, 7}) {
    BridgeFixture x;
    network_poll(x, state);
    for (int i=0; i<3; ++i) network_poll(x, 1);
    assert(!x.bridge.configured() && x.bridge.protected_network_ && !x.bridge.auto_pair_count_);
    BridgeFixture reboot(true);
    assert(!reboot.bridge.configured() && reboot.bridge.protected_network_ && !reboot.recent.state);
    for (int i=0; i<3; ++i) network_poll(reboot, 1);
    assert(!reboot.bridge.auto_pair_count_);
    network_poll(reboot, 2); network_poll(reboot, 2);
    BridgeFixture interrupted(true);
    assert(interrupted.bridge.protected_network_);
    for (int i=0; i<3; ++i) network_poll(interrupted, 2);
    BridgeFixture cleared(true);
    assert(!cleared.bridge.protected_network_);
    for (int i=0; i<3; ++i) network_poll(cleared, 1);
    assert(cleared.bridge.auto_pair_count_ == 1 && ir_count == 0);
  }
  {BridgeFixture x;
   const auto before = preferences;
   x.poll(); x.reply(packet({1,0xa0,4,1,0,255,2}));
   assert(!x.bridge.protected_network_ && !x.recent.state && preferences==before);
   x.poll(); x.reply(packet({1,0xa0,4,255,255,255,255}));
   assert(!x.bridge.protected_network_ && x.recent.state && preferences==before);
   for (int i=0; i<3; ++i) network_poll(x, 1);
   assert(x.bridge.auto_pair_count_==1 && !x.c.pending_ && !ir_count);}
  {BridgeFixture x;
   x.poll(); x.reply(packet({1,0xa0,4,255,1,0,255}));
   BridgeFixture reboot(true);
   assert(reboot.bridge.protected_network_ && !reboot.bridge.configured() && ir_count==0);}
  {BridgeFixture x;
   network_poll(x,4);
   preference_save_ok=false;
   for (int i=0; i<3; ++i) network_poll(x,1);
   assert(x.bridge.history_dirty_ && !x.bridge.configured() && x.bridge.protected_network_);
   preference_save_ok=true;
   test_time+=30001; x.bridge.loop();
   BridgeFixture reboot(true);
   assert(!x.bridge.history_dirty_ && reboot.bridge.protected_network_ && !reboot.bridge.configured());}
  std::cout<<"PASS protection across timeout, restart, interrupted removal, save failure, extension validation\n";
}

static void check_delayed_second_frame() {
  const auto status=packet({1,0xaa,1,4});
  const auto control=packet({1,1,30,1,3,255});
  for (auto first : {status, packet({1,255,255,255,255}), packet({1,255,255,255,255,255})}) {
    BridgeFixture x; x.poll(); x.reply(first,10);
    assert(!x.c.external_uart_window_ && !x.bridge.waiting_ && !x.c.pending_);
    x.reply(control,25);
    assert(x.bridge.accepted_controls_==1 && x.c.pending_ && x.c.desired_.temperature==30);
    x.reply(packet({1,0,255,255,255,255}),15);
    assert(x.bridge.accepted_controls_==1 && x.c.desired_.power && !x.c.external_uart_window_);
  }
  {BridgeFixture x; x.poll(); x.reply(status);
   x.reply(packet({1,1,24,1,1}),30);
   assert(x.c.pending_ && x.c.desired_.temperature==24 && x.bridge.accepted_controls_==1);}
  {BridgeFixture x; test_time=0xfffffff0U; x.bridge.next_poll_=test_time;
   x.bridge.loop(); x.reply(status,10);
   x.reply({control.begin(),control.begin()+3},20,false);
   x.reply({control.begin()+3,control.end()},114); // 150 ms from poll, across rollover
   assert(x.c.pending_ && x.c.desired_.temperature==30 && x.bridge.accepted_controls_==1);}
  for (int issue=0; issue<7; ++issue) {
    BridgeFixture x; network_poll(x,1); network_poll(x,1);
    x.poll(); x.reply(packet({1,0xaa,1,1}),10);
    auto bytes=control;
    if (issue==0) bytes.insert(bytes.begin(),0x55);
    if (issue==1) bytes.back()^=1;
    if (issue==2) bytes.push_back(0);
    if (issue==3) bytes=packet({1,0xaa,1,1});
    if (issue==4) bytes={1,1,25,1,1,29,0}; // Only its six-byte prefix is valid.
    if (issue==5) bytes.resize(3);
    x.reply(bytes,issue==6 ? 135 : 25); // Last case starts at 151 ms.
    test_time+=160; x.bridge.loop();
    assert(!x.bridge.accepted_controls_ && !x.c.pending_ && !ir_count);
    assert(!x.bridge.auto_pair_count_ && !x.bridge.timeout_polls_ && !x.bridge.protected_network_);
  }
  {BridgeFixture x; x.poll(); x.reply(status);
   x.bridge.start_pairing(); x.bridge.loop(); x.reply(control,20);
   assert(!x.c.pending_ && !x.bridge.accepted_controls_);}
  {BridgeFixture x; x.poll(); x.reply(packet({1,1,23,1,1,255}));
   x.reply(control,20);
   assert(x.bridge.accepted_controls_==1 && x.c.desired_.temperature==23);}
  std::cout<<"PASS delayed 12G control: immediate IR release, strict framing, deadline, no stale or mixed pairing evidence\n";
}

static void check_ambient_cadence() {
  BridgeFixture x;
  sensor::Sensor room;
  x.c.set_temperature_sensor(&room);
  x.c.setup_environment_sensors_();
  assert(x.bridge.poll_interval_==1000u);
  room.publish_state(31.8f);
  x.poll();
  for(unsigned sec=0;sec<62;++sec) {
    if (sec) {
      test_time+=999;
      x.bridge.loop();
      assert(x.mbus.tx.size()==sec*10);
      if (sec==30) room.publish_state(31.9f);
      if (sec==60) room.publish_state(31.4f);
      ++test_time;
      x.bridge.loop();
    }
    assert(x.mbus.tx.size()==(sec+1)*10);
    assert(x.mbus.tx[sec*10+5]==(sec<60?32:31));
    assert(x.mbus.tx[sec*10+9]==add8(&x.mbus.tx[sec*10],9));
  }
  assert(ir_count==0);
  std::cout<<"PASS ambient: 62 polls, 1 s repeat, 30 s samples, integer rounding and no IR\n";
}
static void check_partial_mode() {
  for (auto [mode,wire]:std::initializer_list<std::pair<int,int>>{{1,1},{2,8},{0,5},{3,2},{4,4}}) {
    BridgeFixture x;
    x.c.current_={28,mode==2?1:2,3,true};  // Previous setting must not supply fan, mode or power.
    x.sample(0,25,mode,-1,1);
    assert(!x.c.known_ && !x.c.pending_ && !std::strcmp(x.c.last_ir_event().result,"partial"));
    x.poll();
    auto &f=x.bridge.last_tx_;
    assert(f[1]==0xff && f[2]==25 && f[3]==wire && f[4]==0xff && f[9]==add8(f.data(),9));
    x.sample(0,24,mode,2,1);x.poll();
    assert(x.c.known_ && f[1]==1 && f[2]==24 && f[3]==wire && f[4]==3 && !ir_count);
  }
  for (int reason=0;reason<12;++reason) {
    BridgeFixture x;
    x.sample(0,25,2,-1,1);
    assert(x.c.partial_mode_valid_);
    switch(reason) {
      case 0: x.sample(0,25,1,-1,0);break;
      case 1: x.sample(0,25,1,-1,2);break;
      case 2: x.sample(0,25,1,-1,-1);break;
      case 3: x.sample(0,25,-1,-1,1);break;
      case 4: x.sample(0,31,1,-1,1);break;
      case 5: x.sample(0,25,1,5,1);break;
      case 6: parse_ok=false;x.sample(0,25,1,-1,1);parse_ok=true;break;
      case 7: x.c.start_pairing();x.c.cancel_pairing();break;
      case 8: assert(x.c.start_learning(1,24,1,true));break;
      case 9: x.c.restore_code_source_();break;
      case 10: x.c.fault_("test");break;
      case 11: x.c.recover_reception();break;
    }
    assert(!x.c.partial_mode_valid_ && !x.c.known_ && !x.c.pending_ && !ir_count);
    Settings out;assert(!x.c.read_external_state(out) && out.mode==-1);
    if(reason!=11){x.poll();assert(x.bridge.last_tx_[3]==0xff && !ir_count);}
  }
  {BridgeFixture x;mode_logs.clear();x.sample(0,25,2,-1,1);x.poll();
   assert(mode_logs.size()==1 && mode_logs.back()=="12G TX mode=2 wire=8 p=255 t=25");
   x.c.current_temperature=19;x.poll();assert(mode_logs.size()==1);
   x.sample(0,25,1,-1,1);x.mbus.flush_result=uart::UARTFlushResult::FAIL;
   test_time+=1000;x.bridge.loop();assert(mode_logs.size()==1 && x.bridge.last_tx_[3]==8);
   x.mbus.flush_result=uart::UARTFlushResult::UART_FLUSH_RESULT_SUCCESS;x.poll();
   assert(mode_logs.size()==2 && mode_logs.back()=="12G TX mode=1 wire=1 p=255 t=25");
   x.reply(packet({1,0xff,0xff,0xff,0xff,0xff}));assert(mode_logs.size()==2);
   x.poll();x.reply(packet({1,1,26,8,3,0xff}));
   assert(mode_logs.size()==3 && mode_logs.back()=="12G RX mode=2 p=1" && !ir_count);}
  std::cout<<"PASS 12G same-frame mode with missing fan only, state invalidation, no IR, successful TX changes and valid RX diagnostics\n";
}
int main() {
  check_partial_mode();
  check_ambient_cadence();
  check_provisioning_memory();
  check_auto_pairing();
  check_reboot_guard();
  check_delayed_second_frame();
  {BridgeFixture x;x.c.known_=false;x.c.current_.temperature=26;x.poll();
   const auto &tx=x.mbus.tx;
   assert(tx.size()==10&&tx[1]==0xff&&tx[2]==26&&tx[3]==0xff&&tx[4]==0xff);
   assert(!x.c.known_&&!x.c.pending_&&ir_count==0);}
  {BridgeFixture x;x.c.paired_ok_=false;x.c.known_=false;x.poll();
   assert(x.mbus.tx[2]==0xff&&ir_count==0);}
  {struct SettingsRecord { char ssid[33]{}; char password[65]{}; };
   struct Record {
     SettingsRecord value{};bool exists=false,can_save=true;unsigned saves=0;
     bool load(SettingsRecord *out){if(!exists)return false;*out=value;return true;}
     bool save(const SettingsRecord *in){if(!can_save)return false;value=*in;exists=true;++saves;return true;}
   } current,old;
   struct Preferences { bool ok=true;unsigned syncs=0;bool sync(){++syncs;return ok;} } prefs;
   strcpy(old.value.ssid,"synthetic-network");strcpy(old.value.password,"synthetic-only");old.exists=true;
   assert(migrate_saved_wifi<SettingsRecord>(current,old,prefs)==WifiMigration::COPIED);
   assert(old.exists&&old.saves==0&&current.saves==1&&prefs.syncs==1);
   strcpy(current.value.ssid,"newer-network");
   assert(migrate_saved_wifi<SettingsRecord>(current,old,prefs)==WifiMigration::CURRENT_PRESENT);
   assert(std::string(current.value.ssid)=="newer-network"&&current.saves==1);
   current.exists=false;current.can_save=false;
   assert(migrate_saved_wifi<SettingsRecord>(current,old,prefs)==WifiMigration::SAVE_FAILED&&old.exists);
   current.can_save=true;prefs.ok=false;
   assert(migrate_saved_wifi<SettingsRecord>(current,old,prefs)==WifiMigration::SYNC_FAILED&&old.exists);
   current.exists=false;old.exists=false;
   assert(migrate_saved_wifi<SettingsRecord>(current,old,prefs)==WifiMigration::SOURCE_MISSING);
   old.exists=true;memset(old.value.ssid,'x',33);
   assert(migrate_saved_wifi<SettingsRecord>(current,old,prefs)==WifiMigration::SOURCE_MISSING);}
  {ReplyParser parser;Reply reply;
   auto data=packet({1,1,25,8,5,0xff});
   parser.feed(0x55,reply);parser.feed(0,reply);
   for(size_t i=0;i<data.size();i++)assert(parser.feed(data[i],reply,123)==(i==data.size()-1));
   Control cmd;assert(reply.first_at==123&&decode_control(reply,false,cmd));
   assert(cmd.mode==2&&cmd.fan==3&&cmd.target==25&&cmd.power==1);
   for(auto [raw,mode]:std::initializer_list<std::pair<int,int>>{{1,1},{2,3},{4,4},{5,0},{8,2}})assert(decode_mode(raw)==mode);
   for(int i=0;i<4;i++)assert(decode_fan(encode_fan(i))==i);
   assert(decode_fan(0)==0&&decode_fan(6)==-1&&decode_fan(200)==-1);
   assert(decode_target(47)==18.5f&&std::isnan(decode_target(33)));
   assert(pairing_frame()==(std::array<uint8_t,8>{1,0xee,0x18,3,0x1a,1,0,0x25}));
   Snapshot s;s.ambient=25.6f;auto f=status_frame(s);
   assert(f[1]==0xff&&f[2]==0xff&&f[5]==26&&f[6]==0xff&&f[7]==0xff&&f[8]==0xff&&f[9]==add8(f.data(),9));
   s.known=true;s.power=true;s.mode=2;s.fan=2;s.temperature=30;f=status_frame(s);
   assert(f[1]==1&&f[2]==30&&f[3]==8&&f[4]==3);
   s.ambient=NAN;assert(status_frame(s)[5]==0xff);
   s.ambient=-1;assert(status_frame(s)[5]==0xff);}
  {Fixture x;x.c.current_.power=false;x.c.publish_settings_();
   assert(x.c.request_external_control(-1,2,18.5f,1));
   assert(x.c.current_.temperature==19&&x.c.current_.mode==2&&x.c.current_.fan==1&&!x.c.current_.power&&!x.c.pending_&&ir_count==0);
   assert(x.c.request_external_control(1,-1,NAN,-1));assert(x.c.pending_&&x.c.desired_.power&&x.c.desired_.mode==2);
   x.c.begin_command_();x.c.finish_command_();auto before=ir_count;
   assert(x.c.request_external_control(1,2,19,1)&&!x.c.pending_&&ir_count==before);
   assert(!x.c.request_external_control(1,2,31,1));assert(!x.c.pending_);
   assert(!x.c.request_external_control(1,2,INFINITY,1));assert(!x.c.pending_);
   assert(x.c.request_external_control(0,-1,NAN,-1));x.c.begin_command_();x.c.finish_command_();
   before=ir_count;assert(x.c.request_external_control(0,-1,NAN,-1)&&!x.c.pending_&&ir_count==before);
   x.c.known_=false;assert(x.c.request_external_control(1,2,19,1)&&x.c.pending_);}
  {Fixture x;for(auto phase:{x.c.UNPAIRED,x.c.PAIR,x.c.EXTRA,x.c.LEARN,x.c.FAULT,x.c.PROBE}) {
     x.c.phase_=phase;assert(!x.c.request_external_control(1,1,25,0));assert(!x.c.pending_&&ir_count==0);}
   x.c.phase_=x.c.LISTEN;x.c.paired_ok_=false;assert(!x.c.request_external_control(1,1,25,0));}
  {Fixture x;auto off=x.c.make_call();off.set_mode(climate::CLIMATE_MODE_OFF);off.perform();
   assert(x.c.pending_&&x.c.explicit_off_);
   assert(x.c.request_external_control(-1,-1,26,-1));
   assert(x.c.pending_&&x.c.explicit_off_&&!x.c.desired_.power&&x.c.desired_.temperature==26);
   x.c.begin_command_();assert(x.c.phase_==x.c.TX_OFF);x.c.finish_command_();assert(!x.c.current_.power);}
  {Fixture x;x.c.current_.power=false;x.c.known_=false;
   assert(x.c.request_external_control(1,1,25,0));assert(x.c.pending_);
   x.c.begin_command_();assert(!x.c.pending_&&x.c.phase_==x.c.TX_ON);
   for(int i=0;i<100;i++)assert(x.c.request_external_control(1,1,25,0));
   assert(!x.c.pending_); // Repeated active ON must not enqueue another emission.
   for(int t=16;t<=30;t++)assert(x.c.request_external_control(-1,-1,t,-1));
   assert(x.c.pending_&&x.c.desired_.temperature==30);}
  {BridgeFixture x;x.poll();assert(x.mbus.tx.size()==10&&x.c.external_uart_window_&&ir_count==0);
   assert(x.c.request_external_control(1,1,26,2));x.c.loop();assert(ir_count==0);
   x.reply(packet({1,1,27,1,3,0xff}));assert(!x.bridge.waiting_&&!x.c.external_uart_window_&&x.recent.state);
   assert(x.bridge.tx_polls_==1&&x.bridge.rx_bytes_==7&&x.bridge.valid_frames_==1&&x.bridge.accepted_controls_==1);
   assert(x.c.desired_.temperature==27&&x.c.desired_.fan==2);
   x.c.begin_command_();x.c.finish_command_();assert(x.c.current_.temperature==27);
   auto before=ir_count;x.poll();x.reply(packet({1,1,27,1,3,0xff}));assert(!x.c.pending_&&ir_count==before);
   x.poll();x.reply(packet({1,0xaa,1,4}));assert(x.ms.state=="已聯網");
   test_time+=31000;x.bridge.loop();assert(!x.recent.state&&x.ms.state=="已聯網");}
  {BridgeFixture x;x.poll();auto corrupt=packet({1,1,18,1,0,0xff});corrupt.back()^=1;
   x.reply(corrupt);assert(!x.c.pending_&&ir_count==0);
   assert(x.bridge.rx_bytes_==7&&x.bridge.valid_frames_==0&&x.bridge.accepted_controls_==0);
   test_time+=151;x.bridge.loop();assert(!x.c.external_uart_window_&&!x.bridge.waiting_);
   assert(x.bridge.timeouts_==1);
   x.poll();x.reply(packet({1,1,31,1,0,0xff}));assert(!x.c.pending_);
   assert(x.bridge.valid_frames_==1&&x.bridge.rejected_controls_==1);
   x.poll();x.reply(packet({1,1,25,1,6,0xff}));assert(!x.c.pending_);
   x.poll();x.reply(packet({2,1,25,1,0,0xff}));assert(!x.c.pending_);
   test_time+=151;x.bridge.loop();x.poll();x.reply(packet({1,1,26,1,0,0xff}),151);assert(!x.c.pending_);
   x.poll();x.reply(packet({1,0xff,0xff,0xff,0xff,0xff}));assert(!x.c.pending_);
   x.poll();x.reply(packet({1,0,0,0,0,0}));assert(x.c.pending_&&!x.c.desired_.power&&ir_count==0);}
  {BridgeFixture x;x.poll();auto command=packet({1,1,24,1,1,0xff});
   x.reply({command.begin(),command.begin()+3},39,false);assert(x.bridge.waiting_);
   x.reply({command.begin()+3,command.end()},15);assert(x.c.pending_&&x.c.desired_.temperature==24);}
  {BridgeFixture x;x.poll();x.mbus.flush_result=uart::UARTFlushResult::FAIL;
   test_time+=151;x.bridge.loop();test_time+=1000;x.bridge.loop();
   assert(!x.bridge.waiting_&&!x.c.external_uart_window_);
   x.bridge.start_pairing();x.bridge.loop();assert(x.ms.state=="配網指令傳送失敗"&&ir_count==0);}
  {BridgeFixture x;assert(x.mbus.tx.empty());x.bridge.start_pairing();x.bridge.loop();
   const auto pairing=pairing_frame();
   assert(x.mbus.tx==std::vector<uint8_t>(pairing.begin(),pairing.end()));assert(ir_count==0);}
  {Fixture x;assert(x.c.begin_external_uart_window());test_time+=66;
   x.c.loop();assert(!x.c.external_uart_window_);x.c.pending_=true;assert(!x.c.begin_external_uart_window());}
  {BridgeFixture x;text_sensor::TextSensor diag;x.bridge.set_diagnostic_sensor(&diag);
   x.poll();x.reply(packet({1,1,26,1,0,0xff}),151);
   assert(!x.c.pending_&&x.bridge.late_bytes_==1&&x.bridge.outside_bytes_==6);
   test_time+=5000;x.bridge.loop();assert(diag.state.find("RX=7")!=std::string::npos&&diag.state.find("accept=0")!=std::string::npos);}
  {BridgeFixture x;test_time=0xfffffff0;x.bridge.next_poll_=test_time;x.bridge.loop();
   x.reply(packet({1,1,22,1,0,0xff}),25);assert(x.c.pending_&&x.c.desired_.temperature==22);}
  {BridgeFixture x;x.poll();
   x.reply({1,0xff,0xff,0xff,0xff,0xfd},52);
   assert(x.recent.state&&x.bridge.valid_frames_==1&&!x.c.pending_);
   x.poll();x.reply({1,0xff,0x16,0x08,0x03,0x21},57);
   assert(x.bridge.accepted_controls_==1&&x.c.pending_&&x.c.desired_.temperature==22&&x.c.desired_.mode==2&&x.c.desired_.fan==2);
   x.c.begin_command_();x.c.finish_command_();
   x.poll();x.reply({1,0,0xff,0xff,0xff,0xfe},72);
   assert(x.c.pending_&&!x.c.desired_.power);}
  {Fixture native,external;
   native.c.current_={25,2,2,true};external.c.current_=native.c.current_;
   auto call=native.c.make_call();call.set_target_temperature(24);call.perform();
   assert(external.c.request_external_control(1,2,24,2));
   assert(external.c.key_==native.c.key_&&external.c.key_==KEY_MINUS);
   external.c.pending_=false;external.c.current_={25,2,2,true};
   assert(external.c.request_external_control(1,2,25,3)&&external.c.key_==KEY_FAN);
   external.c.pending_=false;external.c.current_={25,2,2,true};
   assert(external.c.request_external_control(1,1,25,2)&&external.c.key_==KEY_MODE);}
  {ReplyParser p;Reply out;auto seven=packet({1,1,25,1,1,29});
   // First five bytes sum to 29: this seven-byte packet has a valid six-byte prefix.
   assert(add8(seven.data(),5)==seven[5]);
   for(unsigned i=0;i<6;i++)assert(!p.feed(seven[i],out,10));
   assert(p.feed(seven[6],out,11)&&out.size==7);
   assert(!p.finish_legacy(out));}
  {BridgeFixture x;x.poll();
   auto status=packet({1,0xaa,1,4});auto control=packet({1,1,24,1,1});
   status.insert(status.end(),control.begin(),control.end());x.reply(status,70);
   assert(x.bridge.valid_frames_==2&&x.c.pending_&&x.c.desired_.temperature==24);}
  {ReplyParser p;Reply out;auto six=packet({1,1,25,1,0});auto seven=packet({1,0,0xff,0xff,0xff,0xff});
   six.insert(six.end(),seven.begin(),seven.end());unsigned count=0;
   for(uint8_t b:six)if(p.feed(b,out,1))++count;
   assert(count==2&&p.buffered()==0);}
  {BridgeFixture x;x.poll();x.reply({1,1,25,1,0,0},55);test_time+=151;x.bridge.loop();
   assert(!x.c.pending_&&x.bridge.valid_frames_==0&&ir_count==0);}
  std::cout<<"PASS Mijia protocol/transport/climate: codecs, queue, duplicates, OFF, unknown, learning gates, stale/bad/partial UART, timing, pairing, silence, overflow and wraparound\n";
}
