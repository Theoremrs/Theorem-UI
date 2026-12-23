#!/bin/sh
# Builds CADrs's Part Studio for the browser (studio/, the `theorem_studio` crate) into
# STUDIO_OUT (default .studio/build, gitignored):
#
#   theorem_studio.js, theorem_studio_bg.wasm.gz
#
# This is the recipe the CAD release workflow runs (.github/workflows/cad-wasm.yml); a
# deployment never runs it, it stages a published release (scripts/cad/stage.mjs). Locally,
# `bun run build:studio` builds and stages the result for the dev server.
#
# The crate is built inside CADrs's workspace, at the revision spatial/ pins, so it takes the
# workspace's dependencies and patches exactly as CADrs's own crates do. Its resolution is
# frozen: studio/Cargo.lock is upstream's Cargo.lock plus this crate's own entry and nothing
# else, the build refuses any other difference, and cargo runs --locked, so upstream's
# branch-based git dependencies build at the commits that lock records. The source is fetched
# into CADRS_SRC (default .studio/src). Its toolchain (upstream's rust-toolchain.toml, which
# vendor/cad/units.json declares) installs on first use; wasm-bindgen-cli must match the lock
# (CADRS_WASM_BINDGEN names the binary when the one on PATH is spatial's). CARGO_TARGET_DIR
# is honoured: the build is large.
set -eu
cd "$(dirname "$0")/.."
root="$(pwd)"
rev="$(sed -n 's/^cadrs_kernel = .*rev = "\([0-9a-f]*\)".*/\1/p' spatial/Cargo.toml)"
[ -n "$rev" ] || { echo "cannot read the CADrs revision from spatial/Cargo.toml" >&2; exit 1; }
src="${CADRS_SRC:-$root/.studio/src}"
out="${STUDIO_OUT:-$root/.studio/build}"
declared() { "${CAD_NODE:-node}" -p "require('$root/vendor/cad/units.json').units.studio.$1"; }

if [ "$(git -C "$src" rev-parse HEAD 2>/dev/null || true)" != "$rev" ]; then
  mkdir -p "$src"
  git -C "$src" init -q
  git -C "$src" fetch -q --depth 1 https://github.com/netrondev/cadrs "$rev"
  git -C "$src" checkout -q --force FETCH_HEAD
fi

toolchain="$(sed -n 's/^channel = "\(.*\)"/\1/p' "$src/rust-toolchain.toml")"
if [ "$toolchain" != "$(declared toolchain)" ]; then
  echo "CADrs $rev builds with $toolchain; vendor/cad/units.json declares $(declared toolchain)" >&2
  exit 1
fi

# The frozen lock may differ from upstream's only by this crate's own entry. Cargo.lock's
# packages are blank-line-separated blocks; drop ours and compare the rest byte for byte with
# the lock committed at the pinned revision (not the working copy, which a build replaces).
blocks() { awk 'BEGIN { RS = ""; ORS = "\n\n" } { split($0, line, "\n"); if (line[2] != "name = \"theorem_studio\"") print }'; }
pristine="$(mktemp)"
trap 'rm -f "$pristine"' EXIT
git -C "$src" show "$rev:Cargo.lock" | blocks > "$pristine"
if ! blocks < studio/Cargo.lock | cmp -s - "$pristine"; then
  echo "studio/Cargo.lock differs from CADrs $rev's Cargo.lock beyond theorem_studio's entry." >&2
  echo "Regenerate it from the pinned upstream lock; never refresh upstream's resolution here." >&2
  exit 1
fi

# A member of the CADrs workspace (its `crates/*`), with the frozen lock in place.
rm -rf "$src/crates/theorem_studio"
mkdir -p "$src/crates/theorem_studio"
cp -R studio/Cargo.toml studio/src studio/tests "$src/crates/theorem_studio/"
cp studio/Cargo.lock "$src/Cargo.lock"

wasm_bindgen="${CADRS_WASM_BINDGEN:-wasm-bindgen}"
want="$(declared wasmBindgen)"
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
"${CAD_CARGO:-cargo}" build --locked --profile web --target wasm32-unknown-unknown -p theorem_studio
"$wasm_bindgen" --target web --no-typescript --remove-name-section --remove-producers-section \
  --out-dir "$out" "$target/wasm32-unknown-unknown/web/theorem_studio.wasm"
# wasm-bindgen writes a dependency's inline JS to snippets/ even when nothing imports it. A
# release is exactly the two files vendor/cad/units.json declares, so an imported snippet stops
# the build (the declaration and the route would need it) and an unreferenced one is dropped.
if grep -q "snippets/" "$out/theorem_studio.js"; then
  echo "theorem_studio.js imports from snippets/, which vendor/cad/units.json does not declare" >&2
  exit 1
fi
rm -rf "$out/snippets"
# Served as raw gzip bytes (no Content-Encoding), decompressed once as it arrives by the
# worker that loads it (lib/patch/studio.ts). -n keeps the name and time out of the header.
"${CAD_GZIP:-gzip}" "-$(declared gzipLevel)" -n -f "$out/theorem_studio_bg.wasm"
du -h "$out"/*.wasm.gz
echo "Built $out"
