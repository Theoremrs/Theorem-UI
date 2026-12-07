# Document Engine staging

Stage the real Theorem UI and matching Theorem server on the Mac mini. Use
localhost for testing on the mini or a private HTTPS origin for remote browser
testing, so the browser can exercise the same storage and sync APIs as
production. Keep the composer opt-in with `?composer=engine`. This is not
the production Cloudflare or Fly rollout.

## Before starting

- Run directly on the mini through Delta; SSH is not needed. Confirm that
  both attached worktrees load there and verify the intended staging UI origin.
- Record immutable source revisions for both repositories, the generated SDK
  version and archive digest, the server feature flags, and the previous staging
  artifacts if replacing an existing candidate. Do not deploy an arbitrary
  worktree checkout with in-flight edits.
- Use a separate staging tenant, store directory, and OAuth client/callback
  for `<staging-origin>/auth/callback`. Give that origin its own session
  configuration. Keep the UI's `THEOREM_API_URL` server-side and point it only
  at the staging API. Do not reuse production credentials or point staging at
  the live store. Do not run the legacy Notes migration.

## Deploy and verify

1. Build the staged Theorem server from the recorded revision using its normal
   locked Cargo build. Start it against the staging store and check readiness
   and authenticated Documents v2 access before exposing the UI. Include the
   `dictation` feature only if the staging speech provider is configured and
   approved for testing.
2. Build Theorem-UI with `bun install --frozen-lockfile` and `bun run build`,
   then serve the resulting `.output/` with `bun run start`. The terminal WASM
   build needs the toolchain in `terminal/rust-toolchain.toml`, not the
   Homebrew compiler. If both are installed, run the build with
   `PATH="$HOME/.cargo/bin:$PATH"`. Bind the proxy and OAuth settings to the
   verified staging API and origin; don't use the Cloudflare production deploy
   command.
3. Sign in to staging and follow [manual sign-off](MANUAL-SIGNOFF.md) in an
   actual chat and Notes pane. Check formatting and code on send/edit/reopen,
   nested edit/undo/reload/outdent, and convergence of the same note in two
   browser profiles. If a provider is enabled, use only the one approved for
   staging. Record which checks ran, which were blocked, and the deployed
   revisions.

For a pre-deploy smoke on the mini, `node scripts/e2e/stack.mjs --built`
serves `.output/` and a chosen local `E2E_SERVER_BIN` against an isolated
store and test sign-in. Set a fresh `E2E_DATA_DIR` and unused `E2E_*_PORT`s
instead of the defaults: the existing Theorem Dev UI and API use ports `3102`
and `8392`. With `E2E_SCRIPTED_MODEL=1`, the app's real send path defaults to
the scripted fixture instead of calling an external model. This smoke does
not verify the deployed sign-in or dictation configuration. Keep this smoke
stack on loopback: its test identity provider is not a real authentication
boundary for remote access.

Use turn scratch space only for automated runs that can be discarded. For a
preview handed to someone for manual testing, keep `E2E_DATA_DIR` in a
Git-ignored directory outside turn scratch space (for example,
`.theorem/e2e-preview/<run>`). The directory holds both the store and the
sign-in settings needed to restart the same preview. This is still test data,
not a production workspace.

### Mac mini build and smoke status

- `bun install --frozen-lockfile` and
  `PATH="$HOME/.cargo/bin:$PATH" bun run build` passed on the mini.
- The built UI opened a canonical block note and saved via the native
  transaction in Chromium (`--check TR-B12`, 7 steps), using an isolated
  store and the previous dev backend (`bb65910c`). That is a built-UI smoke,
  not a matched candidate or a deployment.
- On that same stack, `node scripts/e2e/composer-live.mjs` passed the
  full send, reopen, and edit/resubmit checks with the scripted model.
  The first attempt stopped before sending because the model picker had
  painted before preferences loaded. The check now waits for the exact
  scripted selection before allowing a send. Dictation remained blocked.
- `--check TR-B05` also reached its four explicit blocked steps without an
  assertion failure on that built-UI stack. Both editors converged after
  independent moves, a move plus an edit, and a move versus delete. The
  runner returned nonzero because the full row remains open.
- The matched server build was stopped by its 5 GiB disk-headroom guard on
  the mini. It did not produce a candidate server binary. The existing dev
  services and store remain unchanged; the loopback preview still uses the
  previous backend.

### Saved messages without a response

`principal_binding_not_materialized` with “could not be materialized” comes
from authenticated run startup, after the chat turn was saved. Do not send a
second copy to diagnose it. Identify the affected UI origin and API first,
and use the request reference for read-only operator diagnosis. A scripted
reply on a disposable account does not rule out a binding failure on
another deployment or account.

On the loopback preview, the test sign-in produced two distinct OAuth
subjects from usernames that differed only in case. Both used the same OAuth
client. Its server issued a client-wide binding ID, but the durable binding
had one owner, confirmed by reading its journal record. The later subject
could save a chat turn but could not start its run. The defect affects
distinct subjects regardless of case: the server must preserve opaque OAuth
subject IDs, not lowercase them. On a preview still running the old backend,
keep the affected browser tab open: its pending-send record is session-scoped.
Do not delete the binding or change the owner to make a second account work.

The MacBook candidate (`bb65910c` plus the worktree changes) built with
`cargo build --locked -p rustyred-thg-server --bin rustyred-thg-server`
using `CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0`. On a separate
loopback stack (`3135`/`8435`, embedded RedCore and the scripted model),
`node scripts/e2e/two-subjects.mjs` verified that two different signed-in
subjects each saved exactly one message and received a completed reply. The
follow-up that passes the same owned binding to native chat tools also built:
`node scripts/e2e/two-subjects.mjs` and `node scripts/e2e/composer-live.mjs`
passed against that binary on a fresh stack (`3145`/`8445`), with dictation
still blocked by the test stack's missing endpoint. Focused server tests
passed for owner continuity, native tool admission, and retry after a saved
turn's run failed to start. On a separate disposable store, the old binary
saved the second account's message but refused to start its run. After
replacing the binary with the candidate while retaining the store, signers,
ports and browser tab, **Retry saved send** kept the same message ID exactly
once and completed a scripted reply. The original `3115` preview later stopped
and its turn-scratch directory was no longer available; the recovery check
did not restore that preview's conversation.

The `3147` preview was restarted after the local `main` catch-up (UI
`0be098d9`, server `ca35b4bd9b`) with the same store and sign-in settings.
Its backend reads a persistent `THEOREM_CREDENTIALS_KEY` from the preview's
private `provider-keys.env`; the key material stays outside the checkout.
Keep that key with the preview's configuration: replacing it without a
rotation would prevent the server from reading credentials already saved
with it. The authenticated credentials endpoint changed from
`keysStorable: false` to `true`. The default remains `fixture/scripted`;
no live OpenRouter request was made to verify this change.

Stop on an auth/tenant mismatch, a UI/API contract mismatch, or an unexpected
store path. To roll back, stop the candidate or restore the previous pair and
its routing. Keep the staging store and logs for diagnosis; a binary rollback
is not a data rollback. Do not change the production services.
