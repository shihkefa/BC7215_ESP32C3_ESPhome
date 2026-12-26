"""Exercise stock and extended IR frames against the actual C library, offline."""
import argparse
from pathlib import Path
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cxx", default="g++")
    parser.add_argument("--cxx-arg", action="append", default=[])
    parser.add_argument("--build-dir", type=Path, required=True)
    args = parser.parse_args()
    tests = Path(__file__).resolve().parent
    component = tests.parent / "components" / "bc7215a"
    build = args.build_dir.resolve()

    # Use the same host platform stubs, actual C library and original checks.
    setup = [sys.executable, str(tests / "run_vendor_core_tests.py"),
             "--build-dir", str(build), "--cxx", args.cxx]
    setup.extend("--cxx-arg=" + arg for arg in args.cxx_arg)
    subprocess.run(setup, check=True)

    exe = build / "ir_compat_test.exe"
    subprocess.run([
        args.cxx, *args.cxx_arg, "-std=c++17", "-UNDEBUG",
        "-I" + str(build), "-I" + str(component),
        str(build / "bc7215a_climate.cpp"), str(build / "bc7215a_learning.cpp"),
        str(component / "bc7215.cpp"), str(component / "bc7215ac.cpp"),
        str(build / "vendor.o"), str(tests / "ir_compat_test.cpp"), "-o", str(exe),
    ], check=True)
    subprocess.run([str(exe)], check=True)


if __name__ == "__main__":
    main()
