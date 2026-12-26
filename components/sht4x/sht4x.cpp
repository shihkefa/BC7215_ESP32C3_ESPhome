// ESPHome 2026.8.2 SHT4x, modified for BC7215 Gen2 v2.2.7 (see LICENSE).
#include "sht4x.h"
#include "serial_read.h"
#include "../bc7215a/radio_power.h"
#include "esphome/components/wifi/wifi_component.h"
#include <cmath>
#ifdef USE_LOGGER_UART_SELECTION_USB_SERIAL_JTAG
#include <driver/usb_serial_jtag.h>
#include <cstdio>
#endif
#include "esphome/core/hal.h"
#include "esphome/core/log.h"

namespace esphome::sht4x {

static const char *const TAG = "sht4x";

static const uint8_t MEASURECOMMANDS[] = {0xFD, 0xF6, 0xE0};
// USB-only commissioning diagnostics, bounded and non-blocking. Never
// print the serial number itself or send samples to other UARTs.
#ifdef USE_LOGGER_UART_SELECTION_USB_SERIAL_JTAG
template<typename... Args> static void usb_note(const char *format, Args... args) {
  if (!usb_serial_jtag_is_driver_installed() || !usb_serial_jtag_is_connected()) return;
  char line[104];
  const int n = std::snprintf(line, sizeof(line), format, args...);
  if (n > 0 && size_t(n) < sizeof(line))
    usb_serial_jtag_write_bytes(line, size_t(n), 0);
}
#else
template<typename... Args> static void usb_note(const char *, Args...) {}
#endif

// Conversion constants from SHT4x datasheet
static constexpr float TEMPERATURE_OFFSET = -45.0f;
static constexpr float TEMPERATURE_SPAN = 175.0f;
static constexpr float HUMIDITY_OFFSET = -6.0f;
static constexpr float HUMIDITY_SPAN = 125.0f;
static constexpr float RAW_MAX = 65535.0f;

void SHT4XComponent::read_serial_number_() {
  // Command 0x89 is itself the presence check. A transient write NACK
  // must not permanently disable the measurement loop at startup.
  const auto result = gen2_sht::read_serial(
      [this](uint8_t command) { return this->write_command(command); },
      []() { return micros(); },
      [](uint32_t ms) { delay(ms); },
      [](uint32_t us) { delayMicroseconds(us); },
      [this](uint16_t *words) { return this->read_data(words, 2); });
  this->serial_valid_ = result.valid;
  this->serial_number_ = result.value;
  if (result.valid) {
    usb_note("[SHT40] serial OK crc=2/2 attempt=%u wait_us=%lu\r\n",
             unsigned(result.attempts), (unsigned long) result.wait_us);
  } else {
    ESP_LOGW(TAG, "SHT40 serial unavailable after %u attempts (err=%d); continuing measurements",
             unsigned(result.attempts), int(this->last_error_));
  }
}

void SHT4XComponent::setup() {
  this->read_serial_number_();

  if (std::isfinite(this->duty_cycle_) && this->duty_cycle_ > 0.0f) {
    this->heater_interval_ = static_cast<uint32_t>(static_cast<uint16_t>(this->heater_time_) / this->duty_cycle_);
    ESP_LOGD(TAG, "Heater interval: %" PRIu32, this->heater_interval_);

    if (this->heater_power_ == SHT4X_HEATERPOWER_HIGH) {
      if (this->heater_time_ == SHT4X_HEATERTIME_LONG) {
        this->heater_command_ = 0x39;
      } else {
        this->heater_command_ = 0x32;
      }
    } else if (this->heater_power_ == SHT4X_HEATERPOWER_MED) {
      if (this->heater_time_ == SHT4X_HEATERTIME_LONG) {
        this->heater_command_ = 0x2F;
      } else {
        this->heater_command_ = 0x24;
      }
    } else {
      if (this->heater_time_ == SHT4X_HEATERTIME_LONG) {
        this->heater_command_ = 0x1E;
      } else {
        this->heater_command_ = 0x15;
      }
    }
    ESP_LOGD(TAG, "Heater command: %x", this->heater_command_);
  }
}

void SHT4XComponent::dump_config() {
  ESP_LOGCONFIG(TAG,
                "SHT4x:\n"
                "  Serial number: %08" PRIx32,
                this->serial_number_);

  LOG_I2C_DEVICE(this);
  if (this->is_failed()) {
    ESP_LOGE(TAG, ESP_LOG_MSG_COMM_FAIL);
  }
}

void SHT4XComponent::measurement_failed_() {
  // Keep the last good sample for two transient failures only. Notify all
  // clients once per outage; subsequent polls can recover without a reboot.
  if (consecutive_misses_ >= 3 || ++consecutive_misses_ < 3) return;
  if (temp_sensor_) temp_sensor_->publish_state(NAN);
  if (humidity_sensor_) humidity_sensor_->publish_state(NAN);
  ESP_LOGW(TAG, "SHT40 readings stale after 3 failures");
}

void SHT4XComponent::update() {
  // Send command
  if (!this->write_command(MEASURECOMMANDS[this->precision_])) {
    // Warning will be printed only if warning status is not set yet
    this->status_set_warning(LOG_STR("Failed to send measurement command"));
    measurement_failed_();
    return;
  }

  this->set_timeout(10, [this]() {
    uint16_t buffer[2];

    // Read measurement
    if (!this->read_data(buffer, 2)) {
      // Using ESP_LOGW to force the warning to be printed
      ESP_LOGW(TAG, "Sensor read failed");
      this->status_set_warning();
      measurement_failed_();
      return;
    }

    consecutive_misses_ = 0;
    this->status_clear_warning();

    // Reuse each CRC-checked 30 s sample for an offline USB thermal trace.
    const float raw_temp = TEMPERATURE_OFFSET + TEMPERATURE_SPAN * static_cast<float>(buffer[0]) / RAW_MAX;
    // Compensate once before fan-out. Never adjust humidity or AC setpoints.
    auto *network = wifi::global_wifi_component;
    const float temp = raw_temp + bc7215a::radio_power::temperature_offset_c(network && !network->is_disabled());
    const float rh = HUMIDITY_OFFSET + HUMIDITY_SPAN * static_cast<float>(buffer[1]) / RAW_MAX;
    if (this->temp_sensor_ != nullptr) this->temp_sensor_->publish_state(temp);
    if (this->humidity_sensor_ != nullptr) this->humidity_sensor_->publish_state(rh);
    ++this->usb_samples_;
    usb_note("[SHT40] sample=%lu ms=%lu T=%.2f RH=%.2f crc=2/2 serial_ok=%u raw_T=%.2f\r\n",
             (unsigned long) this->usb_samples_, (unsigned long) millis(),
             double(temp), double(rh), unsigned(this->serial_valid_), double(raw_temp));

    // Fire heater after measurement to maximize cooldown time before the next reading.
    // The heater command produces a measurement that we don't need (datasheet 4.9).
    if (this->heater_interval_ > 0) {
      uint32_t now = millis();
      if (now - this->last_heater_millis_ >= this->heater_interval_) {
        ESP_LOGD(TAG, "Heater turning on");
        if (this->write_command(this->heater_command_)) {
          this->last_heater_millis_ = now;
        }
      }
    }
  });
}

}  // namespace esphome::sht4x
