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
  void start_pairing() { pairing_requested_ = true; }
 protected:
  void receive_(uint32_t now);
  void handle_reply_(const Reply &reply, uint32_t now);
  void poll_(uint32_t now);
  void close_window_();
  void accept_reply_(const Reply &reply, uint32_t now);
  void check_pairing_reply_(uint32_t now);
  void publish_connection_(bool connected);
  void publish_status_(const char *status);
  void log_diagnostics_(uint32_t now);
  void migrate_wifi_();
  bc7215a::BC7215AClimate *climate_{};
  text_sensor::TextSensor *status_sensor_{};
  text_sensor::TextSensor *diagnostic_sensor_{};
  binary_sensor::BinarySensor *connected_sensor_{};
  ReplyParser parser_;
  uint8_t network_state_{0};
  uint32_t poll_interval_{1000}, next_poll_{0}, sent_at_{0}, last_reply_{0};
  bool waiting_{false}, reply_started_{false}, seen_reply_{false};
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
