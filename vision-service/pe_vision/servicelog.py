"""Errors of the running service, in this PC's cache: <local>/logs/service.log.

Started fresh on every start of the service, so it only holds the current session.
"""

from __future__ import annotations

import time
import traceback

from .library import local_root

_path = local_root() / "logs" / "service.log"
_started = False


def error_text(err: BaseException) -> str:
    """One line for the user: the exception's own message, with its type when it adds meaning."""
    message = str(err).strip().splitlines()[0] if str(err).strip() else ""
    kind = type(err).__name__
    if not message:
        return kind
    return message if kind in ("Exception", "RuntimeError", "OSError") else f"{kind}: {message}"


def log_error(where: str, err: BaseException) -> None:
    global _started
    text = "".join(traceback.format_exception(err))
    print(f"ERROR in {where}: {text}", flush=True)
    try:
        _path.parent.mkdir(parents=True, exist_ok=True)
        with open(_path, "a" if _started else "w", encoding="utf-8") as file:
            file.write(f"=== {time.strftime('%Y-%m-%d %H:%M:%S')} {where}\n{text}\n")
        _started = True
    except OSError:
        pass
