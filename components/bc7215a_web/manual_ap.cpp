#include "portal.h"
#include "esphome/core/application.h"
#include "esphome/core/log.h"
#include "esphome/components/wifi/wifi_component.h"
#include "esphome/components/captive_portal/captive_portal.h"
#include "esp_wifi.h"
#include <cstring>

namespace esphome::bc7215a_web {
namespace {
constexpr uint32_t AP_LIFETIME = 15U * 60U * 1000U;
}
void Portal::request_manual_ap() {
  auto *network = wifi::global_wifi_component;
  network->set_ap_timeout(0);
  boot_ap_armed_ = false;
  ap_since_ = millis();
  // A user may open the AP to replace a working Wi-Fi configuration.
  online_window_ = network->is_connected();
  ap_timed_ = true;
  closing_ = false;
  ap_tick();
}

void Portal::ap_tick() {
  auto *network = wifi::global_wifi_component;
  auto *portal = captive_portal::global_captive_portal;
  const bool rescue = portal && portal->is_active();
  const bool connected = network->is_connected();
  const uint32_t now = millis();
  // ESPHome starts the boot AP and DNS after 30 s of failed connection.
  // Consume that one automatic opportunity even if STA wins the race.
  if (boot_ap_armed_ && (connected || rescue)) {
    network->set_ap_timeout(0);
    boot_ap_armed_ = false;
  }
  if (rescue && !ap_timed_) {
    ap_timed_ = true;
    online_window_ = false;
    ap_since_ = now;
    ESP_LOGW("panel", "Boot AP active, http://192.168.4.1/wifi (max 15 min)");
  }
  if (!ap_timed_) return;
  if (uint32_t(now - ap_since_) >= AP_LIFETIME || (connected && !online_window_))
    closing_ = true;

  wifi_mode_t mode;
  if (esp_wifi_get_mode(&mode) != ESP_OK) return;
  if (closing_) {
    // Stop only the AP. Failed radio changes are retried on subsequent ticks.
    if ((mode == WIFI_MODE_APSTA || mode == WIFI_MODE_AP) &&
        esp_wifi_set_mode(WIFI_MODE_STA) != ESP_OK) return;
    if (rescue) portal->end();
    ap_timed_ = online_window_ = closing_ = false;
    ESP_LOGW("panel", "Provisioning AP closed");
    return;
  }
  // A connected station is allowed only for a manually requested window.
  if (mode != WIFI_MODE_STA) return;
  const auto ap = wifi::global_wifi_component->get_ap();
  const auto pass = ap.get_password();
  const auto &device = App.get_name();
  wifi_config_t config{};
  if (device.length() == 0 || device.length() > sizeof(config.ap.ssid) ||
      pass.size() < 8 || pass.size() > 63) {
    closing_ = true;
    ESP_LOGW("panel", "Invalid manual AP configuration");
    return;
  }
  memcpy(config.ap.ssid, device.c_str(), device.length());
  config.ap.ssid_len = device.length();
  memcpy(config.ap.password, pass.c_str(), pass.size());
  config.ap.authmode = WIFI_AUTH_WPA2_PSK;
  config.ap.pairwise_cipher = WIFI_CIPHER_TYPE_CCMP;
  config.ap.channel = 1;
  config.ap.max_connection = 4;
  config.ap.beacon_interval = 100;
  if (esp_wifi_set_mode(WIFI_MODE_APSTA) != ESP_OK) return;
  if (esp_wifi_set_config(WIFI_IF_AP, &config) != ESP_OK) {
    // Fail closed. Retry shutdown on the next tick if the radio was busy.
    closing_ = true;
    esp_wifi_set_mode(WIFI_MODE_STA);
    ESP_LOGW("panel", "Manual AP setup failed");
    return;
  }
  if (!connected && portal && !rescue) portal->start();
  ESP_LOGW("panel", "Manual AP active, http://192.168.4.1/wifi (max 15 min)");
}
}  // namespace esphome::bc7215a_web
