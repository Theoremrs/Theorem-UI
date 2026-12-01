# Workbench 0.2: plan and progress

Working record for implementing `theorem-workbench/0.2`. Branch `claude/theorem-workbench-0.2`,
started from `claude/vibrant-darwin-yrkrry` at `215829c`. The specs' "Delivery guide" was not
supplied; [README.md](README.md) stands in as an index only.

## Environment facts that shape the plan

- **No root `AGENTS.md`, `CLAUDE.md` or `DESIGN.md`** exists on the starting branch (only
  `mobile/AGENTS.md` and `mobile/CLAUDE.md`, which govern the iOS app). Nothing repo-wide was
  available to read.
- **The backend repo is not attached.** `add_repo theoremrs/theorem` was refused by the session's
  permission policy (both push and read). Work is limited to theorem-ui, and backend facts are taken
  from what theorem-ui already records (vendored SDK, `docs/plans/theo-workbench/gate-0/*`).
- **No live or signed-in host.** No Theorem workspace host, Herdr core or deployed environment is
  reachable from this container. Every case needing one is recorded as blocked, not passed.
- **Nushell is pinned at 0.116.1**, built here from crates.io (`cargo install nu --version 0.116.1
  --locked`). 0.117.0 requires Rust 1.97.1; the container and `terminal/rust-toolchain.toml` are on
  1.96.1.

## Where Nu runs today, and why that matters

The browser terminal talks to `apps/theorem-ide-host` through
`POST /api/environment/v1/workspaces/:id/operations/:op`. The host owns every PTY. Its native
`terminal.open` ignores `argv` and starts the machine shell; only the Herdr backend honours `argv`
(`wire/TerminalOpen.ts`, `gate-0/terminal-path.md` §2.1). A "Nushell" profile that sent a native
open would therefore start bash under a Nu label, which SDK §4.1 and IDE-039 forbid.

## Plan (delivery order from the specs)

| Step | Slice | Deliverable | State |
| --- | --- | --- | --- |
| 1 | M0a | Nushell profile in the existing profile owner, available only where the host can honour it | in progress (TS side) |
| 2 | M0a | `nu_plugin_theorem`: commands projected from the host's own operation listing, sent through the same operation route; loss-aware value conversion | source-implemented, locally tested (a259721) |
| 3 | M0b | Saved `.nu` run/result inspector (interactive `tui` entry and headless entry) | source-implemented, tested against a local stub (e632e3c) |
| 4 | M0b | One bounded owner-backed operation: `run.start` / `run.stop` through the host run owner | source-implemented; stop exercised against the stub only |
| 5 | A–F | Broader IDE and Studio work | in progress: slices below are source-implemented and locally tested; live, integrated and browser tiers blocked |

## Progress log

- 2026-11-30: specs read; owners mapped; branch created; Nu 0.116.1 build started.
- 2026-11-30: `nushell/` workspace landed: `theorem-bridge` (catalog from the host listing, exact
  values, seven-outcome mapping, execution context) and `nu_plugin_theorem` (11 commands). Commit
  a259721.
- 2026-11-30: `nushell/apps/run-inspector` (manifest, headless and interactive entries, confirmed
  stop). Commit e632e3c. PR #196.
- 2026-11-30: acceptance-cases.json updated for the Nu-touched cases: `partial` or `blocked` only.
- 2026-11-30: Nushell profile (32d54e7): Herdr-backed `argv:['nu']`, so a native open never starts bash under a Nu label.
- 2026-11-30: Studio A (24f0e13): run-view read-model and integer fixture stepper. SIM-004–009, 030, 031.
- 2026-11-30: input fence (0cc5e06) on the existing claim system. SDK-016–018, IDE-030.
- 2026-11-30: exact integers and freshness in the bridge (ebdd93a), shared vector file. SDK-034, 036, SIM-035.
- 2026-11-30: Studio B (7d685c4): provider, reproducibility, manifest, fork, playback, publish over
  `theorem.artifact-runtime/1`. SIM-003, 010–013, 026, 028, 034, 036.
- 2026-11-30: Search Everywhere and Structure model (c543589). IDE-013–018, SDK-010, 013, 014.
- 2026-11-30: git safety (61cd93f). IDE-020, 022–024.
- 2026-11-30: Studio D1 graph, build pin, goal graph (1af2fcc). SIM-014–018, 023–025, 042. Blocked
  beyond model tier: Rataflow adapter, graph store, build owner, provider descriptors.
- 2026-11-30: editor views and input (17609b0). IDE-001–004, 009–011, 027, 029. Second view of one
  document, grapheme-safe input, composition hold, generation and session-epoch guard on late results.
- 2026-11-30: Studio C (75787c6). SIM-020–022, 027, 029, 032, 033, 041: render views, bundles, comparison,
  completion effects, Studio search provider in the existing Search Everywhere owner.
- 2026-11-30: presence and agent parity (d569505). IDE-031, 035–038, SDK-015, 020, SIM-038, 039. Not yet
  wired into the rendered presence component.
- Baseline note: `one owner per account across tabs (R16)` in layout/local-store.test.ts fails at 215829c too.
- 2026-11-30: Studio F (nushell/): `theorem simulation sweep`, `theorem snapshot`, `theorem refresh --resync`, release-gate check. SIM-046, 047, 049: source-implemented and locally tested against a scripted host and a 127.0.0.1 stub with a fake owner operation. No simulation owner exists, so none is passed.
- 2026-11-30: run configurations and Nu editing (e49e641). IDE-039, 041, 042, 045. Host gap: run.configure
  carries no cwd.
- 2026-11-30: SDK guards (15fd4b4). SDK-004, 011, 022–024, 027, 028. No dictation-to-terminal path exists.
- 2026-11-30: SDK-007 page refusal test.
- 2026-11-30: Studio pane and Fractal Explorer (3714eb3). SIM-001, 002 native; browser blocked (no THEOREM_API_URL host).
- Note: the 21 pre-existing tsc errors are the unbuilt `@/terminal-wasm` module; after `sh terminal/build.sh` tsc reports 0.
- 2026-11-30: IDE qualification evidence (9af464d). IDE-028, 032–034. Findings: editor input over budget on a
  10,000-line file; drawn focus mark wrong after a panel move (semantic focus right).
- 2026-11-30: Studio in a real browser (2883aef). SIM-001, 002 browser-verified on the fixture story
  `workbench-studio-fractal` in Chromium: 25 of 25 checks true, twice. Readout key hints now kept whole or dropped.
- 2026-11-30: two regressions from this branch fixed (c542bfe): Studio wire types regenerated; terminal launch no
  longer waits on an async digest before sending.
- Verified at c542bfe: full `bun test` failures equal the 215829c baseline (26; R16 among them), 2349 terminal Rust
  tests and 93 nushell tests pass, tsc 21 (unbuilt wasm) or 0 after the build.
- Verified at 61cd93f: 132 + 85 + 197 + 35 TS tests, 925 terminal Rust tests, 63 nushell tests, all passing.
  Baseline unchanged: 27 pre-existing `bun test` failures and 21 `tsc` errors at 215829c, same at HEAD.

## Evidence commands

```
cd nushell && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
cd nushell && THEOREM_TEST_NU=<path to nu 0.116.1> cargo test --test app -- --ignored
```

Observed at e632e3c: 31 tests pass (18 bridge, 13 engine); 3 end-to-end tests pass against a
127.0.0.1 stub host; clippy and fmt clean. The real nu 0.116.1 registers all 11 commands and
`theorem status` reports `no_execution_context`.

## Blockers (exact)

1. **Execution context into terminal children.** No host passes a credential or execution context
   to a PTY child; `terminal.open` has no env or token field. Proposed contract:
   `THEOREM_EXECUTION_CONTEXT` naming a host-owned file `{schema: "theorem-execution-context/1",
   host, workspace_id, token, epoch, expires_at_ms}`. Needs a backend change in theoremrs/theorem.
2. **Backend repository not attachable** from this session, so (1) cannot be proposed as code.
3. **No live workspace host or browser terminal** reachable: every live case stays `blocked`. Only the
   fixture story harness (`scripts/story-oracle.mjs`) runs the real wasm workbench in a browser here. The dev
   server builds and serves, but the page needs a Theorem host (`THEOREM_API_URL`); health answers 503
   `theorem_unconfigured`.
4. **No owner operations** for apps, agents or simulation on the workspace host route; the plugin's
   `apps list`, `agents list` and `simulation runs` report `no_owner_operation`.
5. **Theme roles into Nu** (SDK-037): no palette channel into a PTY child.
6. **IDE diagnostics recipe** needs an open document revision from the document owner.
7. **Git preconditions** (IDE-020/022/023/024): `scm.commit` needs `expected_head` and
   `expected_index_tree`, resolve needs conflict stage ids, push reconcile needs a remote ref read,
   branch/merge needs files-affected. Until then the guard is a re-read with a window.
8. **Nu application package schema** `theorem.nu-application/0` is proposed, not registered by any
   owner.

## Release gate (SIM-049)

M0a (structured inspection from native Nu) and M0b (one owner-backed bounded operation, plus the
saved run inspector and its local TUI) do not satisfy the Studio release gate. They prove that a
supervised native or remote Nu process can read and call real owners through the bridge. They do
not prove, and nothing in `nushell/` claims:

- **Browser Ratzilla computation (SIM-002).** Nu output, `tui` rendering in a terminal pane, and a
  Nu pipeline graph are not a Ratzilla computation in the browser, and Nu is not running in
  WASM. SIM-002 still needs its own browser evidence.
- **Headless operation (SIM-003).** The run inspector's headless entry reads an owner from a Nu
  process. That is not the Studio headless host path; SIM-003 still needs its own evidence.
- **Canonical graph validation.** A Nu pipeline shown as a graph is source-linked inspection only.
  Scripts, closures and loops do not become a validated Rataflow execution graph.

The check is `cargo test --test release_gate` in `nushell/`. It fails if the run-inspector manifest,
its Nu sources, or the plugin's command text and source name browser, Ratzilla, WASM or Studio
computation outside a statement of what is not proven, and it requires the manifest's
`release_gate.does_not_prove` list and this section to exist. It passes by absence of a claim; it is
not evidence for SIM-002, SIM-003 or graph validation, which stay `not_run` until their own
fixtures run.

## Workbench 0.3 continuation (2026-11-30, branch `Travis-Gilbert/workbench-0.3`)

Review-driven continuation of PR #196 in both repositories (Theorem-UI and the
backend Theorem repo, which this session could attach). DeepSeek implementation
agents did the work; the parent reviewed each diff, re-ran the checks, and
integrated. Nothing is pushed; no case is claimed as product acceptance.

### What landed

- **Backend execution context** (`apps/theorem-ide-host`, commits `2c309ff3c2`–`5e11c71b2f`):
  per-terminal scoped bindings (32-byte token, digest-only registry, 0600 file in a
  0700 host dir), admission at the owner on every request, fixed expiry, one
  revocation rule through every removal path, native `terminal.open` argv, origin
  from `THEOREM_ENVIRONMENT_HOST_ORIGIN` only. 122/123 lib (the one failure is the
  pre-existing Code-OSS boot prerequisite, identical at base), 8/8
  `execution_context`, 4/4 `environment_http` with pinned wordings intact.
- **Generic Nu invocation** (`nushell/`, commits through `6217a8ae`): `theorem invoke`
  for any listed operation through the canonical envelope; `theorem adapters`
  generates a `.nu` module with one first-class command per capability; declaration-
  driven effects (never names); `ContextView` cannot hold a bearer; context refusals
  name fields, never values. 158 tests + 11 gated live tests with real nu 0.116.1.
- **Editor performance** (`terminal/`, commits `480060fe`, `794ccf49`): the IDE-032
  cost was `Coords::grapheme_index` walking from offset 0, not the widget painter.
  Bounded `clusters_between` at every range-count site; native release p95 now
  0.55–2.56 ms on the 10,000-line fixture (before: 234.9–3912.1 same machine).
  `ratatui-code-editor` 0.0.6 qualified and **not adopted**: owner sync fails
  architecturally, wasm fails on the tree-sitter 0.26 `#error` guard and arboard.
  Evidence: `docs/plans/evidence/ide-ratatui-code-editor.md` (+ §9.1 independent
  reproduction) and `ide-editor-perf-coordinate-fix.json`.
- **Search guards** (`src/lib/workbench/search/`, `3bd534c8`, `e9a0eefd`): effects
  from the canonical descriptor, unknown revisions never count as matching. 58 tests.

### Review decisions

- **CSRF**: the execution-context bearer is the whole admission for the non-browser
  bridge transport; the `/bootstrap` pre-flight was removed (`6217a8ae`). The host
  accepts bearer-only operation POSTs; the browser SDK keeps its own CSRF path.
- **Integrated live proof** (`a1ada1f90c`): `tests/nu_live_proof.rs` now asserts
  `theorem invoke run.list {}` completes with the owner's answer — real host binary,
  real PTY, host-issued binding, real nu 0.116.1 + plugin. 1 passed (35.4 s). The
  plugin build is hermetic (own root, `rustup which rustc` pin, private target dir):
  cross-root builds otherwise inherit the host repo's 1.100.0 toolchain and other
  lanes' mixed-rustc artifacts (E0514).
- **Actor provenance**: binding-admitted requests must not trust the caller's
  `x-theorem-actor` header; fixed in `043bfc1f75` / `3d9ba8ec72`. `authorize()`
  reports which credential admitted; the header is honored only on the host-credential
  path, and a binding's writes are journalled under the tenant. Tests assert the
  durable journal (`documents.open`/`history`), with a real child process forging the
  header; the master-path test was green before the fix. The tenant is the honest
  floor — a finer shell principal is a recorded follow-up in CRATE.md.

### Remaining blockers (unchanged unless noted)

Browser terminal evidence (SDK-031, IDE-039), browser SDK route parity (SDK-033),
production declaration wiring for search/Nu typed bindings, `theorem.nu-application/0`
owner registration (SDK-044), managed Code Mode qualification, Herdr round trip (no
core on this machine), deployed-host tier, files-picker 100k-entry overrun, browser
input-to-paint measurement. The acceptance ledger carries per-case evidence and
blockers; `case_counts` unchanged (44/46/49).
