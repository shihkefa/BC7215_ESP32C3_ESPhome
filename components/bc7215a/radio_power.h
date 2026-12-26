#pragma once
#include <atomic>
#include <cstdint>
namespace esphome::bc7215a::radio_power {
// Index 0 is the conservative boot default. Only the main loop changes these.
inline constexpr int8_t WIFI_DBM[] = {11, 15, 20};
inline uint8_t wifi_level = 0, ble = 0;
inline bool ble_active = false;  // Open advertising/connection window, not an idle initialized stack.


inline float temperature_offset_c(bool wifi_active) {

  if (!wifi_active) return ble_active ? -1.0f : 0.0f;
  const uint8_t tier = wifi_level;
  return tier == 2 ? -2.5f : tier == 1 ? -2.0f : -1.5f;
}
inline std::atomic<bool> ble_error{false};
}  // namespace esphome::bc7215a::radio_power
