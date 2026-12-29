#include "mijia_bc7215.h"
#include "esphome/core/hal.h"
#include "esphome/core/log.h"
#include <cstdio>
#include "wifi_migration.h"
#if defined(USE_ESP32) && defined(USE_WIFI)
#include "esphome/components/wifi/wifi_component.h"
#include "esphome/core/application.h"
#include "esphome/core/preferences.h"
#include "esphome/core/helpers.h"
#include "esphome/core/version.h"
#endif

namespace esphome::mijia_bc7215 {
static const char *const TAG = "mijia.bc7215";
void MijiaBridge::setup() {
  migrate_wifi_(); // DATA priority precedes WiFi setup; only a valid saved entry is copied.
  if (connected_sensor_) connected_sensor_->publish_state(false);
  history_pref_ = global_preferences->make_preference<uint32_t>(HISTORY_KEY);
  uint32_t saved = 0;
  const bool loaded = history_pref_.load(&saved);
  configured_ = loaded && saved == CONFIGURED;
  protected_network_ = configured_ || (loaded && saved == PROTECTED_ONLY);
  publish_status_(configured_ ? "已配網（上次記錄，等待米家回報）" : "尚未收到模組回覆");
}
void MijiaBridge::remember_network_(bool configured, bool protect) {
  if (configured_ == configured && protected_network_ == protect) return;
  configured_ = configured;
  protected_network_ = protect;
  history_dirty_ = true;
  retry_save_ = false;
}
void MijiaBridge::flush_history_(uint32_t now) {
  // Never stall an in-flight UART response with a flash commit.
  if (waiting_ || !history_dirty_ || (retry_save_ && uint32_t(now-last_save_attempt_) < 30000U)) return;
  const uint32_t value = configured_ ? CONFIGURED : protected_network_ ? PROTECTED_ONLY : UNCONFIGURED;
  last_save_attempt_ = now;
  retry_save_ = !(history_pref_.save(&value) && global_preferences->sync());
  history_dirty_ = retry_save_;
  if (retry_save_) ESP_LOGW(TAG, "12G pairing history save failed; retry in 30s");
}
void MijiaBridge::migrate_wifi_() {
#if defined(USE_ESP32) && defined(USE_WIFI)
  static_assert(sizeof(wifi::SavedWifiSettings)==98, "Review upstream Wi-Fi storage before migration");
  if (!global_preferences || !wifi::global_wifi_component) return;
  // Gen2 OTA: ESPHome uses a versioned per-config key when STA is configured.
  // Keep the active record, then try verified release keys in descending order.
  // The version belongs to the source release, not to the running ESPHome build.
  constexpr uint32_t legacy_keys[] = {
      fnv1a_hash_extend(0x8b7e3e4aU, "2026.8.2"),  // Gen2 v2.2.28
      fnv1a_hash_extend(0xcde90101U, "2026.8.2"),  // Gen2 v2.2.27
      fnv1a_hash_extend(0xfcc439c4U, "2026.8.2"),  // Gen2 v2.2.26
      fnv1a_hash_extend(0xc39c65eaU, "2026.8.2"),  // Gen2 v2.2.25
      fnv1a_hash_extend(0x3127c4a2U, "2026.8.2"),  // Gen2 v2.2.24
      fnv1a_hash_extend(0xf6dc2991U, "2026.8.2"),  // Gen2 v2.2.23
      fnv1a_hash_extend(0x508e504cU, "2026.8.2"),  // Gen2 v2.2.22
      fnv1a_hash_extend(0x400dd45dU, "2026.8.2"),  // Gen2 v2.2.21
      fnv1a_hash_extend(0x8fa36336U, "2026.8.2"),  // Gen2 v2.2.20
      fnv1a_hash_extend(0x6c932427U, "2026.8.2"),  // Gen2 v2.2.19
      fnv1a_hash_extend(0xf2ba4a74U, "2026.8.2"),  // Gen2 v2.2.18
      fnv1a_hash_extend(0x137aaee5U, "2026.8.2"),  // Gen2 v2.2.17
      fnv1a_hash_extend(0xd6de912aU, "2026.8.2"),  // Gen2 v2.2.16
      fnv1a_hash_extend(0x521637faU, "2026.8.2"),  // Gen2 v2.2.14 / T15
      fnv1a_hash_extend(0xfcef097cU, "2026.8.2"),  // Gen2 v2.2.12
      fnv1a_hash_extend(0x8dc009b2U, "2026.8.2"),  // Gen2 v2.2.11
      fnv1a_hash_extend(0x92f450b3U, "2026.8.2"),  // Gen2 v2.2.10
      fnv1a_hash_extend(0x1cf5baacU, "2026.8.2"),  // Gen2 v2.2.9
      fnv1a_hash_extend(0x8529ed9bU, "2026.8.2"),  // Gen2 v2.2.7 and v2.2.8
      fnv1a_hash_extend(0x2b98390bU, "2026.8.2"),  // Gen2 v2.2.6
      fnv1a_hash_extend(0x5bdf38c7U, "2026.8.2"),  // Gen2 v2.2.5
      fnv1a_hash_extend(0x60d0811cU, "2026.8.2"),  // Gen2 v2.2.4
      fnv1a_hash_extend(0x6eabdcf2U, "2026.8.2"),  // Gen2 v2.2.3
      fnv1a_hash_extend(0x1682b3afU, "2026.8.2"),  // Gen2 v2.2.2 (incl. UART1/2, PAIR1/2)
      fnv1a_hash_extend(0x1cfea3edU, "2026.8.2"),  // v2.1.0
  };
  static_assert(legacy_keys[0] == 913592102U && legacy_keys[1] == 2193293845U && legacy_keys[2] == 578480992U && legacy_keys[3] == 1236723782U && legacy_keys[4] == 4106769646U && legacy_keys[5] == 2258763621U && legacy_keys[6] == 2371623736U && legacy_keys[7] == 3066992057U && legacy_keys[8] == 2035771818U && legacy_keys[9] == 1230285539U && legacy_keys[10] == 162263632U && legacy_keys[11] == 2660752497U && legacy_keys[12] == 4136319878U && legacy_keys[13] == 1791338582U && legacy_keys[14] == 2591293992U && legacy_keys[15] == 96683774U && legacy_keys[16] == 3780508695U && legacy_keys[19] == 3177428479U &&
                legacy_keys[20] == 2400743811U && legacy_keys[22] == 3536732734U && legacy_keys[23] == 2079540699U);
  const uint32_t current_key = wifi::global_wifi_component->has_sta() ? App.get_config_version_hash() : 88491487UL;
  auto current = global_preferences->make_preference<wifi::SavedWifiSettings>(current_key, true);
  for (const uint32_t legacy_key : legacy_keys) {
    if (legacy_key == current_key) continue;
    auto legacy = global_preferences->make_preference<wifi::SavedWifiSettings>(legacy_key, true);
    const auto result = migrate_saved_wifi<wifi::SavedWifiSettings>(current, legacy, *global_preferences);
    if (result == WifiMigration::SOURCE_MISSING) continue;
    if (result == WifiMigration::COPIED)
      ESP_LOGI(TAG, "Wi-Fi migrated from prior release; original retained");
    else if (result == WifiMigration::SAVE_FAILED || result == WifiMigration::SYNC_FAILED)
      ESP_LOGW(TAG, "Saved Wi-Fi migration failed; original retained");
    return;
  }
#endif
}
void MijiaBridge::publish_connection_(bool connected) {
  if (connected_ == connected) return;
  connected_ = connected;
  if (connected_sensor_) connected_sensor_->publish_state(connected);
}
void MijiaBridge::publish_status_(const char *status) {
  if (status_sensor_ && status_sensor_->state != status) status_sensor_->publish_state(status);
}
void MijiaBridge::handle_reply_(const Reply &reply, uint32_t now) {
  ++valid_frames_;
  ESP_LOGI(TAG, "12G valid frame: size=%u first_read_after=%ums power_or_function=0x%02X",
           unsigned(reply.size), unsigned(reply.first_at - sent_at_), reply.data[1]);
  if (reply.network()) {
    if (reply.data[3] < 1 || reply.data[3] > 7) return;
    poll_status_ = reply.data[3];
    // A negative transition is committed only after three independent, clean polls.
    if (poll_status_ >= 3) {
      network_state_ = poll_status_;
      if (network_state_ >= 4) remember_network_(configured_ || network_state_ == 4, true);
      static const char *const labels[]{"配網中", "已聯網", "網路異常", "斷網重連", "升級中"};
      publish_status_(labels[network_state_-3]);
    }
  } else if (reply.settings()) {
    Control control;
    if (!decode_control(reply, false, control)) {
      ++rejected_controls_;
      ESP_LOGW(TAG, "Rejected unsupported AC settings"); return;
    }
    if (!control.empty()) {
      // A real control is evidence of provisioning even when IR is busy.
      // A presence ACK (all FF), a vane-only change or invalid data is not.
      remember_network_(true, true);
      network_state_ = 4;
      publish_status_("已配網（收到米家控制）");
    }
    if (!control.empty() && climate_) {
      ESP_LOGW(TAG, "12G RX mode=%d p=%d", control.mode, control.power);
      ESP_LOGI(TAG, "12G decoded request: power=%d mode=%d target=%.1f fan=%d",
               control.power, control.mode, control.target, control.fan);
      if (!climate_->request_external_control(control.power, control.mode, control.target, control.fan)) {
        ++rejected_controls_;
        ESP_LOGD(TAG, "Control ignored: finish IR pairing/learning or restore IR communication first");
      } else {
        ++accepted_controls_;
      }
    }
    if (control.ignored_direction) {
      ESP_LOGD(TAG, "Vane angle inactive: no verified appliance angle mapping");
    }
    if (!network_state_ && !configured_) publish_status_("模組在線（未回報配網狀態）");
  } else if (reply.extended()) {
    // No supported mapping for these v0.8 extension fields in this IR controller.
    // Do not repurpose service IDs or change unsupported appliance features.
    bool changed = false;
    for (size_t i = 3; i < 7; ++i) {
      if (reply.data[i] == UNCHANGED) continue;
      if (reply.data[i] > 1) return;
      changed = true;
    }
    if (changed) remember_network_(configured_, true);
    ESP_LOGD(TAG, "Extension settings inactive: no verified appliance mapping");
    if (!network_state_ && !configured_) publish_status_("模組在線（未回報配網狀態）");
  } else return;
  seen_reply_ = true; last_reply_ = now; publish_connection_(true);
}
void MijiaBridge::close_window_(bool allow_followup) {
  if (!allow_followup || rx_bytes_ - rx_start_ != followup_prefix_) followup_prefix_ = 0;
  waiting_ = false;
  response_seen_ = false;
  parser_.reset();
  if (climate_) climate_->end_external_uart_window();
}
void MijiaBridge::accept_reply_(const Reply &reply, uint32_t now) {
  if (!waiting_) {
    // After releasing IR, accept exactly one aligned control. Never slide
    // through noise, reinterpret a bad 7-byte frame as 6, or count a status.
    const bool exact = followup_prefix_ && reply.settings() && !available() &&
        rx_bytes_ - rx_start_ == followup_prefix_ + reply.size;
    followup_prefix_ = 0;
    parser_.reset();
    if (exact) handle_reply_(reply, now);
    return;
  }
  // A framed but undefined status must never reuse the last timeout.
  if (reply.network() && (reply.data[3] < 1 || reply.data[3] > 7)) {
    timeout_polls_ = waiting_polls_ = 0;
    return;
  }
  bool presence = reply.settings();
  for (size_t i = 1; presence && i + 1 < reply.size; ++i) presence = reply.data[i] == UNCHANGED;
  followup_prefix_ = (reply.network() || presence) && rx_bytes_ - rx_start_ == reply.size ? reply.size : 0;
  response_seen_ = true;
  handle_reply_(reply, now);
}
void MijiaBridge::check_pairing_reply_(uint32_t now) {
  // Exactly one valid five-byte status reply. No bytes, malformed frames,
  // mixed bursts, ordinary controls and the UART deadline are never evidence.
  if (!response_seen_ || rx_bytes_ - rx_start_ != 5 || parser_.buffered() ||
      uint32_t(now - sent_at_) > RESPONSE_WINDOW_MS || poll_status_ < 1 || poll_status_ > 2) {
    timeout_polls_ = waiting_polls_ = 0;
    return;
  }
  pending_status_ = poll_status_;
}
void MijiaBridge::finish_status_poll_(uint32_t now) {
  if (!pending_status_ || uint32_t(now - sent_at_) <= RESPONSE_WINDOW_MS) return;
  const uint8_t status = pending_status_;
  pending_status_ = 0;
  if (available() || uint32_t(now - sent_at_) >= 500U) {
    timeout_polls_ = waiting_polls_ = 0;
    return;
  }
  if (uint32_t(now - last_status_poll_) > poll_interval_ + 500)
    timeout_polls_ = waiting_polls_ = 0;
  last_status_poll_ = now;
  if (status == 2) {
    timeout_polls_ = 0;
    if (waiting_polls_ < 3) ++waiting_polls_;
  } else {
    waiting_polls_ = 0;
    if (timeout_polls_ < 3) ++timeout_polls_;
  }
  if (!configured_ || waiting_polls_ == 3 || timeout_polls_ == 3) {
    // A timeout can clear the LED indication, but only confirmed waiting
    // for provisioning can lift the automatic pairing lock, even across resets.
    remember_network_(false, protected_network_ && waiting_polls_ != 3);
    network_state_ = status;
    publish_status_(status == 2 ? "待配網" : "配網逾時");
  }
}
void MijiaBridge::receive_(uint32_t now) {
  uint8_t byte;
  uint8_t raw[64]{};
  size_t raw_size = 0, received = 0;
  const bool initial_window = waiting_;
  const uint32_t initial_elapsed = uint32_t(now - sent_at_);
  if (!waiting_ && followup_prefix_ && initial_elapsed > RESPONSE_WINDOW_MS) {
    followup_prefix_ = 0;
    parser_.reset();
  }
  size_t budget = 128;
  while (available() && budget-- && read_byte(&byte)) {
    ++rx_bytes_; ++received;
    if (raw_size < sizeof(raw)) raw[raw_size++] = byte;
    if (!waiting_) {
      pending_status_ = timeout_polls_ = waiting_polls_ = 0;
      if (!followup_prefix_) { ++outside_bytes_; continue; }
    }
    const uint32_t elapsed = uint32_t(now - sent_at_);
    if (elapsed > RESPONSE_WINDOW_MS) {
      ++late_bytes_;
      timeout_polls_ = waiting_polls_ = 0;
      close_window_(); continue;
    }
    last_rx_read_ = now;
    Reply reply;
    if (parser_.feed(byte, reply, now)) {
      accept_reply_(reply, now);
    } else if (!waiting_ && (parser_.buffered() >= 7 ||
               rx_bytes_ - rx_start_ != followup_prefix_ + parser_.buffered())) {
      followup_prefix_ = 0;
      parser_.reset();
    }
  }
  if ((waiting_ || followup_prefix_) && uint32_t(now - last_rx_read_) >= FRAME_QUIET_MS) {
    Reply legacy;
    if (parser_.finish_legacy(legacy)) accept_reply_(legacy, now);
    // Accept complete back-to-back replies in this burst (e.g. ACK + control).
    // No IR retry, and no accepting stale data from a previous poll.
    if (response_seen_ && parser_.buffered() == 0) {
      check_pairing_reply_(now);
      close_window_(true);
    }
  }
  if (received) {
    char hex[193]{};
    for (size_t i=0; i<raw_size; ++i) std::snprintf(hex+i*3, sizeof(hex)-i*3, "%02X ", raw[i]);
    ESP_LOGI(TAG, "12G UART RX: read_after=%ums window=%u bytes=%u raw=%s%s",
             unsigned(initial_elapsed), unsigned(initial_window), unsigned(received), hex,
             received>raw_size ? "..." : "");
  }
}
void MijiaBridge::poll_(uint32_t now) {
  uint8_t stale; size_t budget = 256;
  while (available() && budget-- && read_byte(&stale)) { timeout_polls_ = waiting_polls_ = 0; }
  if (available()) { next_poll_ = now + 20; return; }
  if (!climate_ || !climate_->begin_external_uart_window()) { next_poll_ = now + 20; return; }
  bc7215a::Settings settings;
  Snapshot snapshot;
  snapshot.known = climate_->read_external_state(settings);
  if (!snapshot.known && settings.temperature >= 16 && settings.temperature <= 30) {
    snapshot.temperature = settings.temperature;
    snapshot.setpoint_only = true;
    snapshot.partial_mode = settings.mode;
  }
  if (snapshot.known) {
    snapshot.power = settings.power; snapshot.temperature = settings.temperature;
    snapshot.mode = settings.mode; snapshot.fan = settings.fan;
  }
  snapshot.ambient = climate_->current_temperature;
  auto frame = status_frame(snapshot);
  parser_.reset();
  write_array(frame.data(), frame.size());
  if (flush() != uart::UARTFlushResult::UART_FLUSH_RESULT_SUCCESS) {
    timeout_polls_ = waiting_polls_ = 0;
    close_window_(); next_poll_ = millis() + poll_interval_;
    ESP_LOGW(TAG, "UART transmit did not complete; response window not opened");
    return;
  }
  rx_start_ = rx_bytes_;
  poll_status_ = 0;
  if (timeout_polls_ == 3) timeout_polls_ = 2; // Gate only on this poll's fresh reply.
  sent_at_ = millis(); waiting_ = true; followup_prefix_ = 0;
  last_rx_read_ = sent_at_; response_seen_ = false;
  if (!tx_polls_ || !std::equal(frame.begin()+1, frame.begin()+5, last_tx_.begin()+1)) {
    ESP_LOGW(TAG, "12G TX mode=%d wire=%u p=%u t=%u", decode_mode(frame[3]), unsigned(frame[3]),
             unsigned(frame[1]), unsigned(frame[2]));
  }
  last_tx_ = frame;
  ++tx_polls_;
  next_poll_ = sent_at_ + poll_interval_;
}
void MijiaBridge::loop() {
  const uint32_t now = millis();
  receive_(now);
  if (waiting_ && uint32_t(now - sent_at_) > RESPONSE_WINDOW_MS) {
    ++timeouts_;
    timeout_polls_ = waiting_polls_ = 0;
    close_window_();
  }
  finish_status_poll_(now);
  flush_history_(now);
  // Silence is normal when connected and no settings changed. Presence is a
  // last-seen diagnostic, not the appliance's availability or network status.
  if (seen_reply_ && connected_ && uint32_t(now - last_reply_) > 30000)
    publish_connection_(false);
  if (pairing_cooldown_ && uint32_t(now - last_pair_attempt_) >= PAIR_RETRY_MS)
    pairing_cooldown_ = false;
  // Wait for the complete reply window before acting on a status. Late
  // traffic cancels the decision. Do not act on a stale status after a stall.
  const bool automatic = !pairing_requested_ && !pairing_cooldown_ && !protected_network_ &&
      !waiting_ && !available() && network_state_ == 1 && timeout_polls_ == 3 &&
      uint32_t(now - sent_at_) > RESPONSE_WINDOW_MS && uint32_t(now - last_status_poll_) < 500;
  if (pairing_requested_ || automatic) {
    pending_status_ = timeout_polls_ = waiting_polls_ = 0;
    pairing_cooldown_ = true;
    last_pair_attempt_ = now;
    pairing_requested_ = false; close_window_();
    const auto command = pairing_frame();
    write_array(command.data(), command.size());
    if (flush() != uart::UARTFlushResult::UART_FLUSH_RESULT_SUCCESS) {
      publish_status_("配網指令傳送失敗"); next_poll_ = millis() + poll_interval_;
      return;
    }
    if (automatic) ++auto_pair_count_;
    network_state_ = 0;
    publish_status_(automatic ? "配網逾時，已自動重新送出配網請求" : "已送出配網請求");
    next_poll_ = millis() + 100;
    return;
  }
  if (!waiting_ && int32_t(now - next_poll_) >= 0) poll_(now);
  log_diagnostics_(now);
}
void MijiaBridge::log_diagnostics_(uint32_t now) {
  if (uint32_t(now-diagnostics_since_) < 5000) return;
  diagnostics_since_ = now;
  char value[230];
  std::snprintf(value, sizeof(value), "TX=%lu RX=%lu frames=%lu accept=%lu reject=%lu outside=%lu late=%lu timeout=%lu auto_pair=%lu paired=%u save_pending=%u panel=%s writes=%lu io_err=%lu",
                (unsigned long)tx_polls_, (unsigned long)rx_bytes_, (unsigned long)valid_frames_,
                (unsigned long)accepted_controls_, (unsigned long)rejected_controls_,
                (unsigned long)outside_bytes_, (unsigned long)late_bytes_, (unsigned long)timeouts_,
                (unsigned long)auto_pair_count_, unsigned(configured_), unsigned(history_dirty_),
                panel_mode_, (unsigned long)panel_writes_, (unsigned long)panel_errors_);
  if (diagnostic_sensor_ && diagnostic_sensor_->state != value) diagnostic_sensor_->publish_state(value);
  ESP_LOGI(TAG, "12G DIAG %s", value);
  if (tx_polls_) {
    char hex[31]{};
    for (size_t i=0; i<last_tx_.size(); ++i) std::snprintf(hex+i*3, sizeof(hex)-i*3, "%02X ", last_tx_[i]);
    ESP_LOGI(TAG, "12G last UART TX: %s", hex);
  }
}
void MijiaBridge::dump_config() {
  ESP_LOGCONFIG(TAG, "Mijia AC v0.8: address=1, poll=%ums, 115200 8N1", unsigned(poll_interval_));
  ESP_LOGCONFIG(TAG, "State: last IR setting; not physical AC execution confirmation");
}
} // namespace esphome::mijia_bc7215
