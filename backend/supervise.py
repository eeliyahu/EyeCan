"""Keep the tracking server running.

A native crash in a camera driver cannot be caught inside Python, so this restarts
the server and keeps its output in server.log. The browser reconnects by itself.
"""
from __future__ import annotations

from pathlib import Path
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
LOG = HERE / "server.log"
QUICK_SECONDS = 10.0
MAX_QUICK_FAILURES = 5


def main(script: Path = HERE / "server.py", log_path: Path = LOG) -> int:
    quick_failures = 0
    with log_path.open("w", encoding="utf-8") as log:
        while True:
            started = time.monotonic()
            code = subprocess.call(
                [sys.executable, "-u", "-X", "faulthandler", str(script)],
                stdout=log, stderr=subprocess.STDOUT,
            )
            if code == 0:
                return 0
            quick = time.monotonic() - started < QUICK_SECONDS
            quick_failures = quick_failures + 1 if quick else 0
            log.write(f"{time.strftime('%H:%M:%S')} server exited with code {code}\n")
            log.flush()
            if quick_failures >= MAX_QUICK_FAILURES:
                log.write("Giving up: the server fails as soon as it starts.\n")
                return code
            time.sleep(1.0)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
