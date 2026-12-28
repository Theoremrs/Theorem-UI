#!/usr/bin/env bash
set -euo pipefail
cd /tmp
umask 022
run_stage() {
  local stage="$1" status
  shift
  if "$@" >/dev/null 2>&1; then
    return 0
  else
    status=$?
    echo "::error::CAD provisioning failed at $stage (exit $status)"
    return "$status"
  fi
}
provision_llvm() {
  if ! test -x /usr/bin/clang-18 || ! test -x /usr/bin/llvm-ar-18; then
    sudo apt-get update -q &&
    sudo apt-get install -y -q --no-install-recommends clang-18 llvm-18 || return "$?"
  fi
  test -x /usr/bin/clang-18 && test -x /usr/bin/llvm-ar-18
}
case "${1:-all}" in
  llvm) run_stage apt-llvm provision_llvm; exit ;;
  all) run_stage apt-llvm provision_llvm ;;
  rust) test -x /usr/bin/clang-18 && test -x /usr/bin/llvm-ar-18 ;;
  *) exit 2 ;;
esac
run_stage setup-root mkdir "$CAD_MEASURE_ROOT"
run_stage rustup-host rustup toolchain install "$CAD_HOST_RUST" --profile minimal
run_stage rustup-target rustup toolchain install "$CAD_TARGET_RUST" \
  --profile minimal --target wasm32-unknown-unknown
run_stage bindgen-install env -i PATH="$HOME/.cargo/bin:/usr/bin:/bin" HOME="$HOME" LC_ALL=C \
  RUSTUP_HOME="$HOME/.rustup" CARGO_HOME="$CAD_MEASURE_ROOT/cargo" \
  CARGO_TARGET_DIR="$CAD_MEASURE_ROOT/target" SOURCE_DATE_EPOCH=0 \
  CARGO_INCREMENTAL=0 RUSTFLAGS="--remap-path-prefix=$CAD_MEASURE_ROOT=/cad-builder" \
  cargo "+$CAD_HOST_RUST" install --locked wasm-bindgen-cli \
    --version "=$CAD_BINDGEN" --root "$CAD_MEASURE_ROOT/install"
