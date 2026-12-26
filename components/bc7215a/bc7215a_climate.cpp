#include "bc7215a_climate.h"
#include "pairing_fingerprint.h"
#include "esphome/core/log.h"
#include <cmath>
#include <cstring>
#include <algorithm>
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
#include "esphome/components/uart/uart_component_esp_idf.h"
#include "driver/uart.h"
#include "hal/uart_ll.h"
#include "esp_heap_caps.h"
#endif

namespace esphome::bc7215a {
static const char *const TAG = "bc7215a";
int UARTStream::read() {
  uint8_t c;
  if (!bus_->available() || !bus_->read_byte(&c)) return -1;
  rx_count++;
  if (rx_size_ < sizeof(rx_trace_)) rx_trace_[rx_size_++] = c;
  else rx_dropped_++;
  return c;
}
size_t UARTStream::write(uint8_t c) {
  if (io_error) return 0;
  const uint32_t now = micros();
  write_delta_us = tx_count ? now - last_write_us_ : 0;
  last_write_us_ = now;
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
  if (buffering_) {
    if (packet_size_ == sizeof(packet_)) { io_error = true; return 0; }
    packet_[packet_size_++] = c;
  } else
#endif
  bus_->write_byte(c);
  tx_count++;
  if (tx_size_ < sizeof(tx_trace_)) tx_trace_[tx_size_++] = c;
  else tx_dropped_++;
  return 1;
}
void UARTStream::flush() {
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
  if (buffering_) return;
#endif
  if (io_error) return;
  io_error = bus_->flush() != uart::UARTFlushResult::UART_FLUSH_RESULT_SUCCESS;
}
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
bool UARTStream::configure_cts(int pin) {
  auto *idf = static_cast<uart::IDFUARTComponent *>(bus_);
  uart_num_ = idf->get_hw_serial_number();
  const auto port = static_cast<uart_port_t>(uart_num_);
  if (uart_set_pin(port, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE, pin) != ESP_OK ||
      uart_set_hw_flow_ctrl(port, UART_HW_FLOWCTRL_CTS, 0) != ESP_OK) {
    uart_num_ = -1;
    return false;
  }
  ESP_LOGI(TAG, "UART hardware CTS enabled: UART%d BUSY=GPIO%d", uart_num_, pin);
  return true;
}
bool UARTStream::beginPacket() {
  if (uart_num_ < 0) return false;
  packet_size_ = 0;
  buffering_ = true;
  return true;
}
void UARTStream::endPacket() {
  if (!buffering_) return;
  buffering_ = false;
  if (io_error || !packet_size_) { packet_size_ = 0; return; }
  const auto port = static_cast<uart_port_t>(uart_num_);
  const uint32_t started = millis();
  size_t sent = 0;
  // ESPHome installs this UART with no TX ring buffer. Use the nonblocking
  // FIFO API: a disconnected/stuck-high CTS can never block uart_write_bytes.
  while (sent < packet_size_ && millis() - started < 2000) {
    int n = uart_tx_chars(port, reinterpret_cast<const char *>(packet_ + sent), packet_size_ - sent);
    if (n < 0) { io_error = true; break; }
    sent += n;
    if (sent < packet_size_) delay(1);
  }
  const uint32_t remaining = 2000u - std::min<uint32_t>(2000u, millis() - started);
  if (sent != packet_size_ || uart_wait_tx_done(port, pdMS_TO_TICKS(remaining)) != ESP_OK) io_error = true;
  if (io_error) {
    // Only this component writes this UART; no queued TX ISR/ring buffer.
    // Discard unsent bytes before the receiver recovery toggles MOD.
    uart_ll_txfifo_rst(UART_LL_GET_HW(uart_num_));
    ESP_LOGW(TAG, "UART packet timeout: queued=%u/%u elapsed=%lu ms; FIFO discarded",
             unsigned(sent), unsigned(packet_size_), (unsigned long)(millis()-started));
  } else {
    ESP_LOGD(TAG, "UART packet completed: bytes=%u elapsed=%lu ms (hardware CTS)",
             unsigned(packet_size_), (unsigned long)(millis()-started));
  }
  packet_size_ = 0;
}
#endif
void UARTStream::drain_raw() {
  // Fault mode remains observable without feeding unpaired frames to the AC library.
  for (unsigned i = 0; i < 256 && available(); i++) if (read() < 0) break;
}
void UARTStream::log_trace(bool force) {
  // Batch debug output without delaying reads or parsing. Per-byte API log
  // messages compete with IR, Wi-Fi and Matter work on this single-core C3.
  const uint32_t now = millis();
  if (!force && now - last_trace_ms_ < 100 && rx_size_ < sizeof(rx_trace_) && tx_size_ < sizeof(tx_trace_)) return;
  last_trace_ms_ = now;
  auto dump = [](const char *direction, const uint8_t *data, size_t size, uint32_t dropped) {
    for (size_t offset = 0; offset < size; offset += 32) {
      char hex[32 * 3 + 1]{};
      const size_t count = std::min(size - offset, size_t(32));
      for (size_t i = 0; i < count; i++)
        snprintf(hex + i * 3, 4, "%02X ", unsigned(data[offset + i]));
      ESP_LOGD(TAG, "UART %s: %s", direction, hex);
    }
    if (dropped) ESP_LOGW(TAG, "UART %s trace omitted %lu bytes; parser data unaffected",
                         direction, (unsigned long) dropped);
  };
  // Defer logging until outside command writes; never add logging between F7 and 00.
  dump("TX", tx_trace_, tx_size_, tx_dropped_);
  dump("RX", rx_trace_, rx_size_, rx_dropped_);
  rx_size_ = tx_size_ = 0;
  rx_dropped_ = tx_dropped_ = 0;
}
static constexpr uint32_t MAGIC = 0xBC720103;
static constexpr climate::ClimateMode MODES[] = {
    climate::CLIMATE_MODE_AUTO, climate::CLIMATE_MODE_COOL,
    climate::CLIMATE_MODE_HEAT, climate::CLIMATE_MODE_DRY, climate::CLIMATE_MODE_FAN_ONLY};
static constexpr climate::ClimateFanMode FANS[] = {
    climate::CLIMATE_FAN_AUTO, climate::CLIMATE_FAN_LOW,
    climate::CLIMATE_FAN_MEDIUM, climate::CLIMATE_FAN_HIGH};

climate::ClimateTraits BC7215AClimate::traits() {
  climate::ClimateTraits t;
  if (temperature_sensor_) t.add_feature_flags(climate::CLIMATE_SUPPORTS_CURRENT_TEMPERATURE);
  if (humidity_sensor_) t.add_feature_flags(climate::CLIMATE_SUPPORTS_CURRENT_HUMIDITY);
  t.set_supported_modes({climate::CLIMATE_MODE_OFF, climate::CLIMATE_MODE_AUTO,
      climate::CLIMATE_MODE_COOL, climate::CLIMATE_MODE_HEAT,
      climate::CLIMATE_MODE_DRY, climate::CLIMATE_MODE_FAN_ONLY});
  t.set_supported_fan_modes({climate::CLIMATE_FAN_AUTO, climate::CLIMATE_FAN_LOW,
      climate::CLIMATE_FAN_MEDIUM, climate::CLIMATE_FAN_HIGH});
  t.set_visual_min_temperature(16);
  t.set_visual_max_temperature(30);
  t.set_visual_temperature_step(1);
  return t;
}

void BC7215AClimate::status_message_(const char *message) {
  ESP_LOGI(TAG, "%s", message);
  if (status_) status_->publish_state(message);
}
void BC7215AClimate::fault_(const char *message) {
  partial_mode_valid_ = false;
  phase_ = FAULT;
  pending_ = false;
  known_ = false;
  paired_ok_ = false;
  if (paired_) paired_->publish_state(false);
  if (known_sensor_) known_sensor_->publish_state(false);
  // F7 may have succeeded even when its ACK was lost. Wake the module for raw RX.
  if (driver_) driver_->setRx();
  this->status_set_error(LOG_STR("BC7215A communication fault"));
  status_message_(message);
  log_diagnostics_();
}
void BC7215AClimate::recover_failed_tx_(const char *message) {
  // Never replay an uncertain IR command: a power toggle may already have
  // reached the appliance even if the completion byte was lost.
  ESP_LOGW(TAG, "%s; preserving pairing and recovering RX without IR retry", message);
  log_diagnostics_();
  pending_ = false;
  known_ = false;
  if (known_sensor_) known_sensor_->publish_state(false);
  driver_->io_error = stream_->io_error = false;
  phase_ = LISTEN;
  rx_watch_ = false;
  arm_rx_watch_();
  start_rx_recovery_();
}
void BC7215AClimate::log_diagnostics_() {
  if (!stream_) return;
  ESP_LOGW(TAG, "DIAG phase=%u MOD=%d BUSY=%d TX=%lu RX=%lu busy_error=%d uart_error=%d",
           unsigned(phase_), digitalRead(mod_->get_pin()), digitalRead(busy_->get_pin()),
           (unsigned long) stream_->tx_count, (unsigned long) stream_->rx_count,
           driver_->io_error, stream_->io_error);
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
  ESP_LOGD(TAG, "Memory: free=%u min_free=%u largest_block=%u bytes",
           unsigned(heap_caps_get_free_size(MALLOC_CAP_8BIT)),
           unsigned(heap_caps_get_minimum_free_size(MALLOC_CAP_8BIT)),
           unsigned(heap_caps_get_largest_free_block(MALLOC_CAP_8BIT)));
#endif
  stream_->log_trace(true);
}
void BC7215AClimate::begin_probe_() {
  partial_mode_valid_ = false;
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
  if (!stream_->configure_cts(busy_->get_pin())) {
    fault_("UART CTS 設定失敗；請檢查通訊後重試");
    return;
  }
#endif
  rx_recovery_stage_ = 0;
  rx_watch_ = false;
  pending_ = false;
  paired_ok_ = known_ = false;
  if (paired_) paired_->publish_state(false);
  if (known_sensor_) known_sensor_->publish_state(false);
  driver_->io_error = stream_->io_error = false;
  driver_->setRx();
  phase_ = PROBE_WAKE;
  since_ = millis();
  this->status_clear_error();
  status_message_("檢查 BC7215A 通訊：先喚醒模組");
}
bool BC7215AClimate::remote_selected() const {
    return paired_ok_ || ((phase_ == FAULT || phase_ == PROBE || phase_ == PROBE_WAKE ||
                           phase_ == PROBE_TX_WAIT || phase_ == LEARN) && (saved_.magic == MAGIC || code_source_ != 0));
  }
bool BC7215AClimate::is_pairing() const {
  return phase_ == PAIR || phase_ == EXTRA || phase_ == LEARN;
}
void BC7215AClimate::retry_communication() {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  // Retry cannot interrupt an in-flight AC command or an active pairing session.
  if (!driver_ || phase_ != FAULT) return;
  startup_probe_ = startup_retry_ = false;
  begin_probe_();
}
void BC7215AClimate::arm_rx_watch_() {
  rx_monitor_ = true;
  rx_monitor_since_ = millis();
  // Only one incident at a time. Further noise must not postpone the timer.
  if (rx_watch_) return;
  rx_watch_ = true;
  rx_recovery_attempts_ = 0;
  rx_watch_since_ = millis();
  rx_activity_since_ = millis();
  rx_activity_count_ = stream_->rx_count;
}
void BC7215AClimate::recover_reception() {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (!ac_ || !driver_ || !stream_ || phase_ != LISTEN || !paired_ok_ || rx_recovery_stage_) return;
  // A queued command cannot start until a stranded RX packet is cleared.
  // Leave an ordinary queued command and active RX traffic alone.
  if (pending_ && (!driver_->receiveIncomplete() || stream_->available() ||
      stream_->rx_count != rx_activity_count_ || millis() - rx_activity_since_ < 1500)) return;
  rx_watch_ = false; // Explicit button press may request immediate recovery.
  arm_rx_watch_();
  start_rx_recovery_();
}
void BC7215AClimate::start_rx_recovery_() {
  partial_mode_valid_ = false;
  ac_->stopCapture();
  unsigned drained = 0;
  while (drained < 4096 && stream_->available() > 0) {
    if (stream_->read() < 0) break;
    drained++;
  }
  driver_->resetReceiveState();
  if (!code_source_ && !apply_pairing_(candidate_)) {
    rx_watch_ = false;
    fault_("接收重整時恢復配對失敗；請重新檢查通訊");
    return;
  }
  base_needs_restore_ = true;
  driver_->abortCommand();
  rx_recovery_stage_ = 1;
  rx_recovery_since_ = millis();
  if (rx_recovery_attempts_ < 255) rx_recovery_attempts_++;
  ESP_LOGD(TAG, "RX recovery start: attempt=%u, abort=7A, drained=%u; no IR sent",
           rx_recovery_attempts_, drained);
  if (rx_recovery_attempts_ == 1)
    status_message_("接收異常，背景恢復中；保留最後有效狀態");
}
bool BC7215AClimate::service_rx_recovery_() {
  if (!rx_recovery_stage_) return false;
  if (rx_recovery_stage_ == 1) {
    // The datasheet requires >=36ms after the abort before another command.
    stream_->drain_raw();
    if (millis() - rx_recovery_since_ < 40) return true;
    driver_->resetReceiveState();
    driver_->setShutDown(); // F7 00 stops the module; it does not turn the AC off.
    rx_recovery_stage_ = 2;
    rx_recovery_since_ = millis();
    return true;
  }
  const bool ack = driver_->cmdCompleted();
  if (!ack && millis() - rx_recovery_since_ < 500) return true;
  if (ack) ESP_LOGD(TAG, "RX recovery UART ACK=7A; waking receiver (IR recovery unverified)");
  else ESP_LOGW(TAG, "RX recovery UART ACK timeout; waking receiver, checking retry budget");
  driver_->resetReceiveState();
  ac_->startCapture(); // MOD high wakes the module, then restores composite mode.
  rx_recovery_stage_ = 0;
  rx_watch_since_ = millis();
  const uint8_t result = ack ? 1 : 2;
  // A UART ACK only confirms the module. Leave the last AC state alone.
  // End this incident on ACK or after two retries, even if the room stays quiet.
  rx_watch_ = !ack && rx_recovery_attempts_ < 3;
  if (ack) status_message_("紅外接收已重新啟動；空調狀態沿用上次記錄");
  else if (!rx_watch_) status_message_("模組三次未確認回覆；已停止重試，請檢查通訊");
  else if (rx_recovery_attempts_ == 1) status_message_("模組未確認回覆；背景重試中");
  rx_recovery_result_ = result;
  return true;
}
void BC7215AClimate::service_rx_watch_() {
  // Traffic is evidence the module is still producing data, not proof of a
  // valid AC command. Wait for quiet before interrupting reception. This also
  // lets a sequence of real remote presses finish before any recovery.
  if (stream_->rx_count != rx_activity_count_) {
    rx_activity_count_ = stream_->rx_count;
    rx_activity_since_ = millis();
  }
  // A half UART packet with no further bytes can strand the driver's busy
  // flag even after the previous AC command decoded successfully.
  if (phase_ == LISTEN && paired_ok_ && !rx_recovery_stage_ &&
      !rx_watch_ && driver_->receiveIncomplete() &&
      stream_->available() == 0 && millis() - rx_activity_since_ >= 1500) {
    ESP_LOGW(TAG, "RX stalled: incomplete UART packet with no progress; recovery armed");
    const uint32_t last_byte = rx_activity_since_;
    arm_rx_watch_();
    rx_activity_since_ = last_byte; // Manual recovery need not wait for a second quiet interval.
  }
  if (rx_monitor_ && phase_ == LISTEN && !rx_recovery_stage_ &&
      millis() - rx_monitor_log_ >= 5000) {
    rx_monitor_log_ = millis();
    ESP_LOGI(TAG, "RX health: bytes=%lu quiet_ms=%lu partial=%d samples=%u watch=%d attempts=%u pending=%d",
             (unsigned long) stream_->rx_count, (unsigned long) (millis() - rx_activity_since_),
             driver_->receiveIncomplete(), unsigned(ac_->sampleCount), rx_watch_,
             rx_recovery_attempts_, pending_);
    log_diagnostics_();
    if (!rx_watch_ && millis() - rx_monitor_since_ >= 60000) rx_monitor_ = false;
  }
  if (!rx_watch_ || rx_recovery_stage_) return;
  if (!paired_ok_) { rx_watch_ = false; return; }
  if (phase_ != LISTEN) return; // Pause through TX and pairing, retain protection.
  if (pending_ && !driver_->receiveIncomplete()) return; // Only unblock a stalled RX packet in LISTEN.
  if (stream_->available() > 0 || millis() - rx_activity_since_ < 1500) return;
  const uint32_t wait_ms = rx_recovery_attempts_ == 0 ? 1500 : 5000;
  if (millis() - rx_watch_since_ >= wait_ms)
    start_rx_recovery_(); // Runs even when no new UART bytes arrive.
}

void BC7215AClimate::setup_environment_sensors_() {
  // Measurements only: never alter the setpoint, pairing, or IR command queue.
  current_temperature = NAN;
  current_humidity = NAN;
  if (temperature_sensor_) {
    auto update = [this](float value) {
      current_temperature = std::isfinite(value) ? value : NAN;
      this->publish_state();
    };
    temperature_sensor_->add_on_state_callback(update);
    update(temperature_sensor_->state);
  }
  if (humidity_sensor_) {
    auto update = [this](float value) {
      current_humidity = std::isfinite(value) && value >= 0.0f && value <= 100.0f ? value : NAN;
      this->publish_state();
    };
    humidity_sensor_->add_on_state_callback(update);
    update(humidity_sensor_->state);
  }
}

void BC7215AClimate::setup() {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  mod_->setup(); busy_->setup();
  stream_ = new UARTStream(parent_);
  driver_ = new BC7215(*stream_, mod_->get_pin(), busy_->get_pin());
  ac_ = new BC7215AC(*driver_);
  ac_->setCelsius();
  if (version_) version_->publish_state(ac_->getLibVer());
  if (match_info_) match_info_->publish_state("尚未配對");
  if (pairing_id_) pairing_id_->publish_state("尚未配對");
  pref_ = global_preferences->make_preference<PairingData>(MAGIC);
  pref_.load(&saved_);
  setup_learned_();
  // Never transmit on startup. Keep the last displayed setpoint only.
  auto old = this->restore_state_();
  if (old.has_value()) {
    old->apply(this);
    if (std::isfinite(target_temperature) && target_temperature >= 16 && target_temperature <= 30)
      current_.temperature = lroundf(target_temperature);
    for (int i=0; i<5; i++) if (mode == MODES[i]) current_.mode = i;
    for (int i=0; i<4; i++) if (fan_mode.has_value() && *fan_mode == FANS[i]) current_.fan = i;
    current_.power = mode != climate::CLIMATE_MODE_OFF;
  }
  desired_ = current_;
  setup_environment_sensors_();
  publish_settings_();
  if (paired_) paired_->publish_state(false);
  // No AC IR is sent. F7 00 only shuts down the module itself during the probe.
  begin_probe_();
}

bool BC7215AClimate::valid_(const Capture &s) {
  if (s.count == 0 || s.count > 4) return false;
  for (unsigned i=0; i<s.count; i++)
    if (s.status[i] == 0xff || s.data[i].bitLen == 0 ||
        s.data[i].bitLen > sizeof(s.data[i].data)*8) return false;
  return true;
}
void BC7215AClimate::capture_(Capture &dst) {
  dst = Capture{};
  dst.count = ac_->sampleCount;
  for (unsigned i=0; i<dst.count && i<4; i++) {
    dst.status[i] = ac_->sampleStatus[i];
    dst.data[i] = ac_->sampleData[i];
    dst.format[i] = ac_->sampleFormat[i];
  }
}
void BC7215AClimate::apply_capture_(const Capture &s) {
  ac_->sampleCount = s.count;
  for (unsigned i=0; i<s.count; i++) {
    ac_->sampleStatus[i] = s.status[i];
    ac_->sampleData[i] = s.data[i];
    ac_->sampleFormat[i] = s.format[i];
  }
}
bool BC7215AClimate::apply_extra_(const Capture &s) {
  if (!valid_(s) || s.count != 1) return false;
  bc7215CombinedMsg_t msg{};
  msg.body.msg.fmt = &s.format[0];
  msg.body.msg.datPkt = reinterpret_cast<const bc7215DataVarPkt_t *>(&s.data[0]);
  return bc7215_ac_save_2nd_base(s.status[0], &msg);
}
bool BC7215AClimate::apply_pairing_(const PairingData &s) {
  if (s.magic != MAGIC || strncmp(s.version, ac_->getLibVer(), sizeof(s.version)) != 0 || !valid_(s.base))
    return false;
  apply_capture_(s.base);
  if (!ac_->init()) return false;
  for (unsigned i=0; i<s.match; i++) if (!ac_->matchNext()) return false;
  if (bc7215_ac_need_extra_sample() && (!s.extra || !apply_extra_(s.second))) return false;
  return true;
}
void BC7215AClimate::listen_() {
  const bool was_listening = phase_ == LISTEN;
  phase_ = LISTEN;
  if (was_listening) ac_->resumeCapture();
  else ac_->startCapture();
}
void BC7215AClimate::start_pairing() {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (rx_recovery_stage_) return;
  rx_watch_ = false;
  if (!ac_ || phase_ == PROBE || phase_ == PROBE_WAKE || phase_ == PROBE_TX_WAIT || phase_ == FAULT || phase_ == TX_ON ||
      phase_ == TX_SETTINGS || phase_ == TX_OFF || phase_ == LEARN ||
      phase_ == TX_LEARNED || phase_ == TX_LEARNED_GAP) return;
  pending_ = false;
  paired_ok_ = false;
  known_ = false;
  partial_mode_valid_ = false;
  if (match_info_) match_info_->publish_state("配對中");
  if (pairing_id_) pairing_id_->publish_state("配對中");
  if (paired_) paired_->publish_state(false);
  if (known_sensor_) known_sensor_->publish_state(false);
  ac_->stopCapture();
  candidate_ = PairingData{};
  phase_ = PAIR;
  ac_->startCapture();
  status_message_(factory_profile_count() ? "配對中：已建檔型號請發送一組收錄的設定；原有規則碼庫請設冷房25°C按風速鍵" :
                                           "配對中：遙控器設冷房25°C，對準接收頭按風速鍵");
}
void BC7215AClimate::request_extra_() {
  extra_type_ = bc7215_ac_need_extra_sample();
  if (!extra_type_) { pair_complete_(); return; }
  phase_ = EXTRA;
  ac_->startCapture();
  const char *msg = "需補充取樣：維持冷房25°C，再發送一次完整訊號";
  if (extra_type_ == 1) msg = "補充取樣：先調24°C，再對準接收頭按升溫回25°C";
  if (extra_type_ == 2) msg = "補充取樣：循環模式，最後切回冷房25°C";
  if (extra_type_ == 3) msg = "補充取樣：保持冷房25°C，按風速鍵";
  status_message_(msg);
}
void BC7215AClimate::pair_complete_() {
  partial_mode_valid_ = false;
  candidate_.magic = MAGIC;
  strncpy(candidate_.version, ac_->getLibVer(), sizeof(candidate_.version)-1);
  paired_ok_ = true;
  if (paired_) paired_->publish_state(true);
  bool stored = pref_.save(&candidate_) && global_preferences->sync();
  if (stored) saved_ = candidate_;
  if (code_source_ && !save_code_source_(0)) {
    restore_code_source_();
    status_message_("原有碼庫配對已保存，但切換來源失敗；保留先前碼庫");
    return;
  }
  publish_learned_();
  if (!count_candidates_()) return;
  publish_match_();
  if (!stored && pairing_id_) pairing_id_->publish_state("未保存");
  current_ = Settings{};
  current_.power = true; // User was explicitly instructed to send cool 25C.
  known_ = false;       // Require a subsequent parsed frame or completed command.
  desired_ = current_;
  publish_settings_();
  listen_();
  status_message_(stored ? "配對已保存；請用原廠遙控器調溫確認同步" : "配對成功但保存失敗；重開機需重配");
}
void BC7215AClimate::cancel_pairing() {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (!ac_ || (phase_ != PAIR && phase_ != EXTRA)) return;
  ac_->stopCapture();
  if (code_source_) {
    restore_code_source_();
    status_message_("配對已取消；恢復先前學碼庫，等待同步");
    return;
  }
  if (apply_pairing_(saved_)) {
    candidate_ = saved_;
    if (!count_candidates_()) return;
    publish_match_();
    paired_ok_ = true;
    if (paired_) paired_->publish_state(true);
    listen_();
    status_message_("已恢復上次配對；請用遙控器同步狀態");
  } else {
    // Cancellation without a saved pairing must actually leave pairing mode.
    phase_ = UNPAIRED;
    paired_ok_ = known_ = pending_ = false;
    driver_->setRx();
    if (paired_) paired_->publish_state(false);
    if (known_sensor_) known_sensor_->publish_state(false);
    if (match_info_) match_info_->publish_state("尚未配對");
    if (pairing_id_) pairing_id_->publish_state("尚未配對");
    status_message_("配對已取消；按開始配對可重新開始");
  }
}
// This destructive operation is reserved for a deliberate hold on SW1.
// CancelPair on the web/HA continues to mean "abort the pending attempt".
void BC7215AClimate::panel_cancel_or_forget(bool selected_at_press) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (remote_pairing()) { cancel_pairing(); return; }
  // If a frame completed a pairing *during* the hold, don't discard the new match.
  if (!selected_at_press || !remote_selected()) return;
  if (phase_ != LISTEN || rx_recovery_stage_ || pending_) {
    status_message_("紅外線忙碌或通訊異常，配對未清除。請稍後重試");
    return;
  }
  // Reuse the capture buffer. PairingData is too large for a stack temporary.
  // Preserve all learned samples, Wi-Fi and the Matter fabric store.
  std::fill_n(reinterpret_cast<unsigned char *>(&candidate_), sizeof(candidate_), 0);
  if (!pref_.save(&candidate_) || !global_preferences->sync() ||
      (code_source_ != 0 && !save_code_source_(0))) {
    const bool restored = pref_.save(&saved_) && global_preferences->sync();
    candidate_ = saved_;
    status_message_(restored ? "清除失敗，已還原遙控器配對" : "清除失敗，請檢查儲存空間與配對狀態");
    return;
  }
  saved_ = candidate_;
  candidate_count_ = 0;
  candidate_count_limited_ = false;
  rx_watch_ = explicit_off_ = pending_ = paired_ok_ = known_ = false;
  partial_mode_valid_ = false;
  desired_ = current_;
  ac_->stopCapture();
  phase_ = UNPAIRED;
  driver_->setRx();
  if (paired_) paired_->publish_state(false);
  if (known_sensor_) known_sensor_->publish_state(false);
  if (match_info_) match_info_->publish_state("尚未配對");
  if (pairing_id_) pairing_id_->publish_state("尚未配對");
  publish_learned_();
  status_message_("已清除遙控器配對，已保留學碼與網路設定");
}
void BC7215AClimate::next_match() {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (rx_recovery_stage_) return;
  rx_watch_ = false;
  if (!ac_ || code_source_ || phase_ != LISTEN || !paired_ok_ || !valid_(candidate_.base)) return;
  partial_mode_valid_ = false;
  ac_->stopCapture();
  // candidate_ is unchanged until a new match succeeds; avoid a 4,420-byte
  // copy on the ESPHome main task stack just to restore the failure path.
  apply_capture_(candidate_.base);
  bool ok = ac_->init();
  for (unsigned i=0; ok && i<=candidate_.match; i++) ok = ac_->matchNext();
  if (ok && candidate_.match < 254) {
    candidate_.match++;
    if (match_info_) match_info_->publish_state("配對中");
    if (pairing_id_) pairing_id_->publish_state("配對中");
    candidate_.extra = false;
    paired_ok_ = false;
    pending_ = false;
    if (paired_) paired_->publish_state(false);
    request_extra_();
  } else {
    if (!apply_pairing_(candidate_)) { start_pairing(); return; }
    listen_(); status_message_("沒有下一個匹配，保留原匹配");
  }
}

bool BC7215AClimate::count_candidates_() {
  // The vendor library has global mutable matching state. Enumerate only while
  // capture is stopped, then restore the selected candidate and extra sample.
  candidate_count_ = 0;
  candidate_count_limited_ = false;
  apply_capture_(candidate_.base);
  if (ac_->init()) {
    candidate_count_ = 1;
    const uint32_t started = millis();
    while (ac_->matchNext()) {
      candidate_count_++;
      if (candidate_count_ >= 256 || millis() - started >= 500) {
        candidate_count_limited_ = true;
        break;
      }
    }
  }
  if (!apply_pairing_(candidate_)) {
    fault_("候選計數後恢復配對失敗；請重新檢查通訊");
    return false;
  }
  // A limited scan may stop before an already selected candidate.
  if (candidate_count_limited_)
    candidate_count_ = std::max(candidate_count_, uint16_t(candidate_.match + 1));
  return true;
}
void BC7215AClimate::publish_match_() {
  char value[80];
  if (candidate_count_)
    snprintf(value, sizeof(value), "候選 %02u／%s %02u 個", unsigned(candidate_.match)+1,
             candidate_count_limited_ ? "至少" : "共", unsigned(candidate_count_));
  else
    snprintf(value, sizeof(value), "候選 %02u／總數未知", unsigned(candidate_.match)+1);
  if (match_info_) match_info_->publish_state(value);
  if (pairing_id_) {
    snprintf(value, sizeof(value), "P-%08lX", (unsigned long) pairing_fingerprint(candidate_));
    pairing_id_->publish_state(value);
  }
}
void BC7215AClimate::publish_settings_() {
  target_temperature = current_.temperature;
  mode = current_.power ? MODES[current_.mode] : climate::CLIMATE_MODE_OFF;
  fan_mode = FANS[current_.fan];
  if (known_sensor_) known_sensor_->publish_state(known_);
  this->publish_state();
}
// Gen2: only recover the verified two-block prefix of this extended PWM
// family. Never reuse the erroneous 0x35 format for transmitting a 0x30 frame.
// nullptr denotes a validated prefix. A different family continues on its
// normal path. Never use a damaged packet as the transmit format.
static const char *recover_extended_134(BC7215AC &ac, bool pairing) {
  if (ac.sampleCount != 1) return "segments";
  if (ac.sampleStatus[0] != 0xb5 || ac.sampleFormat[0].signature.inByte != 0x35) return "decoder";
  auto &d = ac.sampleData[0];
  // The 34-byte variant is only eligible for an already paired 134-bit
  // profile. Initial pairing still requires the original 35-byte sample.
  const bool short_tail = d.bitLen < 273;
  if (d.bitLen < 265 || d.bitLen > 275 || (short_tail && pairing)) return "length";
  const auto bits = [&](unsigned pos, unsigned n) -> unsigned {
    const unsigned i = pos / 8;
    return ((unsigned(d.data[i]) | (unsigned(d.data[i+1]) << 8)) >> (pos % 8)) & ((1u<<n)-1);
  };
  for (unsigned offset : {0u,67u}) {
    if (bits(offset+32,3) != 2 || bits(offset+24,8) != (offset ? 0x70 : 0x50)) return "header";
    unsigned sum = 10;
    for (unsigned i=0; i<4; ++i) sum += bits(offset+8*i,4);
    for (unsigned i=0; i<3; ++i) sum += bits(offset+39+8*i,4);
    if ((sum & 15) != bits(offset+63,4)) return "checksum";
  }
  for (unsigned i=0; i<24; i+=8) {
    if (bits(67+i,8)!=bits(i,8) || bits(134+i,8)!=bits(i,8)) return "repeat";
  }
  if (short_tail && (bits(158,8) != 0 || bits(166,3) != 0 || bits(173,8) != 4)) return "header";
  if (pairing && (bits(0,4)!=9 || bits(8,4)!=9)) return "unmatched";
  // Known-good 134-bit transmit timing captured on the original board,
  // also exercised by tests/vendor_core_test.cpp.
  static constexpr uint8_t format[32] = {
    0x14,0xfd,0x0c,0x5d,0x14,0xfd,0x3d,0xfd,0x1e,0x98,0x62,0xa2,0x05,0x92,0x05,0xff,
    0,0,0x23,0x90,0x43,0xa0,0x43,0,0x66,0x90,0x2f,0x11,0x59,0x11,0x1f,0xe9};
  d.bitLen=134;
  d.data[16]&=0x3f;
  memset(d.data+17,0,sizeof(d.data)-17);
  ac.sampleStatus[0]=ac.sampleFormat[0].signature.inByte=0x30;
  memcpy(ac.sampleFormat[0].format,format,sizeof(format));
  return nullptr;
}

IRDiagnostics BC7215AClimate::ir_diagnostics() const {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  IRDiagnostics d = ir_event_;
  d.uptime_ms = millis();
  d.paired = paired_ok_;
  d.source = code_source_;
  d.phase = phase_==LISTEN ? "listen" : phase_==PAIR ? "pair" : phase_==EXTRA ? "extra" :
            phase_==LEARN ? "learn" : "idle";
  if (paired_ok_) {
    uint32_t id = code_source_;
    if (!code_source_) id = pairing_fingerprint(candidate_);
    else if (code_source_ == 1) {
      // Local libraries have a shared source number. Separate models without
      // disclosing their names or merging different anonymous libraries.
      id = 2166136261u;
      for (char c : learned_model_.remote_id) {
        if (!c) break;
        id = (id ^ uint8_t(c)) * 16777619u;
      }
      if (!learned_model_.remote_id[0])
        for (const auto &slot : learned_slots_) if (slot.present)
          id = (id ^ slot.fingerprint) * 16777619u;
    }
    snprintf(d.profile,sizeof(d.profile),"%08lX",(unsigned long) id);
  }
  return d;
}

void BC7215AClimate::begin_ir_event_() {
  partial_mode_valid_ = false;
  const uint32_t seq = ir_event_.seq + 1;
  ir_event_ = IRDiagnostics{};
  ir_event_.seq = seq ? seq : 1;
  ir_event_.segments = ac_->sampleCount;
  ir_event_.result = "sample";
  if (!ac_->sampleCount || ac_->sampleCount>4) { ir_event_.result="segments"; return; }
  for (unsigned i=0; i<ac_->sampleCount; i++) {
    const unsigned st=ac_->sampleStatus[i], n=ac_->sampleData[i].bitLen;
    if (i && !(st & 0x80) && n && n<=4096) continue;
    ir_event_.bits=n; ir_event_.status=st;
    ir_event_.signature=ac_->sampleFormat[i].signature.inByte;
    if (st == 0xff || !n) { ir_event_.result="incomplete"; return; }
    if (n>4096) { ir_event_.result="length"; return; }
    if (st & 0x80) { ir_event_.result="decoder"; return; }
  }
}

void BC7215AClimate::received_() {
  begin_ir_event_();
  process_received_();
  const auto &e=ir_event_;
  // WARN is the production USB log level. Report one short line per capture,
  // after processing; never log raw frames or the user's pairing data.
  ESP_LOGW(TAG, "IR seq=%lu n=%u st=%02X sig=%02X bits=%u ext=%d %s t=%d m=%d f=%d p=%d",
           (unsigned long)e.seq,e.segments,e.status,e.signature,e.bits,e.recovered,
           e.result,e.temperature,e.mode,e.fan,e.power);
}

void BC7215AClimate::sync_remote_(bool absolute_off) {
  // A later absolute OFF supersedes the entire unsent batch, including any
  // inherited ON bit. This runs during reception, never in an active TX.
  if (absolute_off) {
    pending_ = explicit_off_ = matter_command_debounce_ = false;
    requested_mode_ = requested_temperature_ = requested_fan_ = false;
  }
  if (!pending_) {
    desired_ = current_;
    matter_rounded_temperature_ = 0;
  }
}

void BC7215AClimate::process_received_() {
  if (phase_ == LEARN) { received_learning_(); return; }
  if (ac_->sampleCount && ac_->sampleStatus[0]==0xb5 &&
      (phase_ == PAIR || (phase_ == LISTEN && paired_ok_ && !code_source_ &&
      candidate_.base.count==1 && candidate_.base.status[0]==0x30 &&
      candidate_.base.data[0].bitLen==134))) {
    const char *reason = recover_extended_134(*ac_, phase_==PAIR);
    ir_event_.recovered = reason == nullptr;
    ir_event_.result = reason ? reason : "sample";
  }
  if (phase_ == PAIR) {
    capture_(candidate_.base); // Store all raw segments BEFORE library normalizes them.
    if (valid_learned_(candidate_.base) && try_factory_pairing_(candidate_.base)) return;
    bool damaged = !valid_(candidate_.base);
    for (unsigned i=0; i<candidate_.base.count && i<4; i++)
      damaged |= (candidate_.base.status[i] & 0x80) != 0;
    if (!damaged && ac_->init()) {
      request_extra_();
      if (paired_ok_ && phase_==LISTEN && !code_source_) ir_event_.result="paired";
    }
    else {
      if (!damaged) ir_event_.result="unmatched";
      ac_->startCapture();
      if (damaged) status_message_("訊號未通過檢查，請用冷房25°C、間隔兩秒短按一次風速鍵");
      else status_message_(factory_profile_count() ? "未匹配。請發送此型號已收錄的設定，或設冷房25°C按風速鍵重試" :
                                               "未匹配，請確認冷房25°C後再試");
    }
    return;
  }
  if (phase_ == EXTRA) {
    capture_(candidate_.second);
    if (apply_extra_(candidate_.second)) {
      candidate_.extra = true; pair_complete_();
      if (paired_ok_ && phase_==LISTEN && !code_source_) ir_event_.result="paired";
    } else {
      if (!(ir_event_.status & 0x80)) ir_event_.result="unmatched";
      ac_->startCapture(); status_message_("補充取樣失敗；請重試，必要時重新配對");
    }
    return;
  }
  if (code_source_) { received_learned_(); return; }
  // A decoder ERR packet is not an AC state change. Do not feed it into the
  // vendor parser, which replaces its base before determining parse success.
  for (unsigned i=0; i<ac_->sampleCount && i<4; i++) {
    if (ac_->sampleStatus[i] & 0x80) {
      rx_rejected_++;
      arm_rx_watch_();
      ESP_LOGD(TAG, "RX rejected: ERR status=0x%02X bits=%u total=%lu; state preserved",
               ac_->sampleStatus[i], unsigned(ac_->sampleData[i].bitLen), (unsigned long) rx_rejected_);
      status_message_("忽略解碼錯誤訊號；保留最後有效狀態，接收監測中");
      listen_();
      return;
    }
  }
  int t=-1, m=-1, f=-1, p=-1;
  // Log metadata before parse(), which can normalize REV samples in place.
  ESP_LOGD(TAG, "RX input: segments=%u candidate=%u uptime=%lu ms", unsigned(ac_->sampleCount),
           unsigned(candidate_.match) + 1, (unsigned long) millis());
  for (unsigned i=0; i<ac_->sampleCount && i<4; i++)
    ESP_LOGD(TAG, "RX segment %u: status=0x%02X bits=%u signature=0x%02X", i+1,
             ac_->sampleStatus[i], unsigned(ac_->sampleData[i].bitLen),
             ac_->sampleFormat[i].signature.inByte);
  if (ac_->parse(t,m,f,p)) {
    rx_watch_ = false; // A valid remote frame cancels any delayed restart.
    if (rx_monitor_) rx_monitor_since_ = millis(); // Continue diagnostics after a valid frame.
    if (rx_parse_failure_streak_)
      ESP_LOGI(TAG, "RX parse resumed after %lu failed frames", (unsigned long) rx_parse_failure_streak_);
    rx_parse_failure_streak_ = 0;
    ESP_LOGI(TAG, "IR RX: temp=%d mode=%d fan=%d power=%d", t,m,f,p);
    if (t>=16 && t<=30) current_.temperature=t;
    if (m>=0 && m<5) current_.mode=m;
    if (f>=0 && f<4) current_.fan=f;
    if (p==0 || p==1) { current_.power=(p==1); known_=true; }
    else if (p==2 && known_) current_.power=!current_.power;
    const bool partial_settings = t < 16 || t > 30 || m < 0 || m >= 5 || f < 0 || f >= 4;
    // A toggle cannot certify an absolute state, nor can missing fields be
    // filled from an earlier button press for a compatibility test.
    ir_event_.temperature = t>=16 && t<=30 ? t : -1;
    ir_event_.mode = m>=0 && m<5 ? m : -1;
    ir_event_.fan = f>=0 && f<4 ? f : -1;
    ir_event_.power = (p==0 || p==1) ? p : -1;
    ir_event_.result = (p==0 || (p==1 && !partial_settings)) ? "ok" : "partial";
    // Some remotes omit the fan code. Never fill that field from a previous
    // command or treat an unknown/toggle power bit as an explicit ON.
    partial_mode_valid_ = p == 1 && t >= 16 && t <= 30 && m >= 0 && m < 5 && f == -1;
    if (partial_settings) known_ = false;
    sync_remote_(p == 0);
    publish_settings_();
    status_message_(p==2 && !known_ ? "收到切換電源碼，但起始電源狀態未知" :
                    partial_settings ? "收到遙控器訊號；部分設定無法辨識，未辨識欄位保留前值，接收繼續" :
                    "收到原廠遙控器訊號，已更新HA");
  } else {
    ir_event_.result="parser";
    rx_parse_failures_++;
    rx_parse_failure_streak_++;
    base_needs_restore_ = true; // Failed replace_base may still damage vendor state.
    // A cleanly received frame rejected by the selected parser may belong to
    // another remote. Restore the library only; do not arm a hardware reset.
    ESP_LOGD(TAG, "RX filtered: selected parser rejected frame; total=%lu streak=%lu; restoring candidate=%u",
             (unsigned long) rx_parse_failures_, (unsigned long) rx_parse_failure_streak_,
             unsigned(candidate_.match) + 1);
    // Roll back immediately, not only before the next HA transmit. Reinitialize
    // from immutable pairing samples and replay the same candidate/extra sample.
    // The rejected frame is not retried (parse may have mutated REV buffers).
    // No IR is sent, no preferences are written, and no candidate is advanced.
    if (!apply_pairing_(candidate_)) {
      fault_("解析失敗且恢復原配對失敗；請重新檢查通訊");
      return; // Do not let listen_() hide this fault.
    }
    ESP_LOGI(TAG, "RX recovery: selected pairing restored; waiting for next frame");
    publish_settings_();
    status_message_("已過濾目前配對無法解析的訊號；保留最後有效狀態");
  }
  listen_(); // Do not retransmit received IR.
}

void BC7215AClimate::control(const climate::ClimateCall &call) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  ESP_LOGI(TAG, "CONTROL request: mode=%d temp=%.1f fan=%d phase=%u",
           call.get_mode().has_value() ? int(*call.get_mode()) : -1,
           call.get_target_temperature().value_or(-1.0f),
           call.get_fan_mode().has_value() ? int(*call.get_fan_mode()) : -1,
           unsigned(phase_));
  if (!call.get_mode().has_value() && !call.get_target_temperature().has_value() &&
      !call.get_fan_mode().has_value()) return;
  if (!paired_ok_ || phase_ == FAULT || phase_ == LEARN || phase_ == PAIR || phase_ == EXTRA) {
    status_message_("請先完成配對或結束學習"); return;
  }
  // Native API/Web requests may take precedence over a queued Matter batch.
  matter_command_debounce_ = false;
  if (!pending_) {
    desired_ = (phase_ == LISTEN) ? current_ : active_;
    explicit_off_ = false;
    requested_mode_ = requested_temperature_ = requested_fan_ = false;
  }
  if (call.get_target_temperature().has_value()) {
    float t=*call.get_target_temperature();
    if (!std::isfinite(t) || t<16 || t>30) return;
    matter_rounded_temperature_ = 0;
    key_ = t>=desired_.temperature ? KEY_PLUS : KEY_MINUS;
    desired_.temperature=lroundf(t);
  }
  if (call.get_mode().has_value()) {
    auto m=*call.get_mode();
    explicit_off_ = m == climate::CLIMATE_MODE_OFF;
    if (m == climate::CLIMATE_MODE_OFF) desired_.power=false;
    else {
      int found=-1;
      for (int i=0;i<5;i++) if (m==MODES[i]) found=i;
      if (found<0) return;
      desired_.mode=found; desired_.power=true;
    }
    key_=KEY_MODE;
  }
  if (call.get_fan_mode().has_value()) {
    int found=-1;
    for (int i=0;i<4;i++) if (*call.get_fan_mode()==FANS[i]) found=i;
    if (found<0) return;
    desired_.fan=found; key_=KEY_FAN;
  }
  // Changing setpoint while off does not turn the AC on.
  if (phase_==LISTEN && !current_.power && !desired_.power && !call.get_mode().has_value()) {
    current_=desired_; publish_settings_(); return;
  }
  requested_mode_ |= call.get_mode().has_value();
  requested_temperature_ |= call.get_target_temperature().has_value();
  requested_fan_ |= call.get_fan_mode().has_value();
  pending_=true; // Coalesce changes while a previous IR command is completing.
}


bool BC7215AClimate::read_external_state(Settings &out) const {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  out.temperature = out.mode = -1;
  if (!paired_ok_ || phase_ == FAULT || phase_ == PROBE || phase_ == PROBE_WAKE ||
      phase_ == PROBE_TX_WAIT || phase_ == PAIR || phase_ == EXTRA || phase_ == LEARN) return false;
  // The 12G reports a 0xff target as 255 C. Keep sharing the displayed
  // setpoint, but never export a default/restored mode as a decoded one.
  if (!known_) {
    if (current_.temperature >= 16 && current_.temperature <= 30)
      out.temperature = current_.temperature;
    if (partial_mode_valid_ && phase_ == LISTEN && !code_source_ && !pending_ &&
        current_.power && current_.mode == ir_event_.mode && out.temperature == ir_event_.temperature)
      out.mode = ir_event_.mode;
    return false;
  }
  out = current_; // Last IR-derived state, never compressor telemetry.
  return true;
}

bool BC7215AClimate::begin_external_uart_window() {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (pending_ || rx_recovery_stage_ ||
      (phase_ != LISTEN && phase_ != UNPAIRED && phase_ != FAULT &&
       phase_ != PAIR && phase_ != EXTRA && phase_ != LEARN)) return false;
  external_uart_since_ = millis();
  external_uart_window_ = true;
  return true;
}

bool BC7215AClimate::request_external_control(int power, int mode, float temperature, int fan) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  ESP_LOGI(TAG, "12G request: power=%d mode=%d temp=%.1f fan=%d paired=%u phase=%u pending=%u",
           power, mode, temperature, fan, unsigned(paired_ok_), unsigned(phase_), unsigned(pending_));
  if (!paired_ok_ || (phase_ != LISTEN && phase_ != TX_ON && phase_ != TX_SETTINGS &&
      phase_ != TX_OFF && phase_ != TX_LEARNED && phase_ != TX_LEARNED_GAP)) {
    ESP_LOGW(TAG, "12G rejected: IR controller unavailable (pairing/learning/fault/probe)"); return false;
  }
  if (power < -1 || power > 1 || mode < -1 || mode > 4 || fan < -1 || fan > 3 ||
      (!std::isnan(temperature) && (!std::isfinite(temperature) || temperature < 16 || temperature > 30))) {
    ESP_LOGW(TAG, "12G rejected: invalid controller settings"); return false;
  }
  if (power < 0 && mode < 0 && fan < 0 && std::isnan(temperature)) return true;
  const auto base = pending_ ? desired_ : phase_ == LISTEN ? current_ : active_;
  auto next = base;
  if (power == 0) next.power = false; // Explicit OFF ignores other settings.
  else {
    if (power == 1) next.power = true;
    if (mode >= 0) next.mode = mode;
    if (fan >= 0) next.fan = fan;
    if (std::isfinite(temperature)) next.temperature = std::lround(temperature);
  }
  if (next.power == base.power && next.mode == base.mode && next.fan == base.fan &&
      next.temperature == base.temperature && (known_ || pending_ || phase_ != LISTEN || power < 0)) {
    ESP_LOGD(TAG, "12G accepted: same setting; no additional IR"); return true;
  }
  if (!pending_) {
    requested_mode_ = requested_temperature_ = requested_fan_ = false;
    explicit_off_ = false;
  }
  desired_ = next;
  if (next.temperature != base.temperature) matter_rounded_temperature_ = 0;
  if (power >= 0) explicit_off_ = power == 0;
  if (power != 0) {
    requested_mode_ |= mode >= 0 || power == 1;
    requested_temperature_ |= std::isfinite(temperature);
    requested_fan_ |= fan >= 0;
  }
  // 12G sends unchanged mode/fan fields alongside a temperature write. Select
  // the simulated remote key from what changed, not merely which fields exist.
  key_ = !next.power || next.power != base.power || next.mode != base.mode ? KEY_MODE :
         next.temperature != base.temperature ? (next.temperature > base.temperature ? KEY_PLUS : KEY_MINUS) :
         next.fan != base.fan ? KEY_FAN : KEY_MODE;
  matter_command_debounce_ = false;
  if (phase_ == LISTEN && !pending_ && !current_.power && !next.power && power != 0) {
    current_ = desired_;
    pending_ = false;
    publish_settings_(); // Off-state adjustments are remembered without IR or auto-on.
    ESP_LOGI(TAG, "12G accepted: remembered while OFF; no IR emitted");
    return true;
  }
  pending_ = true;
  ESP_LOGI(TAG, "12G accepted: queued for IR, power=%u mode=%d temp=%d fan=%d",
           unsigned(next.power), next.mode, next.temperature, next.fan);
  return true;
}

void BC7215AClimate::matter_set_system_mode(uint8_t value) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  climate::ClimateMode target;
  switch (value) {
    case 0: target = climate::CLIMATE_MODE_OFF; break;
    case 1: target = climate::CLIMATE_MODE_AUTO; break;
    case 3: target = climate::CLIMATE_MODE_COOL; break;
    case 4: target = climate::CLIMATE_MODE_HEAT; break;
    case 7: target = climate::CLIMATE_MODE_FAN_ONLY; break;
    case 8: target = climate::CLIMATE_MODE_DRY; break;
    default: return;
  }
  auto call = this->make_call();
  call.set_mode(target);
  call.perform();
  if (pending_) { matter_command_debounce_ = true; matter_command_since_ = millis(); }
}

void BC7215AClimate::matter_set_power(bool on) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  const auto &settings = pending_ ? desired_ : phase_ == LISTEN ? current_ : active_;
  if ((pending_ || phase_ != LISTEN) && settings.power == on) return;
  auto call = this->make_call();
  call.set_mode(on ? MODES[settings.mode] : climate::CLIMATE_MODE_OFF);
  call.perform();
  if (pending_) { matter_command_debounce_ = true; matter_command_since_ = millis(); }
}

void BC7215AClimate::matter_set_target_temperature(int16_t centi) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  if (!paired_ok_ || phase_ == LEARN) return;
  const auto &settings = pending_ ? desired_ : phase_ == LISTEN ? current_ : active_;
  const int previous = settings.temperature;
  // Cooling and heating attributes can repeat the same fractional request.
  // Do not reverse rounding or postpone transmission on the second write.
  if (centi == matter_raw_temperature_ && previous == matter_rounded_temperature_ &&
      (pending_ || phase_ != LISTEN || millis() - matter_temperature_since_ < 700)) return;
  const float raw = centi / 100.0f;
  const float target = std::clamp(raw > previous ? std::ceil(raw) : std::floor(raw), 16.0f, 30.0f);
  auto call = this->make_call();
  call.set_target_temperature(target);
  call.perform();
  matter_raw_temperature_ = centi;
  matter_rounded_temperature_ = int(target);
  matter_temperature_since_ = millis();
  if (pending_) { matter_command_debounce_ = true; matter_command_since_ = millis(); }
}

void BC7215AClimate::matter_set_fan_mode(uint8_t value) {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  // The FanControl server normalizes percent/speed writes to this enum.
  if (value == 0) { matter_set_power(false); return; }
  int fan = value >= 1 && value <= 3 ? value : value == 4 ? 3 :
            (value == 5 || value == 6) ? 0 : -1;
  if (fan < 0) return;
  auto call = this->make_call();
  call.set_fan_mode(FANS[fan]);
  call.perform();
  if (pending_) { matter_command_debounce_ = true; matter_command_since_ = millis(); }
}
uint8_t BC7215AClimate::matter_fan_mode() const {
  if (!current_.power) return 0;
  return current_.fan == 0 ? 5 : current_.fan;
}

uint8_t BC7215AClimate::matter_system_mode() const {
  switch (this->mode) {
    case climate::CLIMATE_MODE_OFF: return 0;
    case climate::CLIMATE_MODE_AUTO: return 1;
    case climate::CLIMATE_MODE_COOL: return 3;
    case climate::CLIMATE_MODE_HEAT: return 4;
    case climate::CLIMATE_MODE_FAN_ONLY: return 7;
    case climate::CLIMATE_MODE_DRY: return 8;
    default: return 0;
  }
}
uint8_t BC7215AClimate::matter_running_mode() const {
  // Inferred from the last confirmed IR state; not compressor telemetry.
  if (!known_ || !current_.power) return 0;
  return current_.mode == 1 ? 3 : current_.mode == 2 ? 4 : 0;
}
uint16_t BC7215AClimate::matter_running_state() const {
  if (!known_ || !current_.power) return 0;
  if (current_.mode == 1) return 2; // Cool
  if (current_.mode == 2) return 1; // Heat
  return current_.mode == 4 ? 4 : 0; // Fan only; don't guess Auto/Dry compressor state.
}
int16_t BC7215AClimate::matter_target_temperature_centi() const {
  if (!std::isfinite(this->target_temperature)) return 2500;
  return static_cast<int16_t>(std::lround(std::clamp(this->target_temperature, 16.0f, 30.0f) * 100.0f));
}

void BC7215AClimate::begin_command_() {
  partial_mode_valid_ = false;
  matter_command_debounce_ = false;
  if (!current_.power && !desired_.power && !explicit_off_) {
    current_=desired_; pending_=false; publish_settings_(); return;
  }
  explicit_off_=false;
  active_=desired_; active_key_=key_; pending_=false;
  ESP_LOGI(TAG, "IR command begin: power=%d mode=%d temp=%d fan=%d known=%d",
           active_.power, active_.mode, active_.temperature, active_.fan, known_);
  if (code_source_) { begin_learned_command_(); return; }
  ac_->stopCapture();
  // Cancel an incomplete module command before loading a new format. Reset is
  // non-IR; the datasheet requires >=36 ms before another UART command.
  driver_->abortCommand();
  delay(40);
  stream_->drain_raw();
  driver_->resetReceiveState();
  ESP_LOGD(TAG, "TX prepare: abort=7A, settle=40ms; stale UART discarded before F6/F5");
  if (base_needs_restore_ || !current_.power || !known_) {
    if (!apply_pairing_(candidate_)) { fault_("恢復基礎封包失敗；請重新配對"); return; }
    base_needs_restore_ = false;
  }
  const bool need_on = !current_.power || !known_;
  const bc7215DataVarPkt_t *result=nullptr;
  if (!active_.power) { phase_=TX_OFF; result=ac_->off(); }
  else if (need_on) { phase_=TX_ON; result=ac_->on(); }
  else { send_settings_(); return; }
  since_=millis();
  if (!result) fault_("空調程式庫未產生指令，請重啟並重新配對");
}
void BC7215AClimate::send_settings_() {
  phase_=TX_SETTINGS;
  auto result=ac_->setTo(active_.temperature,active_.mode,active_.fan,active_key_);
  since_=millis();
  if (!result) fault_("空調程式庫未產生設定指令，請重啟並重新配對");
}
void BC7215AClimate::finish_command_() {
  current_=active_; known_=true;
  publish_settings_();
  listen_();
  status_message_("紅外線已發送；狀態依指令更新");
}
void BC7215AClimate::loop() {
  std::lock_guard<std::recursive_mutex> guard(learning_mutex_);
  // A bounded 12G response window prevents our 40ms IR preparation delay from
  // hiding a timely UART reply. Hardware RX keeps receiving on both ports.
  if (external_uart_window_) {
    if (uint32_t(millis() - external_uart_since_) < 65) return;
    external_uart_window_ = false; // Never let a failed bridge suspend IR forever.
  }
  if (!driver_) return;
  stream_->log_trace();
  if (phase_ == FAULT) {
    stream_->drain_raw();
    stream_->log_trace();
    if (millis() - diagnostic_since_ >= 5000) {
      diagnostic_since_ = millis();
      log_diagnostics_();
    }
    return;
  }
  if (phase_ == UNPAIRED) {
    stream_->drain_raw();
    return;
  }
  if (driver_->io_error || stream_->io_error) {
    if (phase_ == TX_ON || phase_ == TX_SETTINGS || phase_ == TX_OFF ||
        phase_ == TX_LEARNED || phase_ == TX_LEARNED_GAP)
      recover_failed_tx_("紅外傳送異常，這次指令未確認完成");
    else fault_("BUSY或UART通訊異常；已恢復接收，可重試通訊");
    return;
  }
  if (service_rx_recovery_()) return;
  if (phase_ == PROBE_WAKE || phase_ == PROBE_TX_WAIT) {
    stream_->drain_raw(); // Log pre-probe bytes, but do not accept them as the ACK.
    const uint32_t settle_ms = phase_ != PROBE_WAKE ? 50U :
        startup_retry_ ? 3000U : startup_probe_ ? 1000U : 50U;
    if (millis() - since_ < settle_ms) return;
    if (phase_ == PROBE_WAKE) {
      driver_->setTx();
      phase_ = PROBE_TX_WAIT;
      since_ = millis();
    } else {
      if (stream_->available()) {
        if (millis() - since_ > 1500) fault_("探測前RX持續有資料；未送探測，請停止遙控器發射後重試");
        return;
      }
      probe_rx_start_ = stream_->rx_count;
      probe_tx_start_ = stream_->tx_count;
      if (digitalRead(mod_->get_pin()) != LOW) {
        fault_("探測時MOD讀回不是低電位；未送探測，請查看GPIO狀態");
        return;
      }
      driver_->setShutDown();
      phase_ = PROBE;
      since_ = millis();
      ESP_LOGW(TAG, "Gen2 2.2.20 TX3 RX4 PROBE F7 00: writes=%lu, write-start delta=%lu us (software timing)",
               (unsigned long) (stream_->tx_count - probe_tx_start_),
               (unsigned long) stream_->write_delta_us);
      log_diagnostics_();
    }
    return;
  }
  if (phase_==PROBE) {
    if (driver_->cmdCompleted()) {
      startup_probe_ = startup_retry_ = false;
      ESP_LOGW(TAG, "Gen2 2.2.20 PROBE received 7A; RX bytes=%lu",
               (unsigned long) (stream_->rx_count - probe_rx_start_));
      driver_->setRx(); delay(50); driver_->setTx();
      if (code_source_) {
        restore_code_source_();
        status_message_(paired_ok_ ? "學碼庫已載入；未發送紅外，等待同步" : "所選學碼庫無有效資料；請選擇碼庫或重新學習");
      } else if (apply_pairing_(saved_)) {
        candidate_=saved_; paired_ok_=true;
        if (!count_candidates_()) return;
        publish_match_();
        if (paired_) paired_->publish_state(true);
        listen_(); status_message_("配對已載入；狀態為上次記錄，等待同步");
      } else {
        // A missing/invalid saved pairing is idle, not a user pairing request.
        // Keep network LED status visible until Start Pairing is pressed.
        ac_->stopCapture();
        candidate_ = PairingData{};
        paired_ok_ = known_ = pending_ = false;
        phase_ = UNPAIRED;
        driver_->setRx();
        if (paired_) paired_->publish_state(false);
        if (known_sensor_) known_sensor_->publish_state(false);
        if (match_info_) match_info_->publish_state("尚未配對");
        if (pairing_id_) pairing_id_->publish_state("尚未配對");
        status_message_("通訊正常，尚未配對；請按開始配對");
      }
    } else if (millis()-since_>1500) {
      const auto received = stream_->rx_count - probe_rx_start_;
      if (startup_probe_ && !startup_retry_ && received == 0 && !stream_->io_error && !driver_->io_error) {
        startup_retry_ = true;
        ESP_LOGW(TAG, "Gen2 2.2.20 startup: no response, one delayed probe only");
        begin_probe_();
        return;
      }
      startup_probe_ = startup_retry_ = false;
      fault_(received == 0 ? "探測1500ms內未收到UART資料；已恢復接收，可重試通訊" :
                            "探測收到UART資料但未確認7A；請查看RX紀錄並重試通訊");
    }
    return;
  }
  if (phase_ == LEARN && millis() - learning_since_ >= 60000) {
    cancel_learning(); status_message_("學習逾時已取消；未保存不完整樣本"); return;
  }
  if (phase_ == TX_LEARNED_GAP) {
    if (millis() - since_ >= 45) send_learned_segment_();
    return;
  }
  if (phase_ == TX_LEARNED) {
    if (driver_->cmdCompleted()) {
      if (++learned_segment_ < learned_work_.raw.count) { phase_ = TX_LEARNED_GAP; since_ = millis(); }
      else finish_command_();
    } else if (millis() - since_ > 3000) recover_failed_tx_("學碼紅外發送完成回覆逾時；不自動重送");
    return;
  }
  if (phase_==TX_ON || phase_==TX_SETTINGS || phase_==TX_OFF) {
    // Read the ACK before testing the deadline, including a late loop iteration.
    if (!ac_->isBusy()) {
      ESP_LOGD(TAG, "TX completed: phase=%u elapsed=%lu ms", unsigned(phase_), (unsigned long)(millis()-since_));
      if (phase_==TX_ON) {
        delay(45); // Required inter-frame gap starts AFTER the completion ACK.
        send_settings_();
      } else finish_command_();
    } else if (millis()-since_>3000) {
      recover_failed_tx_("紅外發送完成回覆逾時");
    }
    return;
  }
  ac_->setCaptureProfile(phase_ == LISTEN && paired_ok_ && !code_source_ ? candidate_.base.count : 0,
                         candidate_.base.data, candidate_.base.status);
  if (ac_->signalCaptured()) {
    if (phase_ != LISTEN) ac_->stopCapture();
    if (ac_->capture_overflow) {
      begin_ir_event_();
      ir_event_.result="segments";
      // Drop this incomplete capture without replacing the user's HA status.
      // Keep the buffer bound: truncated multi-segment frames must not be parsed.
      ESP_LOGD(TAG, "RX capture overflow: discarded; resuming reception");
      if (phase_ == PAIR) status_message_("收到過多訊號，請隔兩秒再短按一次風速鍵");
      if (phase_ == LEARN) status_message_("學碼訊號超過四段；未保存截斷樣本，請短按重試");
      if (phase_ == LISTEN) ac_->resumeCapture();
      else ac_->startCapture();
    } else received_();
  } else if (phase_==LISTEN && pending_ &&
             (!matter_command_debounce_ || millis() - matter_command_since_ >= 700) &&
             !ac_->isBusy() && ac_->sampleCount==0) {
    begin_command_();
  }
  service_rx_watch_();
}
void BC7215AClimate::dump_config() {
  ESP_LOGCONFIG(TAG, "BC7215A Gen2 ESPHome v2.2.20 BLE + Matter; library %s", ac_ ? ac_->getLibVer() : "?");
  LOG_PIN("  MOD: ", mod_); LOG_PIN("  BUSY: ", busy_);
  this->check_uart_settings(19200, 2, uart::UART_CONFIG_PARITY_NONE, 8);
}
}  // namespace esphome::bc7215a
