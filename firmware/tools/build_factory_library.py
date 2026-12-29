"""Validate exported remote libraries and generate the shared production codebook.

No credentials, device NVS or Matter identities are part of this portable format.
The generated table is compiled into the application's read-only flash.
"""
from pathlib import Path
import argparse
import json
import os
import struct
import tempfile
import zlib

MAGIC = 0xBC720201
SCHEMA = "bc7215a.learned-library/1"
COMPONENT = Path(__file__).resolve().parents[1] / "components/bc7215a"


def fnv(data):
    value = 2166136261
    for byte in data:
        value = ((value ^ byte) * 16777619) & 0xffffffff
    return value


def integer(value, low, high, label):
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"{label}: expected integer {low}..{high}")
    return value


def packet(code):
    if not isinstance(code, dict):
        raise ValueError("each recorded setting must be an object")
    if type(code.get("power")) is not bool:
        raise ValueError("power must be a boolean")
    key = (integer(code.get("temperature"), 16, 30, "temperature"),
           integer(code.get("mode"), 0, 4, "mode"),
           integer(code.get("fan"), 0, 3, "fan"), int(code["power"]))
    if not key[3]:
        key = (25, 0, 0, 0)
    segments = code.get("segments")
    if not isinstance(segments, list) or not 1 <= len(segments) <= 4:
        raise ValueError("each code requires 1..4 complete segments")
    body = bytearray(struct.pack("<I4BB", MAGIC, *key, len(segments)))
    canonical = bytearray([len(segments)])
    for segment in segments:
        if not isinstance(segment, dict):
            raise ValueError("each segment must be an object")
        status = integer(segment.get("status"), 0, 127, "status")
        bits = integer(segment.get("bits"), 8, 4095, "bits")
        fmt = bytes.fromhex(segment.get("format", ""))
        data = bytes.fromhex(segment.get("data", ""))
        if len(fmt) != 33 or fmt[0] != status & 0x3f or len(data) != (bits + 7) // 8:
            raise ValueError("invalid format signature or raw byte length")
        body.extend(struct.pack("<BH", status, bits) + fmt + data)
        normalized = bytearray(byte ^ (255 if status & 0x40 else 0) for byte in data)
        if bits % 8:
            normalized[-1] &= ((1 << (bits % 8)) - 1) if status & 0x30 == 0x30 else (255 << (8 - bits % 8)) & 255
        canonical.extend(struct.pack("<BH", status & 0x3f, bits) + normalized)
    body.extend(struct.pack("<I", fnv(body)))
    return key, bytes(body), bytes(canonical)


def choices(values, low, high, label):
    if not isinstance(values, list) or not values:
        raise ValueError(f"missing or invalid {label} capability list")
    validated = {integer(value, low, high, label) for value in values}
    if len(validated) != len(values):
        raise ValueError(f"duplicate {label} capability")
    return validated


def coverage(pack, keys):
    caps = pack.get("capabilities", {})
    if not isinstance(caps, dict):
        raise ValueError("capabilities must be an object")
    expected = {(25, 0, 0, 0)}
    if "by_mode" in caps:
        rows = caps["by_mode"]
        if not isinstance(rows, list) or not 1 <= len(rows) <= 5:
            raise ValueError("by_mode must describe 1..5 modes")
        modes, all_fans, all_temps = set(), set(), set()
        for row in rows:
            if not isinstance(row, dict):
                raise ValueError("invalid by_mode entry")
            mode = integer(row.get("mode"), 0, 4, "mode")
            if mode in modes:
                raise ValueError("duplicate by_mode setting")
            modes.add(mode)
            fans = choices(row.get("fans"), 0, 3, "fan")
            temps = choices(row.get("temperatures"), 16, 30, "temperature")
            all_fans.update(fans)
            all_temps.update(temps)
            expected.update((t, mode, f, 1) for t in temps for f in fans)
        for field, declared, low, high in (("modes", modes, 0, 4), ("fans", all_fans, 0, 3),
                                           ("temperatures", all_temps, 16, 30)):
            if field in caps and choices(caps[field], low, high, field) != declared:
                raise ValueError(f"{field} disagrees with by_mode")
        if keys - expected:
            raise ValueError("sample outside this model's declared mode capabilities")
    else:
        modes = choices(caps.get("modes", list(range(5))), 0, 4, "mode")
        fans = choices(caps.get("fans", list(range(4))), 0, 3, "fan")
        temps = choices(caps.get("temperatures", list(range(16, 31))), 16, 30, "temperature")
        expected.update((t, m, f, 1) for t in temps for m in modes for f in fans)
    return sorted(expected - keys), len(expected)


def generate(paths, output, require_complete=False):
    if not paths:
        raise ValueError("no model packages found; add a *.bc7215.json file to components/bc7215a/factory_models")
    profiles, records, report = [], [], []
    used_ids = set()
    for path in paths:
        pack = json.loads(Path(path).read_text(encoding="utf-8-sig"))
        if not isinstance(pack, dict) or pack.get("schema") != SCHEMA:
            raise ValueError(f"{path}: unsupported schema")
        name, remote_id = pack.get("name", ""), pack.get("remote_id", "")
        if "appliance_tested" in pack and type(pack["appliance_tested"]) is not bool:
            raise ValueError("appliance_tested must be a boolean")
        if not isinstance(name, str) or not 1 <= len(name) <= 64 or any(ord(c) < 32 for c in name):
            raise ValueError("name must contain 1..64 printable characters")
        if not isinstance(remote_id, str) or not 1 <= len(remote_id) <= 128:
            raise ValueError("remote_id is required and must be stable across exports")
        profile = (zlib.crc32(remote_id.encode("utf-8")) & 0x0fffffff) | 0x10000000
        if profile in used_ids:
            raise ValueError("duplicate or colliding remote_id; combine revisions first")
        used_ids.add(profile)
        codes = pack.get("codes")
        if not isinstance(codes, list) or not 1 <= len(codes) <= 301:
            raise ValueError("a profile needs 1..301 learned settings")
        keys, signals = set(), {}
        for code in codes:
            key, data, signal = packet(code)
            if key in keys:
                raise ValueError(f"duplicate setting {key}")
            if signal in signals and signals[signal] != key:
                raise ValueError("one signal was assigned conflicting settings; cannot safely synchronize")
            keys.add(key); signals[signal] = key
            records.append((profile, key, data))
        missing, expected = coverage(pack, keys)
        if require_complete and missing:
            raise ValueError(f"{name}: {len(missing)}/{expected} declared settings missing; first: {missing[:5]}")
        profiles.append((profile, name, not missing and "by_mode" in pack.get("capabilities", {})))
        report.append({"name": name, "source": profile, "learned": len(keys), "expected": expected,
                       "missing": len(missing), "complete": not missing,
                       "appliance_tested": pack.get("appliance_tested")})
    lines = ["#pragma once", "// Generated from exported real remote samples. Do not edit by hand.",
             "namespace esphome::bc7215a {"]
    for index, (_, _, data) in enumerate(records):
        lines.append(f"inline constexpr uint8_t FACTORY_PACKET_{index}[] = {{")
        for start in range(0, len(data), 24):
            lines.append("  " + ",".join(f"0x{b:02x}" for b in data[start:start+24]) + ",")
        lines.append("};")
    lines.append("inline constexpr FactoryCode FACTORY_CODES[] = {")
    for index, (profile, key, data) in enumerate(records):
        lines.append(f"  {{0x{profile:08x}, {{{','.join(map(str, key))}}}, {len(data)}, FACTORY_PACKET_{index}}},")
    lines.extend(["};", f"inline constexpr unsigned FACTORY_CODE_COUNT = {len(records)};",
                  "inline constexpr FactoryProfile FACTORY_PROFILES[] = {"])
    for profile, name, complete_by_mode in profiles:
        lines.append(f"  {{0x{profile:08x}, {json.dumps(name, ensure_ascii=False)}, {str(complete_by_mode).lower()}}},")
    lines.extend(["};", f"inline constexpr unsigned FACTORY_PROFILE_COUNT = {len(profiles)};", "}", ""])
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as temporary:
        staged = Path(temporary.name)
    try:
        staged.write_text("\n".join(lines), encoding="utf-8")
        os.replace(staged, output)
    finally:
        staged.unlink(missing_ok=True)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("libraries", nargs="*", type=Path,
                        help="Packages to generate. Without arguments, use all components/bc7215a/factory_models/*.bc7215.json")
    parser.add_argument("--output", type=Path, default=COMPONENT / "factory_learned_codes.h")
    parser.add_argument("--require-complete", action="store_true", help="Reject missing settings in each profile's declared capabilities")
    args = parser.parse_args()
    try:
        libraries = args.libraries or sorted((COMPONENT / "factory_models").glob("*.bc7215.json"))
        result = generate(libraries, args.output, args.require_complete)
    except (ValueError, TypeError, KeyError, OSError) as error:
        parser.error(str(error))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    print(f"Generated: {args.output}")
