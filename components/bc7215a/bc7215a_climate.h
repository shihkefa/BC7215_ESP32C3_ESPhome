#pragma once
#include "status_led.h"
#include "esphome/core/component.h"
#include "esphome/core/preferences.h"
#include "esphome/components/climate/climate.h"
#include "esphome/components/uart/uart.h"
#include "esphome/components/text_sensor/text_sensor.h"
#include "esphome/components/binary_sensor/binary_sensor.h"
#include "esphome/components/sensor/sensor.h"
#include "bc7215ac.h"
#include "learned_storage.h"
#include <mutex>
#include <string_view>

namespace esphome::bc7215a {
// Adapt the existing vendor driver to ESPHome's UART (19200 8N2).
class UARTStream : public Stream {
 public:
  explicit UARTStream(uart::UARTComponent *bus) : bus_(bus) {}
  int available() override { return bus_->available(); }
  int read() override;
  int peek() override { uint8_t c; return bus_->available() && bus_->peek_byte(&c) ? c : -1; }
  void flush() override;
  size_t write(uint8_t c) override;
  void log_trace(bool force = false);
  void drain_raw();
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
  bool configure_cts(int pin);
  bool beginPacket() override;
  void endPacket() override;
  bool packetBuffered() const override { return buffering_; }
#endif
  uint32_t rx_count{0}, tx_count{0};
  uint32_t write_delta_us{0};
  bool io_error{false};
 private:
  uart::UARTComponent *bus_;
  uint8_t rx_trace_[256]{}, tx_trace_[256]{};
  size_t rx_size_{0}, tx_size_{0};
  uint32_t rx_dropped_{0}, tx_dropped_{0}, last_write_us_{0}, last_trace_ms_{0};
#if defined(USE_ESP32) && defined(USE_ESP_IDF)
  int uart_num_{-1};
  bool buffering_{false};
  uint8_t packet_[1100]{}; // F5: 4-byte header + at most 512 stuffed data bytes.
  size_t packet_size_{0};
#endif
};

struct Capture {
  uint8_t count{0};
  uint8_t status[4]{};
  bc7215DataMaxPkt_t data[4]{};
  bc7215FormatPkt_t format[4]{};
};
struct PairingData {
  uint32_t magic{0};
  char version[24]{};
  uint8_t match{0};
  bool extra{false};
  Capture base{};
  Capture second{};
};
struct Settings {
  int temperature{25}, mode{1}, fan{0};
  bool power{false};
};
// Separate from PairingData: upgrades must preserve the original pairing layout.
struct LearnedKey {
  uint8_t temperature{25}, mode{1}, fan{0}, power{0};
};
struct LearnedRecord {
  uint32_t magic{0};
  LearnedKey key{};
  Capture raw{};
  uint32_t checksum{0};
};
struct LearnedSlot {
  LearnedKey key{};
  uint32_t fingerprint{0};
  bool present{false};
};
struct FactoryCode {
  uint32_t profile;
  LearnedKey key;
  uint16_t size;
  const uint8_t *bytes;
};
struct FactoryProfile { uint32_t id; const char *name; bool complete_by_mode{false}; };
// One absolute OFF code plus every 16..30 C / five modes / four fan setting.
static constexpr unsigned LEARNED_CAPACITY = 301;
struct LearnedModel {
  char remote_id[65]{};
};
// One volatile metadata snapshot per received IR event. No payload or
// persistent settings. This is deliberately separate from PairingData.
struct IRDiagnostics {
  uint32_t seq{0}, uptime_ms{0}, source{0};
  const char *phase{"idle"}, *result{"none"};
  char profile[9]{};
  bool paired{false}, recovered{false};
  unsigned bits{0}, status{0}, signature{0}, segments{0};
  int temperature{-1}, mode{-1}, fan{-1}, power{-1};
};
struct LearnedStatus {
  uint32_t source{0}, revision{0};
  unsigned count{0};
  bool learning{false}, sample_received{false}, manageable{false}, ir_fault{false};
  int learning_slot{-1};
  LearnedModel model{};
  char slot_bits[(LEARNED_CAPACITY + 3) / 4 + 1]{};
};

class BC7215AClimate : public Component, public climate::Climate, public uart::UARTDevice {
 public:
  void setup() override;
  void loop() override;
  void dump_config() override;
  bool wechat_tick(bool enabled);
  float get_setup_priority() const override { return setup_priority::AFTER_WIFI; }
  void set_mod_pin(InternalGPIOPin *pin) { mod_ = pin; }
  void set_busy_pin(InternalGPIOPin *pin) { busy_ = pin; }
  void set_temperature_sensor(sensor::Sensor *s) { temperature_sensor_ = s; }
  void set_humidity_sensor(sensor::Sensor *s) { humidity_sensor_ = s; }
  void set_status(text_sensor::TextSensor *s) { status_ = s; }
  void set_match_info(text_sensor::TextSensor *s) { match_info_ = s; }
  void set_pairing_id(text_sensor::TextSensor *s) { pairing_id_ = s; }
  void set_library_version(text_sensor::TextSensor *s) { version_ = s; }
  void set_learned_info(text_sensor::TextSensor *s) { learned_info_ = s; }
  void set_paired(binary_sensor::BinarySensor *s) { paired_ = s; }
  void set_state_known(binary_sensor::BinarySensor *s) { known_sensor_ = s; }
  void matter_set_system_mode(uint8_t mode);
  void matter_set_power(bool on);
  void matter_set_fan_mode(uint8_t value);
  uint8_t matter_fan_mode() const;
  void matter_set_target_temperature(int16_t centi);
  uint8_t matter_system_mode() const;
  uint8_t matter_running_mode() const;
  uint16_t matter_running_state() const;
  int16_t matter_target_temperature_centi() const;
  // All bridges use the same desired/active queue; no bridge transmits IR directly.
  bool request_external_control(int power, int mode, float temperature, int fan);
  bool read_external_state(Settings &out) const;
  bool begin_external_uart_window();
  void end_external_uart_window() { external_uart_window_ = false; }
  void start_pairing();
  void next_match();
  void cancel_pairing();
  bool remote_pairing() const { return phase_ == PAIR || phase_ == EXTRA; }
  bool remote_selected() const;
  // Main-loop only. Diagnostic reads do not enumerate candidates, fingerprint
  // learned records or disturb the capture in progress.
  bool ir_faulted() const { return phase_ == FAULT; }
  bool recovering_reception() const { return rx_recovery_stage_ != 0; }
  uint8_t match_number() const {
    return paired_ok_ && !code_source_ && candidate_.base.count && candidate_.match < 255
               ? uint8_t(candidate_.match + 1u) : 0;
  }
  uint8_t match_total() const {
    return match_number() && !candidate_count_limited_ && candidate_count_ <= 255 ? uint8_t(candidate_count_) : 0;
  }
  const IRDiagnostics &last_ir_event() const { return ir_event_; }
  void panel_cancel_or_forget(bool selected_at_press);
  void retry_communication();
  void recover_reception();
  bool is_pairing() const;
  bool start_learning(int mode, int temperature, int fan, bool power);
  static bool valid_remote_id(std::string_view id);
  bool bind_learned_model(const std::string &id, bool adopt_existing);
  void cancel_learning();
  bool select_code_source(uint32_t source);
  bool delete_learned_code(unsigned slot);
  bool can_manage_codes() const;
  bool is_learning() const { return phase_ == LEARN; }
  bool has_learning_sample() const { return learning_first_; }
  uint32_t learned_revision() const { return learned_revision_; }
  uint32_t code_source() const { return code_source_; }
  unsigned learned_count() const;
  LearnedStatus learned_status() const;
  IRDiagnostics ir_diagnostics() const;
  bool read_learned_code(unsigned slot, LearnedRecord &out, bool *empty = nullptr);
  static unsigned factory_profile_count();
  static const FactoryProfile &factory_profile(unsigned index);
 protected:
  climate::ClimateTraits traits() override;
  void setup_environment_sensors_();
  void control(const climate::ClimateCall &call) override;
  enum Phase { PROBE, PAIR, EXTRA, LISTEN, TX_ON, TX_SETTINGS, TX_OFF, FAULT,
               PROBE_WAKE, PROBE_TX_WAIT, UNPAIRED, LEARN, TX_LEARNED, TX_LEARNED_GAP } phase_{PROBE};
  void setup_learned_();
  bool save_code_source_(uint32_t source);
  bool restore_code_source_();
  void publish_learned_();
  void received_learning_();
  void received_learned_();
  IRDiagnostics ir_event_{};
  void process_received_();
  void begin_ir_event_();
  bool try_factory_pairing_(const Capture &raw);
  bool load_code_(uint32_t source, const LearnedKey &key, LearnedRecord &out);
  bool begin_learned_command_();
  bool load_factory_mode_default_();
  void send_learned_segment_();
  static bool valid_learned_(const Capture &raw);
  static bool same_learned_(const Capture &a, const Capture &b);
  static uint32_t learned_fingerprint_(const Capture &raw);
  static uint32_t learned_checksum_(const LearnedRecord &record);
  static bool valid_record_(const LearnedRecord &record);
  static bool decode_factory_(const FactoryCode &code, LearnedRecord &out);
  static unsigned learned_index_(const LearnedKey &key);
  static size_t encode_record_(const LearnedRecord &record, uint8_t *out);
  static bool decode_record_(const uint8_t *data, size_t size, LearnedRecord &out);
  bool write_learned_(unsigned slot, const LearnedRecord &record);
  ESPPreferenceObject code_source_pref_;
  ESPPreferenceObject learned_model_pref_;
  LearnedModel learned_model_{};
  mutable std::recursive_mutex learning_mutex_;
  LearnedStorage *learned_storage_{nullptr};
  uint8_t learned_bytes_[2220]{};
  uint32_t code_source_{0}; // 0: vendor rules, 1: device library, >=256: factory profile.
  LearnedSlot learned_slots_[LEARNED_CAPACITY]{};
  LearnedRecord learned_work_{}, learned_verify_{};
  bool learning_first_{false};
  uint32_t learning_since_{0};
  uint32_t learned_revision_{0};
  uint8_t learned_segment_{0};
  text_sensor::TextSensor *learned_info_{nullptr};
  void status_message_(const char *message);
  void fault_(const char *message);
  void recover_failed_tx_(const char *message);
  void begin_probe_();
  void log_diagnostics_();
  void listen_();
  void capture_(Capture &dst);
  bool valid_(const Capture &src);
  void apply_capture_(const Capture &src);
  bool apply_pairing_(const PairingData &src);
  bool apply_extra_(const Capture &src);
  void pair_complete_();
  void request_extra_();
  void received_();
  void sync_remote_(bool absolute_off);
  void arm_rx_watch_();
  void start_rx_recovery_();
  bool service_rx_recovery_();
  void service_rx_watch_();
  void publish_settings_();
  void publish_match_();
  bool count_candidates_();
  void begin_command_();
  bool matter_command_debounce_{false};
  int16_t matter_raw_temperature_{0};
  int matter_rounded_temperature_{0};
  uint32_t matter_temperature_since_{0};
  bool external_uart_window_{false};
  uint32_t external_uart_since_{0};
  uint32_t matter_command_since_{0};
  void send_settings_();
  void finish_command_();
  InternalGPIOPin *mod_{nullptr}, *busy_{nullptr};
  sensor::Sensor *temperature_sensor_{nullptr}, *humidity_sensor_{nullptr};
  uint32_t rx_parse_failures_{0}, rx_parse_failure_streak_{0};
  uint32_t rx_watch_since_{0}, rx_recovery_since_{0};
  uint32_t rx_activity_since_{0}, rx_activity_count_{0};
  uint32_t rx_monitor_since_{0}, rx_monitor_log_{0};
  bool rx_monitor_{false};
  uint32_t rx_rejected_{0};
  uint8_t rx_recovery_stage_{0}, rx_recovery_attempts_{0};
  bool rx_watch_{false};
  uint8_t rx_recovery_result_{0};
  UARTStream *stream_{nullptr};
  BC7215 *driver_{nullptr};
  BC7215AC *ac_{nullptr};
  text_sensor::TextSensor *status_{nullptr}, *match_info_{nullptr}, *version_{nullptr};
  text_sensor::TextSensor *pairing_id_{nullptr};
  binary_sensor::BinarySensor *paired_{nullptr}, *known_sensor_{nullptr};
  ESPPreferenceObject pref_;
  bool base_needs_restore_{false};
  PairingData saved_{}, candidate_{};
  Settings current_{}, desired_{}, active_{};
  bool paired_ok_{false}, known_{false}, pending_{false}, explicit_off_{false};
  bool requested_mode_{false}, requested_temperature_{false}, requested_fan_{false};
  uint8_t extra_type_{0};
  uint16_t candidate_count_{0};
  bool candidate_count_limited_{false};
  int key_{KEY_MODE}, active_key_{KEY_MODE};
  uint32_t since_{0};
  bool startup_probe_{true}, startup_retry_{false};
  uint32_t probe_rx_start_{0}, probe_tx_start_{0}, diagnostic_since_{0};
};
}  // namespace esphome::bc7215a

