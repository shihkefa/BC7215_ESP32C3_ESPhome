#include "portal.h"
#include "esphome/core/application.h"
#include "esphome/core/log.h"
#include "esphome/core/preferences.h"
#include "esphome/components/wifi/wifi_component.h"
#include "esphome/components/captive_portal/captive_portal.h"
#include "esp_wifi.h"
#include "esp_bt.h"
#include "esphome/components/bc7215a/radio_power.h"
#include <cstring>

namespace esphome::bc7215a_web {
namespace {
// ESPHome always has a build-time station (the placeholder on factory
// images). Only a saved user record counts while a router is unreachable.
bool saved_network(wifi::SavedWifiSettings &stored) {
  if (!global_preferences) return false;
  return global_preferences->load_from_key(App.get_config_version_hash(),
      reinterpret_cast<uint8_t *>(&stored), sizeof(stored)) && stored.ssid[0] &&
      std::memchr(stored.ssid, 0, sizeof(stored.ssid)) &&
      std::memchr(stored.password, 0, sizeof(stored.password)) &&
      std::strcmp(stored.ssid, "YOUR_2.4G_WIFI") != 0;
}
constexpr uint32_t AP_LIFETIME = 15U * 60U * 1000U;
constexpr uint32_t LAN_TRIAL = 60000U;
}
namespace power=bc7215a::radio_power;
constexpr uint32_t POWER_KEY = 0x7215F201u;
constexpr uint32_t LED_KEY = 0x7215F202u;
constexpr uint32_t LED_TAG = 0x4C450100u;  // low byte = duty in percent, zero is a real setting
constexpr uint32_t POWER_TAG = 0x52500100u;  // version & marker, low byte is a 3x3 profile
void Portal::setup() {
  uint32_t stored=0;
  if (global_preferences && global_preferences->make_preference<uint32_t>(LED_KEY,true).load(&stored)
      && (stored & 0xFFFFFF00u) == LED_TAG && gen2::valid_brightness(stored & 0xFFu)) {
    led_level_ = uint8_t(stored);
  }
  if (global_preferences && global_preferences->make_preference<uint32_t>(POWER_KEY,true).load(&stored)
      && stored>=POWER_TAG && stored<POWER_TAG+9) {
    profile_=uint8_t((stored-POWER_TAG)%3);  // Retain Wi-Fi from legacy dual-radio profiles.
  }
  const auto profile=profile_.load();
  power::wifi_level=profile%3;
  // Set the ESPHome limit before the first STA scan. No driver is started here.
  wifi::global_wifi_component->set_output_power(power::WIFI_DBM[profile%3]);
  // DATA priority has already migrated credentials. Wi-Fi setup runs next.
  // A saved station retries even when the router is down. Only SW2 starts AP.
  wifi_joined_ = saved_network(previous_wifi_);
  if (!wifi_joined_) previous_wifi_ = {};
  wifi::global_wifi_component->set_enable_on_boot(wifi_joined_);
  base_->add_handler(this);
}

bool Portal::save_led_(uint8_t level) {
  if (!global_preferences || !gen2::valid_brightness(level)) return false;
  if (level==led_level_.load() && !led_failed_.load()) return true;
  const uint32_t value=LED_TAG | level;
  auto pref=global_preferences->make_preference<uint32_t>(LED_KEY,true);
  if (!pref.save(&value) || !global_preferences->sync()) return false;
  led_level_=level;
  return true;
}

bool Portal::ble_set_brightness(uint8_t level) {
  if (!gen2::valid_brightness(level) || saving_led_.exchange(true)) return false;
  const bool ok = save_led_(level);
  led_failed_ = !ok;
  saving_led_ = false;
  return ok;
}

bool Portal::ble_set_power(uint8_t wifi, uint8_t ble) {
  if (wifi > 2 || ble > 2 || saving_power_.exchange(true)) return false;
  const bool ok = save_power_(uint8_t(wifi + 3 * ble));
  save_failed_ = !ok;
  saving_power_ = false;
  return ok;
}

bool Portal::save_power_(uint8_t profile) {
  if (profile>=9 || !global_preferences) return false;
  profile%=3;  // Legacy Web/BLE clients may still submit both levels. Only Wi-Fi is configurable.
  const uint32_t value=POWER_TAG+profile;
  const auto prev=profile_.load();
  if (profile!=prev || save_failed_) {
    auto pref=global_preferences->make_preference<uint32_t>(POWER_KEY,true);
    if (!pref.save(&value) || !global_preferences->sync()) return false;
  }
  auto *network=wifi::global_wifi_component;
  const int8_t dbm=power::WIFI_DBM[profile%3];
  network->set_output_power(dbm);
  if (!network->is_disabled() && (prev%3!=profile%3 || wifi_tx_error_))
    wifi_tx_error_=esp_wifi_set_max_tx_power(int8_t(4*dbm))!=ESP_OK;
  power::wifi_level=profile%3;
  profile_=profile;
  return true;
}

void Portal::power_tick_() {
  auto *network=wifi::global_wifi_component;
  const bool off=network->is_disabled();
  const bool up=!off && network->is_connected();
  if (up && !trial_) trial_failed_ = false;
  if (up != last_sta_up_)
    ESP_LOGW("panel", "Wi-Fi station %s", up ? "connected" : "disconnected");
  if (up && !last_sta_up_)
    wifi_tx_error_=esp_wifi_set_max_tx_power(int8_t(4*power::WIFI_DBM[profile_.load()%3]))!=ESP_OK;
  last_sta_up_=up;
  const uint32_t now=millis();
  if (!logged_radios_ || uint32_t(now-last_radio_log_)>=60000u) {
    logged_radios_=true;
    last_radio_log_=now;
    wifi_mode_t mode=WIFI_MODE_NULL;
    const auto err=esp_wifi_get_mode(&mode);
    const auto bt=esp_bt_controller_get_status();
    const char *wifi_state=err==ESP_ERR_WIFI_NOT_INIT ? "uninit" :
        err!=ESP_OK ? "unknown" : mode==WIFI_MODE_NULL ? "null" : "enabled";
    const char *ble_state=bt==ESP_BT_CONTROLLER_STATUS_IDLE ? "idle" :
        bt==ESP_BT_CONTROLLER_STATUS_INITED ? "init" : "enabled";
    ESP_LOGW("panel","RADIO ms=%lu wifi_disabled=%u driver=%s bt=%s tx_index=%u,%u",
             (unsigned long)now,unsigned(off),wifi_state,ble_state,unsigned(profile_.load()%3),unsigned(power::ble));
  }
}

uint8_t Portal::ble_wifi_status() const {
  auto *network = wifi::global_wifi_component;
  if (network && !network->is_disabled()) {
    if (trial_) return 2;  // The previous STA may still be reported as connected.
    if (network->is_connected()) return 3;
    return trial_failed_ ? 4 : 1;
  }
  return trial_failed_ ? 4 : 0;
}

bool Portal::ble_join_wifi(const char *ssid, const char *psk) {
  auto *network = wifi::global_wifi_component;
  if (!network || !ssid || !psk || !valid_wifi_({ssid, strnlen(ssid, 33)}, {psk, strnlen(psk, 65)}) ||
      closing_ || (ap_timed_ && uint32_t(millis() - ap_since_) >= AP_LIFETIME)) return false;
  // enable() reloads the saved STA. Apply the trial credentials only afterwards.
  // A direct request does not start a hotspot or extend an existing AP window.
  if (network->is_disabled()) {
    network->set_ap_timeout(0);
    network->enable();
  }
  // A delayed web submission from before this request may no longer replace it.
  return try_wifi_(++wifi_session_, ssid, psk);
}

bool Portal::try_wifi_(uint32_t session, const char *ssid, const char *password) {
  auto *network = wifi::global_wifi_component;
  const uint32_t now = millis();
  if (session != wifi_session_.load() || network->is_disabled() || closing_ ||
      (ap_timed_ && uint32_t(now - ap_since_) >= AP_LIFETIME)) return false;

  // enable() reloads preferences, so use the live STA directly. Keep both
  // the saved network and the original AP deadline through every correction.
  const auto current = network->get_sta();
  const auto old_ssid = current.get_ssid();
  const auto old_password = current.get_password();
  if (!trial_ && !wifi_joined_ && !old_ssid.empty() && old_ssid.size() < sizeof(previous_wifi_.ssid) &&
      old_password.size() < sizeof(previous_wifi_.password)) {
    std::memcpy(previous_wifi_.ssid, old_ssid.c_str(), old_ssid.size() + 1);
    std::memcpy(previous_wifi_.password, old_password.c_str(), old_password.size() + 1);
  }
  const bool same = !std::strcmp(old_ssid.c_str(), ssid) && !std::strcmp(old_password.c_str(), password);
  if (trial_ && same) return true;  // Preserve the disconnect guard and the deadline.
  online_window_ = false;
  trial_failed_ = false;
  trial_ = true;
  trial_since_ = now;
  // ESPHome caches is_connected() until the Wi-Fi loop handles the event.
  // In particular a password change can leave the same SSID visible.
  wait_disconnect_ = network->is_connected();
  if (wait_disconnect_ && same) {
    wait_disconnect_ = false;
    return true;
  }
  wifi::WiFiAP station;
  station.set_ssid(ssid);
  station.set_password(password);
  network->set_sta(station);
  network->start_connecting(station);
  return true;
}

void Portal::restore_wifi_() {
  trial_ = wait_disconnect_ = false;
  trial_failed_ = true;
  wifi::WiFiAP station;
  station.set_ssid(previous_wifi_.ssid[0] ? previous_wifi_.ssid : "YOUR_2.4G_WIFI");
  station.set_password(previous_wifi_.password);
  auto *network = wifi::global_wifi_component;
  network->set_sta(station);
  if (wifi_joined_) network->start_connecting(station);
  else if (!ap_timed_) {
    // A failed first STA-only join has no saved network to retry.
    ++wifi_session_;
    network->disable();
  }
}

bool Portal::accept_wifi_() {
  auto *network = wifi::global_wifi_component;
  const auto sta = network->get_sta();
  char actual[wifi::SSID_BUFFER_SIZE];
  const auto ssid = sta.get_ssid();
  const auto password = sta.get_password();
  if (ssid.empty() || std::strcmp(ssid.c_str(), "YOUR_2.4G_WIFI") == 0 ||
      std::strcmp(network->wifi_ssid_to(actual), ssid.c_str()) != 0) return false;
  // save_wifi_sta() returns void. Verify the synchronized record before
  // changing the fallback or reporting a successful configuration.
  wifi::SavedWifiSettings check{};
  if (wifi_joined_ && saved_network(check) && !std::strcmp(check.ssid, ssid.c_str()) &&
      !std::strcmp(check.password, password.c_str())) {
    previous_wifi_ = check;
    trial_ = trial_failed_ = false;
    return true;
  }
  network->save_wifi_sta(ssid.c_str(), password.c_str());
  if (!saved_network(check) || std::strcmp(check.ssid, ssid.c_str()) ||
      std::strcmp(check.password, password.c_str())) {
    ESP_LOGW("panel", "Wi-Fi settings write failed");
    restore_wifi_();
    if (!wifi_joined_ && ap_timed_) {
      closing_ = true;
      ++wifi_session_;
    }
    return false;
  }
  previous_wifi_ = check;
  trial_ = false;
  trial_failed_ = false;
  wifi_joined_ = true;
  return true;
}

void Portal::request_manual_ap() {
  auto *network = wifi::global_wifi_component;
  trial_failed_ = false;
  network->set_ap_timeout(0);
  if (network->is_disabled()) {
    network->enable();
    ESP_LOGW("panel", "SW2: Wi-Fi enabled, starting 15 min provisioning window");
  }
  ap_since_ = millis();
  ++wifi_session_;
  // A user may open the AP to replace a working Wi-Fi configuration.
  online_window_ = !trial_ && network->is_connected();
  ap_timed_ = true;
  closing_ = false;
  ap_tick();
}

void Portal::ap_tick() {
  this->power_tick_();
  auto *network = wifi::global_wifi_component;
  if ((!ap_timed_ && !trial_) || network->is_disabled()) return;
  auto *portal = captive_portal::global_captive_portal;
  const bool rescue = portal && portal->is_active();
  const uint32_t now = millis();
  const bool expired = ap_timed_ && uint32_t(now - ap_since_) >= AP_LIFETIME;
  bool connected = network->is_connected();
  if (!connected) wait_disconnect_ = false;
  if (trial_ && (expired || closing_ || (!ap_timed_ && uint32_t(now - trial_since_) >= LAN_TRIAL))) {
    restore_wifi_();
    connected = false;
  } else if (connected && (trial_ || !wifi_joined_)) {
    connected = !wait_disconnect_ && !expired && !closing_ && accept_wifi_();
  }
  if (!ap_timed_) return;
  if (!closing_ && (expired || (connected && !online_window_))) {
    closing_ = true;
    ++wifi_session_;
  }

  wifi_mode_t mode;
  const bool have_mode = esp_wifi_get_mode(&mode) == ESP_OK;
  if (closing_) {
    // At first-join expiry shut down both STA and AP, including a failed
    // adapter initialization. Do not leave a pending scan trying forever.
    if (!wifi_joined_) {
      if (rescue) portal->end();
      network->disable();
      ap_timed_ = online_window_ = closing_ = false;
      ESP_LOGW("panel", "Provisioning ended without a saved network: Wi-Fi and AP off");
      return;
    }
    if (!have_mode) return;
    // Stop only the AP. Failed radio changes are retried on subsequent ticks.
    if ((mode == WIFI_MODE_APSTA || mode == WIFI_MODE_AP) &&
        esp_wifi_set_mode(WIFI_MODE_STA) != ESP_OK) return;
    if (rescue) portal->end();
    ap_timed_ = online_window_ = closing_ = false;
    ESP_LOGW("panel", "Provisioning AP closed");
    return;
  }
  // A connected station is allowed only for a manually requested window.
  if (!have_mode || mode != WIFI_MODE_STA) return;
  const auto ap = wifi::global_wifi_component->get_ap();
  const auto pass = ap.get_password();
  const auto &device = App.get_name();
  wifi_config_t config{};
  if (device.length() == 0 || device.length() > sizeof(config.ap.ssid) ||
      pass.size() < 8 || pass.size() > 63) {
    if (trial_) restore_wifi_();
    ++wifi_session_;
    if (!wifi_joined_) network->disable();
    ap_timed_ = online_window_ = closing_ = false;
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
    ++wifi_session_;
    esp_wifi_set_mode(WIFI_MODE_STA);
    ESP_LOGW("panel", "Manual AP setup failed");
    return;
  }
  if (!connected && portal && !rescue) portal->start();
  ESP_LOGW("panel", "Manual AP active, http://192.168.4.1/wifi (max 15 min)");
}
}  // namespace esphome::bc7215a_web
