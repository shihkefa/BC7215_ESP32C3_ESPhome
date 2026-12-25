#pragma once
#include <cstdint>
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
constexpr uint8_t requested_bits(Mode mode, bool pairing, bool selected) {
  return uint8_t(mode) | (pairing ? 4 : 0) | (selected ? 8 : 0);
}
constexpr Drive drive(uint8_t request, uint64_t us, uint64_t phase_us) {
  bool ir = (request & 4) ? ((us / 500000U) & 1) != 0 : (request & 8) != 0;
  const uint8_t base = uint8_t(ir ? 0xf7 : 0xfb);
  auto mode = Mode(request & 3);
  if (mode == Mode::DARK) return {base,20000U};
  if (mode != Mode::BOTH) return {uint8_t(base & ~(mode == Mode::RED ? 1U : 2U)),20000U};
  // One 2 s rise/fall per colour. Smoothstep at 125 frames/s with both
  // outputs dark at the crossover. Never overlap red and green.
  const uint32_t phase = uint32_t(phase_us % (2*COLOR_US));
  const uint32_t t = phase % COLOR_US;
  const uint32_t frame = t / PERIOD_US;
  const uint32_t u = frame < 125U ? frame : 250U - frame;
  const uint32_t smooth = u*u*(375U-2U*u);
  uint32_t duty = uint32_t((uint64_t(PERIOD_US)*smooth)/1953125U);
  // Avoid pulses shorter than a bus write plus task wake-up time.
  if (duty < 550U) duty=0;
  if (duty > PERIOD_US-550U) duty=PERIOD_US;
  const uint32_t sub = t % PERIOD_US;
  const uint8_t color = phase < COLOR_US ? 1U : 2U;
  return {uint8_t(base & ~(sub < duty ? color : 0U)),(sub < duty ? duty : PERIOD_US)-sub};
}
#ifdef USE_ESP32
class PanelDriver {
 public:
  void update(i2c::I2CBus *bus, Mode mode, bool ir_pairing, bool ir_selected) {
    const uint64_t now = esp_timer_get_time();
    if (!bus_) { bus_=bus; start_=now; }
    if (now-start_ < BOOT_DARK_US) mode=Mode::DARK;
    request_.store(requested_bits(mode,ir_pairing,ir_selected));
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
      write_(drive(requested_bits(mode,ir_pairing,ir_selected),now,0).port,now);
    }
  }
  const char *label() const {
    static const char *const names[]={"off","red","green","breathe"};
    const uint8_t mode=request_.load()&3;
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
      const uint8_t req=uint8_t(request_.load());
      const uint64_t now=esp_timer_get_time();
      const bool both = (req & 3)==3;
      if (both && !was_both) epoch=now;
      was_both=both;
      const Drive d=drive(req,now,now-epoch);
      if (!write_(d.port,now)) { vTaskDelay(pdMS_TO_TICKS(500)); continue; }
      if (!both) { vTaskDelay(pdMS_TO_TICKS(20)); continue; }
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

