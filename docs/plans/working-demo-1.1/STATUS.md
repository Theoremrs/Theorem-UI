# Working demonstration 1.1: status of the runnable M1 + M2 candidate

Governing spec: `SPEC-THEOREM-LANDING-EXPERIENCE-1.1` (packet `theorem-working-demo-1.1`, 2026-12-10),
which keeps all 23 foundation requirements, all 31 LAND requirements and DEMO-R01..R03. This file
records the runnable **M1 + M2** candidate built on the foundation
(`docs/plans/immersive-publication-foundation/`): live budgeted anonymous guest workspaces, guest
Xanadu branch expansion, cross-guest isolation, and "Keep what you started" sign-up continuation
with 1-to-1 graph transfer into the authenticated account. Live-provider acceptance, M3 visual
polish, and production deployment remain gated.

## Candidate (local, not pushed, not merged, not deployed)

| Repo           | Branch / worktree     | Base                                                  | Delta                                                                                                            |
| -------------- | --------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Theorem-UI     | `t3/working-demo-1.1` | foundation `5a1cd167` (PR #211) on `main` `90b21a3b`  | landing App (X-ray mouse-follower removed), passive guest composer, guest proxy assertions, OAuth claim callback |
| Theorem        | `t3/working-demo-1.1` | `0919de1f6` (`origin/t3/immersive-publication-foundation`, PR #1301) | `guest_audience.rs`, `guest_control.rs`, `guest_transfer.rs`, publication grant checks, guest Xanadu & run visibility |
| Django-Theorem | `t3/working-demo-1.1` | `a2b3eef` (`t3/immersive-guest-owner`, PR #41)        | `apps.guests` verified against real PostgreSQL 17 and wired into `scripts/e2e/stack.mjs` (`E2E_GUESTS=1`)        |

Server binary: `rustyred-thg-server`, `dev` profile with `CARGO_PROFILE_DEV_DEBUG=0`, built from the
Theorem candidate in pooled slot 2 (`/Users/travisgilbert/.theorem/cargo-slots/slot-2`).

## What works now

1. **The landing App** (`publications/theorem-landing/index.html`) is an ordinary Theorem App,
   published by `scripts/immersive/publish-landing.ts` as one revision at three slugs (`join`,
   `theorem`, `theorem-landing`), identical revision id at each.
   - Beat 0: "Hello, / world." drawn by 2,048 points relaxed with `@theorem/luma`'s
     `LumaGradientDescentEngine` (WebGPU, luma.gl v10; four 1,024-dimension engines). Passive
     arrival makes no model call and allocates zero guest workspaces.
   - Beats 1–6: pull-back into a glyph desert, the live workspace (open to anonymous visitors before
     sign-in), Expand here, four flyover chapters, Look closer (explicit `Inspect` button panel and
     four atmosphere presets kept in the presentation checkpoint; the mouse-following circular X-ray
     overlay has been removed), the ending ("Keep what you started." or "Make it yours." from
     projected work), and a text creator credit.
2. **Anonymous guest composer and budgeted guest workspaces (M2)**:
   - Passive arrival (`GET /api/guest/v1/session` -> `{ guest: null }`) renders
     `PassiveGuestComposer` in `src/components/immersive/publication-workspace.tsx` with editable
     prompt suggestions, IME-safe Enter-to-submit, and truthful disclosure (`$10` demo allowance,
     72-hour unclaimed expiry) while allocating nothing on the server.
   - Deliberate first submit calls `POST /api/guest/v1/session`, minting an `HttpOnly`
     `SameSite=Lax` (`__Host-` in production) guest cookie via `Django-Theorem` and dispatching the
     visitor's prompt into the real `TheoremRuntimeProvider`, `<Thread>`, and
     `<XanaduThreadWorkspaceView>`.
   - `src/server/theorem-proxy.ts` strips browser-supplied `X-Theorem-Visitor` and
     `X-Theorem-Guest-*` headers, resolves the guest cookie against `Django-Theorem`, and asserts
     `X-Theorem-Guest-Workspace`, `X-Theorem-Guest-Project`, and `X-Theorem-Guest-Epoch` alongside
     `THEOREM_GUEST_API_TOKEN` (`audience:guest`).
   - `guest_audience.rs` fences `audience:guest` to `GUEST_ROUTES` (refusing `/mcp`, `/graph/*`,
     `/internal/*`, preferences, credentials, ACP, and publication writes), enforces active
     manifest surface/operation grants on `X-Theorem-Publication`, and isolates each guest under
     `guest:<workspace_id>` with a closed tool catalog (no Code Mode, host FS, terminals, or
     tenant-wide memory recall).
   - `guest_control.rs` reserves budget before model dispatch (`POST /internal/guest/reservations`),
     enforces hard `(max_output_tokens, max_steps)` ceilings from `CatalogPricing`, and settles
     metered tokens or releases unspent holds on completion/drop.
   - Guests can drag their message or settled block onto "Expand here" to open a linked Xanadu
     discussion branch; single-concurrency `429` holds queue as `202 xanadu_expansion_pending` and
     auto-resume when the parent turn settles.
3. **"Keep what you started" account continuation & expired-storage purge (M2)**:
   - Clicking "Keep what you started — Create account" routes through `/login?returnTo=...` ->
     `signIn` (`src/server/theorem-auth.ts`), which seals a single-use `thc_...` claim continuation
     ticket inside the `iron-session` OAuth state.
   - On `/auth/callback`, `redeemGuestClaimOnSignIn` verifies the newly authenticated account via
     `GET /api/chat/v1/bootstrap`, freezes the guest workspace in `Django-Theorem`, runs
     `POST /internal/guest/v1/transfer` (`guest_transfer.rs`) to stage and atomically commit copied
     projects, threads, branches, messages, settled blocks, placements, and private Xanadu lineage
     assertions into the account's tenant with a verified 1-to-1 ID bijection, completes the claim
     (revoking and clearing the guest cookie), and reopens the publication synchronously bound to
     the claimed thread. Any failure prior to completion calls `/abandon` so the guest workspace
     stays active.
   - `POST /internal/guest/v1/purge` tombstones expired/revoked guest edges and nodes in two stamped
     batches without touching sibling guests or claimed work in account tenants.

## Evidence (locally tested integration, scripted model + real Postgres/RedCore)

1. **Django control plane (`Django-Theorem`)**:
   - `DATABASE_URL="postgresql://postgres@127.0.0.1:63557/theorem_guest_pytest" pytest -q tests/test_guests.py` -> **33 passed, 0 skipped** (including row-locking concurrency tests).
2. **Rust guest runtime & transfer (`Theorem`)**:
   - `cargo test --locked -p rustyred-thg-server --lib guest_` -> **8 passed, 0 failed** (`guest_audience`, `guest_control`, and `guest_transfer` unit and embedded-RedCore router tests).
3. **UI unit & contract tests (`Theorem-UI`)**:
   - `bun test src/server/guest-session.test.ts src/lib/blocks/landing-publication.test.ts` -> **20 passed, 0 failed**.
   - `./node_modules/.bin/tsc --noEmit` -> **0 errors in changed files**.
4. **Mounted Chromium E2E (`Theorem-UI` + `Theorem` + `Django-Theorem`)**:
   - `E2E_SLUG=theorem-landing E2E_SCRIPTED_MODEL=1 node scripts/e2e/immersive-publication.mjs` -> **24/24 checks passed, 0 page or API errors** (`$E2E_DATA_DIR/shots/immersive-publication/`):
     passive zero-allocation arrival, WebGPU hero (`luma.gl v10`), mouse-following X-ray circle
     confirmed removed + explicit `Inspect` panel verified, anonymous live guest composer, draft-only
     suggestions, guest admission (`$10.00` allowance), reply streaming & `$0.50` hold banner,
     anonymous Xanadu branch expansion, guest reload persistence, cross-guest `401`/`404` isolation
     in a second browser context, and "Keep what you started" OAuth sign-in transferring both the
     root thread and expanded Xanadu discussion thread (+ lineage assertions) into `claude-e2e` and
     reopening them cleanly.
   - *Note:* Runs with `E2E_SCRIPTED_MODEL=1` prove full local multi-service integration, not
     live-provider (`OPENROUTER_API_KEY`) acceptance.

## Redesign: opening, landscape and floating composer (2026-12-12)

The landing App was rewritten on a near-white ground (`--bg #f8f7f4`, dark stone
ink, graphite structure) with one accent per composition: iris and gold arrive
in the hero glyphs as they settle; technical blue belongs only to the part's
handles and parameters. Beige/parchment surfaces are gone.

- **Opening → landscape.** The message settles by gradient descent (WebGPU,
  per-step objective kept), recedes into the sun, and the camera tilts onto an
  isometric drafting ground carrying three working things: the page's own
  objective history (data board), a town grown from a seed by three rules
  ("Grow another"), and a live CADrs flange.
- **`cad-part` surface kind.** The App declares a `cad-part` slot naming its
  part; the host solves the embedded FeatureScript in the spatial wasm worker
  and mounts an editable part (drag the diameter handle, −/+ bolts; volume,
  area and mass re-solve). Server grant list, contract (Amendment 2), the
  publish scripts and the story list the new kind.
- **Composer, not chat window.** Before anything is asked the page shows one
  floating composer: "What are you curious about?", "Ask Theorem anything…",
  and three starting points (Design something / Investigate data / Create a
  world) that fill the composer and never submit. Kit and Theo are left out of
  published pages (`figures={false}`). Once a conversation opens, the data
  board and introductions fade and the town moves into the gap.

Evidence (live stack, real OpenRouter model `thinkingmachines/inkling`):

- `bun test` landing/immersive/publication suites pass (214 + the new
  surfaces test; 33 in `surfaces.test.ts`, which fails with the `cad-part`
  rule removed).
- `rustyred-thg-server` `theorem_publish::immersive`: 13 passed; removing
  `cad-part` from `SURFACE_KINDS` fails the staging test.
- Published `join`, `theorem`, `theorem-landing`; a guest browser journey
  (`.tmp-cad`, not committed) dragged the diameter 120 → 163 mm (V 146.0 →
  260.7 cm³), chose a starting point (draft filled, no guest created), sent it,
  and received a real model answer; the guest allowance read $9.97 of $10.00.
- Limitation: with tools, a guest run has `MAX_GUEST_STEPS_WITH_TOOLS` = 4.
  The model can spend steps on tools a guest cannot use (`codemode` without
  `language`; filesystem refused), and the reply is then labelled "Did not
  finish" (`stopReason: run_budget`) though a full answer arrived.
- Limitation: "Ask Theorem about it" fills the composer; no agent operation
  yet applies changes to the part. The CADrs crate and `lib/patch` come from
  the unmerged `claude/unified-spatial-graph` branch; build `src/spatial-wasm`
  with `spatial/build.sh`.
- Remaining choreography (after the work beat) is unchanged pending review.

## Running it

```sh
# Theorem: build the server in the pooled slot (see CONVENTIONS.md)
CARGO_TARGET_DIR=/Users/travisgilbert/.theorem/cargo-slots/slot-2 \
  CARGO_BUILD_JOBS=4 CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0 \
  cargo build --manifest-path rustyredcore_THG/Cargo.toml --locked -p rustyred-thg-server --bin rustyred-thg-server

# Theorem-UI: isolated stack with Django guest control plane on port 8415
cd /Users/travisgilbert/.t3/worktrees/Code/theorem-working-demo-1.1/Theorem-UI
source .demo-stack.env
E2E_SCRIPTED_MODEL=1 node scripts/e2e/stack.mjs   # scripted replies ("ok")
# or, for real inference: leave E2E_SCRIPTED_MODEL unset. The stack reads the
# existing OPENROUTER_API_KEY from ~/.theorem/provider-keys.env (it overrides
# the process environment); no new key is needed.
node scripts/e2e/stack.mjs
bun scripts/immersive/publish-landing.ts
open http://localhost:3122/p/theorem-landing   # or /p/join, /p/theorem
E2E_SLUG=theorem-landing E2E_SCRIPTED_MODEL=1 node scripts/e2e/immersive-publication.mjs
```

## Remaining gates (not closed by this local M2 candidate)

1. **Live-provider budget smoke** — run a bounded live OpenRouter turn + claim check with real metered token settlement (`OPENROUTER_API_KEY`).
2. **Server-persisted presentation checkpoint across devices** — presentation checkpoints (`atmosphere`, `beat`) currently persist in browser storage and in the transfer receipt metadata; binding a server-side per-account publication preference remains optional follow-up.
3. **M3 visual polish & production deployment** — final collage materials (replacing the honest text creator credit fallback), mobile/touch/reduced-motion pass, performance capture, and deployed WorkOS/Fly callback verification (`join.theorem.rs`, `theorem.rs`).
