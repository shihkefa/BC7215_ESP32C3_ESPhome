#pragma once
#include "esphome/core/component.h"
#include "esphome/components/web_server_base/web_server_base.h"
#include "esphome/components/web_server/web_server.h"
#include "esphome/components/bc7215a/bc7215a_climate.h"
#include <atomic>
#include <string_view>

namespace esphome::bc7215a_web {
class Portal : public Component, public AsyncWebHandler {
 public:
  Portal(web_server_base::WebServerBase *base, web_server::WebServer *server) : base_(base), server_(server) {}
  // Register before the captive portal's catch-all, even if Wi-Fi setup
  // activates fallback AP before WebServer::setup() runs.
  float get_setup_priority() const override { return setup_priority::WIFI + 2.0f; }
  void setup() override { base_->add_handler(this); }
  void request_manual_ap();
  void ap_tick();
  bool canHandle(AsyncWebServerRequest *request) const override;
  void handleRequest(AsyncWebServerRequest *request) override;
  void set_climate(bc7215a::BC7215AClimate *climate) { climate_ = climate; }
 protected:
  AsyncWebServerResponse *learned_config_(AsyncWebServerRequest *request);
  AsyncWebServerResponse *learned_code_(AsyncWebServerRequest *request);
  int schedule_learning_(AsyncWebServerRequest *request, std::string_view route);
  int schedule_wifi_(AsyncWebServerRequest *request);
  bool boot_ap_armed_{true};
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
