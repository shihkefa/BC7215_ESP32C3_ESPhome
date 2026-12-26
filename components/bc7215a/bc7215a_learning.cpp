#include "bc7215a_climate.h"
#include "factory_learned_codes.h"
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace esphome::bc7215a {
namespace {
constexpr uint32_t LEARN_MAGIC = 0xBC720201;
constexpr uint32_t SOURCE_KEY = 0xBC730100;
constexpr uint32_t MODEL_KEY = 0xBC730101;
uint32_t mix(uint32_t h, uint8_t b) { return (h ^ b) * 16777619u; }
bool same_key(const LearnedKey &a, const LearnedKey &b) {
  return a.power == b.power && (!a.power ||
      (a.temperature == b.temperature && a.mode == b.mode && a.fan == b.fan));
}
bool valid_key(const LearnedKey &k) {
  return k.power <= 1 && k.temperature >= 16 && k.temperature <= 30 && k.mode < 5 && k.fan < 4;
}
LearnedKey key_for(const Settings &s) {
  if (!s.power) return {25, 0, 0, 0};
  return {uint8_t(s.temperature), uint8_t(s.mode), uint8_t(s.fan), 1};
}
void apply_key(Settings &s, const LearnedKey &k) {
  s.power = k.power;
  if (k.power) { s.temperature = k.temperature; s.mode = k.mode; s.fan = k.fan; }
}
uint8_t canonical_byte(const Capture &c, unsigned segment, unsigned byte) {
  const auto &p = c.data[segment];
  uint8_t value = p.data[byte] ^ ((c.status[segment] & 0x40) ? 0xff : 0);
  const unsigned bits = p.bitLen & 7;
  if (bits && byte == p.bitLen / 8)
    value &= (c.status[segment] & 0x30) == 0x30 ? (1u << bits) - 1 : 0xffu << (8 - bits);
  return value;
}
}

unsigned BC7215AClimate::learned_index_(const LearnedKey &key) {
  return !key.power ? 0 : 1 + ((key.mode * 15 + key.temperature - 16) * 4 + key.fan);
}
bool BC7215AClimate::valid_learned_(const Capture &raw) {
  if (!raw.count || raw.count > 4) return false;
  for (unsigned i = 0; i < raw.count; i++) {
    if ((raw.status[i] & 0x80) || raw.data[i].bitLen < 8 || raw.data[i].bitLen >= 4096 ||
        raw.format[i].signature.inByte != (raw.status[i] & 0x3f)) return false;
  }
  return true;
}
uint32_t BC7215AClimate::learned_fingerprint_(const Capture &raw) {
  uint32_t h = mix(2166136261u, raw.count);
  for (unsigned i = 0; i < raw.count; i++) {
    h = mix(h, raw.status[i] & 0x3f);
    h = mix(mix(h, raw.data[i].bitLen & 255), raw.data[i].bitLen >> 8);
    for (unsigned j = 0; j < (raw.data[i].bitLen + 7u) / 8; j++) h = mix(h, canonical_byte(raw, i, j));
  }
  return h;
}
bool BC7215AClimate::same_learned_(const Capture &a, const Capture &b) {
  if (!valid_learned_(a) || !valid_learned_(b) || a.count != b.count) return false;
  for (unsigned i = 0; i < a.count; i++) {
    if ((a.status[i] & 0x3f) != (b.status[i] & 0x3f) || a.data[i].bitLen != b.data[i].bitLen) return false;
    for (unsigned j = 0; j < (a.data[i].bitLen + 7u) / 8; j++)
      if (canonical_byte(a, i, j) != canonical_byte(b, i, j)) return false;
  }
  return true; // Timing bytes vary between captures; compare meaningful decoded bits.
}
uint32_t BC7215AClimate::learned_checksum_(const LearnedRecord &r) {
  uint32_t h = 2166136261u;
  for (unsigned i = 0; i < 4; i++) h = mix(h, (r.magic >> (8*i)) & 255);
  for (uint8_t b : {r.key.temperature, r.key.mode, r.key.fan, r.key.power, r.raw.count}) h = mix(h, b);
  for (unsigned i = 0; i < r.raw.count && i < 4; i++) {
    h = mix(h, r.raw.status[i]);
    h = mix(mix(h, r.raw.data[i].bitLen & 255), r.raw.data[i].bitLen >> 8);
    h = mix(h, r.raw.format[i].signature.inByte);
    for (uint8_t b : r.raw.format[i].format) h = mix(h, b);
    for (unsigned j = 0; j < (r.raw.data[i].bitLen + 7u) / 8; j++) h = mix(h, r.raw.data[i].data[j]);
  }
  return h;
}
bool BC7215AClimate::valid_record_(const LearnedRecord &r) {
  return r.magic == LEARN_MAGIC && valid_key(r.key) && valid_learned_(r.raw) && r.checksum == learned_checksum_(r);
}
size_t BC7215AClimate::encode_record_(const LearnedRecord &r, uint8_t *out) {
  size_t n = 0;
  auto put32 = [&](uint32_t v) { for (unsigned i = 0; i < 4; i++) out[n++] = (v >> (8*i)) & 255; };
  put32(r.magic);
  out[n++] = r.key.temperature; out[n++] = r.key.mode; out[n++] = r.key.fan; out[n++] = r.key.power;
  out[n++] = r.raw.count;
  for (unsigned i = 0; i < r.raw.count; i++) {
    out[n++] = r.raw.status[i];
    const auto bits = r.raw.data[i].bitLen;
    out[n++] = bits & 255; out[n++] = bits >> 8;
    out[n++] = r.raw.format[i].signature.inByte;
    memcpy(out + n, r.raw.format[i].format, 32); n += 32;
    const size_t bytes = (bits + 7u) / 8;
    memcpy(out + n, r.raw.data[i].data, bytes); n += bytes;
  }
  put32(r.checksum);
  return n;
}
bool BC7215AClimate::decode_record_(const uint8_t *data, size_t size, LearnedRecord &out) {
  if (size < 13 || size > 2220) return false;
  out = LearnedRecord{};
  auto get32 = [&](size_t offset) {
    uint32_t v = 0; for (unsigned i = 0; i < 4; i++) v |= uint32_t(data[offset+i]) << (8*i); return v;
  };
  out.magic = get32(0); out.key = {data[4], data[5], data[6], data[7]}; out.raw.count = data[8];
  if (!out.raw.count || out.raw.count > 4) return false;
  size_t n = 9;
  for (unsigned i = 0; i < out.raw.count; i++) {
    if (size - n < 36 + 4) return false;
    out.raw.status[i] = data[n++];
    const unsigned bits = unsigned(data[n]) | (unsigned(data[n+1]) << 8); n += 2;
    if (bits < 8 || bits >= 4096) return false;
    out.raw.data[i].bitLen = bits;
    out.raw.format[i].signature.inByte = data[n++];
    memcpy(out.raw.format[i].format, data + n, 32); n += 32;
    const size_t bytes = (bits + 7u) / 8;
    if (size - n < bytes + 4) return false;
    memcpy(out.raw.data[i].data, data + n, bytes); n += bytes;
  }
  if (n + 4 != size) return false;
  out.checksum = get32(n);
  return valid_record_(out);
}
bool BC7215AClimate::read_learned_code(unsigned slot, LearnedRecord &out, bool *empty) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (empty) *empty = false;
  if (!learned_storage_ || slot >= LEARNED_CAPACITY) return false;
  size_t size = sizeof(learned_bytes_);
  if (!learned_storage_->read(slot, learned_bytes_, size)) {
    if (empty) *empty = size == 0;
    return false;
  }
  // A deleted slot contains the original encoded LearnedRecord{} tombstone.
  static constexpr LearnedKey key{};
  static constexpr uint8_t deleted[] = {0,0,0,0,key.temperature,key.mode,key.fan,key.power,0,0,0,0,0};
  if (empty && size == sizeof(deleted) && !memcmp(learned_bytes_, deleted, size)) *empty = true;
  return decode_record_(learned_bytes_, size, out) && learned_index_(out.key) == slot;
}
bool BC7215AClimate::write_learned_(unsigned slot, const LearnedRecord &record) {
  const size_t size = encode_record_(record, learned_bytes_);
  return learned_storage_ && learned_storage_->write(slot, learned_bytes_, size);
}
void BC7215AClimate::setup_learned_() {
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
  if (!learned_storage_) learned_storage_ = new NvsLearnedStorage();
#endif
  code_source_pref_ = global_preferences->make_preference<uint32_t>(SOURCE_KEY);
  code_source_pref_.load(&code_source_);
  learned_model_pref_ = global_preferences->make_preference<LearnedModel>(MODEL_KEY);
  LearnedModel model{};
  if (learned_model_pref_.load(&model) && model.remote_id[sizeof(model.remote_id) - 1] == 0 &&
      valid_remote_id(model.remote_id)) learned_model_ = model;
  for (unsigned i = 0; i < LEARNED_CAPACITY; i++) {
    learned_slots_[i].present = read_learned_code(i, learned_verify_);
    if (learned_slots_[i].present) {
      learned_slots_[i].key = learned_verify_.key;
      learned_slots_[i].fingerprint = learned_fingerprint_(learned_verify_.raw);
    }
  }
  publish_learned_();
}
unsigned BC7215AClimate::learned_count() const {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  unsigned count = 0; for (const auto &slot : learned_slots_) if (slot.present) count++; return count;
}
unsigned BC7215AClimate::factory_profile_count() { return FACTORY_PROFILE_COUNT; }
const FactoryProfile &BC7215AClimate::factory_profile(unsigned index) {
  return FACTORY_PROFILES[index < FACTORY_PROFILE_COUNT ? index : 0];
}
bool BC7215AClimate::decode_factory_(const FactoryCode &code, LearnedRecord &out) {
  return code.bytes && decode_record_(code.bytes, code.size, out) && same_key(code.key, out.key);
}
bool BC7215AClimate::load_code_(uint32_t source, const LearnedKey &key, LearnedRecord &out) {
  if (source == 1) return read_learned_code(learned_index_(key), out) && same_key(key, out.key);
  for (unsigned i = 0; i < FACTORY_CODE_COUNT; i++) {
    const auto &code = FACTORY_CODES[i];
    if (code.profile == source && same_key(code.key, key)) return decode_factory_(code, out);
  }
  return false;
}
bool BC7215AClimate::save_code_source_(uint32_t source) {
  const uint32_t previous = code_source_;
  if (!code_source_pref_.save(&source) || !global_preferences->sync()) {
    code_source_pref_.save(&previous); global_preferences->sync();
    return false;
  }
  code_source_ = source;
  return true;
}
void BC7215AClimate::publish_learned_() {
  char message[160];
  const char *source = code_source_ == 0 ? "原有規則碼庫" : code_source_ == 1 ? "本機學碼庫" : "量產碼庫";
  for (unsigned i = 0; i < FACTORY_PROFILE_COUNT; i++)
    if (FACTORY_PROFILES[i].id == code_source_) source = FACTORY_PROFILES[i].name;
  snprintf(message, sizeof(message), "%s；本機已學 %u／%u 組；量產碼庫 %u 款", source,
           learned_count(), LEARNED_CAPACITY, FACTORY_PROFILE_COUNT);
  if (learned_info_) learned_info_->publish_state(message);
  if (code_source_ && phase_ != PAIR && phase_ != EXTRA) {
    if (match_info_) match_info_->publish_state(source);
    if (pairing_id_) {
      snprintf(message, sizeof(message), "L-%08lX", (unsigned long) code_source_);
      pairing_id_->publish_state(message);
    }
  }
}
bool BC7215AClimate::restore_code_source_() {
  partial_mode_valid_ = false;
  pending_ = known_ = paired_ok_ = false;
  learning_first_ = false;
  if (code_source_) {
    if (code_source_ == 1) paired_ok_ = learned_count() > 0;
    else for (unsigned i = 0; i < FACTORY_PROFILE_COUNT; i++)
      if (FACTORY_PROFILES[i].id == code_source_) paired_ok_ = true;
    publish_learned_();
  } else if (apply_pairing_(saved_)) {
    candidate_ = saved_; paired_ok_ = true;
    if (!count_candidates_()) return false;
    publish_match_();
  }
  if (paired_) paired_->publish_state(paired_ok_);
  publish_settings_();
  if (paired_ok_) listen_();
  else {
    ac_->stopCapture(); phase_ = UNPAIRED; driver_->setRx();
    if (match_info_) match_info_->publish_state("尚未配對／無有效碼包");
    if (pairing_id_) pairing_id_->publish_state("尚未配對");
  }
  publish_learned_();
  return paired_ok_;
}
bool BC7215AClimate::can_manage_codes() const {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  return ac_ && !pending_ && !rx_recovery_stage_ &&
      (phase_ == LISTEN || phase_ == UNPAIRED || phase_ == PAIR || phase_ == EXTRA);
}
bool BC7215AClimate::valid_remote_id(std::string_view id) {
  if (id.empty() || id.size() >= sizeof(LearnedModel::remote_id)) return false;
  for (size_t i = 0; i < id.size(); i++) {
    const char c = id[i];
    if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) continue;
    if (i == 0 || (c != '.' && c != '_' && c != '-')) return false;
  }
  return true;
}
bool BC7215AClimate::bind_learned_model(const std::string &id, bool adopt_existing) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (!can_manage_codes() || !valid_remote_id(id)) return false;
  if (id == learned_model_.remote_id) return true;
  if (learned_count() && (learned_model_.remote_id[0] || !adopt_existing)) return false;
  LearnedModel next{};
  memcpy(next.remote_id, id.data(), id.size());
  if (!learned_model_pref_.save(&next) || !global_preferences->sync()) {
    learned_model_pref_.save(&learned_model_);
    global_preferences->sync();
    status_message_("型號識別碼儲存失敗，請重試");
    return false;
  }
  learned_model_ = next;
  learned_revision_++;
  return true;
}
bool BC7215AClimate::select_code_source(uint32_t source) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (!can_manage_codes()) { status_message_("請等待目前操作完成或先取消學習"); return false; }
  bool exists = source == 0 || (source == 1 && learned_count());
  for (unsigned i = 0; i < FACTORY_PROFILE_COUNT; i++) if (FACTORY_PROFILES[i].id == source) exists = true;
  if (!exists || !save_code_source_(source)) { status_message_("碼庫不存在或選擇保存失敗"); return false; }
  ac_->stopCapture();
  restore_code_source_(); publish_learned_();
  status_message_(paired_ok_ ? "已切換碼庫；未發送紅外，等待遙控器同步" : "原碼庫尚未配對；請按開始配對");
  return true;
}
bool BC7215AClimate::start_learning(int mode, int temperature, int fan, bool power) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (!can_manage_codes() || mode < 0 || mode > 4 || temperature < 16 || temperature > 30 || fan < 0 || fan > 3) {
    status_message_("無法開始學習：請確認設定並等待目前操作完成"); return false;
  }
  ac_->stopCapture(); pending_ = known_ = false; rx_watch_ = false;
  partial_mode_valid_ = false;
  learned_work_ = LearnedRecord{};
  learned_work_.magic = LEARN_MAGIC;
  learned_work_.key = power ? LearnedKey{uint8_t(temperature), uint8_t(mode), uint8_t(fan), 1} : LearnedKey{25, 0, 0, 0};
  learning_first_ = false; learning_since_ = millis(); phase_ = LEARN;
  publish_settings_(); ac_->startCapture();
  status_message_("學碼 1／2：請發送畫面指定的完整設定；請勿長按");
  return true;
}
void BC7215AClimate::cancel_learning() {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (phase_ != LEARN) return;
  ac_->stopCapture(); restore_code_source_();
  status_message_("學習已取消；未新增或覆寫樣本，請同步冷氣狀態");
}
void BC7215AClimate::received_learning_() {
  capture_(learned_verify_.raw);
  if (!valid_learned_(learned_verify_.raw)) {
    if (!(ir_event_.status & 0x80))
      ir_event_.result = ir_event_.bits < 8 || ir_event_.bits >= 4096 ? "length" : "header";
    status_message_("學碼訊號無效；請重新短按，保留已收到的第一份樣本");
  } else if (!learning_first_) {
    learned_work_.raw = learned_verify_.raw; learning_first_ = true; learning_since_ = millis();
    status_message_("學碼 2／2：請再次發送完全相同的完整設定；必要時先背對接收頭調整再調回");
  } else if (!same_learned_(learned_work_.raw, learned_verify_.raw)) {
    ir_event_.result="repeat";
    status_message_("兩次訊號不同；請確認模式、溫度、風速相同後重送，或取消重學");
  } else {
    const unsigned index = learned_index_(learned_work_.key);
    const uint32_t fingerprint = learned_fingerprint_(learned_work_.raw);
    auto read_failure = [this]() {
      ac_->stopCapture(); restore_code_source_();
      status_message_("讀取原有樣本失敗；未寫入，請檢查儲存空間後重試");
    };
    for (unsigned i = 0; i < LEARNED_CAPACITY; i++) {
      if (i == index || !learned_slots_[i].present || learned_slots_[i].fingerprint != fingerprint) continue;
      if (!read_learned_code(i, learned_verify_)) { read_failure(); return; }
      if (same_learned_(learned_work_.raw, learned_verify_.raw)) {
        ir_event_.result="ambiguous";
        status_message_("此訊號已對應另一組設定；不能用同一切換碼冒充不同狀態");
        ac_->startCapture(); return;
      }
    }
    bool empty = false;
    if (!read_learned_code(index, learned_verify_, &empty)) {
      if (!empty || learned_slots_[index].present) { read_failure(); return; }
      learned_verify_ = LearnedRecord{};
    }
    learned_work_.checksum = learned_checksum_(learned_work_);
    if (!write_learned_(index, learned_work_)) {
      write_learned_(index, learned_verify_); // Best-effort rollback; never claim a failed save succeeded.
      ac_->stopCapture(); restore_code_source_();
      status_message_("樣本保存未確認；請檢查儲存空間後重新學習"); return;
    }
    learned_slots_[index].key = learned_work_.key;
    learned_slots_[index].fingerprint = fingerprint; learned_slots_[index].present = true;
    learned_revision_++;
    const bool selected = save_code_source_(1);
    ac_->stopCapture(); restore_code_source_();
    if (selected) { apply_key(current_, learned_work_.key); desired_ = current_; known_ = true; publish_settings_(); }
    publish_learned_();
    status_message_(selected ? "學碼已保存；本機碼庫已啟用，請測試冷氣實際反應" : "樣本已保存；切換碼庫失敗，請手動選擇本機學碼庫");
    return;
  }
  ac_->startCapture();
}
bool BC7215AClimate::delete_learned_code(unsigned slot) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (!can_manage_codes() || slot >= LEARNED_CAPACITY || !learned_slots_[slot].present) return false;
  if (!read_learned_code(slot, learned_verify_)) return false;
  learned_work_ = LearnedRecord{}; // Invalid compact tombstone, without erasing any other NVS namespace.
  if (!write_learned_(slot, learned_work_)) { write_learned_(slot, learned_verify_); return false; }
  learned_slots_[slot].present = false;
  learned_revision_++;
  if (code_source_ == 1) { ac_->stopCapture(); restore_code_source_(); }
  publish_learned_(); status_message_("已移除此設定的本機樣本；量產碼庫不受影響"); return true;
}
bool BC7215AClimate::try_factory_pairing_(const Capture &raw) {
  uint32_t source = 0; LearnedKey key{};
  for (unsigned i = 0; i < FACTORY_CODE_COUNT; i++) {
    const auto &code = FACTORY_CODES[i];
    if (decode_factory_(code, learned_verify_) && same_learned_(raw, learned_verify_.raw)) {
      if (source && source != code.profile) {
        ir_event_.result="ambiguous";
        status_message_("訊號對應多款量產碼包；請從學碼頁明確選擇型號"); ac_->startCapture(); return true;
      }
      source = code.profile; key = code.key;
    }
  }
  if (!source) return false;
  if (!save_code_source_(source)) { status_message_("辨識到量產碼包，但保存選擇失敗"); ac_->startCapture(); return true; }
  restore_code_source_(); apply_key(current_, key); desired_ = current_; known_ = true;
  ir_event_.result="paired";
  publish_settings_(); publish_learned_();
  status_message_("已辨識並選用量產碼包；不需重新學碼，請測試實際控制"); return true;
}
void BC7215AClimate::received_learned_() {
  capture_(learned_work_.raw);
  bool found = false; LearnedKey key{};
  if (valid_learned_(learned_work_.raw)) {
    ir_event_.result="unknown_code";
    const uint32_t fingerprint = learned_fingerprint_(learned_work_.raw);
    if (code_source_ == 1) {
      for (unsigned i = 0; i < LEARNED_CAPACITY; i++)
        if (learned_slots_[i].present && learned_slots_[i].fingerprint == fingerprint &&
            read_learned_code(i, learned_verify_) && same_learned_(learned_work_.raw, learned_verify_.raw)) {
          key = learned_verify_.key; found = true; break;
        }
    } else for (unsigned i = 0; i < FACTORY_CODE_COUNT; i++) {
      if (FACTORY_CODES[i].profile == code_source_ && decode_factory_(FACTORY_CODES[i], learned_verify_) &&
          same_learned_(learned_work_.raw, learned_verify_.raw)) {
        key = learned_verify_.key; found = true; break;
      }
    }
  }
  if (found) {
    ir_event_.result="ok";
    ir_event_.power = key.power ? 1 : 0;
    if (key.power) {
      ir_event_.temperature=key.temperature; ir_event_.mode=key.mode; ir_event_.fan=key.fan;
    }
    rx_watch_ = false; apply_key(current_, key); known_ = true; sync_remote_(!key.power);
  }
  else known_ = false; // Unlearned frames may have changed the actual appliance.
  publish_settings_(); listen_();
  status_message_(found ? "收到碼包內的遙控訊號；已同步設定" : "收到碼包尚未收錄的訊號；保留顯示值，實際狀態未知");
}
bool BC7215AClimate::load_factory_mode_default_() {
  // Mode-only controls carry the previous setpoint and fan speed. A mode
  // with fixed controls (e.g. dry) can have a different valid combination.
  if (!active_.power || !requested_mode_ || (current_.power && current_.mode == active_.mode) ||
      (requested_temperature_ && requested_fan_)) return false;
  bool complete = false;
  for (const auto &profile : FACTORY_PROFILES)
    if (profile.id == code_source_) complete = profile.complete_by_mode;
  if (!complete) return false;
  const FactoryCode *best = nullptr;
  int best_score = 1000;
  for (unsigned i = 0; i < FACTORY_CODE_COUNT; ++i) {
    const auto &code = FACTORY_CODES[i];
    const auto &key = code.key;
    if (code.profile != code_source_ || !key.power || key.mode != active_.mode ||
        (requested_temperature_ && key.temperature != active_.temperature) ||
        (requested_fan_ && key.fan != active_.fan)) continue;
    // Nearest temperature, then the previous fan or lowest available fan.
    const int score = std::abs(int(key.temperature) - active_.temperature) * 8 +
                      (key.fan == active_.fan ? 0 : key.fan + 1);
    if (!best || score < best_score || (score == best_score && key.temperature < best->key.temperature)) {
      best = &code;
      best_score = score;
    }
  }
  if (!best || !decode_factory_(*best, learned_work_)) return false;
  apply_key(active_, best->key);
  desired_ = active_;
  return true;
}
bool BC7215AClimate::begin_learned_command_() {
  const auto key = key_for(active_);
  if (!load_code_(code_source_, key, learned_work_) && !load_factory_mode_default_()) {
    desired_ = current_; publish_settings_();
    status_message_("這組模式／溫度／風速或關機碼尚未學習；未發送紅外"); return false;
  }
  ac_->stopCapture(); driver_->abortCommand(); delay(40);
  stream_->drain_raw(); driver_->resetReceiveState();
  learned_segment_ = 0; send_learned_segment_(); return true;
}
void BC7215AClimate::send_learned_segment_() {
  const auto i = learned_segment_;
  // Preserve the sampled raw bits and their matching format. REV describes
  // decoding polarity; it must not be copied into the format's C56K flag.
  driver_->loadFormat(learned_work_.raw.format[i]);
  if (!driver_->io_error && !stream_->io_error) driver_->irTx(learned_work_.raw.data[i]);
  phase_ = TX_LEARNED; since_ = millis();
}
LearnedStatus BC7215AClimate::learned_status() const {
  // ESP-IDF's HTTP server runs on another task. One snapshot protects the
  // bitmap, revision and busy flags; raw export uses the same recursive lock.
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  LearnedStatus result;
  result.source = code_source_; result.revision = learned_revision_;
  result.count = learned_count(); result.learning = phase_ == LEARN;
  result.ir_fault = phase_ == FAULT;
  result.model = learned_model_;
  if (result.learning) result.learning_slot = static_cast<int>(learned_index_(learned_work_.key));
  result.sample_received = learning_first_; result.manageable = can_manage_codes();
  for (unsigned n = 0; n < (LEARNED_CAPACITY + 3) / 4; n++) {
    unsigned value = 0;
    for (unsigned b = 0; b < 4; b++) {
      const unsigned i = n * 4 + b;
      if (i < LEARNED_CAPACITY && learned_slots_[i].present) value |= 1u << b;
    }
    result.slot_bits[n] = "0123456789abcdef"[value];
  }
  return result;
}
}
