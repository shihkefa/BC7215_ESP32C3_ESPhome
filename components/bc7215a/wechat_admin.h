#pragma once
#include "bc7215a_climate.h"
#include "gen2_brightness.h"
#include "../bc7215a_web/portal.h"
#include "../mijia_bc7215/mijia_bc7215.h"
#include "../matter/matter_component.h"
#include <cstdint>
#include <cstring>

namespace esphome::bc7215a::wechat {
// The application wires these before enabling the BLE window. Only use
// these functions on the ESPHome main loop, outside the GATT spinlock.
inline bc7215a_web::Portal *admin_portal = nullptr;
inline mijia_bc7215::MijiaBridge *admin_mijia = nullptr;

inline uint8_t admin_command(BC7215AClimate &ac, const uint8_t *data, uint8_t n) {
  if (!data || !n) return 1;
  const uint8_t op = data[0];
  const uint8_t length = op == 0x49 ? 5 : op == 0x52 ? 3 :
                         (op == 0x4B || op == 0x50 || op == 0x53) ? 2 : 1;
  if (n != length) return 1;
  // IR faults must not prevent provisioning Wi-Fi, configuring the lights
  // or requesting an explicit UART retry. Never use the normal TX queue.
  if (op >= 0x46 && op <= 0x4C && ac.ir_faulted()) return 5;
  switch (op) {
    case 0x46:
      if (ac.is_pairing() || !ac.can_manage_codes()) return 4;
      ac.start_pairing();
      return ac.remote_pairing() ? 0 : 4;
    case 0x47: {
      if (ac.is_pairing() || !ac.can_manage_codes()) return 4;
      if (!ac.remote_selected()) return 3;
      const uint8_t before = ac.match_number();
      if (!before) return 6;
      ac.next_match();
      if (ac.ir_faulted()) return 5;
      return ac.remote_pairing() || ac.match_number() > before ? 0 : 6;
    }
    case 0x48:
      if (!ac.remote_pairing()) return 4;
      ac.cancel_pairing();  // Cancels capture only. Never forget saved codes.
      return ac.ir_faulted() ? 5 : 0;
    case 0x49:
      if (data[1] > 1 || data[2] > 4 || data[3] < 16 || data[3] > 30 || data[4] > 3) return 2;
      if (ac.is_pairing() || !ac.can_manage_codes()) return 4;
      return ac.start_learning(data[2], data[3], data[4], data[1] != 0) ? 0 : 4;
    case 0x4A:
      if (!ac.is_learning()) return 4;
      ac.cancel_learning();
      return ac.ir_faulted() ? 5 : 0;
    case 0x4B:
      if (data[1] > 1) return 2;
      if (ac.is_pairing() || !ac.can_manage_codes()) return 4;
      if (data[1] == 1 && !ac.learned_count()) return 6;
      if (!ac.select_code_source(data[1])) return 7;
      return ac.ir_faulted() ? 5 : 0;
    case 0x4C:
      if (ac.is_pairing() || ac.recovering_reception()) return 4;
      if (!ac.remote_selected()) return 3;
      ac.recover_reception();  // Also permits a stranded RX with pending TX.
      if (ac.ir_faulted()) return 5;
      return ac.recovering_reception() ? 0 : 4;
    case 0x4D:
      if (!ac.ir_faulted()) return 4;
      ac.retry_communication();
      return ac.ir_faulted() ? 5 : 0;
    case 0x50:
      if (data[1] != 0xA5) return 2;
      if (!admin_mijia) return 6;
      if (admin_mijia->network_state() == 3 || admin_mijia->network_state() == 7) return 4;
      admin_mijia->start_pairing();
      return 0;
    case 0x51: {
      auto *controller = matter::global_matter_component;
      if (!admin_portal || admin_portal->ble_wifi_status() != 3 ||
          !controller || !controller->stack_started() || controller->is_failed()) return 6;
      // Opening is asynchronous. Snapshot bit 6 reports the actual window.
      if (!controller->is_commissioning_window_open()) controller->open_commissioning_window();
      return 0;
    }
    case 0x52:
      if (data[1] > 2 || data[2] > 2) return 2;
      if (!admin_portal) return 6;
      return admin_portal->ble_set_power(data[1], data[2]) ? 0 : 7;
    case 0x53:
      if (!gen2::valid_brightness(data[1])) return 2;
      if (!admin_portal) return 6;
      return admin_portal->ble_set_brightness(data[1]) ? 0 : 7;
    default: return 1;
  }
}

// b[0..2] is the caller's transport header. No credentials or IR payload.
inline void admin_snapshot(BC7215AClimate &ac, uint8_t *b) {
  auto *controller = matter::global_matter_component;
  const bool ready = controller && controller->stack_started() && !controller->is_failed();
  b[3] = (ac.remote_pairing() ? 1 : 0) | (ac.is_learning() ? 2 : 0) |
         (ac.is_learning() && ac.has_learning_sample() ? 4 : 0) | (ac.ir_faulted() ? 8 : 0) |
         (admin_mijia && admin_mijia->configured() ? 16 : 0) | (ready ? 32 : 0) |
         (ready && controller->is_commissioning_window_open() ? 64 : 0) |
         (ready && controller->has_committed_fabric() ? 128 : 0);
  b[4] = ac.match_number();
  b[5] = ac.match_total();
  const auto count = ac.learned_count();
  b[6] = uint8_t(count);
  b[7] = uint8_t(count >> 8);
  b[8] = ac.code_source() <= 1 ? uint8_t(ac.code_source()) : 255;
  b[9] = admin_mijia ? admin_mijia->network_state() : 0;
  b[10] = admin_portal ? admin_portal->ble_wifi_status() : 0;
  b[11] = admin_portal ? admin_portal->ble_profile() : 0;
  b[12] = admin_portal ? admin_portal->led_brightness() : 0;
  const auto &ir = ac.last_ir_event();
  b[13] = uint8_t(ir.bits);
  b[14] = uint8_t(ir.bits >> 8);
  b[15] = uint8_t(ir.segments);
  b[16] = uint8_t(ir.status);
  b[17] = uint8_t(ir.seq);
  b[18] = uint8_t(ir.seq >> 8);
  static constexpr const char *results[] = {"none", "ok", "paired", "sample", "partial", "unmatched", "incomplete"};
  b[19] = 7;
  for (uint8_t i = 0; i < 7; ++i) {
    if (std::strcmp(ir.result, results[i]) == 0) {
      b[19] = i;
      break;
    }
  }
}
}  // namespace esphome::bc7215a::wechat
