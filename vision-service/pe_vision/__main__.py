"""python -m pe_vision --port 0 --token <secret> [--parent-pid <pid>]

Prints `PE_VISION_READY port=<n>` once listening. With --parent-pid it exits
as soon as that process ends, so the service never outlives the Electron app
that started it (even if the app crashes).
"""

from __future__ import annotations

import argparse
import os
import threading
import time


def _exit_with_parent(pid: int) -> None:
    # Not stdin: on Windows a blocked read on a pipe also blocks every other
    # call on that handle (isatty during start-up), which deadlocks the server.
    if os.name == "nt":
        import ctypes

        SYNCHRONIZE = 0x00100000
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(SYNCHRONIZE, False, pid)
        if handle:
            kernel32.WaitForSingleObject(handle, 0xFFFFFFFF)
            os._exit(0)
        # Never fall through to os.kill on Windows: there it *terminates* the process.
        return
    while True:
        time.sleep(2)
        try:
            os.kill(pid, 0)
        except OSError:
            os._exit(0)


def main() -> None:
    parser = argparse.ArgumentParser(prog="pe_vision")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--token", default=os.environ.get("PE_VISION_TOKEN", ""))
    parser.add_argument("--parent-pid", type=int, default=0)
    args = parser.parse_args()
    if not args.token:
        parser.error("--token is required")

    if args.parent_pid:
        threading.Thread(target=_exit_with_parent, args=(args.parent_pid,), daemon=True).start()

    from .app import serve

    serve(args.host, args.port, args.token)


if __name__ == "__main__":
    main()
