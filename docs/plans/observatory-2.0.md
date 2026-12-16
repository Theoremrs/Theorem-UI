# The Observatory 2.0 · local qualification

## Boundaries

The independently built theorem-site repository owns the 2.0 public page,
App source, Sun Study calculation, art and copy. Site commit 5bb7d34 builds
the local review package. Its App source SHA-256 is
a3195c2f49882cbe3c0161f32e1ae0b341f1883147b36c890eedd41151bb6e8e.
The UI preserves 1.1 as the legacy fixture and default publishing input.
The cutover operation uses the explicit --source argument. Marked packages
must have matching metadata, source digest, surfaces and operation in the
adjacent requirements.json before publishing. The dry run consumes no login.
The actual publisher still writes an ordinary App and activates a pinned
revision through the product owner. Public projection, permission checks,
CADrs worker and sandbox are unchanged owners.

Entry accepts #tour=v1 or #study=v1,7,AAA,EE only within the supported
light range. The stage retains a sanitized entry in browser history for a
reload. An authenticated study takes precedence. The stage uses an in-memory
App state collection for this surface. Offers are editable, visible text and
never send on their own. Earlier comparison questions copy the two sets of
inputs and sample counts at the time of selection. There is no separate
server-verified attachment yet. CADrs keeps the most recent full solve,
refuses impossible geometry, and restores earlier valid dimensions on failure.
A pending solve delays Keep. Numeric CAD input and undo use the product worker.
The local wasm binary SHA-256 is
88661848039636ac2148d77037d10380ba813c652dc2dabb20ca8f0a84c14b52.
Rebuilding that binary depends on the spatial branch noted in
[the earlier candidate](working-demo-1.1/STATUS.md).

The guest session owner is unchanged. Anonymous reads, local edits and
drafts allocate no guest. Keep and Send serialize admission via Web Locks
where available. The study endpoint receives expected identity headers, the
pinned revision and a bounded journal with selected object and optional
flange values. It receives no computed output, URLs, local draft or cookie
from the App. A successful POST is followed by an authenticated GET of
the returned version before Saved is shown. A stale version cannot replace
a different snapshot. A retry of the same state after a dropped response
is idempotent. Signed-in and admitted edits save after a short idle period.
A failed restore prevents automatic writes. The login flow checks for a
guest, offers an explicit return to the demo and waits for held budget.
Only an explicit transfer request asks for a single-use continuation.
Transfer and completion retry uncertain responses with the same claim.
A second uncertain failure still needs reconciliation by the owners.

## Local verification

Use the local development stack with a separate data directory. Keep browser
state, provider keys, control credentials and logs out of Git. From the UI
worktree, set SITE to the independent site checkout, then run

```sh
source .demo-stack.env
export E2E_DATA_DIR="$HOME/.theorem/e2e-observatory-v2"
export E2E_SERVER_BIN="$HOME/.theorem/cargo-slots/slot-5/debug/rustyred-thg-server"
unset E2E_SCRIPTED_MODEL E2E_CONTROL_DATABASE_URL
export APP="$SITE/dist/publication/index.html"
THEOREM_LANDING_APP="$APP" bun test src/components/immersive src/lib/immersive src/lib/blocks/landing-publication.test.ts src/server/guest-session.test.ts src/server/theorem-auth.test.ts src/server/publish-proxy-immersive.test.ts
bun scripts/immersive/publish-landing.ts --source "$APP" --dry-run
node scripts/e2e/stack.mjs
```

Use the same environment for the following operations in a separate shell.
The first publication requires an authenticated development browser session
from scripts/e2e/lib.mjs. On an empty test stack, publish the preserved App
before the new one. Only run the rollback exercise on that isolated stack.

```sh
node --input-type=module -e "import {open} from './scripts/e2e/lib.mjs';const {browser}=await open('/login');await browser.close()"
bun scripts/immersive/publish-landing.ts --source publications/theorem-landing/index.html
bun scripts/immersive/publish-landing.ts --source "$APP"
node scripts/e2e/observatory-publication.mjs "$APP" --rollback
node scripts/e2e/observatory.mjs
node scripts/e2e/observatory-claim.mjs
node scripts/e2e/observatory-claim.mjs --live
```

The last two tests start at the independent static origin on port 4173.
The --live variant spends real model allowance. The --story variant of
observatory.mjs runs against Vite on port 3131 with THEOREM_LANDING_APP set.
It exercises the real App frame, surfaces and CADrs with a simulated anonymous
discovery response. It cannot qualify a claim or metered response.

## Remaining release checks

Use the acceptance document in theorem-site/docs/theorem-landing-2.0.
The live and edit-only paths need separate evidence. Additional gates include
concurrent account changes and failures during freeze, cross-device branch
and comparison restoration, cancellation, quota behavior, supported mobile
and assistive technology profiles, authorized founder collage, a reproducible
CADrs build, public binding inventory, a stable preview and a release rollback
exercise. Never use the local script results to infer public activation.
