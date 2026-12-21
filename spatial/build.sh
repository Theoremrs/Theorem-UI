#!/bin/sh
# Builds the CADrs-backed spatial & B-rep kernel WebAssembly and its JS bindings into
# SPATIAL_OUT (default src/spatial-wasm, gitignored, the app's import boundary).
#
# This is the recipe the CAD release workflow runs (.github/workflows/cad-wasm.yml). A
# deployment never runs it: it stages the published release the lock selects
# (scripts/cad/stage.mjs). Running it by hand is the explicit local source build.
# The wasm-bindgen CLI must match the wasm-bindgen crate Cargo.lock resolves, which
# vendor/cad/units.json declares.
set -eu
cd "$(dirname "$0")"
out="${SPATIAL_OUT:-$(pwd)/../src/spatial-wasm}"
want="$("${CAD_NODE:-node}" -p "require('../vendor/cad/units.json').units.spatial.wasmBindgen")"
wasm_bindgen="${SPATIAL_WASM_BINDGEN:-wasm-bindgen}"
have="$("$wasm_bindgen" --version 2>/dev/null | cut -d' ' -f2 || true)"
if [ "$have" != "$want" ]; then
  echo "wasm-bindgen-cli $want is needed (found: ${have:-none})" >&2
  exit 1
fi
"${CAD_CARGO:-cargo}" build --locked --release --target wasm32-unknown-unknown
target=$("${CAD_CARGO:-cargo}" metadata --format-version 1 --no-deps | sed -n 's/.*"target_directory":"\([^"]*\)".*/\1/p')
"$wasm_bindgen" --target web --out-dir "$out" \
  "$target/wasm32-unknown-unknown/release/theorem_spatial_cadrs.wasm"
