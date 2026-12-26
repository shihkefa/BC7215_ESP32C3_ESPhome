#pragma once
#include "wechat_admin.h"

// The deployed WeChat client and the Gen2 example share opcode values with
// different meanings. Only this adapter dispatches management writes from FFF2.
// admin_command() below is an internal main-loop API, not a wire protocol.
namespace esphome::bc7215a::wechat {
constexpr unsigned APP_PACKET_MAX = 3 + 32 + 64;

inline uint8_t app_wifi(const uint8_t *data, uint8_t n) {
  if (n < 4 || n > APP_PACKET_MAX) return 1;
  const unsigned a=data[1];
  if (!a || a>32 || a+3>n) return 2;
  const unsigned b=data[2+a];
  if (a+b+3!=n) return 1;
  const uint8_t *name=data+2, *pass=data+3+a;
  if (b>64 || (b && b<8) || std::memchr(name,0,a) || std::memchr(pass,0,b)) return 2;
  if (b==64) {
    for (unsigned i=0; i<b; ++i)
      if (!std::strchr("0123456789abcdefABCDEF",pass[i])) return 2;
  }
  if (!admin_portal || admin_portal->ble_wifi_status()==2) return 4;
  char ssid[33]{},key[65]{};
  std::memcpy(ssid,name,a);
  std::memcpy(key,pass,b);
  const bool accepted=admin_portal->ble_join_wifi(ssid,key);
  for (volatile char &c : key) c=0;
  for (volatile char &c : ssid) c=0;
  return accepted ? 0 : 4;
}

// Called on the ESPHome loop only, after link encryption and length checks.
// Return only status codes the deployed app can distinguish.
inline uint8_t app_command(BC7215AClimate &ac,const uint8_t *data,uint8_t n) {
  if (!data || !n) return 1;
  const uint8_t op=data[0];
  if (op==0x4B) return app_wifi(data,n);
  if (op==0x4A) {
    if (n!=2 && n!=5) return 1;
    if (ac.ir_faulted()) return 5;
    if (ac.is_pairing() || !ac.can_manage_codes()) return 4;
    const uint32_t src=n==2 ? data[1] : data[1] | (uint32_t(data[2])<<8) |
        (uint32_t(data[3])<<16) | (uint32_t(data[4])<<24);
    if (src==1 && !ac.learned_count()) return 2;
    if (!ac.select_code_source(src)) return 2;
    return ac.ir_faulted()?5:0;
  }
  if (n!=(op==0x48?5:1)) return 1;
  uint8_t cmd[5]{};
  uint8_t size=1;
  switch(op) {
    case 0x45: cmd[0]=0x46; break; // begin remote matching
    case 0x46: cmd[0]=0x47; break; // next candidate
    case 0x47: cmd[0]=0x48; break; // cancel active matching only
    case 0x48:
      cmd[0]=0x49; cmd[1]=data[4]; cmd[2]=data[1]; cmd[3]=data[2]; cmd[4]=data[3];
      size=5; break;
    case 0x49: cmd[0]=0x4A; break;
    case 0x4C: // The deployed app asks for confirmation before this write.
      cmd[0]=0x50; cmd[1]=0xA5; size=2; break;
    case 0x4D: cmd[0]=0x51; break;
    case 0x4E: {
      auto *mt=matter::global_matter_component;
      if (!mt || !mt->stack_started() || mt->is_failed() || !mt->has_committed_fabric() ||
          !admin_portal || admin_portal->ble_wifi_status()!=3) return 4;
      mt->clear_fabrics();
      return 0;
    }
    case 0x4F: cmd[0]=0x4C; break;
    case 0x50: cmd[0]=0x4D; break;
    case 0x51: // The transport defers reboot until the acknowledgement is sent.
      return !admin_portal || admin_portal->ble_wifi_status()==2 || ac.is_pairing() ||
             ac.recovering_reception() ? 4 : 0;
    default: return 1;
  }
  const uint8_t result=admin_command(ac,cmd,size);
  return result<=5 ? result : 4;
}
}  // namespace esphome::bc7215a::wechat
