#!/bin/sh
# Builds the theorem-ui Worker: the prebuilt CAD releases (staged, never
# compiled here), the Ratzilla Terminal IDE WebAssembly, the browser Q8
# producer's code assets, then the app with Nitro's cloudflare_module preset.
set -eu
cd "$(dirname "$0")/.."

# cad-read-credentials: preflight-only
# Save the read credentials as unexported shell variables before running auth.
unset cad_read_key_id cad_read_secret_key
cad_read_key_id=${THEOREM_CAD_R2_READ_ACCESS_KEY_ID-}
cad_read_secret_key=${THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY-}
unset THEOREM_CAD_R2_READ_ACCESS_KEY_ID THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY

# The predeploy authority gate (scripts/auth-authority.live.test.ts): sign in
# the way the deployed Worker will, with its own variables, against the
# authority it is configured with, before the long build. Workers Builds
# deploys what this builds, so a failed gate keeps the running version.
# THEOREM_AUTH_GATE=skip in the build's environment bypasses it.
if [ "${WORKERS_CI:-}" = 1 ] && [ "${THEOREM_AUTH_GATE:-}" != skip ]; then
  THEOREM_AUTH_LIVE=1 bun test scripts/auth-authority.live.test.ts
fi

# The CAD release preflight (scripts/cad/stage.mjs): the lock must select a
# published spatial and Studio release for exactly these sources; both are read
# whole from the private CAD bucket with the read-only build credential
# (THEOREM_CAD_R2_BUCKET, THEOREM_CAD_R2_ENDPOINT,
# THEOREM_CAD_R2_READ_ACCESS_KEY_ID, THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY) and
# checked against the lock before spatial is staged into src/spatial-wasm. No
# CAD crate is compiled in this build. Any refusal stops it here, before the
# long build and before Wrangler, so the running version stays.
THEOREM_CAD_R2_READ_ACCESS_KEY_ID="$cad_read_key_id" \
  THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY="$cad_read_secret_key" \
  bun scripts/cad/stage.mjs --deploy
unset cad_read_key_id cad_read_secret_key

# Workers Builds starts from a clean checkout. Provision the Rust tools only
# there; local developers keep their existing toolchain and credentials.
if [ "${WORKERS_CI:-}" = 1 ]; then
  if ! command -v rustup >/dev/null 2>&1; then
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs -o /tmp/theorem-rustup-init.sh
    sh /tmp/theorem-rustup-init.sh -y --profile minimal --default-toolchain 1.96.1
    . "$HOME/.cargo/env"
  fi
  rustup toolchain install 1.96.1 --profile minimal --target wasm32-unknown-unknown
  bindgen_version=$(bun -e 'const manifest = Bun.TOML.parse(await Bun.file("terminal/Cargo.toml").text()); console.log(manifest.dependencies["wasm-bindgen"].replace(/^=/, ""))')
  if [ "$(wasm-bindgen --version 2>/dev/null || true)" != "wasm-bindgen $bindgen_version" ]; then
    # The build image is x86_64 Linux, which has a prebuilt release; anywhere
    # else cargo builds it.
    if [ "$(uname -sm)" = "Linux x86_64" ]; then
      release="wasm-bindgen-$bindgen_version-x86_64-unknown-linux-musl"
      curl -sSfL "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$bindgen_version/$release.tar.gz" |
        tar -xz -C "$HOME/.cargo/bin" --strip-components=1 "$release/wasm-bindgen"
    else
      cargo +1.96.1 install wasm-bindgen-cli --version "$bindgen_version" --locked
    fi
  fi
fi

sh terminal/build.sh
bun run build:output-frame
# The browser Q8 producer's pinned code assets ship as Worker static assets;
# its weights exceed the 25 MiB asset limit and are streamed by the Worker.
bun scripts/semantic-q8/stage.mjs --code-only
# The public bootstrap only permits theorem.rs to frame it. Local rehearsals
# can supply their own separate bootstrap with a matching parent policy.
VITE_THEOREM_OUTPUT_FRAME_URL="${VITE_THEOREM_OUTPUT_FRAME_URL:-https://theorem-output-frame.travisgilbert-portfolio.workers.dev/__output-frame/v2/}" \
  NITRO_PRESET=cloudflare_module bun --bun vite build
bun scripts/semantic-q8/check-output.mjs .output/public
