#!/bin/sh
# Builds the CADrs-backed spatial & B-rep kernel WebAssembly and its JS bindings
# into src/spatial-wasm (gitignored). The wasm-bindgen CLI must match the
# wasm-bindgen crate version pinned in Cargo.toml.
set -eu
cd "$(dirname "$0")"
cargo build --locked --release --target wasm32-unknown-unknown
target=$(cargo metadata --format-version 1 --no-deps | sed -n 's/.*"target_directory":"\([^"]*\)".*/\1/p')
wasm-bindgen --target web --out-dir ../src/spatial-wasm \
  "$target/wasm32-unknown-unknown/release/theorem_spatial_cadrs.wasm"
