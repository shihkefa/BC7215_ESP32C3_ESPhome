#pragma once
#include <cstddef>
#include <cstdint>
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
#include "nvs.h"
#include <charconv>
#endif
namespace esphome::bc7215a {
// Compact blobs avoid reserving 512 bytes for every short IR segment.
// Never copy Wi-Fi, Matter fabrics or whole device NVS images.
class LearnedStorage {
 public:
  virtual ~LearnedStorage() = default;
  // Failed reads set size to zero only for a confirmed missing key.
  // A storage error must never authorize replacement of an existing sample.
  virtual bool read(unsigned slot, uint8_t *data, size_t &size) = 0;
  virtual bool write(unsigned slot, const uint8_t *data, size_t size) = 0;
};
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
class NvsLearnedStorage : public LearnedStorage {
 public:
  NvsLearnedStorage() { ready_ = nvs_open("bc7215a_codes", NVS_READWRITE, &handle_) == ESP_OK; }
  ~NvsLearnedStorage() override { if (ready_) nvs_close(handle_); }
  bool read(unsigned slot, uint8_t *data, size_t &size) override {
    char key[15] = "code";
    if (!ready_ || !slot_key_(slot, key)) return false;
    size_t bytes = size;
    const auto result = nvs_get_blob(handle_, key, data, &bytes);
    if (result == ESP_OK) size = bytes;
    else if (result == ESP_ERR_NVS_NOT_FOUND) size = 0;
    return result == ESP_OK;
  }
  bool write(unsigned slot, const uint8_t *data, size_t size) override {
    char key[15] = "code";
    return ready_ && slot_key_(slot, key) && nvs_set_blob(handle_, key, data, size) == ESP_OK && nvs_commit(handle_) == ESP_OK;
  }
 private:
  // Building these keys also runs on the HTTP task during codebook export.
  static bool slot_key_(unsigned slot, char (&key)[15]) {
    const auto result = std::to_chars(key + 4, key + sizeof(key) - 1, slot);
    if (result.ec != std::errc{}) return false;
    *result.ptr = '\0';
    return true;
  }
  nvs_handle_t handle_{};
  bool ready_{false};
};
#endif
}
