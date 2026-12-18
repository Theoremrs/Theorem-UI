#!/usr/bin/env python3
"""Real PTY recorder process for TIDE-AT-08 and TIDE-AT-09.

Runs inside a real Herdr-backed PTY spawned by theorem-ide-host.
Records its actual OS PID, unique incarnation UUID, received stdin lines,
and kernel PTY window size (updated on SIGWINCH) atomically to argv[1].
"""

import fcntl
import json
import os
import signal
import struct
import sys
import termios
import uuid

STATE_PATH = sys.argv[1]
PID = os.getpid()
INCARNATION = str(uuid.uuid4())
LINES = []


def current_size():
    try:
        packed = fcntl.ioctl(sys.stdin.fileno(), termios.TIOCGWINSZ, b"\x00" * 8)
        rows, cols, _, _ = struct.unpack("HHHH", packed)
        return {"cols": int(cols), "rows": int(rows)}
    except OSError:
        return {"cols": 80, "rows": 24}


def write_state():
    payload = {
        "process_id": str(PID),
        "incarnation": INCARNATION,
        "lines": list(LINES),
        "size": current_size(),
    }
    tmp = f"{STATE_PATH}.tmp.{PID}"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp, STATE_PATH)


def on_winch(_signum, _frame):
    write_state()


signal.signal(signal.SIGWINCH, on_winch)
write_state()

for raw in sys.stdin:
    line = raw.rstrip("\r\n")
    LINES.append(line)
    write_state()
