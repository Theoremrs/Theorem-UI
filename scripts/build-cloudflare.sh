#!/bin/sh
# Builds the theorem-ui Worker: the prebuilt CAD releases (staged, never
# compiled here), the Ratzilla Terminal IDE WebAssembly, the browser Q8
# producer's code assets, then the app with Nitro's cloudflare_module preset.
set -eu
# cad-read-credentials: preflight-only
# Save the read credentials as unexported shell variables before running auth.
unset cad_read_key_id cad_read_secret_key
cad_read_key_id=${THEOREM_CAD_R2_READ_ACCESS_KEY_ID-}
cad_read_secret_key=${THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY-}
unset THEOREM_CAD_R2_READ_ACCESS_KEY_ID THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY
cd "$(dirname "$0")/.."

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

exec sh scripts/build-cloudflare-staged.sh
