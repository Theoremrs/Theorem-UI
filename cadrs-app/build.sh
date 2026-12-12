#!/bin/sh
# Builds the CADrs app for the browser, as https://cadrs.net is built (its tools/web/build.sh),
# with Theorem's page around it, into .cadrs-app/public (gitignored), which the server mounts
# at /cadrs (vite.config.ts). A part's dossier opens it on that part ("CADrs").
#
#   cadrs.js, cadrs_bg.wasm.gz          the app drawn with WebGPU (the `cadrs` crate, unchanged)
#   cadrs_gl.js, cadrs_gl_bg.wasm.gz    the app drawn with WebGL2, for browsers without WebGPU
#   theorem_cadrs_bridge.js, _bg.wasm.gz  cadrs-app/bridge: a part as a CADrs document, and a
#                                       document's parts as STEP
#   bundle.tar.gz                       the app's built-in libraries and samples
#   index.html, theorem.js, bridge.worker.js  cadrs-app/web: the page, talking to Theorem
#   files.js, keyboard.js, cadrs.png    the app's own page scripts (tools/web), unchanged
#
# The CADrs source is the revision spatial/ pins, fetched into CADRS_SRC (default
# .cadrs-app/src). Its toolchain (rust-toolchain.toml: a nightly with wasm32) installs on first
# use; wasm-bindgen-cli must match its Cargo.lock (CADRS_WASM_BINDGEN names the binary when
# the one on PATH is spatial's). CARGO_TARGET_DIR is honoured: the build is large.
# CADRS_WEB_ONLY=webgpu|webgl2 builds one of the app's two modules.
set -eu
cd "$(dirname "$0")/.."
root="$(pwd)"
rev="$(sed -n 's/^cadrs_kernel = .*rev = "\([0-9a-f]*\)".*/\1/p' spatial/Cargo.toml)"
[ -n "$rev" ] || { echo "cannot read the CADrs revision from spatial/Cargo.toml" >&2; exit 1; }
src="${CADRS_SRC:-$root/.cadrs-app/src}"
out="$root/.cadrs-app/public"

if [ "$(git -C "$src" rev-parse HEAD 2>/dev/null || true)" != "$rev" ]; then
  mkdir -p "$src"
  git -C "$src" init -q
  git -C "$src" fetch -q --depth 1 https://github.com/netrondev/cadrs "$rev"
  git -C "$src" checkout -q --force FETCH_HEAD
fi

# The bridge is a member of the CADrs workspace (its `crates/*`), so it builds with the
# workspace's dependencies and patches; Cargo.lock gains its one entry.
rm -rf "$src/crates/theorem_cadrs_bridge"
cp -R cadrs-app/bridge "$src/crates/theorem_cadrs_bridge"

wasm_bindgen="${CADRS_WASM_BINDGEN:-wasm-bindgen}"
want="$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"/\1/p;}' "$src/Cargo.lock")"
have="$("$wasm_bindgen" --version 2>/dev/null | cut -d' ' -f2 || true)"
if [ "$have" != "$want" ]; then
  echo "wasm-bindgen-cli $want is needed (found: ${have:-none}):" >&2
  echo "  cargo install --locked wasm-bindgen-cli --version $want --root <dir>" >&2
  echo "  CADRS_WASM_BINDGEN=<dir>/bin/wasm-bindgen sh cadrs-app/build.sh" >&2
  exit 1
fi

# Some dependencies compile C for wasm32 (ring, under iroh): Apple's clang has no wasm32
# target, so on a Mac take Homebrew's LLVM unless a compiler is named.
if [ -z "${CC_wasm32_unknown_unknown:-}" ] && [ "$(uname)" = Darwin ]; then
  for llvm in /opt/homebrew/opt/llvm/bin /opt/homebrew/opt/llvm@*/bin /usr/local/opt/llvm/bin; do
    if [ -x "$llvm/clang" ]; then
      export CC_wasm32_unknown_unknown="$llvm/clang" AR_wasm32_unknown_unknown="$llvm/llvm-ar"
      break
    fi
  done
  [ -n "${CC_wasm32_unknown_unknown:-}" ] ||
    { echo "a clang that targets wasm32 is needed: brew install llvm" >&2; exit 1; }
fi

target="${CARGO_TARGET_DIR:-$src/target}"
export CARGO_TARGET_DIR="$target"
# Whole-crate builds, as the site's (cadrs's .cargo/config.toml makes release incremental).
export CARGO_INCREMENTAL=0
mkdir -p "$out"

cd "$src"
# build <features> <module name>: the app's two builds both end as web/cadrs.wasm.
build() {
  cargo build --profile web --target wasm32-unknown-unknown -p cadrs --no-default-features -F "$1"
  "$wasm_bindgen" --target web --no-typescript --remove-name-section --remove-producers-section \
    --out-name "$2" --out-dir "$out" "$target/wasm32-unknown-unknown/web/cadrs.wasm"
  gzip -9 -f "$out/$2_bg.wasm"
}
only="${CADRS_WEB_ONLY:-}"
if [ -z "$only" ] || [ "$only" = webgl2 ]; then build "" cadrs_gl; fi
if [ -z "$only" ] || [ "$only" = webgpu ]; then build gpu,webgpu cadrs; fi

cargo build --profile web --target wasm32-unknown-unknown -p theorem_cadrs_bridge
"$wasm_bindgen" --target web --no-typescript --remove-producers-section \
  --out-dir "$out" "$target/wasm32-unknown-unknown/web/theorem_cadrs_bridge.wasm"
gzip -9 -f "$out/theorem_cadrs_bridge_bg.wasm"

# The samples are cadrs_core::documents_page::SAMPLES' keys.
samples="$(sed -n 's/^ *key: "\(.*\)",$/fixtures\/\1.cadrs/p' crates/cadrs_core/src/documents_page.rs)"
# shellcheck disable=SC2086
tar --format=ustar -czf "$out/bundle.tar.gz" libraries $samples
cp tools/web/files.js tools/web/keyboard.js assets/icons/cadrs.png "$out/"
cd "$root"
cp cadrs-app/web/index.html cadrs-app/web/theorem.js cadrs-app/web/bridge.worker.js "$out/"

# The page and its scripts ask for each other as `<file>?v=<this build>`, so a cache that
# outlives a build never pairs two builds' files.
version="$(git rev-parse --short HEAD)-$(date +%s)"
for file in "$out"/index.html "$out"/theorem.js "$out"/bridge.worker.js \
  "$out"/cadrs.js "$out"/cadrs_gl.js; do
  [ -f "$file" ] || continue
  sed "s/?v=dev/?v=$version/g" "$file" > "$file.tmp" && mv "$file.tmp" "$file"
  sed -E "/^import /s#(\./snippets/[^'\"?]*)(['\"])#\1?v=$version\2#" "$file" > "$file.tmp" &&
    mv "$file.tmp" "$file"
done
du -h "$out"/*.wasm.gz
echo "Built $out (mounted at /cadrs)"
