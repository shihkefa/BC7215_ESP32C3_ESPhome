#pragma once
#include "esphome/core/component.h"
#include "esphome/components/web_server_base/web_server_base.h"
#include "esphome/components/web_server/web_server.h"
#include "esphome/components/wifi/wifi_component.h"
#include "esphome/components/bc7215a/bc7215a_climate.h"
#include "esphome/components/bc7215a/gen2_brightness.h"
#include "esphome/components/bc7215a/radio_power.h"
#include <atomic>
#include <string_view>

namespace esphome::sht4x { class RoomTemperature; }
namespace esphome::bc7215a_web {
class Portal : public Component, public AsyncWebHandler {
 public:
  Portal(web_server_base::WebServerBase *base, web_server::WebServer *server) : base_(base), server_(server) {}
  // Register before the captive portal's catch-all, even if Wi-Fi setup
  // activates fallback AP before WebServer::setup() runs.
  float get_setup_priority() const override { return setup_priority::WIFI + 2.0f; }
  void setup() override;
  bool start_boot_ap();
  void toggle_wifi();
  void request_manual_ap();
  void ap_tick();
  uint8_t led_brightness() const { return led_level_.load(); }
  // Run on the ESPHome loop after BLE transport and session checks.
  bool ble_join_wifi(const char *ssid, const char *psk);
  bool ble_set_power(uint8_t wifi, uint8_t ble);
  bool ble_set_brightness(uint8_t level);
  uint8_t ble_profile() const { return profile_.load(); }
  uint8_t ble_wifi_status() const;  // 0 off, 1 idle, 2 trying, 3 connected, 4 failed
  bool canHandle(AsyncWebServerRequest *request) const override;
  void handleRequest(AsyncWebServerRequest *request) override;
  void set_climate(bc7215a::BC7215AClimate *climate) { climate_ = climate; }
  void set_room_temperature(sht4x::RoomTemperature *room) { room_ = room; }
 protected:
  void temperature_request_(AsyncWebServerRequest *request);
  sht4x::RoomTemperature *room_{nullptr};
  std::atomic<bool> saving_offset_{false}, offset_failed_{false};
  AsyncWebServerResponse *learned_config_(AsyncWebServerRequest *request);
  AsyncWebServerResponse *learned_code_(AsyncWebServerRequest *request);
  int schedule_learning_(AsyncWebServerRequest *request, std::string_view route);
  int schedule_wifi_(AsyncWebServerRequest *request);
  static bool valid_wifi_(std::string_view ssid, std::string_view password);
  bool try_wifi_(uint32_t session, const char *ssid, const char *password);
  void restore_wifi_();
  bool accept_wifi_();
  bool save_wifi_switch_(bool enabled);
  void stop_wifi_();
  void enable_provisioning_();
  bool save_power_(uint8_t profile);
  bool save_led_(uint8_t level);
  std::atomic<uint8_t> led_level_{gen2::DEFAULT_BRIGHTNESS};
  std::atomic<bool> saving_led_{false}, led_failed_{false};
  void power_tick_();
  std::atomic<uint8_t> profile_{bc7215a::radio_power::DEFAULT_WIFI_LEVEL}; // BLE is fixed at index 0.
  std::atomic<bool> saving_power_{false}, save_failed_{false}, wifi_tx_error_{false};
  bool last_sta_up_{false};
  bool logged_radios_{false};
  uint32_t last_radio_log_{0};
  bool wifi_joined_{false};  // Saved configuration or confirmed STA join.
  bool wifi_allowed_{true};  // Persistent SW2 choice, independent of STA credentials.
  bool boot_ap_pending_{false};
  std::atomic<uint32_t> wifi_session_{0};  // Invalidate queued HTTP work when a window changes.
  wifi::SavedWifiSettings previous_wifi_{};
  uint32_t trial_since_{0};
  bool trial_{false}, wait_disconnect_{false}, trial_failed_{false};
  bool ap_timed_{false};
  bool online_window_{false};
  bool closing_{false};
  uint32_t ap_since_{0};
  bc7215a::BC7215AClimate *climate_{nullptr};
  std::atomic<bool> learned_request_pending_{false};
  web_server_base::WebServerBase *base_;
  web_server::WebServer *server_;
};
}
