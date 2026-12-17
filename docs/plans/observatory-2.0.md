# The Observatory 2.0 · local qualification

## Boundaries

The independently built theorem-site repository owns the 2.0 public page,
App source, Sun Study calculation, art and copy. Site commit f4e13b2 and engine commit 710e3a1cf support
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

## Study identity

A guest study belongs to one visitor workspace. On explicit claim, the UI
server uses the product bootstrap's verified user ID, tenant and principal,
with membership checked by the control plane. The native transfer copies the
study and receipt in the same graph transaction. A person's study key uses
the tenant and verified user ID so it survives rotation of the OAuth session.
Current request verification, expected identity and anti-forgery checks
still use the current session. A copied conversation may be read from a new
session only with matching receipt, account, tenant, owner and thread ID.
This read proof grants no general right to write to a prior session's thread.
If multiple studies have the same publication revision the most recently
updated one is shown. Older studies remain separate graph records.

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
THEOREM_LANDING_APP="$APP" bun test src/components/chat/xanadu-workspace.test.tsx src/components/chat/xanadu-surface.test.tsx src/components/immersive src/lib/immersive src/lib/blocks/landing-publication.test.ts src/server/guest-session.test.ts src/server/theorem-auth.test.ts src/server/publish-proxy-immersive.test.ts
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
node scripts/e2e/observatory-isolation.mjs
node scripts/e2e/observatory-claim.mjs
node scripts/e2e/observatory-claim.mjs --live
node scripts/e2e/observatory-claim.mjs --reopen
```

The three claim checks start at the independent static origin on port 4173.
The --live variant spends real model allowance. Run --reopen against the
result of --live to check that the question, answer and expanded discussion
can all be read with a new sign-in and new run requests blocked. A new
edit-only transfer to that account would become the most recent study. The --story variant of
observatory.mjs runs against Vite on port 3131 with THEOREM_LANDING_APP set.
It exercises the real App frame, surfaces and CADrs with a simulated anonymous
discovery response. It cannot qualify a claim or metered response.

## Observations on December 16, 2026

These checks used the isolated local stack with development identity and
control plane. They cover parts of the authored scenarios. No production
binding, public DNS record or remote repository was changed.

- ART and SUN. A clean site-only install, build and three tests reproduced
  the output. The independent checker accepted all seven fixture readbacks.
  At 315° and 36°, removing one floor reduced the shaded count from 880 to
  289 out of 1,024. The 300° and 30° preset yielded 409. Chromium covered
  eight viewport and scale combinations plus reduced motion, keyboard,
  missing scripts, missing graphics and forced context loss. The five cold
  runs per viewport in evidence/lab.json are local measurements. The final
  local first-view estimates were 524,931 bytes desktop and 400,096 bytes
  portrait. Compressed interaction code was 8,816 bytes. Chromium reported
  LCP of 68–116 ms, CLS below 0.015 and 13.6–35.2 ms to a light change.
  These measurements used local HTTP and simulated viewports, with no
  throttling or field INP data. Twenty reloads with lighting, resize, offscreen
  pause and return gave 180 DOM nodes and 52 event listeners each time.
  Doubled root text with forced colors fit 320 CSS pixels. The lifecycle test
  did not measure physical GPU memory or real background-tab throttling.
- SHIP. The preserved 1.1 revision was
  `sha256:a08f610be3b47f509422473886297454532a600b21b9c88c53c3fa4844008435`.
  The 2.0 revision was
  `sha256:17b476e2fbd9a0a1ff70a0e692b309a34947148cb4edac891dd99147769a70a6`.
  Public reads verified the old pin, new source digest and grants on join,
  theorem and theorem-landing. The last alias was rolled back, read at the
  pinned 2.0 revision during rollback and reactivated.
- WORK. The product served the App at 1440 × 900, 390 × 844 and 320 × 568.
  Tests edited the tower, restored history, prepared an earlier comparison
  and exercised the CADrs worker at 120 and 163 mm. Undo restored 146.0 cm³
  and 1.15 kg in steel. Passive interaction made no API POST. The phone
  run included guided entry, keyboard skip and a light preset.
- KEEP. Editing only, dropping the first accepted save response, retrying,
  signing in and reopening in a new context recovered the study and 163 mm
  diameter. No synthetic thread was created. Separate guests could not
  exchange studies or expected identity. Of two competing saves with one
  version exactly one succeeded. The other returned 409. The exact retry
  matched, the invalid angle returned 422 and the unknown revision 403.
  No model allowance was consumed by these checks.
- Live path. One actual prompt about the changed tower returned 591/1024,
  about 57.7% of the square. The first settled debit was 7,981 microdollars.
  Dropping the prompt into Xanadu started one separate expansion. The
  cumulative guest meter reached 24,225 microdollars with no pending hold.
  The initial run transferred and reopened the main conversation but found
  four missing reads in a fresh session. After correcting the verified
  receipt checks, the no-admission replay reopened that same saved answer,
  expansion, town and flange across a server restart. The rail shows only
  other conversations copied into that project by the same receipt. The
  recovered side discussion is read-only under a new credential. The local
  binary omits the optional dictation feature. An authenticated capability
  probe returned 404 and is recorded separately. No anonymous or guest
  dictation request is expected.
- Focused UI tests passed 219 of 219 including the two Xanadu test files. Project-wide TypeScript checking
  (`node_modules/.bin/tsc --noEmit --pretty false`) still reports 63
  diagnostics outside the modified files. Focused native tests passed 13
  with one ignored test requiring a separate compiled native App package.
  Commands from the engine checkout were

```sh
export CARGO_BUILD_JOBS=4 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_INCREMENTAL=0
scripts/cargo-scheduled.sh test --manifest-path rustyredcore_THG/Cargo.toml --locked -p rustyred-thg-server --lib -- guest_ xanadu_http_api_placements review_list_is_empty inventory_recovers_an_account
scripts/cargo-scheduled.sh build --manifest-path rustyredcore_THG/Cargo.toml --locked -p rustyred-thg-server --bin rustyred-thg-server
```

The server binary built with warnings. The full workspace test matrix,
standalone Cargo check and doctests were not run. Earlier development
sessions logged ResizeObserver warnings and an aborted Vite request when
closing a browser during a save. The final layout and reopen checks passed
with the selection read back before closing the browser. The complete paid
journey has not been repeated on the last build. Reopening used the actual
paid output retained from the first run.

## Remaining release checks

Use the acceptance document in theorem-site/docs/theorem-landing-2.0.
The remaining checks include two branches, deployment identity,
concurrent account changes and failures during freeze, cross-device continuation
and comparison restoration, cancellation, quota behavior, supported mobile
and assistive technology profiles, authorized founder collage, a reproducible
CADrs build, public binding inventory, a stable preview and a release rollback
exercise. Never use the local script results to infer public activation.

## Guest chat and typing

Publication admission and the current identified bootstrap control guest
presentation. A superseded account response or a refresh without a principal
must not overwrite that choice. The server remains the permission authority.
A guest send advertises browser Python and inline presentation. Signed-in
workbench tools stay out of the guest prompt.

Run `node scripts/e2e/observatory-typing.mjs` with the local guest stack on
port 3122. The test opens a transient guest session without a model call,
seeds 825 paragraphs with URLs, types a follow-up using native keys and checks
that the full text survives without virtual-cursor layout reads. Timing is
diagnostic. The shared composer tests check the Markdown that is sent.
