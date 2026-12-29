"""Test the device migration function using only simulated records."""
from pathlib import Path
from argparse import ArgumentParser
from subprocess import run
a=ArgumentParser()
a.add_argument("--build-dir",type=Path,required=True)
a.add_argument("--cxx",default="g++")
a.add_argument("--cxx-arg",action="append",default=[])
opts=a.parse_args()
base=Path(__file__).resolve().parents[1]/"components/mijia_bc7215"
src=(base/"mijia_bc7215.cpp").read_text(encoding="utf8")
func=src[src.index("void MijiaBridge::migrate_wifi_()"):src.index("void MijiaBridge::publish_connection_")]
pre=r'''
#include "wifi_migration.h"
#include <cassert>
#include <cstdint>
#include <map>
#define USE_WIFI
#define USE_ESP32
#define ESP_LOGI(...) ((void)0)
#define ESP_LOGW(...) ((void)0)
using namespace esphome::mijia_bc7215;
constexpr uint32_t fnv1a_hash_extend(uint32_t n,const char* s) {
 while(*s) n=(n^(*s++))*16777619U;
 return n;
}
namespace wifi {
struct SavedWifiSettings {char ssid[33];char password[65];};
struct Sta {bool sta=true; bool has_sta(){return sta;}} sta;
Sta* global_wifi_component=&sta;
}
using S=wifi::SavedWifiSettings;
struct AppT {uint32_t key=3536732734U; uint32_t get_config_version_hash(){return key;}} App;
std::map<uint32_t,S> values;
struct Record {
 uint32_t k;
 bool load(S* s) {if(!values.count(k))return false;*s=values[k];return true;}
 bool save(S* s);
};
struct Prefs {
 int writes=0,syncs=0;
 bool save_ok=true,sync_ok=true;
 template<typename T> Record make_preference(uint32_t key,bool){return Record{key};}
 bool sync() {++syncs;return sync_ok;}
} prefs;
Prefs* global_preferences=&prefs;
bool Record::save(S* s){++prefs.writes;if(!prefs.save_ok)return false;values[k]=*s;return true;}
struct MijiaBridge {void migrate_wifi_();} bridge;
'''
post=r'''
int main(){
 constexpr uint32_t prior=2079540699U, current=3536732734U, old=4292029577U;
 const S previous={"prior","test-only"},fresh={"new","test-only"},other={"older","test-only"};
 auto migrate=[](){bridge.migrate_wifi_();};
 migrate(); assert(values.empty() && !prefs.writes);
 values[old]=other;values[prior]=previous;
 migrate();assert(prefs.writes==1 && prefs.syncs==1 && !memcmp(&values[current],&previous,sizeof(S)) && !memcmp(&values[prior],&previous,sizeof(S)));
 values[current]=fresh;migrate();assert(prefs.writes==1 && !memcmp(&values[current],&fresh,sizeof(S)));
 App.key=fnv1a_hash_extend(0x60d0811cU,"2026.8.2");assert(App.key!=prior && App.key!=current);migrate();assert(prefs.writes==2 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v224=App.key;
 values[v224]=other;
 App.key=fnv1a_hash_extend(0x5bdf38c7U,"2026.8.2");assert(App.key!=current && App.key!=v224);
 migrate();assert(prefs.writes==3 && !memcmp(&values[App.key],&other,sizeof(S)));
 migrate();assert(prefs.writes==3);values.erase(v224);
 const auto v225=App.key;values[v225]=fresh;values[v224]=other;
 App.key=fnv1a_hash_extend(0x2b98390bU,"2026.8.2");assert(App.key==3177428479U && v225==2400743811U);
 migrate();assert(prefs.writes==4 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 migrate();assert(prefs.writes==4);values.erase(v224);values.erase(v225);
 const auto v226=App.key; values[v226]=other;values[v225]=fresh;
 App.key=fnv1a_hash_extend(0x8529ed9bU,"2026.8.2"); assert(App.key!=v226);
 migrate();assert(prefs.writes==5 && !memcmp(&values[App.key],&other,sizeof(S)));
 migrate();assert(prefs.writes==5);
 const auto v228=App.key;values[v228]=fresh;
 App.key=fnv1a_hash_extend(0x1cf5baacU,"2026.8.2");assert(App.key!=v228);
 migrate();assert(prefs.writes==6 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==6 && !memcmp(&values[App.key],&other,sizeof(S)));
 const auto v229=App.key;
 App.key=fnv1a_hash_extend(0x92f450b3U,"2026.8.2");assert(App.key!=v229);
 migrate();assert(prefs.writes==7 && !memcmp(&values[App.key],&other,sizeof(S)) && !memcmp(&values[v229],&other,sizeof(S)));
 values[App.key]=fresh;migrate();assert(prefs.writes==7 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v2210=App.key;
 App.key=fnv1a_hash_extend(0x8dc009b2U,"2026.8.2");assert(App.key!=v2210);
 migrate();assert(prefs.writes==8 && !memcmp(&values[App.key],&fresh,sizeof(S)) && !memcmp(&values[v2210],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==8 && !memcmp(&values[App.key],&other,sizeof(S)));
 const auto v2211=App.key;assert(v2211==96683774U);
 App.key=fnv1a_hash_extend(0xfcef097cU,"2026.8.2");assert(App.key!=v2211);
 migrate();assert(prefs.writes==9 && !memcmp(&values[App.key],&other,sizeof(S)) && !memcmp(&values[v2211],&other,sizeof(S)));
 values[App.key]=fresh;migrate();assert(prefs.writes==9 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v2212=App.key;assert(v2212==2591293992U);
 App.key=fnv1a_hash_extend(0x521637faU,"2026.8.2");assert(App.key!=v2212);
 migrate();assert(prefs.writes==10 && !memcmp(&values[App.key],&fresh,sizeof(S)) && !memcmp(&values[v2212],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==10 && !memcmp(&values[App.key],&other,sizeof(S)));
 const auto t15=App.key;assert(t15==1791338582U);
 App.key=fnv1a_hash_extend(0xd6de912aU,"2026.8.2");assert(App.key!=t15);
 migrate();assert(prefs.writes==11 && !memcmp(&values[App.key],&other,sizeof(S)) && !memcmp(&values[t15],&other,sizeof(S)));
 values[App.key]=fresh;migrate();assert(prefs.writes==11 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v2216=App.key;assert(v2216==4136319878U);
 App.key=fnv1a_hash_extend(0x137aaee5U,"2026.8.2");assert(App.key!=v2216);
 migrate();assert(prefs.writes==12 && !memcmp(&values[App.key],&fresh,sizeof(S)) && !memcmp(&values[v2216],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==12 && !memcmp(&values[App.key],&other,sizeof(S)));
 const auto v2217=App.key;assert(v2217==2660752497U);
 App.key=fnv1a_hash_extend(0xf2ba4a74U,"2026.8.2");assert(App.key!=v2217);
 migrate();assert(prefs.writes==13 && !memcmp(&values[App.key],&other,sizeof(S)) && !memcmp(&values[v2217],&other,sizeof(S)));
 values[App.key]=fresh;migrate();assert(prefs.writes==13 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v2218=App.key;assert(v2218==162263632U);
 App.key=fnv1a_hash_extend(0x6c932427U,"2026.8.2");assert(App.key!=v2218);
 migrate();assert(prefs.writes==14 && !memcmp(&values[App.key],&fresh,sizeof(S)) && !memcmp(&values[v2218],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==14 && !memcmp(&values[App.key],&other,sizeof(S)));
 const auto v2219=App.key;assert(v2219==1230285539U);
 App.key=fnv1a_hash_extend(0x8fa36336U,"2026.8.2");assert(App.key!=v2219);
 migrate();assert(prefs.writes==15 && !memcmp(&values[App.key],&other,sizeof(S)) && !memcmp(&values[v2219],&other,sizeof(S)));
 values[App.key]=fresh;migrate();assert(prefs.writes==15 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v2220=App.key;assert(v2220==2035771818U);
 App.key=fnv1a_hash_extend(0x400dd45dU,"2026.8.2");assert(App.key!=v2220);
 migrate();assert(prefs.writes==16 && !memcmp(&values[App.key],&fresh,sizeof(S)) && !memcmp(&values[v2220],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==16 && !memcmp(&values[App.key],&other,sizeof(S)));
 const auto v2221=App.key;assert(v2221==3066992057U);
 App.key=fnv1a_hash_extend(0x508e504cU,"2026.8.2");assert(App.key!=v2221);
 migrate();assert(prefs.writes==17 && !memcmp(&values[App.key],&other,sizeof(S)) && !memcmp(&values[v2221],&other,sizeof(S)));
 values[App.key]=fresh;migrate();assert(prefs.writes==17 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v2222=App.key;assert(v2222==2371623736U);
 App.key=fnv1a_hash_extend(0xf6dc2991U,"2026.8.2");assert(App.key!=v2222);
 migrate();assert(prefs.writes==18 && !memcmp(&values[App.key],&fresh,sizeof(S)) && !memcmp(&values[v2222],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==18 && !memcmp(&values[App.key],&other,sizeof(S)));
 const auto v2223=App.key;assert(v2223==2258763621U);
 App.key=fnv1a_hash_extend(0x3127c4a2U,"2026.8.2");assert(App.key!=v2223);
 migrate();assert(prefs.writes==19 && !memcmp(&values[App.key],&other,sizeof(S)) && !memcmp(&values[v2223],&other,sizeof(S)));
 values[App.key]=fresh;migrate();assert(prefs.writes==19 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v2224=App.key;assert(v2224==4106769646U);
 App.key=fnv1a_hash_extend(0xc39c65eaU,"2026.8.2");assert(App.key!=v2224);
 migrate();assert(prefs.writes==20 && !memcmp(&values[App.key],&fresh,sizeof(S)) && !memcmp(&values[v2224],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==20 && !memcmp(&values[App.key],&other,sizeof(S)));
 const auto v2225=App.key;assert(v2225==1236723782U);
 App.key=fnv1a_hash_extend(0xfcc439c4U,"2026.8.2");assert(App.key!=v2225);
 migrate();assert(prefs.writes==21 && !memcmp(&values[App.key],&other,sizeof(S)) && !memcmp(&values[v2225],&other,sizeof(S)));
 values[App.key]=fresh;migrate();assert(prefs.writes==21 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v2226=App.key;assert(v2226==578480992U);
 App.key=fnv1a_hash_extend(0xcde90101U,"2026.8.2");assert(App.key!=v2226);
 migrate();assert(prefs.writes==22 && !memcmp(&values[App.key],&fresh,sizeof(S)) && !memcmp(&values[v2226],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==22 && !memcmp(&values[App.key],&other,sizeof(S)));
 const auto v2227=App.key;assert(v2227==2193293845U);
 App.key=fnv1a_hash_extend(0x8b7e3e4aU,"2026.8.2");assert(App.key!=v2227);
 migrate();assert(prefs.writes==23 && !memcmp(&values[App.key],&other,sizeof(S)) && !memcmp(&values[v2227],&other,sizeof(S)));
 values[App.key]=fresh;migrate();assert(prefs.writes==23 && !memcmp(&values[App.key],&fresh,sizeof(S)));
 const auto v2228=App.key;assert(v2228==913592102U);
 App.key=fnv1a_hash_extend(0x9480dd87U,"2026.8.2");assert(App.key!=v2228);
 migrate();assert(prefs.writes==24 && !memcmp(&values[App.key],&fresh,sizeof(S)) && !memcmp(&values[v2228],&fresh,sizeof(S)));
 values[App.key]=other;migrate();assert(prefs.writes==24 && !memcmp(&values[App.key],&other,sizeof(S)));
 // Direct upgrades also work if one release was skipped. Repeating a migration
 // cannot overwrite a network that has already been saved on the target.
 for (const auto source : {v2227,v2228}) {
   const auto saved_values=values;
   const auto saved_prefs=prefs;
   values.clear();prefs=Prefs();values[source]=fresh;
   migrate();
   assert(prefs.writes==1 && prefs.syncs==1 && !memcmp(&values.at(App.key),&fresh,sizeof(S)));
   assert(!memcmp(&values.at(source),&fresh,sizeof(S)));
   values[App.key]=other;
   migrate();
   assert(prefs.writes==1 && prefs.syncs==1 && !memcmp(&values.at(App.key),&other,sizeof(S)));
   values=saved_values;prefs=saved_prefs;
 }
 values.erase(v2228);values.erase(v2227);values.erase(v2226);values.erase(v2225);values.erase(v2224);values.erase(v2223);values.erase(v2222);values.erase(v2221);values.erase(v2220);values.erase(v2219);values.erase(v2218);values.erase(v2217);values.erase(v2216);values.erase(t15);
 values.erase(v226);values.erase(v225);values.erase(v228);values.erase(v229);values.erase(v2210);values.erase(v2211);values.erase(v2212);values.erase(App.key);
 App.key=current;values.erase(current);prefs=Prefs();prefs.save_ok=false;migrate();
 assert(prefs.writes==1 && !prefs.syncs && !values.count(current));
 prefs=Prefs();prefs.sync_ok=false;migrate();assert(prefs.writes==1 && prefs.syncs==1 && !memcmp(&values[prior],&previous,sizeof(S)));
 values.clear();prefs=Prefs();values[prior]=previous;memset(values[prior].ssid,'X',33);migrate();assert(!prefs.writes);
 values.clear();values[old]=other;migrate();assert(!memcmp(&values[current],&other,sizeof(S)));
}
'''
b=opts.build_dir.resolve()
b.mkdir(parents=True,exist_ok=True)
cpp=b/"wifi_upgrade.cpp"
cpp.write_text(pre+func+post,encoding="utf8")
exe=b/"wifi_upgrade.exe"
run([opts.cxx,*opts.cxx_arg,"-std=c++17","-I"+str(base),str(cpp),"-o",str(exe)],check=True)
run([str(exe)],check=True)
print("PASS direct Gen2 Wi-Fi migrations from v2.2.27 and v2.2.28, source retained, no overwrite on reboot")
print("PASS Gen2 v2.2.2 -> v2.2.3, current retained, v2.2.4 through v2.2.12 and v2.2.14-T15 and v2.2.16 and v2.2.17 and v2.2.18 and v2.2.19 and v2.2.20 and v2.2.21 and v2.2.22 and v2.2.23 and v2.2.24 and v2.2.25 and v2.2.26 and v2.2.27 and v2.2.28 to v2.2.29 priority, absent, corrupt, legacy, save & sync failures")


