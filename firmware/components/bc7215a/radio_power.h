#pragma once
#include <atomic>
#include <cstdint>
namespace esphome::bc7215a::radio_power {
// Indices 0/1/2 are persisted as low/medium/high. Keep their order stable.
inline constexpr int8_t WIFI_DBM[] = {11, 15, 20};
inline constexpr uint8_t DEFAULT_WIFI_LEVEL = 1;
inline uint8_t wifi_level = DEFAULT_WIFI_LEVEL;
inline constexpr uint8_t ble = 0;  // BLE is always low, including after a firmware upgrade.
inline bool ble_active = false;  // Advertising or serving a connection.
inline std::atomic<bool> ble_error{false};
}  // namespace esphome::bc7215a::radio_power
