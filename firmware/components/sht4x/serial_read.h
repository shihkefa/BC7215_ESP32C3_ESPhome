#pragma once
#include <stdint.h>

namespace esphome::sht4x::gen2_sht {
constexpr uint8_t SERIAL_COMMAND = 0x89;
constexpr uint32_t SERIAL_WAIT_MS = 10;
constexpr uint8_t SERIAL_ATTEMPTS = 3;

struct SerialResult {
  uint32_t value{0};
  uint32_t wait_us{0};
  uint8_t attempts{0};
  bool valid{false};
};

// Safe before the polling component is running. No I2C lock spans the delay.
// Every retry starts a new complete command, including after a CRC failure.
template<class Write, class Clock, class DelayMs, class DelayUs, class Read>
SerialResult read_serial(Write write, Clock now, DelayMs sleep_ms, DelayUs sleep_us, Read read) {
  SerialResult result;
  constexpr uint32_t min_us = SERIAL_WAIT_MS * 1000U;
  for (uint8_t i = 0; i < SERIAL_ATTEMPTS; ++i) {
    ++result.attempts;
    const bool sent = write(SERIAL_COMMAND);
    const uint32_t start = now();
    sleep_ms(SERIAL_WAIT_MS);
    // FreeRTOS may wake before a full 10 ms has elapsed. Finish the fraction
    // of a tick still owed. Unsigned subtraction also handles micros() wrap.
    const uint32_t elapsed = uint32_t(now() - start);
    if (elapsed < min_us) sleep_us(min_us - elapsed);
    result.wait_us = uint32_t(now() - start);
    uint16_t words[2]{};
    if (!sent || result.wait_us < min_us || !read(words)) continue;
    result.value = (uint32_t(words[0]) << 16) | words[1];
    result.valid = true;
    break;
  }
  return result;
}
}  // namespace esphome::sht4x::gen2_sht
