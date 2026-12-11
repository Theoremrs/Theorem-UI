# Working demonstration 1.1: status of the first runnable candidate

Governing spec: `SPEC-THEOREM-LANDING-EXPERIENCE-1.1` (packet `theorem-working-demo-1.1`, 2026-12-10),
which keeps all 23 foundation requirements, all 31 LAND requirements and DEMO-R01..R03. This file
records the first runnable slice (**M1, private authenticated session**) built on the foundation
(`docs/plans/immersive-publication-foundation/`). It closes no requirement. Guest execution,
signup continuity, the full visual review and deployment are not done.

## Candidate (local, not pushed, not merged, not deployed)

| Repo           | Branch / worktree     | Base                                                 | Delta                                                                                         |
| -------------- | --------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Theorem-UI     | `t3/working-demo-1.1` | foundation `5a1cd167` (PR #211) on `main` `90b21a3b` | this slice's commits                                                                          |
| Theorem        | `t3/working-demo-1.1` | `main` `aea64331`                                    | merge of `origin/t3/immersive-publication-foundation` (`d371cd3a`, PR #1301); no other change |
| Django-Theorem | not used              | —                                                    | guest owner (#41) is not wired into this run                                                  |

Server binary: `rustyred-thg-server`, `dev` profile with `CARGO_PROFILE_DEV_DEBUG=0`, built from the
Theorem candidate in pooled slot 2 (`sha256 658afe28818d9493…`, 32m54s cold, 8 CPUs).

## What works now

1. **The landing App** (`publications/theorem-landing/index.html`) is an ordinary Theorem App,
   published by `scripts/immersive/publish-landing.ts` as one revision at two slugs (`join`,
   `theorem`), identical revision id at both.
   - Beat 0: "Hello, / world." drawn by 2,048 points relaxed with `@theorem/luma`'s
     `LumaGradientDescentEngine` (WebGPU, luma.gl v10; four 1,024-dimension engines). The code band
     shows the program's own source, read back from the App with `theorem.files.text`, the active stage
     highlighted with the live step and objective. Without WebGPU the same update runs on the CPU and
     is labelled so. Passive arrival makes no model call.
   - Beats 1–6: pull-back into a glyph desert, the live workspace, Expand here, four flyover chapters
     (landmarks rise per chapter), Look closer (pointer X-ray of the program's values, a text inspector,
     four atmosphere presets kept in the presentation checkpoint), the ending ("Keep what you started."
     or "Make it yours." from projected work) and a text creator credit.
2. **Live surfaces** (`src/components/immersive/publication-workspace.tsx`): for the person signed in
   to the host, the real `TheoremRuntimeProvider`, `Thread` + composer and `XanaduThreadWorkspaceView`
   mount in the App's `thread` slot; Xanadu's side rail and Expand here target render into the App's
   `xanadu-branch` slot (portal, same state and operations). The publication's conversation id is kept
   per slug in this browser, so a reload reopens it. Signed out: an honest invitation to the host's
   sign-in, and no composer.
3. **Scene events**: the host adapter (`host-events.ts`) is fed from the thread (stored user turn, run
   running/completed, settled reply) and from each expansion outcome; the page keeps one log
   (`event-log.ts`) and lends it through `immersiveEvents`. The App projects them: an idea anchor and a
   branch platform appear in the world, captions and the ending change. No prose is parsed.
4. **Presentation checkpoint** (`presentation-checkpoint.ts`): the App's `theorem.state` is kept per
   slug and revision in this browser (beat, atmosphere), 32 KiB cap; restoring never replays work.
5. **Platform fixes found on the way**
   - `@theorem/luma` in Apps resolved luma.gl from esm.sh, which now answers 404 for
     `@luma.gl/core@~10.0.0/dynamic`; every App importing it failed to build (the foundation's reference
     fixture included). The pinned closure (`packages/luma-v10/dist/luma-v10.mjs`) is now served with the
     library, as `@theorem/cables` does.
   - A message sent in the current session keeps the runtime's local id, so Xanadu could not expand it
     until a reload. `UserMessageExpand` now names the stored message by its position on the branch (the
     runtime's own edit alignment), and the stored-message list is re-read when a reply settles.

## Evidence (diagnostic, scripted model)

Run on 2026-12-11 against the isolated stack below, with `E2E_SCRIPTED_MODEL=1` (replies are the
scripted model's "ok"). **This proves wiring, not live-provider acceptance.**

`node scripts/e2e/immersive-publication.mjs` (both `E2E_SLUG=join` and `E2E_SLUG=theorem`): all checks
passed — anonymous fresh context (fallback in server HTML, no session, hero runs on WebGPU, sign-in
invitation, no composer, honest no-work ending, no unexpected errors); signed-in (prompt sent from the
publication, scene counts it from events, drag of the stored message onto the page's Expand here opens
the branch in the page region, scene draws the branch from its event, reload reopens the same
conversation with the prompt, ending reads the visitor's work, no unexpected errors). The composer's
`/api/chat/v1/dictation/status` read (404 on this server) is the only allowed refusal, by exact path.
Screenshots: `$E2E_DATA_DIR/shots/immersive-publication/`.

Unit and contract: `bun test src/lib/blocks/landing-publication.test.ts` type-checks the App against
the real bridge and library declarations (a deliberate type error was caught). Focused suites listed
in the handoff (immersive, Xanadu, surfaces bridge, luma, app dependencies, guest session) pass; `tsc`
shows the same 56 pre-existing errors as the base and none in changed files.

## Running it

```sh
# Theorem: build the server in the pooled slot (see CONVENTIONS.md)
CARGO_TARGET_DIR=<slot> CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0 \
  cargo build --manifest-path rustyredcore_THG/Cargo.toml --locked -p rustyred-thg-server --bin rustyred-thg-server

# Theorem-UI: an isolated stack (ports and data dir chosen to avoid any running Theorem)
export E2E_DATA_DIR=$HOME/.theorem/e2e-working-demo E2E_UI_PORT=3122 E2E_API_PORT=8412 \
  E2E_IDENTITY_PORT=8418 E2E_SCRIPTED_PORT=8416 E2E_STANDIN_PORT=8419 E2E_NEON_PORT=8417 \
  E2E_SERVER_BIN=<slot>/debug/rustyred-thg-server THEOREM_IMMERSIVE_PUBLICATIONS_ENABLED=1
E2E_SCRIPTED_MODEL=1 node scripts/e2e/stack.mjs      # or OPENROUTER_API_KEY=… for live replies
bun scripts/immersive/publish-landing.ts            # after one signed-in e2e run
open http://localhost:3122/p/join                   # sign in as claude-e2e (any password)
E2E_SCRIPTED_MODEL=1 node scripts/e2e/immersive-publication.mjs
```

Review without a backend: `/story/landing-publication` renders the App on the publication stage;
`node scripts/e2e/landing-preview-shots.mjs <ui> <dir>` captures each beat.

## Remaining wiring, in order (none is closed by this slice)

1. **Live provider run** — needs an authorized key and budget (proposed: ≤10 calls, under $0.50).
2. **Server-side publication grants and slot binding** (§3 item 4). The live slots are safe today only
   because they run as the signed-in owner's own session; before guests, the server must check grants.
3. **Guest execution** (§3 item 5): Rust guest principal scoped to the workspace, Django reservations
   before dispatch and settlement after; the guest expansion refusal path.
4. **Claim at sign-in and graph transfer** (§3 item 6), then **storage purge** (item 7).
5. **Presentation checkpoint on the server**, so an atmosphere edit survives account adoption; the
   publication thread binding likewise (today both live in this browser's storage).
6. **Queued expansion while a run is active** (§4.2) and the stale-source refusal UI in the page.
7. **Visual work toward M3**: hero legibility at the landmark scale, mobile composition review, touch
   and keyboard pass, flyover art beyond glyph primitives, the final collage materials (text credit is
   the honest fallback), a host-owned central sign-up action in the ending, performance capture.
8. Spec runner integration: wire the packet's 14 contract scenarios into this runner as the product
   adapter; today the runner covers the M1 journey only.
