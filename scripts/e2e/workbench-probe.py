"""A program for a disposable terminal that keeps what reached it (terminal-app.mjs).

It prints a line a second, keeps its state in a private folder, and says what is in
the folder's `reports` file as program reports (OSC 7501). Feed it made-up input only.
"""
import base64
import json
import os
import secrets
import select
import sys
import time
import tty
from pathlib import Path

root = Path(sys.argv[1])
if root.is_symlink() or root.stat().st_mode & 0o077 or root.stat().st_uid != os.getuid():
    raise SystemExit("Give a private folder of your own.")
os.umask(0o077)
nonce = secrets.token_hex(6)
received = ""
tick = said = 0
# The terminal's own echo would show what is typed even if it never arrived here.
tty.setcbreak(0)


def keep():
    cols, rows = os.get_terminal_size(0)
    state = dict(nonce=nonce, tick=tick, received=received, cols=cols, rows=rows, said=said)
    fresh = root / f"{nonce}.tmp"
    fresh.write_text(json.dumps(state))
    # One file for each start, so a second start is seen.
    os.replace(fresh, root / f"{nonce}.json")


def report(line):
    words = json.loads(line)
    for key in ("msg", "title"):
        if key in words:
            words[key] = base64.b64encode(words[key].encode()).decode()
    body = ":".join(f"{key}={value}" for key, value in words.items())
    sys.stdout.write(f"\x1b]7501;{body}\x1b\\")


end = time.monotonic() + 900
due = 0.0
while time.monotonic() < end:
    if time.monotonic() >= due:
        tick += 1
        due = time.monotonic() + 1
        waiting = root / "reports"
        if waiting.exists():
            for line in waiting.read_text().splitlines():
                report(line)
                said += 1
            waiting.unlink()
        print(f"probe {nonce} tick {tick} got {received or '-'}", flush=True)
        keep()
    if select.select([0], [], [], max(0, due - time.monotonic()))[0]:
        got = os.read(0, 4096)
        if not got:
            break
        received += got.decode("ascii", "replace")
        keep()
