#pragma once
#include <cstdint>

namespace esphome::gen2 {
constexpr uint8_t DEFAULT_BRIGHTNESS = 25;
constexpr bool valid_brightness(unsigned level) {
  return level == 0 || level == 10 || level == 25 || level == 50 || level == 100;
}
}  // namespace esphome::gen2
