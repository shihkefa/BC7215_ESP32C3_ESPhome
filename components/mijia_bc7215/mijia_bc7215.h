#pragma once
#include "protocol.h"
#include "esphome/core/component.h"
#include "esphome/components/uart/uart.h"
#include "esphome/components/text_sensor/text_sensor.h"
#include "esphome/components/binary_sensor/binary_sensor.h"
#include "../bc7215a/bc7215a_climate.h"

namespace esphome::mijia_bc7215 {
class MijiaBridge : public Component, public uart::UARTDevice {
 public:
  void setup() override;
  void loop() override;
  void dump_config() override;
  float get_setup_priority() const override { return setup_priority::DATA; }
  void set_climate(bc7215a::BC7215AClimate *value) { climate_ = value; }
  void set_poll_interval(uint32_t value) { poll_interval_ = value; }
  void set_status_sensor(text_sensor::TextSensor *value) { status_sensor_ = value; }
  void set_diagnostic_sensor(text_sensor::TextSensor *value) { diagnostic_sensor_ = value; }
  void set_connected_sensor(binary_sensor::BinarySensor *value) { connected_sensor_ = value; }
  // The panel may use remembered provisioning, but a remembered state must
  // never count as a new network reply or as a reason to request pairing.
  uint8_t network_state() const { return network_state_ == 0 && configured_ ? 4 : network_state_; }
  bool configured() const { return configured_; }
  void set_panel_diagnostic(const char *mode, uint32_t writes, uint32_t errors) {
    panel_mode_ = mode; panel_writes_ = writes; panel_errors_ = errors;
  }
  void start_pairing() { pairing_requested_ = true; }
 protected:
  void receive_(uint32_t now);
  void handle_reply_(const Reply &reply, uint32_t now);
  void poll_(uint32_t now);
  void close_window_(bool allow_followup = false);
  void accept_reply_(const Reply &reply, uint32_t now);
  void check_pairing_reply_(uint32_t now);
  void finish_status_poll_(uint32_t now);
  void remember_network_(bool configured, bool protect);
  void flush_history_(uint32_t now);
  void publish_connection_(bool connected);
  void publish_status_(const char *status);
  void log_diagnostics_(uint32_t now);
  void migrate_wifi_();
  bc7215a::BC7215AClimate *climate_{};
  text_sensor::TextSensor *status_sensor_{};
  text_sensor::TextSensor *diagnostic_sensor_{};
  binary_sensor::BinarySensor *connected_sensor_{};
  ReplyParser parser_;
  static constexpr uint32_t HISTORY_KEY = 0xBC721247U;
  static constexpr uint32_t CONFIGURED = 0x12470301U, UNCONFIGURED = 0x12470300U;
  // One atomic record. Old configured/unconfigured values retain their meanings.
  static constexpr uint32_t PROTECTED_ONLY = 0x12470302U;
  const char *panel_mode_{"init"};
  uint32_t panel_writes_{0}, panel_errors_{0};
  ESPPreferenceObject history_pref_;
  bool configured_{false}, history_dirty_{false}, retry_save_{false};
  uint32_t last_save_attempt_{0};
  uint8_t network_state_{0};
  uint8_t poll_status_{0}, pending_status_{0};
  uint32_t poll_interval_{1000}, next_poll_{0}, sent_at_{0}, last_reply_{0};
  bool waiting_{false}, seen_reply_{false};
  uint8_t followup_prefix_{0};  // Length of a single status or presence ACK.
  bool pairing_requested_{false}, connected_{false};
  // Only clean, independent network-status polls may renew a window.
  bool protected_network_{false}, pairing_cooldown_{false};
  uint8_t timeout_polls_{0}, waiting_polls_{0};
  uint32_t rx_start_{0}, last_pair_attempt_{0}, last_status_poll_{0}, auto_pair_count_{0};
  static constexpr uint32_t PAIR_RETRY_MS = 60000;
  uint32_t tx_polls_{0}, rx_bytes_{0}, valid_frames_{0}, accepted_controls_{0}, rejected_controls_{0};
  uint32_t outside_bytes_{0}, late_bytes_{0}, timeouts_{0}, diagnostics_since_{0};
  std::array<uint8_t, 10> last_tx_{};
  uint32_t last_rx_read_{0};
  bool response_seen_{false};
  // This is the host's processing deadline, not a claim about wire arrival.
  static constexpr uint32_t RESPONSE_WINDOW_MS = 150;
  static constexpr uint32_t FRAME_QUIET_MS = 5;
};
} // namespace esphome::mijia_bc7215
