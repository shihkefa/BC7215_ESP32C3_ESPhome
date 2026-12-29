#pragma once
#include "esphome/components/sensor/sensor.h"
#include "esphome/core/preferences.h"
#include <atomic>
#include <cmath>
#include <cstdint>

namespace esphome::sht4x {

// The SHT40 owns the single ambient-temperature publication path. Only the
// current offset is read by the HTTP task. All mutations run on the main loop.
class RoomTemperature {
 public:
  static constexpr int DEFAULT_CENTI = -350;
  static constexpr int LIMIT_CENTI = 1000;

  void set_sensor(sensor::Sensor *sensor) { sensor_ = sensor; }
  int offset_centi() const { return offset_.load(); }

  void restore() {
    uint32_t word;
    if (global_preferences &&
        global_preferences->make_preference<uint32_t>(KEY, true).load(&word) &&
        word >= TAG && word <= TAG + 2 * LIMIT_CENTI) {
      offset_ = int(word - TAG) - LIMIT_CENTI;
    } else {
      offset_ = DEFAULT_CENTI;
    }
  }

  float publish(float raw) {
    raw_ = raw;
    const float room = raw + offset_centi() / 100.0f;
    if (sensor_) sensor_->publish_state(room);
    return room;
  }

  bool save(int centi) {
    if (centi < -LIMIT_CENTI || centi > LIMIT_CENTI || !global_preferences) return false;
    const int before = offset_centi();
    if (centi == before) return true;
    auto pref = global_preferences->make_preference<uint32_t>(KEY, true);
    const uint32_t value = encode_(centi);
    if (!pref.save(&value)) return false;
    // A batch sync can fail after some writes succeeded. Keep the last
    // committed setting active and cancel the attempted change on failure.
    uint32_t saved;
    if (!global_preferences->sync() || !pref.load(&saved) || saved != value) {
      const uint32_t prior = encode_(before);
      if (pref.save(&prior)) global_preferences->sync();
      return false;
    }
    offset_ = centi;
    // Recompute from the original sample, including on repeated edits.
    // An outage clears raw_ to NaN until a new CRC-checked sample arrives.
    if (std::isfinite(raw_)) publish(raw_);
    return true;
  }

 protected:
  static constexpr uint32_t KEY = 0x7215F204u;
  static constexpr uint32_t TAG = 0x54430100u;
  static constexpr uint32_t encode_(int centi) { return TAG + uint32_t(centi + LIMIT_CENTI); }
  std::atomic<int> offset_{DEFAULT_CENTI};
  float raw_{NAN};
  sensor::Sensor *sensor_{nullptr};
};

}  // namespace esphome::sht4x
