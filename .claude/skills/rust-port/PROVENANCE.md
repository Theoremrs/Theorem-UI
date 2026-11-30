# Provenance

`SKILL.md`, `references/` and `LICENSE` are vendored **verbatim** from
BeautifulRust, the same copies the backend repository (`theoremrs/theorem`)
keeps under `.claude/skills/`. Nothing in them is Theorem-authored or edited.

| | |
|---|---|
| Upstream | <https://github.com/morganlinton/BeautifulRust> |
| Paths | `skills/rust-best-practices`, `skills/rust-review`, `skills/rust-port` |
| Pinned commit | `a9cdcfa94d1330c0d41c7f67764c5f7786fbb71d` (2026-10-30, plugin 1.5.0); unchanged at `b9718436d77e` (checked 2026-11-30) |
| License | MIT, Copyright (c) 2026 Morgan Linton — see `LICENSE` |

The three skills are installed together: `rust-review` and `rust-port` defer to
`rust-best-practices`. Each upstream `evals/` is not vendored (stray Cargo
roots). The backend's `docs/engineering/standards/rust.md` records where Theorem
departs from them and wins where they conflict; the re-sync and drift-check
procedure is in the backend copy of this file. This file is the same in all
three directories here.
