#pragma once
#include <cstdint>
#include "gen2_brightness.h"
#ifdef USE_ESP32
#include <atomic>
#include "esphome/components/i2c/i2c_bus.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_timer.h"
#endif

namespace esphome::gen2 {
enum class Mode : uint8_t { DARK, RED, GREEN, BOTH };
constexpr Mode panel_mode(bool sta, bool mijia) {
  return static_cast<Mode>((sta ? 1 : 0) | (mijia ? 2 : 0));
}
constexpr uint32_t BOOT_DARK_US = 1500000U;
constexpr uint32_t PERIOD_US = 8000U;
constexpr uint32_t COLOR_US = 2000000U;
struct Drive {
  uint8_t port;     // PCA9554 P0..3 are active-low. P4..7 remain inputs.
  uint32_t next_us;
};
// The worker fetches one coherent snapshot. Bits 0..1 select the centre
// pattern, 2..4 are IR pairing/selected and 12G joining, 8..15 hold duty.
constexpr uint32_t requested_bits(Mode mode, bool pairing, bool selected, bool joining, uint8_t level) {
  return uint32_t(mode) | (pairing ? 4U : 0U) | (selected ? 8U : 0U) |
         (joining ? 16U : 0U) | (uint32_t(level) << 8);
}
constexpr uint32_t MIN_EDGE_US = 550U;
// Only use this for the tip and tail of a fade. Distribute sub-minimum
// pulses over adjacent frames instead of issuing two back-to-back bus writes.
constexpr uint32_t pulse(uint32_t width, uint32_t frame, uint32_t span=MIN_EDGE_US) {
  const uint32_t order = (frame&1U)*8 + (frame&2U)*2 + (frame&4U)/2 + (frame&8U)/8;
  return width*32U > (2*order+1U)*span ? span : 0U;
}
constexpr uint32_t fade_width(uint32_t frame, uint32_t peak, uint32_t ir_edge) {
  const uint32_t u = frame < 125U ? frame : 250U - frame;
  const uint32_t smooth = u*u*(375U-2U*u);
  const uint32_t duty = uint32_t((uint64_t(peak)*smooth)/1953125U);
  if (duty < MIN_EDGE_US) return peak==PERIOD_US ? 0U : pulse(duty,frame);
  if (duty > PERIOD_US-MIN_EDGE_US) return PERIOD_US;
  // Merge coincident edges near a 50% peak (or when only 12G is
  // temporarily at full brightness). Keep the IR pulse width invariant.
  if (duty < ir_edge && ir_edge-duty < MIN_EDGE_US) return ir_edge-pulse(ir_edge-duty,frame);
  if (duty > ir_edge && duty-ir_edge < MIN_EDGE_US) {
    const uint32_t span = PERIOD_US-ir_edge;
    return ir_edge+pulse(duty-ir_edge,frame,span < 2*MIN_EDGE_US ? span : MIN_EDGE_US);
  }
  return duty;
}
constexpr Drive drive(uint32_t request, uint64_t us, uint64_t phase_us) {
  const auto mode = Mode(request & 3U);
  const bool pairing = (request & 4U) != 0;
  const bool green = pairing ? ((us / 500000U) & 1) != 0 : (request & 8U) != 0;
  const uint32_t duty = (request >> 8) * (PERIOD_US / 100U);
  const uint32_t ir = pairing ? PERIOD_US : duty;
  const uint32_t net = mode==Mode::DARK ? 0U : ((request & 16U) ? PERIOD_US : duty);
  const uint32_t sub = uint32_t(phase_us % PERIOD_US);
  uint8_t on = 0;
  uint32_t next = PERIOD_US;
  if (mode == Mode::BOTH && net) {
    // Two seconds per colour. Trailing-edge IR and leading-edge network
    // pulses give both LEDs a clean 800 us pulse even at the 10% setting.
    const uint32_t phase = uint32_t(phase_us % (2*COLOR_US));
    const uint32_t edge = PERIOD_US-ir;
    const uint32_t width = fade_width((phase % COLOR_US)/PERIOD_US, net, edge);
    if (sub < width) { on |= phase < COLOR_US ? 1U : 2U; next=width; }
    if (sub >= edge) on |= green ? 8U : 4U;
    else if (edge < next) next=edge;
  } else {
    // In steady modes both windows use the same edges, two writes per
    // period total. Fully on/off needs no PWM, just check for changes.
    if (sub < ir) { on |= green ? 8U : 4U; next=ir; }
    if (sub < net) { on |= uint8_t(mode); if (net<next) next=net; }
    if ((!ir || ir==PERIOD_US) && (!net || net==PERIOD_US))
      return {uint8_t(~on),20000U};
  }
  return {uint8_t(~on),next-sub};
}
#ifdef USE_ESP32
class PanelDriver {
 public:
  void update(i2c::I2CBus *bus, Mode mode, bool ir_pairing, bool ir_selected, bool joining, uint8_t level) {
    const uint64_t now = esp_timer_get_time();
    if (!bus_) { bus_=bus; start_=now; }
    if (now-start_ < BOOT_DARK_US) mode=Mode::DARK;
    request_.store(requested_bits(mode,ir_pairing,ir_selected,joining,level));
    if (!started_) {
      started_=true;
      esp_timer_create_args_t args{};
      args.callback = wake; args.arg=this; args.name="gen2light";
      if (esp_timer_create(&args,&timer_)==ESP_OK &&
          xTaskCreate(entry,"gen2light",3072,this,2,&task_)==pdPASS) return;
      if (timer_) esp_timer_delete(timer_);
      task_=nullptr;
      ++errors_;
    }
    if (!task_) {
      // If no worker can be allocated, retain both indicators at low rate.
      if (mode==Mode::BOTH) mode=((now/1000000U)&1) ? Mode::GREEN : Mode::RED;
      write_(drive(requested_bits(mode,ir_pairing,ir_selected,joining,level ? 100 : 0),now,0).port,now);
    }
  }
  const char *label() const {
    static const char *const names[]={"off","red","green","breathe"};
    const uint32_t req=request_.load();
    if (!(req >> 8) && !(req & 16U)) return "off";
    const uint8_t mode=req&3;
    return mode==3 && !task_ ? "fallback" : names[mode];
  }
  uint32_t writes() const { return writes_.load(); }
  uint32_t errors() const { return errors_.load(); }
 private:
  // The IDF synchronous driver serializes each whole transaction with SHT40.
  // Only the worker accesses the PCA output latch after GPIO setup.
  bool write_(uint8_t port, uint64_t now) {
    if (port==last_ && now-last_write_ < 30000000ULL) return true;
    const uint8_t command[2]={0x01,port};
    if (bus_->write(0x20,command,sizeof command)!=i2c::ERROR_OK) {
      ++errors_; last_=0;
      return false;
    }
    last_=port; last_write_=now; ++writes_;
    return true;
  }
  static void wake(void *arg) {
    xTaskNotifyGive(static_cast<PanelDriver *>(arg)->task_);
  }
  static void entry(void *arg) { static_cast<PanelDriver *>(arg)->run_(); }
  void run_() {
    bool was_both=false;
    uint64_t epoch=0;
    for (;;) {
      const uint32_t req=request_.load();
      const uint64_t now=esp_timer_get_time();
      const bool both = (req & 3)==3;
      if (both && !was_both) epoch=now;
      was_both=both;
      const Drive d=drive(req,now,now-epoch);
      if (!write_(d.port,now)) { vTaskDelay(pdMS_TO_TICKS(500)); continue; }
      if (d.next_us>PERIOD_US) { vTaskDelay(pdMS_TO_TICKS(20)); continue; }
      // All I2C writes occur in this worker, never in an ISR or timer callback.
      const int64_t wait=int64_t(now+d.next_us)-esp_timer_get_time();
      if (esp_timer_start_once(timer_,wait < 120 ? 120 : wait)==ESP_OK) {
        ulTaskNotifyTake(pdTRUE,portMAX_DELAY);
      } else {
        ++errors_; vTaskDelay(pdMS_TO_TICKS(10));
      }
    }
  }
  std::atomic<uint32_t> request_{0}, writes_{0}, errors_{0};
  i2c::I2CBus *bus_{nullptr};
  uint64_t start_{0},last_write_{0};
  esp_timer_handle_t timer_{nullptr};
  TaskHandle_t task_{nullptr};
  bool started_{false};
  uint8_t last_{0};
};
#endif
}  // namespace esphome::gen2

