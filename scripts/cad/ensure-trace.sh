#!/bin/sh
set -eu
if ! command -v strace >/dev/null 2>&1; then
  command -v sudo >/dev/null && command -v apt-get >/dev/null || {
    echo 'CAD trace preflight requires strace or runner package access' >&2
    exit 1
  }
  sudo apt-get update -qq >/dev/null
  sudo apt-get install -y -qq --no-install-recommends strace >/dev/null
fi
python3 -I -B scripts/cad/build-evidence.py --preflight
