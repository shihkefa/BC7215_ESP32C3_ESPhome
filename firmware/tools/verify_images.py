"""Offline consistency checks for the two packaged AFR01-JS Gen2 images."""
from hashlib import sha256
from pathlib import Path
from struct import unpack_from


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def main():
    folder = Path(__file__).resolve().parents[1] / "bin"
    checksums = (folder / "SHA256SUMS.txt").read_text(encoding="utf-8-sig")
    hashes = {name: digest for digest, name in
              (line.split() for line in checksums.splitlines() if line.strip())}
    images = {}
    for kind in ("factory", "ota"):
        name = f"bc7215-gen2-v2.2.29.{kind}.bin"
        data = (folder / name).read_bytes()
        require(sha256(data).hexdigest() == hashes.get(name), f"Hash mismatch: {name}")
        require(data[0] == 0xE9 and unpack_from("<H", data, 12)[0] == 5,
                f"Expected an ESP32-C3 image: {name}")
        images[kind] = data
    factory, ota = images["factory"], images["ota"]
    partitions = {}
    for pos in range(0x8000, 0x9000, 32):
        magic, kind, subtype, start, size, name, flags = unpack_from("<HBBII16sI", factory, pos)
        if magic != 0x50AA:
            break
        name = name.rstrip(b"\0").decode("ascii")
        partitions[name] = (kind, subtype, start, size)
    expected = {
        "otadata": (1, 0, 0x9000, 0x2000),
        "phy_init": (1, 1, 0xB000, 0x1000),
        "app0": (0, 0x10, 0x10000, 0x1C0000),
        "app1": (0, 0x11, 0x1D0000, 0x1C0000),
        "nvs": (1, 2, 0x390000, 0x70000),
    }
    require(partitions == expected, "Unexpected Gen2 partition table")
    require(len(ota) <= partitions["app0"][3], "Application exceeds an OTA slot")
    require(factory[partitions["app0"][2]:] == ota, "Factory/OTA application mismatch")
    require(ota[23] == 1 and sha256(ota[:-32]).digest() == ota[-32:],
            "ESP application digest mismatch")
    require(b"Gen2 2.2.29 boot:" in ota, "Unexpected firmware version")
    print("PASS AFR01-JS Gen2 v2.2.29: SHA-256, ESP32-C3, partitions, Factory/OTA consistency")


if __name__ == "__main__":
    main()
