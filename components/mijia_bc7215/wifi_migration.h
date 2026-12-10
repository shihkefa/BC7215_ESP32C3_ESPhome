#pragma once
#include <cstring>

namespace esphome::mijia_bc7215 {
enum class WifiMigration { CURRENT_PRESENT, COPIED, SOURCE_MISSING, SAVE_FAILED, SYNC_FAILED };
template<class Settings> bool valid_saved_wifi(const Settings &value) {
  return value.ssid[0] && std::memchr(value.ssid, '\0', sizeof(value.ssid)) &&
         std::memchr(value.password, '\0', sizeof(value.password));
}
// Never clear the old record, overwrite valid new credentials, or expose them.
template<class Settings, class Record, class Preferences>
WifiMigration migrate_saved_wifi(Record &destination, Record &source, Preferences &preferences) {
  Settings value{};
  if (destination.load(&value) && valid_saved_wifi(value)) return WifiMigration::CURRENT_PRESENT;
  if (!source.load(&value) || !valid_saved_wifi(value)) return WifiMigration::SOURCE_MISSING;
  if (!destination.save(&value)) return WifiMigration::SAVE_FAILED;
  return preferences.sync() ? WifiMigration::COPIED : WifiMigration::SYNC_FAILED;
}
} // namespace esphome::mijia_bc7215
