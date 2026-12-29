#include "portal.h"
#include "esphome/components/bc7215a/radio_power.h"
#include "esphome/components/sht4x/room_temperature.h"
#include <cstdio>
#include "esphome/core/application.h"
#include "esphome/components/wifi/wifi_component.h"
#include "esphome/components/json/json_util.h"
#include <memory>
#include <new>

namespace esphome::bc7215a_web {
namespace {
constexpr std::string_view ROUTES[] = {
    "/", "/learn", "/learn/", "/0.js", "/0.css", "/ir/diagnostics",
    "/learned/config", "/learned/code", "/learned/start", "/learned/bind",
    "/learned/cancel", "/learned/source", "/learned/delete",
    "/panel/brightness", "/sensor/temperature-offset", "/radio/power", "/provision/config", "/provision/save", "/wifi", "/generate_204",
    "/hotspot-detect.html", "/connecttest.txt", "/ncsi.txt", "/wifisave", "/config.json"};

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

bool number(std::string_view text, unsigned maximum, unsigned &result) {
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

[[gnu::noinline]] AsyncWebServerResponse *ir_snapshot(AsyncWebServerRequest *request, bc7215a::BC7215AClimate *ac) {
  const auto d = ac->ir_diagnostics();
  JsonDocument document;
  auto root = document.to<JsonObject>();
  root["seq"]=d.seq; root["uptime_ms"]=d.uptime_ms; root["profile"]=d.profile;
  root["paired"]=d.paired; root["source"]=d.source; root["phase"]=d.phase;
  root["result"]=d.result; root["bits"]=d.bits; root["status"]=d.status;
  root["signature"]=d.signature; root["segments"]=d.segments; root["recovered"]=d.recovered;
  root["temperature"]=d.temperature; root["mode"]=d.mode; root["fan"]=d.fan; root["power"]=d.power;
  return json_response(request, document);
}

[[gnu::noinline]] AsyncWebServerResponse *provision_config(AsyncWebServerRequest *request) {
  // Read cached scans: active scanning while AP clients provision can disrupt
  // their connection. The initial full scan is retained by code generation.
  JsonDocument document;
  auto root = document.to<JsonObject>();
  root["local_url"] = "http://" + App.get_name() + ".local/";
  auto *network = wifi::global_wifi_component;
  root["connected"] = network && !network->is_disabled() && network->is_connected();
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

void Portal::temperature_request_(AsyncWebServerRequest *request) {
  using Room = sht4x::RoomTemperature;
  if (!room_) { request->send(error_response(request, "503 Service Unavailable")); return; }
  if (request->method() == HTTP_GET) {
    const bool busy = saving_offset_.load();
    char body[96];
    std::snprintf(body, sizeof body, "{\"centi\":%d,\"default_centi\":%d,\"busy\":%u,\"error\":%u}",
                  room_->offset_centi(), Room::DEFAULT_CENTI, unsigned(busy), unsigned(offset_failed_.load()));
    auto *response = request->beginResponse(200, "application/json", body);
    response->addHeader("Cache-Control", "no-store");
    request->send(response);
    return;
  }
  if (const char *error = post_error(request)) { request->send(error_response(request, error)); return; }
  const auto arg = request->arg("centi");
  std::string_view digits(arg);
  const bool negative = !digits.empty() && digits.front() == '-';
  if (negative) digits.remove_prefix(1);
  unsigned magnitude;
  if (!number(digits, Room::LIMIT_CENTI, magnitude) ||
      (digits.front() == '0' && (negative || digits.size() > 1))) {
    request->send(400);
    return;
  }
  if (saving_offset_.exchange(true)) { request->send(error_response(request, "409 Conflict")); return; }
  const int centi = negative ? -int(magnitude) : int(magnitude);
  this->set_timeout("save_temperature", 100, [this, centi]() {
    offset_failed_ = !room_->save(centi);
    saving_offset_ = false;
  });
  request->send(200, "application/json", "{\"accepted\":true}");
}

void Portal::handleRequest(AsyncWebServerRequest *request) {
  const auto route = route_for(request);
  if (route.empty()) { request->send(404); return; }
  // The stock captive portal also accepts a GET that persists credentials
  // immediately. Never let that handler bypass the verified join flow.
  if (route == "/wifisave") {
    request->send(error_response(request, "405 Method Not Allowed"));
    return;
  }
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
  if (route == "/sensor/temperature-offset") {
    temperature_request_(request);
    return;
  }
  if (route == "/panel/brightness") {
    if (request->method()==HTTP_GET) {
      const bool busy=saving_led_.load();
      char body[64];
      std::snprintf(body,sizeof body,"{\"level\":%u,\"busy\":%u,\"error\":%u}",
                    unsigned(led_brightness()),unsigned(busy),unsigned(led_failed_.load()));
      auto *response=request->beginResponse(200,"application/json",body);
      response->addHeader("Cache-Control","no-store");
      request->send(response);
      return;
    }
    if (const char *error=post_error(request)) { request->send(error_response(request,error)); return; }
    const auto arg=request->arg("level");
    unsigned level=0;
    if ((arg.size()>1 && arg[0]=='0') || !number(arg,100,level) || !gen2::valid_brightness(level)) {
      request->send(400); return;
    }
    if (saving_led_.exchange(true)) { request->send(error_response(request,"409 Conflict")); return; }
    this->set_timeout("save_led",100,[this,level]() {
      led_failed_=!this->save_led_(uint8_t(level));
      saving_led_=false;
    });
    request->send(200,"application/json","{\"accepted\":true}");
    return;
  }
  if (route == "/radio/power") {
    if (request->method()==HTTP_GET) {
      const bool busy=saving_power_.load();
      const uint8_t profile=profile_.load();
      char body[120];
      std::snprintf(body,sizeof body,"{\"wifi\":%u,\"ble\":%u,\"busy\":%u,\"error\":%u,\"apply_error\":%u}",
          unsigned(profile%3),unsigned(profile/3),unsigned(busy),unsigned(save_failed_.load()),
          unsigned(wifi_tx_error_.load() || bc7215a::radio_power::ble_error.load()));
      auto *response=request->beginResponse(200,"application/json",body);
      response->addHeader("Cache-Control","no-store");
      request->send(response);
      return;
    }
    if (const char *error=post_error(request)) { request->send(error_response(request,error));return; }
    const auto wi=request->arg("wifi");
    const auto bt=request->arg("ble");
    if (wi.size()!=1 || bt.size()!=1 || wi[0]<'0' || wi[0]>'2' || bt[0]<'0' || bt[0]>'2') {
      request->send(400);return;
    }
    if (saving_power_.exchange(true)) {request->send(error_response(request,"409 Conflict"));return;}
    const uint8_t profile=uint8_t((wi[0]-'0')+3*(bt[0]-'0'));
    this->set_timeout("save_power",150,[this,profile]() {
      save_failed_=!this->save_power_(profile);
      saving_power_=false;
    });
    request->send(200,"application/json","{\"accepted\":true}");
    return;
  }
  if (route == "/ir/diagnostics") {
    if (request->method()!=HTTP_GET) request->send(error_response(request,"405 Method Not Allowed"));
    else if (!climate_) request->send(error_response(request,"503 Service Unavailable"));
    else request->send(ir_snapshot(request,climate_));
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

bool Portal::valid_wifi_(std::string_view ssid, std::string_view password) {
  if (ssid.empty() || ssid == "YOUR_2.4G_WIFI" || ssid.size() > 32 || password.size() > 64 ||
      ssid.find('\0') != std::string_view::npos || password.find('\0') != std::string_view::npos ||
      (password.size() == 64 && password.find_first_not_of("0123456789ABCDEFabcdef") != std::string_view::npos) ||
      (!password.empty() && password.size() < 8)) {
    return false;
  }
  return true;
}

[[gnu::noinline]] int Portal::schedule_wifi_(AsyncWebServerRequest *request) {
  const auto ssid = request->arg("ssid");
  const auto password = request->arg("psk");
  if (!valid_wifi_(ssid, password)) return 400;
  const auto session = wifi_session_.load();
  this->set_timeout("save_wifi", 300, [this, session, ssid, password]() {
    this->try_wifi_(session, ssid.c_str(), password.c_str());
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
