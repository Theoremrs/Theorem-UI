#!/bin/sh
# Builds OP Studio's portable editor from a checkout at the pin and stages what the
# design canvas hands to its frame into OP_STUDIO_OUT (default src/op-studio-wasm,
# gitignored). Without it the app runs as before and says the canvas is not here.
#
#   OP_STUDIO_SRC=<checkout with its submodules> op-studio/build.sh
#
# OP_STUDIO_BUILT names an op_host_web.wasm already built from that checkout, so a
# machine that queues its compiles can run them its own way. The checkout has to be the
# pin exactly; the one change this makes is to the built module, and is in the pin's
# `patches`. OP_STUDIO_WASM_BINDGEN names the CLI.
set -eu
here="$(cd "$(dirname "$0")/.." && pwd)"
out="${OP_STUDIO_OUT:-$here/src/op-studio-wasm}"
src="${OP_STUDIO_SRC:?a checkout of OP Studio at vendor/op-studio/PIN.json}"
pin() { node -p "require('$here/vendor/op-studio/PIN.json').$1"; }

[ "$(git -C "$src" rev-parse HEAD)" = "$(pin opStudio.commit)" ] || { echo "OP Studio is not at the pin $(pin opStudio.commit)" >&2; exit 1; }
[ "$(git -C "$src/vendor/jian" rev-parse HEAD)" = "$(pin jian.commit)" ] || { echo "Jian is not at the pin $(pin jian.commit)" >&2; exit 1; }
[ -z "$(git -C "$src" status --porcelain --untracked-files=no)" ] || { echo "The OP Studio checkout has changes; the pin has none" >&2; exit 1; }

wasm_bindgen="${OP_STUDIO_WASM_BINDGEN:-wasm-bindgen}"
want="$(pin build.wasmBindgen)"
have="$("$wasm_bindgen" --version 2>/dev/null | cut -d' ' -f2 || true)"
[ "$have" = "$want" ] || { echo "wasm-bindgen-cli $want is needed (found: ${have:-none})" >&2; exit 1; }

built="${OP_STUDIO_BUILT:-}"
if [ -z "$built" ]; then
  target="$(mktemp -d)"
  (cd "$src" && CARGO_TARGET_DIR="$target" cargo build -p op-host-web --features portable-editor \
    --target wasm32-unknown-unknown --release --config 'profile.release.opt-level="z"' --locked)
  built="$target/wasm32-unknown-unknown/release/op_host_web.wasm"
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# mount_portable takes no language and names Chinese in its own options. English is in
# the module too, under a name as long, so the one is written over the other in place.
node - "$built" "$work/op_host_web.wasm" <<'JS'
const { readFileSync, writeFileSync } = require('node:fs')
const [from, to] = process.argv.slice(2)
const module = readFileSync(from)
const was = Buffer.from('?embed=vscode&chat=host&locale=zh-CN')
const at = module.indexOf(was)
if (at < 0 || module.indexOf(was, at + 1) >= 0) throw new Error('The editor does not name its language once, as it did at this pin')
Buffer.from('?embed=vscode&chat=host&locale=en-US').copy(module, at)
writeFileSync(to, module)
JS
"$wasm_bindgen" --target web --out-dir "$work" "$work/op_host_web.wasm"
if command -v wasm-opt >/dev/null 2>&1; then
  wasm-opt --enable-bulk-memory --enable-bulk-memory-opt --enable-nontrapping-float-to-int -Oz \
    "$work/op_host_web_bg.wasm" -o "$work/small.wasm" && mv "$work/small.wasm" "$work/op_host_web_bg.wasm"
fi

mkdir -p "$out/fonts"
# One module: the frame that runs it can load no other file. It is given the wasm's bytes.
"$here/node_modules/.bin/esbuild" "$work/op_host_web.js" --bundle --format=esm --minify --log-level=error \
  --outfile="$out/editor.js.txt"
cp "$work/op_host_web_bg.wasm" "$out/editor.wasm"
cp "$src/crates/op-host-desktop/assets/fonts/Inter-VF.ttf" "$out/fonts/Inter-VF.ttf"
cp "$src/crates/op-host-native/assets/Roboto-Regular.ttf" "$out/fonts/Roboto-Regular.ttf"
cp "$src/crates/op-editor-ui/assets/iconify-catalog-core.json" "$out/iconify-catalog-core.json"
cp "$src/LICENSE" "$out/LICENSE-op-studio.txt"
cp "$src/packaging/shared/fonts/OFL-Inter.txt" "$out/fonts/OFL-Inter.txt"
node "$here/op-studio/crate-notices.mjs" "$src" "$out/THIRD_PARTY_CRATES.txt"
ls -l "$out" "$out/fonts"
