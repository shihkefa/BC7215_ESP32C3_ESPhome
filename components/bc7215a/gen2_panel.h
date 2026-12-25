#pragma once
#include <cstdint>
namespace esphome::gen2 {
enum class Gesture : uint8_t { NONE, THREE, TEN, HOLD };
struct Key {
  // Input has already passed the GPIO debounce filter. Only arm after
  // observing release, so a button held across reset cannot erase a pairing.
  static constexpr uint32_t GAP = 650, SHORT_MAX = 850, HOLD_MS = 10000;
  Gesture sample(bool pressed, uint32_t now, bool selected = false) {
    if (!armed_) { armed_ = !pressed; return Gesture::NONE; }
    Gesture result = Gesture::NONE;
    if (!down_ && clicks_ && uint32_t(now - up_at_) >= GAP) {
      if (clicks_ == 3) result = Gesture::THREE;
      if (clicks_ == 10) result = Gesture::TEN;
      clicks_ = 0;
    }
    if (pressed && !down_) {
      down_ = true; held_ = false; down_at_ = now; selected_at_press = selected;
    } else if (down_) {
      const uint32_t elapsed = now - down_at_;
      if (!held_ && elapsed >= HOLD_MS) {
        held_ = true; clicks_ = 0; result = Gesture::HOLD;
      }
      if (!pressed) {
        down_ = false; up_at_ = now;
        if (held_ || elapsed > SHORT_MAX) clicks_ = 0;
        else if (clicks_ < 11) ++clicks_;  // excess clicks invalidate the whole sequence
      }
    }
    return result;
  }
  bool selected_at_press{false};
 private:
  uint32_t down_at_{0}, up_at_{0};
  uint8_t clicks_{0};
  bool armed_{false}, down_{false}, held_{false};
};
} // namespace esphome::gen2
#include "gen2_lamp.h"
