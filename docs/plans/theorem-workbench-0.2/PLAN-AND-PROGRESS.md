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
3. **No live workspace host or browser terminal** reachable: every live case stays `blocked`.
4. **No owner operations** for apps, agents or simulation on the workspace host route; the plugin's
   `apps list`, `agents list` and `simulation runs` report `no_owner_operation`.
5. **Theme roles into Nu** (SDK-037): no palette channel into a PTY child.
6. **IDE diagnostics recipe** needs an open document revision from the document owner.
7. **Git preconditions** (IDE-020/022/023/024): `scm.commit` needs `expected_head` and
   `expected_index_tree`, resolve needs conflict stage ids, push reconcile needs a remote ref read,
   branch/merge needs files-affected. Until then the guard is a re-read with a window.
8. **Nu application package schema** `theorem.nu-application/0` is proposed, not registered by any
   owner.
