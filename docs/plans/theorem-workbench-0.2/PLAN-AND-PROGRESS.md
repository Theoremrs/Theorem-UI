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
| 1 | M0a | Nushell profile in the existing profile owner, available only where the host can honour it | in progress |
| 2 | M0a | `nu_plugin_theorem`: commands projected from the host's own operation listing, sent through the same operation route; loss-aware value conversion | in progress |
| 3 | M0b | Saved `.nu` run/result inspector (interactive `tui` entry and headless entry) | pending |
| 4 | M0b | One bounded owner-backed operation: `run.start` / `run.stop` through the host run owner | pending |
| 5 | A–F | Broader IDE and Studio work | not started; blocked on M0a/M0b gates and the backend |

## Progress log

- 2026-11-30: specs read; owners mapped; branch created; Nu 0.116.1 build started.
