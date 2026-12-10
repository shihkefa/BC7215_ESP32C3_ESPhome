#include "portal.h"
#include "esphome/core/application.h"
#include "esphome/components/wifi/wifi_component.h"
#include "esphome/components/json/json_util.h"
#include <memory>
#include <new>

namespace esphome::bc7215a_web {
namespace {
constexpr std::string_view ROUTES[] = {
    "/", "/learn", "/learn/", "/0.js", "/0.css",
    "/learned/config", "/learned/code", "/learned/start", "/learned/bind",
    "/learned/cancel", "/learned/source", "/learned/delete",
    "/provision/config", "/provision/save", "/wifi", "/generate_204",
    "/hotspot-detect.html", "/connecttest.txt", "/ncsi.txt"};

// Return a view into the constant table. Release the URI scratch space before
// dispatching to ESPHome or formatting any response on the small IDF httpd stack.
[[gnu::noinline]] std::string_view route_for(AsyncWebServerRequest *request) {
  char buffer[AsyncWebServerRequest::URL_BUF_SIZE];
  const auto uri = request->url_to(buffer);
  const std::string_view path(uri.c_str(), uri.size());
  for (const auto route : ROUTES)
    if (path == route) return route;
  return {};
}

// ESPHome's IDF adapter maps unlisted status codes to 500. Set the IDF
// status line after the adapter initializes the empty response.
AsyncWebServerResponse *error_response(AsyncWebServerRequest *request, const char *status_line) {
  auto *response = request->beginResponse(500, "text/plain");
  httpd_resp_set_status(*request, status_line);
  return response;
}

const char *post_error(AsyncWebServerRequest *request) {
  if (request->method() != HTTP_POST) return "405 Method Not Allowed";
  const auto marker = request->get_header("X-BC7215-Request");
  if (!marker.has_value() || *marker != "1") return "403 Forbidden";
  const auto origin = request->get_header("Origin");
  if (origin.has_value()) {
    const auto host = request->get_header("Host");
    if (!host.has_value() || *origin != "http://" + *host) return "403 Forbidden";
  }
  return nullptr;
}

bool number(const std::string &text, unsigned maximum, unsigned &result) {
    if (text.empty() || text.size() > 10) return false;
    result = 0;
    for (char c : text) {
      if (c < '0' || c > '9' || unsigned(c - '0') > maximum || result > (maximum - unsigned(c - '0')) / 10)
        return false;
      result = result * 10 + c - '0';
    }
    return result <= maximum;
}

AsyncWebServerResponse *json_response(AsyncWebServerRequest *request, const JsonDocument &document) {
  if (document.overflowed()) return error_response(request, "503 Service Unavailable");
  // Serialize into a heap-backed string. beginResponse owns its copy when the
  // document and its builder's locals are released before the HTTP send.
  std::string body;
  body.reserve(measureJson(document));
  serializeJson(document, body);
  auto *response = request->beginResponse(200, "application/json", body);
  response->addHeader("Cache-Control", "no-store");
  return response;
}

[[gnu::noinline]] AsyncWebServerResponse *provision_config(AsyncWebServerRequest *request) {
  // Read cached scans: active scanning while AP clients provision can disrupt
  // their connection. The initial full scan is retained by code generation.
  JsonDocument document;
  auto root = document.to<JsonObject>();
  root["local_url"] = "http://" + App.get_name() + ".local/";
  root["connected"] = wifi::global_wifi_component->is_connected();
  auto aps = root["aps"].to<JsonArray>();
  {
    wifi::ScanResultsLock lock(wifi::global_wifi_component);
    unsigned count = 0;
    for (const auto &scan : wifi::global_wifi_component->get_scan_result()) {
      if (scan.get_is_hidden() || count >= 24) continue;
      auto ap = aps.add<JsonObject>();
      ap["ssid"] = scan.get_ssid();
      ap["rssi"] = scan.get_rssi();
      ap["lock"] = scan.get_with_auth();
      count++;
    }
  }
  return json_response(request, document);
}
}  // namespace

bool Portal::canHandle(AsyncWebServerRequest *request) const { return !route_for(request).empty(); }

void Portal::handleRequest(AsyncWebServerRequest *request) {
  const auto route = route_for(request);
  if (route.empty()) { request->send(404); return; }
  if (route == "/" || route == "/0.js" || route == "/0.css") {
    // Keep the upstream static asset and origin handling. Its URI scratch
    // buffer no longer nests inside a second Portal URI buffer.
    server_->handleRequest(request);
    return;
  }
  if (route == "/learn" || route == "/learn/") {
    if (request->method() != HTTP_GET) { request->send(error_response(request, "405 Method Not Allowed")); return; }
    auto *response = request->beginResponse(200, "text/html; charset=utf-8",
                                            ESPHOME_WEBSERVER_INDEX_HTML, ESPHOME_WEBSERVER_INDEX_HTML_SIZE);
    response->addHeader("Cache-Control", "no-store");
    request->send(response);
    return;
  }
  if (route == "/provision/config") {
    if (request->method() == HTTP_GET) request->send(provision_config(request));
    else request->send(error_response(request, "405 Method Not Allowed"));
    return;
  }
  if (route == "/provision/save") {
    if (const char *error = post_error(request)) { request->send(error_response(request, error)); return; }
    if (schedule_wifi_(request) == 400) request->send(400, "text/plain", "Invalid SSID or password length");
    else request->send(200, "application/json", "{\"accepted\":true}");
    return;
  }
  if (route.substr(0, 9) == "/learned/") {
    if (!climate_) { request->send(error_response(request, "503 Service Unavailable")); return; }
    if (route == "/learned/config" || route == "/learned/code") {
      if (request->method() != HTTP_GET) { request->send(error_response(request, "405 Method Not Allowed")); return; }
      auto *response = route == "/learned/config" ? learned_config_(request) : learned_code_(request);
      request->send(response);
      return;
    }
    if (const char *error = post_error(request)) { request->send(error_response(request, error)); return; }
    const int status = schedule_learning_(request, route);
    if (status == 200) request->send(200, "application/json", "{\"accepted\":true}");
    else request->send(status);
    return;
  }
  request->redirect("/#wifi");
}

[[gnu::noinline]] int Portal::schedule_wifi_(AsyncWebServerRequest *request) {
  const auto ssid = request->arg("ssid");
  const auto password = request->arg("psk");
  if (ssid.empty() || ssid.size() > 32 || password.size() > 64 ||
      (!password.empty() && password.size() < 8)) {
    return 400;
  }
  this->set_timeout("save_wifi", 300, [ssid, password]() {
    auto *network = wifi::global_wifi_component;
    if (network->is_ap_active()) {
      // Keep the provisioning AP alive if the new credentials are wrong.
      // Start before saving so save_wifi_sta()'s cooldown shortcut cannot
      // launch a second connection attempt in the normal success path.
      wifi::WiFiAP station;
      station.set_ssid(ssid.c_str());
      station.set_password(password.c_str());
      network->set_sta(station);
      network->start_connecting(station);
      network->save_wifi_sta(ssid.c_str(), password.c_str());
    } else {
      // Match ESPHome's wifi.configure lifecycle. Merely saving credentials
      // while connected leaves the device on the previous network.
      network->disable();
      network->save_wifi_sta(ssid.c_str(), password.c_str());
      network->enable();
    }
  });
  return 200;
}

[[gnu::noinline]] AsyncWebServerResponse *Portal::learned_config_(AsyncWebServerRequest *request) {
  using namespace bc7215a;
  const auto state = climate_->learned_status();
  JsonDocument document;
  auto root = document.to<JsonObject>();
  root["source"] = state.source; root["count"] = state.count;
  root["capacity"] = LEARNED_CAPACITY; root["revision"] = state.revision;
  root["learning"] = state.learning; root["sample_received"] = state.sample_received;
  root["remote_id"] = state.model.remote_id; root["learning_slot"] = state.learning_slot;
  root["manageable"] = state.manageable && !learned_request_pending_;
  root["ir_fault"] = state.ir_fault;
  auto profiles = root["profiles"].to<JsonArray>();
  for (unsigned i = 0; i < BC7215AClimate::factory_profile_count(); i++) {
    const auto &profile = BC7215AClimate::factory_profile(i); auto entry = profiles.add<JsonObject>();
    entry["source"] = profile.id; entry["name"] = profile.name;
  }
  // 301 objects consume too much transient JSON heap beside Matter. Slot
  // indices deterministically encode each setting; publish a 76-char bitmap.
  root["slot_bits"] = state.slot_bits;
  return json_response(request, document);
}

[[gnu::noinline]] AsyncWebServerResponse *Portal::learned_code_(AsyncWebServerRequest *request) {
  using namespace bc7215a;
  unsigned slot;
  if (!number(request->arg("slot"), LEARNED_CAPACITY - 1, slot)) { return request->beginResponse(400, "text/plain", ""); }
  if (!climate_->can_manage_codes()) { return request->beginResponse(409, "text/plain", ""); }
  std::unique_ptr<LearnedRecord> record(new (std::nothrow) LearnedRecord());
  if (!record) { return error_response(request, "503 Service Unavailable"); }
  if (!climate_->read_learned_code(slot, *record)) { return request->beginResponse(404, "text/plain", ""); }
  auto hex = [](const uint8_t *data, size_t count) {
    static const char digits[] = "0123456789abcdef";
    std::string result; result.reserve(count * 2);
    for (size_t i = 0; i < count; i++) { result += digits[data[i] >> 4]; result += digits[data[i] & 15]; }
    return result;
  };
  JsonDocument document;
  auto root = document.to<JsonObject>();
  root["power"] = bool(record->key.power); root["mode"] = record->key.mode;
  root["temperature"] = record->key.temperature; root["fan"] = record->key.fan;
  auto segments = root["segments"].to<JsonArray>();
  for (unsigned i = 0; i < record->raw.count; i++) {
    auto entry = segments.add<JsonObject>(); entry["status"] = record->raw.status[i];
    entry["bits"] = record->raw.data[i].bitLen;
    entry["format"] = hex(reinterpret_cast<const uint8_t *>(&record->raw.format[i]), 33);
    entry["data"] = hex(record->raw.data[i].data, (record->raw.data[i].bitLen + 7u) / 8);
  }
  return json_response(request, document);
}

[[gnu::noinline]] int Portal::schedule_learning_(AsyncWebServerRequest *request, std::string_view url) {
  using namespace bc7215a;
  const auto state = climate_->learned_status();
  if (learned_request_pending_ || (url == "/learned/cancel" ? !state.learning : !state.manageable)) {
    return 409;
  }
  unsigned mode = 0, temperature = 25, fan = 0, power = 0, value = 0;
  const std::string model_id = request->arg("remote_id");
  if (url == "/learned/start") {
    if (model_id != state.model.remote_id) { return 409; }
    if (!number(request->arg("mode"), 4, mode) || !number(request->arg("temperature"), 30, temperature) || temperature < 16 ||
        !number(request->arg("fan"), 3, fan) || !number(request->arg("power"), 1, power)) { return 400; }
  } else if (url == "/learned/bind") {
    if (!BC7215AClimate::valid_remote_id(model_id) || !number(request->arg("adopt"), 1, value)) {
      return 400;
    }
    if (state.count && model_id != state.model.remote_id && (state.model.remote_id[0] || !value)) {
      return 409;
    }
  } else if (url == "/learned/source") {
    if (!number(request->arg("source"), 0x1fffffff, value)) { return 400; }
  } else if (url == "/learned/delete") {
    if (!number(request->arg("slot"), LEARNED_CAPACITY - 1, value)) { return 400; }
  } else if (url != "/learned/cancel") { return 404; }
  if (learned_request_pending_.exchange(true)) { return 409; }
  const std::string action(url);
  this->set_timeout("learned_command", 0, [this, action, mode, temperature, fan, power, value, model_id]() {
    if (action == "/learned/start") climate_->start_learning(mode, temperature, fan, power);
    else if (action == "/learned/bind") climate_->bind_learned_model(model_id, value != 0);
    else if (action == "/learned/cancel") climate_->cancel_learning();
    else if (action == "/learned/source") climate_->select_code_source(value);
    else if (action == "/learned/delete") climate_->delete_learned_code(value);
    learned_request_pending_ = false;
  });
  return 200;
}
}  // namespace esphome::bc7215a_web
