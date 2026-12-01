# Evidence register — Document Engine 2.0

Rule (technical-requirements §Verification): every entry records requirement ID, producer, revision, exact command/configuration, environment, representation/adapter/transport, consumer, observed result, and remaining limitations. Evidence classes: unit, cross-runtime, storage/recovery, real HTTP/SDK, mounted browser, deployed acceptance. Skipped/blocked/not-run/failed are never passed. PR-reported numbers are labeled "reported", not observed by this program.

## Executed checks (program-level)

| Date | Check | Command | Revision | Result |
|---|---|---|---|---|
| 2026-11-30 | Oracle checklist schema | `python3 scripts/check-spec-oracles.py .harness/checklists/SPEC-THEOREM-DOCUMENT-ENGINE-2.0.json` (Theorem) | working tree on `1ae8e468d8` + new checklist | PASS — "checked 57 rows across 1 checklist(s)". First run FAILED (live rows lacked `live_test_command`); fixed by declaring the live-check contract, not by weakening rows. |
| 2026-11-30 | npm registry | `npm view loro-crdt version`; `npm view @editorjs/editorjs version` | registry live | 1.19.1; 2.31.7 (latest stable; 2.32.0 only rc) |
| 2026-11-30 | crates.io registry | `curl -sS -A … https://crates.io/api/v1/crates/{loro,loro-internal}` | registry live | loro max_stable 1.19.1; loro-internal max_stable 1.19.2; 1.19.0/1.19.1 exist, not yanked |
| 2026-11-30 | PR state | GitHub connector `pull_request_read get` #199/#1284 | heads 4fd8dcd0 / 1ae8e468d8 | both open, bases == current mains; ancestry recorded in BASELINE.md |

## G0 — Baseline (TR-001–003)

- TR-001: BASELINE.md written (paired revisions, pins, registry evidence, SDK compatibility, outstanding gates). **Status: partial** — fresh baseline CI runs not yet executed; Stage 1 workers record focused suite results at the paired heads.
- TR-002: WIRING-REGISTER.md written from two bound inventories. **Status: partial** — runtime traces and defect repro (412-merge conflict path, suggestions 422) not yet executed; gap scout filling remaining UNKNOWNs.
- TR-003: fixture corpus **not yet captured**. Stage 1 R/J units capture old-version snapshots/updates before bumping; Stage 0/1 adds legacy note/file/graph fixtures with digests.

## G1 — Loro (TR-L01–L06)

_Not started. Stage 1 wave 1 (R: Rust, J: UI) in flight; S (SDK align/re-vendor) and C (cross-runtime conformance + perf consolidation) follow._

## G2 — Binding (TR-B01–B12)

_Not started._

## G3 — Synchronization (TR-S01–S10)

_Not started._

## G4 — Object graph (TR-O01–O09)

_Not started._

## G5 — Product migration (TR-U01–U08, TR-P01–P08)

_Not started._

## G6 — Release (REL-01)

_Not started. Requires matched deployed candidate; no deployment authorized by this program yet._
