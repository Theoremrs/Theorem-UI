# TR-001 baseline ledger — paired revisions, pins, compatibility

Recorded 2026-11-30 by the orchestrator from git state, GitHub PR reads (connector), and two read-only inventory subagents bound to the revisions below. Registry queries executed 2026-11-30.

## Paired starting revisions (stacked pair, spec §3)

Both Notes-port PRs were **open** (not merged, `mergeable_state: unstable`) at inspection. No reviewed-integrated pair exists, so per spec §3 the integration branches are an **explicitly stacked pair** on the exact PR heads:

| Repo | main base | PR (open) | PR head = branch base | Integration branch |
|---|---|---|---|---|
| Theorem-UI | `86b8e9056e38997d8481add28c2445f47c016123` | [#199](https://github.com/Theoremrs/Theorem-UI/pull/199) `claude/notes-port-ui` | `4fd8dcd033c2c070c88482f3f2680209bb62309b` | `feat/document-engine-v2` |
| Theorem | `b113ee97ddaece533e2b4ee634e416bd36378320` | [#1284](https://github.com/Theoremrs/Theorem/pull/1284) `claude/notes-port-main-merge` | `1ae8e468d87d344e22258cb8de3b4fe2ac1da24b` | `feat/document-engine-v2` |

- PR bases equal the current main heads exactly (verified via connector `get`), so the stack adds no unreviewed intermediate drift.
- Remotes: `origin` = `github.com/Travis-Gilbert/{Theorem-UI,Theorem}` (forks); PRs live on `Theoremrs/*`. `local` = user-checkout backlink. Publication target for this program: `origin feat/document-engine-v2` only.
- PR #199: 457 files, +70837/−1760, 208 commits. PR #1284: 472 files, +114964/−40217, 82 commits.
- **Do not merge either PR or alter main** (spec §3/§10). Retirement of superseded paths happens only after verified replacement (D10).

## Dependency pins at baseline

| Consumer | Pin | Source |
|---|---|---|
| Theorem-UI `loro-crdt` | `1.16.4` (exact), single resolution in `bun.lock` | `package.json:187`, `bun.lock:2226` |
| Theorem `packages/theorem-sdk` `loro-crdt` | `1.13.9` | `packages/theorem-sdk/package.json:99` |
| Rust `loro` (doc-session, theorem-files, theorem-ide-runtime; ide-host dev-dep) | `=1.13.9` | respective `Cargo.toml` |
| Rust resolved locks | `loro`/`loro-internal`/`loro-kv-store` 1.13.9 uniform in main workspace + most app roots | `rustyredcore_THG/Cargo.lock:15038+` |
| **Duplicate resolutions** | `apps/theorem-ide-host/Cargo.lock`: loro-internal/kv-store **1.16.0** beside loro 1.13.9; `compute-offload/Cargo.lock`: loro-internal **1.19.2**, kv-store **1.19.1**, no direct loro pin | Stage 1 must identify the pulling crates (TR-L01) |
| Milkdown | `@milkdown/{crepe,kit,react}` 7.22.3 + `patches/@milkdown%2Fcomponents@7.22.3.patch` (list-item caret restore fix) | `package.json:110-112,317` |
| Editor.js | **not present** | grep |
| CodeMirror | `@uiw/react-codemirror` 4.25.12, `codemirror` 6.0.2, `@codemirror/*` 6.x | `package.json:73-80,144,159` |
| Vendored SDK | `@theoremharness/sdk` `0.6.0-alpha.16` tarball (534 operations, 890 schemas) | `package.json:142`, `vendor/` |
| `@rustyreddb/browser` | `0.2.0` tarball; known missing `RustyRedError` export at runtime | `package.json:128`, follow-ups |

## Registry evidence (executed 2026-11-30)

- `npm view loro-crdt version` → **1.19.1** (latest; 1.19.0, 1.18.0 precede it).
- `npm view @editorjs/editorjs version` → **2.31.7** (latest stable; newer are only 2.32.0-rc.1–rc.4). Spec D01/§5 starting release confirmed.
- crates.io `loro`: max_stable **1.19.1** (1.19.0 and 1.19.1 exist, not yanked). `loro-internal`: max_stable **1.19.2** (1.19.1 exists, not yanked).
- **Deviation from spec's initial expectation** (JS 1.19.1 + Rust 1.19.0/internal 1.19.1): newer stable Rust pairs exist. Spec §5 instructs "latest compatible stable package pair … verify at implementation time … record any intentional deviation and its proof." Stage 1 selects the pair after verifying upstream compatibility notes AND proving cross-runtime convergence (TR-L03); the chosen pair + proof is recorded in EVIDENCE.md before any bump lands.

## SDK / server compatibility at baseline

- UI typechecks against vendored alpha.16 except stale terminal-wasm bindings (`workbench-*`, `native-activity-drawer`, `terminal-screen`) — pre-existing (PR #199 evidence; follow-ups.md:131-133).
- SDK suite 339/339 at alpha.16 (PR #1284 evidence). Server `notes_backend` 14/14. One pre-existing server lib failure also on main: `record_form::a_record_created_in_the_database_is_named_in_its_form_and_read_back`.
- UI full suite at `dce8b4dd` (PR evidence, not re-run here): 6383 pass / 11 skip / 23 fail / 1 error; 17 order-dependent (`asks.test.ts` 16, `table-search-sort` 1), 5 pre-existing + 1 error (`responses-section` ×3, canvas-snapshot ×2, `local-store.test.ts` RustyRedError).
- Live e2e (PR evidence): 78/112 checks reached, 7 passed (BASE-03, SEARCH-02, PROP-04, TYPE-05, QUERY-04, QUERY-10, TMPL-02); run stopped by SSD fill. **Baseline CI for this program has not been re-run yet** — Stage 0/1 records fresh focused runs; PR-reported numbers are labeled as reported, not observed here.

## Reported defects (TR-002 repro targets)

From `docs/plans/notes-port/follow-ups.md` (quoted symptoms):

1. `terminal.set_read_only is not a function` — stale terminal-wasm bindings; page throws (:82-83, :131-133).
2. `Export named 'RustyRedError' not found` — `@rustyreddb/browser` in `local-store.test.ts` (:141-142).
3. `GET /api/files/v1/suggestions` answers **422** for an open note (:77).
4. Terminal `GET …/terminals` answers **503** (:81-82).
5. Order-dependent test failures / state leaks (:134-144): responses-section QueryClient, asks/table-search-sort, canvas-handler icons mock, thread-generation ↔ live-block-view, artifact-host `readOutputs`.

**No explicit serialization/loading runtime error is recorded** in the Notes-port follow-ups. The spec's "reported serialization/loading defect" is therefore tracked as: (a) the structural mismatch itself — canonical note = one Markdown `LoroText` paragraph (NP-MODEL-01 partial), Markdown write-through under base hash with 412-merge that can return `conflict` when `mergeText` yields undefined (`notes.ts:255-268`, source-derived risk); (b) defects 1–4 above as the recorded runtime errors. Stage 0 attempts a focused repro of the 412-merge conflict path and defect 3; whatever cannot be reproduced is stated explicitly in EVIDENCE.md (TR-002 allows an explicit non-repro statement).

## Outstanding Notes-port gates carried forward

- Checklist: 113 IDs — 6 done, 106 partial, 1 deferred (NP-SYNC-03 under D14, now superseded → TR-S*). Most partial rows wait on live checks; selector/route reconciliation is the first follow-up (`docs/plans/notes-port/follow-ups.md`).
- NP-MODEL-02: `migrate_text_bodies` exists but is never called (record bodies not converted) — interacts with TR-U07.
- NP-BLOCK-05: multi-doc transactions route naming mismatch (`POST /api/documents/v2/transactions` exists server-side; SDK `documents.transact` is single-doc) — Stage 2/3 must use the real route per owner.
- This program does not silently close Notes-port rows; reconciliation happens at Stage 5 (TR-U01) and G6.
