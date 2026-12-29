"""Verify the native API visibility of the three Mijia entities after ESPHome codegen."""
from pathlib import Path
import argparse
import re

parser = argparse.ArgumentParser()
parser.add_argument("main", type=Path, help="ESPHome-generated src/main.cpp")
parser.add_argument("--previous", type=Path, help="Compare registrations with the v2.2.20 main.cpp")
args = parser.parse_args()
cpp = args.main.read_text(encoding="utf8")
header = (args.main.parent / "esphome/core/entity_base.h").read_text(encoding="utf8")
shift = int(re.search(r"ENTITY_FIELD_INTERNAL_SHIFT\s*=\s*(\d+)", header)[1])
assert "->set_include_internal(true);" in cpp, "Web diagnostics should remain visible"

for suffix, kind, setter, internal in (
    ("MijiaStatus", "text_sensor", "status", False),
    ("MijiaDiagnostic", "text_sensor", "diagnostic", True),
    ("MijiaRecentResponse", "binary_sensor", "connected", False),
):
    matches = re.findall(
        rf'App\.register_{kind}\((\w+),\s*"[^"]*_{suffix}",\s*\d+[UL]*,\s*(\d+)[UL]*\);', cpp
    )
    assert len(matches) == 1, (suffix, matches)
    ref, flags = matches[0]
    assert bool(int(flags) & (1 << shift)) == internal, f"Wrong native API visibility for {suffix}"
    assert f"mijia_controller->set_{setter}_sensor({ref});" in cpp, suffix
print("PASS MijiaDiagnostic is internal and Web-visible. MijiaStatus and MijiaRecentResponse remain on the native API.")

if args.previous:
    def registrations(source):
        return [line.strip() for line in source.splitlines() if "App.register_" in line]

    before = registrations(args.previous.read_text(encoding="utf8"))
    after = registrations(cpp)
    assert len(before) == len(after)
    changed = [(a, b) for a, b in zip(before, after) if a != b]
    assert len(changed) == 1 and all("_MijiaDiagnostic" in s for s in changed[0]), changed
    print(f"PASS Compared {len(after)} registrations with v2.2.20. Only MijiaDiagnostic changed.")
