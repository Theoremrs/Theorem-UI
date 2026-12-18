#!/bin/sh
# Builds CADrs's Part Studio for the browser (studio/, the `theorem_studio` crate) into
# .studio/public (gitignored), which the app serves at /studio (vite.config.ts). A part's
# worker loads it when the part has a CADrs document: its features, edited in the dossier.
#
#   theorem_studio.js, theorem_studio_bg.wasm.gz
#
# The crate is built inside CADrs's workspace, at the revision spatial/ pins, so it takes the
# workspace's dependencies, patches and lock exactly as CADrs's own crates do. The source is
# fetched into CADRS_SRC (default .studio/src). Its toolchain (rust-toolchain.toml: a nightly
# with wasm32) installs on first use; wasm-bindgen-cli must match its Cargo.lock
# (CADRS_WASM_BINDGEN names the binary when the one on PATH is spatial's). CARGO_TARGET_DIR is
# honoured: the build is large.
set -eu
cd "$(dirname "$0")/.."
root="$(pwd)"
rev="$(sed -n 's/^cadrs_kernel = .*rev = "\([0-9a-f]*\)".*/\1/p' spatial/Cargo.toml)"
[ -n "$rev" ] || { echo "cannot read the CADrs revision from spatial/Cargo.toml" >&2; exit 1; }
src="${CADRS_SRC:-$root/.studio/src}"
out="$root/.studio/public"

if [ "$(git -C "$src" rev-parse HEAD 2>/dev/null || true)" != "$rev" ]; then
  mkdir -p "$src"
  git -C "$src" init -q
  git -C "$src" fetch -q --depth 1 https://github.com/netrondev/cadrs "$rev"
  git -C "$src" checkout -q --force FETCH_HEAD
fi

# A member of the CADrs workspace (its `crates/*`); Cargo.lock gains its entries.
rm -rf "$src/crates/theorem_studio"
mkdir -p "$src/crates/theorem_studio"
cp -R studio/Cargo.toml studio/src studio/tests "$src/crates/theorem_studio/"

wasm_bindgen="${CADRS_WASM_BINDGEN:-wasm-bindgen}"
want="$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"/\1/p;}' "$src/Cargo.lock")"
have="$("$wasm_bindgen" --version 2>/dev/null | cut -d' ' -f2 || true)"
if [ "$have" != "$want" ]; then
  echo "wasm-bindgen-cli $want is needed (found: ${have:-none}):" >&2
  echo "  cargo install --locked wasm-bindgen-cli --version $want --root <dir>" >&2
  echo "  CADRS_WASM_BINDGEN=<dir>/bin/wasm-bindgen sh studio/build.sh" >&2
  exit 1
fi

# Some dependencies compile C for wasm32: Apple's clang has no wasm32 target, so on a Mac take
# Homebrew's LLVM unless a compiler is named.
if [ -z "${CC_wasm32_unknown_unknown:-}" ] && [ "$(uname)" = Darwin ]; then
  for llvm in /opt/homebrew/opt/llvm/bin /opt/homebrew/opt/llvm@*/bin /usr/local/opt/llvm/bin; do
    if [ -x "$llvm/clang" ]; then
      export CC_wasm32_unknown_unknown="$llvm/clang" AR_wasm32_unknown_unknown="$llvm/llvm-ar"
      break
    fi
  done
fi

target="${CARGO_TARGET_DIR:-$src/target}"
export CARGO_TARGET_DIR="$target"
export CARGO_INCREMENTAL=0
mkdir -p "$out"

cd "$src"
cargo build --profile web --target wasm32-unknown-unknown -p theorem_studio
"$wasm_bindgen" --target web --no-typescript --remove-name-section --remove-producers-section \
  --out-dir "$out" "$target/wasm32-unknown-unknown/web/theorem_studio.wasm"
# Served compressed: the module is larger than a static file may be (Cloudflare's 25 MiB), and
# the worker that loads it decompresses it as it arrives (lib/patch/studio.ts).
gzip -9 -f "$out/theorem_studio_bg.wasm"
du -h "$out"/*.wasm.gz
echo "Built $out (served at /studio)"
