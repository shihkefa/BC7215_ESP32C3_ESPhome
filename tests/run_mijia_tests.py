"""Exercise production UART parser, transport and climate queue together."""
from pathlib import Path
import argparse
import re
import shutil
import subprocess

p = argparse.ArgumentParser()
p.add_argument('--cxx', default='g++')
p.add_argument('--cxx-arg', action='append', default=[])
p.add_argument('--build-dir', type=Path, required=True)
a = p.parse_args()
root = Path(__file__).resolve().parents[1]
c = root / 'components/bc7215a'
m = root / 'components/mijia_bc7215'
b = a.build_dir.resolve()
(b / 'mijia_bc7215').mkdir(parents=True, exist_ok=True)
(b / 'bc7215a').mkdir(exist_ok=True)
header = (c / 'bc7215a_climate.h').read_text(encoding='utf-8')
header = re.sub(r'#include "esphome/[^\"]+"', '#include "host_framework.h"', header)
header = header.replace('#include "bc7215ac.h"', '#include "host_vendor.h"').replace(' protected:', ' public:')
for name in ['bc7215a_climate.h','bc7215a/bc7215a_climate.h']:
    (b / name).write_text(header, encoding='utf-8')
for name in ['bc7215a_climate.cpp', 'bc7215a_learning.cpp']:
    (b / name).write_text((c/name).read_text(encoding='utf-8').replace('#include "esphome/core/log.h"', '#include "host_framework.h"'), encoding='utf-8')
for name in ['mijia_bc7215.h','mijia_bc7215.cpp','protocol.h','wifi_migration.h']:
    text = (m/name).read_text(encoding='utf-8')
    text = re.sub(r'#include "esphome/[^\"]+"', '#include "host_framework.h"', text).replace(' protected:', ' public:')
    # Reuse one transformed climate definition in the test translation unit.
    text = text.replace('#include "../bc7215a/bc7215a_climate.h"','#include "bc7215a_climate.h"')
    (b / 'mijia_bc7215' / name).write_text(text,encoding='utf-8')
framework = (root/'tests/host_framework.h').read_text(encoding='utf-8')
framework = framework.replace('#define ESP_LOGW(...) ((void)0)', '''inline std::vector<std::string> mode_logs;
template<typename... Args> inline void mode_log(const char *format,Args... args) {
  if(std::strncmp(format,"12G TX mode=",12) && std::strncmp(format,"12G RX mode=",12))return;
  char line[96];
  if constexpr(sizeof...(args)>0) std::snprintf(line,sizeof(line),format,args...);
  else return;
  mode_logs.emplace_back(line);
}
#define ESP_LOGW(tag,...) mode_log(__VA_ARGS__)''')
framework = framework.replace('constexpr float AFTER_WIFI = 200;', 'constexpr float AFTER_WIFI = 200; constexpr float DATA = 600;')
framework = framework.replace('enum class UARTFlushResult {UART_FLUSH_RESULT_SUCCESS};','enum class UARTFlushResult {UART_FLUSH_RESULT_SUCCESS, FAIL};')
start = framework.index('struct UARTComponent {')
end = framework.index('\n}\nnamespace climate',start)
framework = framework[:start] + '''struct UARTComponent {
  std::vector<uint8_t> rx, tx;
  UARTFlushResult flush_result{UARTFlushResult::UART_FLUSH_RESULT_SUCCESS};
  int available(){return int(rx.size());}
  bool read_byte(uint8_t *b){if(rx.empty()) return false; *b=rx.front();rx.erase(rx.begin());return true;}
  bool peek_byte(uint8_t *b){if(rx.empty()) return false;*b=rx.front();return true;}
  void write_byte(uint8_t b){tx.push_back(b);}
  UARTFlushResult flush(){return flush_result;}
};
struct UARTDevice {
  UARTComponent *parent_=nullptr;
  void check_uart_settings(int,int,int,int){}
  int available(){return parent_->available();}
  bool read_byte(uint8_t *b){return parent_->read_byte(b);}
  void write_array(const uint8_t *b,size_t n){while(n--)parent_->write_byte(*b++);}
  UARTFlushResult flush(){return parent_->flush();}
};''' + framework[end:]
(b/'host_framework.h').write_text(framework, encoding='utf-8')
shutil.copyfile(root/'tests/host_vendor.h',b/'host_vendor.h')
fixture = (root/'tests/core_test.cpp').read_text(encoding='utf-8').split('int main()')[0]
test = fixture + (root/'tests/mijia_test.cpp').read_text(encoding='utf-8')
(b/'mijia_test.cpp').write_text(test, encoding='utf-8')
exe = b/'mijia_test.exe'
subprocess.run([a.cxx,*a.cxx_arg,'-std=c++17','-Wall','-Wextra','-I'+str(b),'-I'+str(c),
    str(b/'bc7215a_climate.cpp'),str(b/'bc7215a_learning.cpp'),str(b/'mijia_bc7215/mijia_bc7215.cpp'),
    str(b/'mijia_test.cpp'),'-o',str(exe)],check=True)
subprocess.run([str(exe)],check=True)
