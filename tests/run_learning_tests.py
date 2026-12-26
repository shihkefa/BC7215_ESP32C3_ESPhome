"""Production learning component + factory generator, with synthetic test-only IR."""
from pathlib import Path
import argparse, json, re, runpy, shutil, subprocess

p = argparse.ArgumentParser()
p.add_argument('--cxx', required=True)
p.add_argument('--cxx-arg', action='append', default=[])
p.add_argument('--build-dir', type=Path, required=True)
a = p.parse_args()
root = Path(__file__).resolve().parents[1]; c = root/'components/bc7215a'
b = a.build_dir.resolve(); b.mkdir(parents=True, exist_ok=True)
header = (c/'bc7215a_climate.h').read_text(encoding='utf-8')
header = re.sub(r'#include "esphome/[^\"]+"', '#include "host_framework.h"', header)
header = header.replace('#include "bc7215ac.h"', '#include "host_vendor.h"').replace(' protected:', ' public:')
(b/'bc7215a_climate.h').write_text(header, encoding='utf-8')
for name in ('bc7215a_climate.cpp', 'bc7215a_learning.cpp'):
    (b/name).write_text((c/name).read_text(encoding='utf-8').replace('#include "esphome/core/log.h"', '#include "host_framework.h"'), encoding='utf-8')
for name in ('host_framework.h', 'host_vendor.h', 'learning_test.cpp'):
    shutil.copyfile(root/'tests'/name, b/name)

def sample(power, mode, temperature, fan, tag_offset=0):
    slot = 1 + ((mode*15+temperature-16)*4+fan) if power else 0
    tag = tag_offset + slot
    return dict(power=power, mode=mode, temperature=temperature, fan=fan, segments=[dict(
        status=0x12, bits=48, format=(bytes([0x12])+bytes(range(1,33))).hex(),
        data=bytes([tag & 255, tag >> 8, temperature, mode, fan, int(power)]).hex())])


codes = [sample(False, 0, 25, 0)] + [
    sample(True, m, t, f) for m in range(5) for t in range(16,31) for f in range(4)]
pack = dict(schema='bc7215a.learned-library/1', name='Synthetic test only', remote_id='synthetic-test-only',
            capabilities=dict(modes=list(range(5)), fans=list(range(4)), temperatures=list(range(16,31))), codes=codes)
path = b/'synthetic-test-only.json'; path.write_text(json.dumps(pack), encoding='utf-8')
scoped = dict(schema=pack['schema'], name='Synthetic fixed dry mode', remote_id='synthetic-fixed-dry',
              capabilities={'by_mode': [
                  {'mode': 1, 'temperatures': [24, 25], 'fans': [0, 3]},
                  {'mode': 3, 'temperatures': [25], 'fans': [0]},
              ]}, codes=[sample(False, 0, 25, 0, 5000)])
for row in scoped['capabilities']['by_mode']:
    for temperature in row['temperatures']:
        for fan in row['fans']:
            scoped['codes'].append(sample(True, row['mode'], temperature, fan, 5000))
scoped_path = b/'synthetic-fixed-dry.json'
scoped_path.write_text(json.dumps(scoped), encoding='utf-8')
generator = runpy.run_path(str(root/'tools/build_factory_library.py'))
result = generator['generate']([path, scoped_path], b/'factory_learned_codes.h', True)
assert result[0]['complete'] and result[0]['learned'] == 301
assert result[1]['complete'] and result[1]['expected'] == result[1]['learned'] == 6
exe = b/'learning_test.exe'
subprocess.run([a.cxx,*a.cxx_arg,'-std=c++17','-I'+str(b),'-I'+str(c),
               str(b/'bc7215a_climate.cpp'),str(b/'bc7215a_learning.cpp'),str(b/'learning_test.cpp'),'-o',str(exe)],check=True)
subprocess.run([str(exe)],check=True)

# Rejected libraries must leave the last valid generated header untouched.
good = (b/'factory_learned_codes.h').read_bytes()
bad_cases=[]
for change in ('missing','length','ERR','duplicate','alias','signature','power','unknown_schema'):
    bad=json.loads(json.dumps(pack))
    if change=='missing': bad['codes'].pop()
    elif change=='length': bad['codes'][0]['segments'][0]['data']='00'
    elif change=='ERR': bad['codes'][0]['segments'][0]['status']=0x80
    elif change=='duplicate': bad['codes'][-1]=bad['codes'][0]
    elif change=='alias': bad['codes'][1]['segments']=bad['codes'][2]['segments']
    elif change=='signature': bad['codes'][0]['segments'][0]['format']='00'*33
    elif change=='power': bad['codes'][0]['power']='false'
    else: bad['schema']='unknown'
    path.write_text(json.dumps(bad),encoding='utf-8')
    try: generator['generate']([path],b/'factory_learned_codes.h',True)
    except (ValueError,TypeError): bad_cases.append(change)
    else: raise AssertionError(change)
    assert (b/'factory_learned_codes.h').read_bytes()==good
assert len(bad_cases)==8
print('PASS factory generator: full 301-state coverage, eight malformed/incomplete libraries rejected without replacing valid output')

for change in ('missing_dry', 'missing_off', 'extra_dry_fan', 'duplicate_mode'):
    bad = json.loads(json.dumps(scoped))
    if change == 'missing_dry':
        bad['codes'].pop()
    elif change == 'missing_off':
        bad['codes'].pop(0)
    elif change == 'extra_dry_fan':
        bad['codes'].append(sample(True, 3, 25, 3, 5000))
    else:
        bad['capabilities']['by_mode'].append(bad['capabilities']['by_mode'][0])
    scoped_path.write_text(json.dumps(bad), encoding='utf-8')
    try:
        generator['generate']([scoped_path], b/'factory_learned_codes.h', True)
    except ValueError:
        pass
    else:
        raise AssertionError(change)
    assert (b/'factory_learned_codes.h').read_bytes() == good
print('PASS per-mode codebook validation: required dry and OFF, undeclared fan, duplicate mode and atomic output')

# Exercise the IDF adapter itself so the existing numeric slot keys stay readable.
(b/'nvs.h').write_text('''#pragma once
#include <string>
using nvs_handle_t = int;
constexpr int ESP_OK = 0, NVS_READWRITE = 1, ESP_ERR_NVS_NOT_FOUND = 2;
inline int read_result = ESP_OK;
inline std::string storage_key;
inline int nvs_open(const char *ns, int, int *handle) {
  *handle = 1;
  return std::string(ns) == "bc7215a_codes" ? ESP_OK : -1;
}
inline void nvs_close(int) {}
inline int nvs_commit(int) {return ESP_OK;}
inline int nvs_get_blob(int, const char *key, void *, size_t *size) {
  storage_key = key;
  if (read_result != ESP_OK) *size = 0;
  return read_result;
}
inline int nvs_set_blob(int, const char *key, const void *, size_t) {storage_key = key; return ESP_OK;}
''', encoding='utf-8')
(b/'storage_keys.cpp').write_text('''#include "learned_storage.h"
#include <cassert>
int main() {
  esphome::bc7215a::NvsLearnedStorage storage;
  uint8_t byte = 0;
  size_t size = 1;
  for (unsigned slot = 0; slot <= 300; slot++) {
    const std::string expected = "code" + std::to_string(slot);
    assert(storage.read(slot, &byte, size) && storage_key == expected);
    assert(storage.write(slot, &byte, size) && storage_key == expected);
  }
  read_result = -1;
  assert(!storage.read(6, &byte, size) && size == 1);
  read_result = ESP_ERR_NVS_NOT_FOUND;
  assert(!storage.read(6, &byte, size) && size == 0);
}
''', encoding='utf-8')
storage_exe = b/'storage_keys.exe'
subprocess.run([a.cxx, *a.cxx_arg, '-std=c++17', '-DUSE_ESP32', '-DUSE_ESP_IDF',
                '-I'+str(b), '-I'+str(c), str(b/'storage_keys.cpp'), '-o', str(storage_exe)], check=True)
subprocess.run([str(storage_exe)], check=True)
print('PASS NVS compatibility: read and write use the original 301 slot names')
