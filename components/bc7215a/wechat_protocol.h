#pragma once
#include <stdint.h>
#include <stddef.h>
#include <cmath>

namespace esphome::bc7215a::wechat {
// Development identifiers. Obtain unique assignments before distribution.
constexpr char PREFIX[] = "BCAC";
constexpr uint8_t TYPE = 32, MAGIC = 0xB6;
constexpr uint16_t SERVICE = 0xFFF0, STATE = 0xFFF1, CMD = 0xFFF2;
enum Result : uint8_t { OK, FORMAT, RANGE, NO_REMOTE, BUSY, IR_FAULT, PENDING };
struct Command {
  int power{-1}, mode{-1}, temp{-1}, fan{-1};
};
inline Result parse(const uint8_t *p, size_t n, Command &c) {
  c = {};
  if (!n) return FORMAT;
  if (p[0]==0x44) {
    if (n!=5) return FORMAT;
    c.power=p[1]; c.mode=p[2]; c.temp=p[3]; c.fan=p[4];
  } else {
    if (n!=2) return FORMAT;
    switch (p[0]) {
      case 0x40: c.power=p[1]; break;
      case 0x41: c.mode=p[1]; break;
      case 0x42: c.temp=p[1]; break;
      case 0x43: c.fan=p[1]; break;
      default: return FORMAT;
    }
  }
  return c.power>1 || c.mode>4 || c.fan>3 || (c.temp>=0 && (c.temp<16 || c.temp>30)) ? RANGE : OK;
}
constexpr uint8_t WIFI_CONNECTED = 1u << 4;  // flags bit 4, STA only, frame stays 14 bytes
struct Frame {
  uint8_t bytes[14]{MAGIC,TYPE};
  void set_environment(float t,float h) {
    int v=std::isfinite(t) && t>=-50 && t<=150 ? std::lround(t*10) : -32768;
    bytes[7]=uint8_t(v); bytes[8]=uint8_t(uint16_t(v)>>8);
    bytes[9]=std::isfinite(h) && h>=0 && h<=100 ? uint8_t(std::lround(h)) : 0xff;
  }
};
static_assert(sizeof(Frame)==14);
}  // namespace esphome::bc7215a::wechat
