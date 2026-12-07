# Evidence register — Document Engine 2.0

Rule (technical-requirements §Verification): every entry records requirement ID, producer, revision, exact command/configuration, environment, representation/adapter/transport, consumer, observed result, and remaining limitations. Evidence classes: unit, cross-runtime, storage/recovery, real HTTP/SDK, mounted browser, deployed acceptance. Skipped/blocked/not-run/failed are never passed. PR-reported numbers are labeled "reported", not observed by this program.

## Executed checks (program-level)

| Date       | Check                   | Command                                                                                                     | Revision                                     | Result                                                                                                                                                                      |
| ---------- | ----------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-30 | Oracle checklist schema | `python3 scripts/check-spec-oracles.py .harness/checklists/SPEC-THEOREM-DOCUMENT-ENGINE-2.0.json` (Theorem) | working tree on `1ae8e468d8` + new checklist | PASS — "checked 57 rows across 1 checklist(s)". First run FAILED (live rows lacked `live_test_command`); fixed by declaring the live-check contract, not by weakening rows. |
| 2026-11-30 | npm registry            | `npm view loro-crdt version`; `npm view @editorjs/editorjs version`                                         | registry live                                | 1.19.1; 2.31.7 (latest stable; 2.32.0 only rc)                                                                                                                              |
| 2026-11-30 | crates.io registry      | `curl -sS -A … https://crates.io/api/v1/crates/{loro,loro-internal}`                                        | registry live                                | loro max_stable 1.19.1; loro-internal max_stable 1.19.2; 1.19.0/1.19.1 exist, not yanked                                                                                    |
| 2026-11-30 | PR state                | GitHub connector `pull_request_read get` #199/#1284                                                         | heads 4fd8dcd0 / 1ae8e468d8                  | both open, bases == current mains; ancestry recorded in BASELINE.md                                                                                                         |

## G0 — Baseline (TR-001–003)

- TR-001: BASELINE.md written (paired revisions, pins, registry evidence, SDK compatibility, outstanding gates). **Status: partial** — fresh baseline CI runs not yet executed; Stage 1 workers record focused suite results at the paired heads.
- TR-002: WIRING-REGISTER.md written from two bound inventories. **Status: partial** — runtime traces and defect repro (412-merge conflict path, suggestions 422) not yet executed; gap scout filling remaining UNKNOWNs.
- TR-003: fixture corpus **not yet captured**. Stage 1 R/J units capture old-version snapshots/updates before bumping; Stage 0/1 adds legacy note/file/graph fixtures with digests.

## G1 — Loro (TR-L01–L06)

**Closure status (orchestrator, 2026-12-01):** TR-L01, TR-L02, TR-L03, TR-L06
**VERIFIED** — independently re-executed: Rust `cargo nextest -p theorem-doc-session`
70/70 (incl. 5 cross_runtime tests + exchange convergence + divergent marks);
UI `bun test` xruntime-conformance + stress + compat 12/12 (and the earlier
9-file 87/87); SDK 338 pass / 17 native-gated skips. Commits: UI `a4ba2071`,
Theorem `74e3b96f0b` (+ earlier `fc771844`/`6379d11d`/`428481ed25`/`79f53cd1f2`/
`0acec293a2`). TR-L04 and TR-L05 are **in progress** after the D unit
(commit `b6eb0a239b`, orchestrator re-ran xversion 2/2 + de2_loro_import 5/5):

- **TR-L05:** the 30-leg cross-version matrix is proven in three real runtimes —
  1.13.9 and 1.16.0 read/edit/re-export 1.19.1 writes identically, including a
  two-peer exchange; supported rollback = restore-then-roll-forward (tested).
  **Caveat (honest, not a DB drill):** no production storage was available, so
  the "copied real storage" leg used committed fixtures + captured artifacts;
  the full product/revision-store rollback drill is deferred to the Stage 6
  deployment rehearsal. The db_backed oracle is not yet met; L05 stays
  in_progress. 1.16 leg impurity: `loro-delta` 1.19.0 (no 1.16 release).
- **TR-L04: VERIFIED** (E unit, commit `9e02ccebc7`, orchestrator re-ran
  doc-session + doc-store **191/191**). The wrong-document graft is now refused
  whole: `DocumentProduct::transact` imports through
  `DocSession::try_import_connected_batch` → `restricted_import::import_connected`,
  which admits a batch only when every added change causally descends from the
  document's accepted history (deps resolve to accepted/connected ops, or the
  change began inside the baseline). Foreign history → `BatchProvenanceError::
ForeignHistory` → `projection_mismatch`, store byte-identical. Legitimate
  concurrent-peer, structural, snapshot-growth and first-batch writes still
  commit (6 guard tests + flipped wrong-document refusal + concurrent-peer-after-
  refused-graft). Staging reloads bytes (LoroDoc::clone is a reference clone — a
  trap the unit's own failing test caught). **Recorded substitution:** the corpus
  runs in-process against the product owner (the server's actual commit path) over
  the real InMemoryGraphStore adapter; HTTP-level readback is TR-S03 (Stage 3).
  Tradeoffs in CRATE.md: empty-history exempt, history-not-authorship, staging
  cost, `projection_mismatch` code reuse (dedicated code = follow-up).

The carried park-scan regression is documented with a scheduled Stage 2 fix +
guard test (PLAN Stage 2 row); it does not block G1's compatibility/conformance
obligations.

_Stage 1 wave 1 in flight: R (Rust) and J (UI) units; S (SDK align/re-vendor)
and C (cross-runtime conformance + consolidated perf) follow. Rows below are the
J unit's own evidence, bound to `Theorem-UI` branch `feat/document-engine-v2`
base `fb63ecbd` + those changes; they are not a G1 exit claim._

### TR-L01 (JS side) — exact pin, single resolution

- `package.json:187` `"loro-crdt": "1.19.1"` (exact pin, same style as before).
- `bun install` (bun 1.4.3) resolves exactly one copy: `bun.lock:130` root pin and
  `bun.lock:2226` `loro-crdt@1.19.1`; `find node_modules -name loro-crdt -type d`
  → one directory at 1.19.1. Diff of `bun.lock`: 2 lines (`1.16.4` → `1.19.1`,
  twice). Re-running the bump after a temporary 1.16.4 reinstall reproduces the
  same lock byte-for-byte (`sha256 6ac75a93…46c`).
- **The vendored SDK does not nest a loro-crdt.** `@theoremharness/sdk`
  `0.6.0-alpha.16` declares `loro-crdt: 1.13.9` under **devDependencies**, not
  `dependencies` (`node_modules/@theoremharness/sdk/package.json:99`), so the
  installed tree stays single-resolution and `bun.lock`'s SDK entry lists only
  `dequal`, `lossless-json`, `write-file-atomic`. There is no transitional nested
  version to record; the S unit's SDK work is its own dev pin and test suite, not
  a runtime nesting.
- Entrypoints unchanged in 1.19.1: `package.json` `exports` still carries
  `./base64` and `./bundler` (and `./browser`, `./web`, `./nodejs`, `./package.json`),
  so `vite.config.ts:30-38`'s `loroForWorkers` redirect needed no change. Verified
  by inspection of the installed manifest; the production build was not run
  (needs the terminal wasm toolchain).
- Both resolution paths load: `node -e "import('loro-crdt')…"` (native `nodejs`
  build, what `scripts/e2e/notes-port/*.mjs` gets) and `bun -e "import('loro-crdt')…"`
  (`bundler` build) each construct, commit, export and re-import a document.

### TR-L02 (JS side) — old documents still open

- Corpus: `docs/plans/document-engine-v2/fixtures/js-1.16.4/` (21 documents + a
  `manifest.json` recording 21 sha256 digests; see that folder's `README.md`),
  captured with
  `bun scripts/fixtures/loro-js-fixtures.ts --theorem ../Theorem` while the pin
  was still `1.16.4`.
- Command: `bun test src/lib/documents/loro-upgrade-compat.test.ts`.
  **PASS 5/5, 104 expect() calls**, under 1.19.1 — and the same 5/5 under
  1.16.4 before the bump, so the test is not vacuous.
- Covers: note canonical snapshot and its revision chain (content, history
  superset via `oplogVersion().compare`), workspace state document (four real
  `StateReplica` updates and the `StateDocument` file, read back to the recorded
  collections), a six-step canonical block sequence replayed onto its base
  (identical semantic outline and identical block ids in document order, and two
  peers over those bytes still converge), and a **Rust-written** canonical
  snapshot (14 block ids, kinds, text and mark runs matching
  `document.editorjs.json`).
- Finding recorded by the test: 1.18.0 merges adjacent equal-attribute runs in
  `toDelta()` after an unmark, so a raw delta is _not_ comparable across
  versions. The outline reader normalises runs (`lib/documents/canonical-outline`)
  rather than pinning 1.16.4's segmentation — the text, marks and ids are
  identical either way.

### TR-L06 (JS side) — before/after

- `bun scripts/perf/loro-bench.ts`, 10 runs per version, Apple M1 Max / bun
  1.4.3. Full tables, analysis and limitations in `perf/README.md`; raw records
  `perf/js-{1.16.4,1.19.1}-run1..10.json`.
- Headline: snapshot export 4× faster, snapshot import 16–36 % faster, update
  merge 33× faster at 10,000 blocks (5.86 → 0.18 ms), update encode 20–43 %
  faster, **snapshot and update bytes identical**. Regressions recorded: build
  (commits) +5–31 %, whole-document read +25 % at 10,000 blocks, concurrent-merge
  path +45–154 % (analysis, unresolved — flagged for unit C's consolidated
  report). No hot-path regression: edit+commit is 0.06 ms at every size.

### TR-L01/L02 — validation runs (J unit)

| Command                                                                                                                                                                                                                                                                                                   | Result                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun test src/lib/theorem/note-canonical.test.ts src/lib/theorem/notes.test.ts src/lib/theorem/apps.test.ts src/server/desktop/blocks/state-document.test.ts src/lib/documents/splice-markdown.test.ts src/components/artifacts/notebook-artifact.test.tsx src/lib/documents/loro-upgrade-compat.test.ts` | **62 pass / 0 fail**, 7 files, under 1.19.1                                                                                                                                                                                                                                                                                                                                                                                 |
| `bun test src/lib/blocks/document-app.test.ts src/lib/blocks/bridge.test.ts`                                                                                                                                                                                                                              | **22 pass / 0 fail** (StateReplica's other consumers)                                                                                                                                                                                                                                                                                                                                                                       |
| `bun test src/lib/blocks/state.test.ts` (remote-change failure handling, added after review)                                                                                                                                                                                                              | **3 pass / 0 fail**; failing-first against the unfixed `state.ts`: **0 pass / 3 fail**                                                                                                                                                                                                                                                                                                                                      |
| `bun test src/lib/blocks/document-app.test.ts src/lib/blocks/bridge.test.ts src/lib/blocks/state.test.ts src/lib/documents/loro-upgrade-compat.test.ts`                                                                                                                                                   | **30 pass / 0 fail**, 4 files                                                                                                                                                                                                                                                                                                                                                                                               |
| `bun run typecheck` (`tsc --noEmit`)                                                                                                                                                                                                                                                                      | **fail, 21 errors, all pre-existing**: 17 ×`TS2307` missing `@/terminal-wasm/theorem_terminal` (`workbench-*`, `native-activity-drawer`, `terminal-screen`, `cabinet-*`) + 4 ×`TS7006` in `workbench-presence.test.tsx` downstream of that untyped module. `follow-ups.md:131-133`. Proven unchanged: `git archive fb63ecbd` into a clean tree with the same `node_modules` gives the **same 21 errors in the same files**. |
| `eslint` on the five new/changed files                                                                                                                                                                                                                                                                    | clean                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `prettier --check` on the same                                                                                                                                                                                                                                                                            | clean                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `eslint` on the seven new/changed files                                                                                                                                                                                                                                                                   | clean                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `prettier --check` on the same                                                                                                                                                                                                                                                                            | clean                                                                                                                                                                                                                                                                                                                                                                                                                       |

- **No API/type breakage in production consumers.** `src/lib/documents/splice-markdown.ts`,
  `src/lib/theorem/note-canonical.ts`, `src/lib/theorem/apps.ts`,
  `src/server/desktop/blocks/state-document.ts`, `test/blocks/app-documents.ts`
  and `scripts/e2e/notes-port/{foundation,kit}.mjs` needed **no edits**. The only
  production file this unit changed is `src/lib/blocks/state.ts`, and not for a
  signature: for the 1.19 failure-behaviour regression described below. The other
  code that changed to satisfy 1.19's types is the two modules this unit added
  (`TreeID` is `${number}@${number}` now, so a raw `string` no longer passes to
  `tree.getNodeByID`/`tree.move`).
- Behaviour changes this bump introduced, and how they are handled: 1.18 makes
  `import` throw (`UsedOpID`, malformed-update decode errors) where it used to
  drop conflicting data silently, and `LoroText.update` throw the edit's error
  where it used to trap. `note-canonical.mergeText` already catches both.
  `StateReplica` did not — a corrupt remote change would have raised uncaught
  inside the EventSource `onmessage` callback, and a corrupt snapshot rejected
  `ready` with nothing logged. **Fixed in this unit** (`src/lib/blocks/state.ts`):
  the remote path logs and reloads the document's snapshot (`applyRemote` →
  `resync`) so the replica reconverges instead of diverging; `load` logs a failed
  fetch or snapshot and rethrows, so `ready` still reports it observably, and the
  promise carries a no-op catch so a view that never awaits `ready` does not
  produce an unhandled rejection. Covered by `src/lib/blocks/state.test.ts`
  (3 tests). Still Stage 3's: retry policy, a durable outbox, and deciding what a
  persistently corrupt document should tell the person.
- Not run: the full `bun test` suite (known order-dependent failures, tracked
  separately), `sh scripts/build.sh`, the e2e harness, and any browser/worker
  target. The `loro-crdt/bundler` build the server bundle uses is inspected, not
  executed.

### Orchestrator review — J unit (2026-11-30)

- Merged the J unit's pinned worktree version into the integration worktree
  (clean, no conflicts). **Independent re-run (REV-005):** `bun install` →
  single `loro-crdt@1.19.1` resolution; `bun test` over the 9 affected files →
  **84 pass / 0 fail** (13.77s). Observation: `--surface-neutral is not a colour`
  is logged twice during `notebook-artifact.test.tsx` but caught — 0 failures;
  appears to be pre-existing test-environment theme noise, non-blocking.
- Review verdict: favorable. Compat tests are non-vacuous (manifest digests,
  history-superset via `oplogVersion().compare`, two-peer convergence with
  identity preservation, per-character marks vs Rust's own Editor.js
  projection). `text-style.ts` / `canonical-outline.ts` are imported only by
  scripts/tests — no production consumer; both carry an explicit X2 sunset.
- **Required change (sent back to the J unit, overrides its "Stage 3 owns it"
  deferral):** `StateReplica` remote-import failure handling. 1.19's throwing
  `import` makes a corrupt remote update raise uncaught inside the EventSource
  callback with no recovery — a failure-behavior regression introduced by this
  bump on a live production path. Minimal guard + resync + focused test required
  before commit; durable retry remains Stage 3's.
- **Stage 2 follow-ups recorded:** (1) `note-canonical.noteBlock` counts any
  non-empty attrs as content while Rust `is_content_block` counts only
  kind/type/language — a `theorem.trash` root would be judged differently;
  resolve when the canonical model is rewritten. (2) X2 registry projection
  must replace the `text-style.ts` mark mirror and `canonical-outline.ts`
  reader, not grow a second authority beside them.

### Superseded-worker claim assessment (orchestrator, 2026-11-30)

The superseded qwen-override UI worker (not merged, per owner decision A) reported
a claimed loro 1.18+ regression: one-at-a-time import of divergent updates throws
`Decode error … Sequence op position is out of range: StyleStart(… start: 20, end: 20, key: "bold")`,
size-thresholded (~52+ marked blocks), with re-export after merge also throwing.
A demonstrated bug blocks regardless of source (REV-004), so the orchestrator
attempted reproduction at 1.19.1 in the integration worktree:

| Matrix | Conditions                                                                                                                                                                   | Result                |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 1      | 40/60/100 marked blocks (bold+italic), divergent text inserts same-block and different-blocks, `import` one-at-a-time vs `importBatch`, snapshot+update re-export            | **all ok** — no throw |
| 2      | 60 blocks, divergent mark/unmark/insert on the same block from one base (3 peers), one-at-a-time + batch + re-export; 120 sequential single-import marked edits with unmarks | **all ok** — no throw |

**Disposition: claim NOT reproduced** under conditions covering its description.
The claimant's exact harness was not merged, so its precise sequencing is unavailable;
the error signature is also consistent with a wrong-base/missing-dependency update
(a harness artifact), which 1.19 correctly refuses. The claim is recorded, not
dismissed: **the C unit's cross-runtime conformance MUST include a divergent-mark
stress case** (concurrent mark/unmark over overlapping ranges, ≥60 marked blocks,
one-at-a-time import through the real consumer paths `state.ts`/`apps.ts`/`state-document.ts`,
plus re-export) to settle it against the retained corpus. If C reproduces it, G1
blocks and the finding goes upstream with the minimal repro.

**One claim verified exactly:** the bundler wasm grew to **4,202,950 bytes**
(`node_modules/loro-crdt/bundler/loro_wasm_bg.wasm`, measured — matches the
claimant's figure to the byte; claimed 1.16.4 baseline 3,398,779, +24%). This is a
real cold-start/size-budget concern (Cloudflare budget reasoning at
`vite.config.ts:59-66`). C unit measures cold start (module load + first transaction)
and confirms the 1.16.4 size from its tarball; TR-L06 records it as a regression
with analysis, and any deploy-path size budget check belongs to Stage 5/6.

### Stage 1 resolved decisions and carried findings (orchestrator, 2026-12-01)

**D-DE2-01 — Version pair deviation (ADOPTED).** Rust `loro =1.19.1` resolving
`loro-internal` 1.19.2, over the spec-initial 1.19.0/1.19.1. Proof (established
independently by BOTH the merged DeepSeek R unit and the superseded qwen R unit):
the `loro-crdt@1.19.1` tag (`934563cf`) is exactly one commit on top of the Rust
`loro-v1.19.1` release commit (`449f677e`), with no core source diff; upstream's
`context/release-preparation.md` at that commit names this exact pair;
`loro-internal` 1.19.2's `VERSION` file reads `1.19.1` (wire format unchanged, a
32-bit `FugueSpan` layout patch). Spec §5 instructs latest-compatible-stable with
recorded deviation + proof; satisfied. Cross-runtime convergence still proven by
the C unit, not assumed.

**D-DE2-02 — Forged-baseline whole refusal (ADOPTED).** Loro 1.19 refuses an
import whose overlapping `(peer,counter)` ids carry different content
(`UsedOpID`) instead of 1.13's partial-apply. The rewritten test
`bounded_import_refuses_forged_baseline_ids_and_keeps_the_authoritative_text`
asserts whole refusal + unchanged live deep-value/vv/text — STRONGER than the old
partial-apply expectation, and exactly TR-L04 ("reject … without partially
publishing"). Intentional expectation change; protected property retained.

**D-DE2-03 — Restricted-import gate compares op-level, not change-grouping
(ADOPTED, with caveat).** 1.19.2 records a bounded import range starting
mid-change as its own history change (1.13 coalesced slices back). State, marks,
version vector, op ids, counters and Lamport order are unchanged (asserted); the
dropped assertion compared JSON change-record boundaries. Per TR-L03 ("compare
normalized state and version/frontier semantics, not unrelated serialized byte
layout") grouping inside a sliced import is transport-internal. **Caveat / C-unit
obligation:** trace whether ANY consumer depends on change boundaries of
restricted-imported history (undo excludes `theorem.inbound.` origins; attribution
uses revision records — verify, don't assume). TR-L05's drill must cover field
snapshots written by intermediate runtimes (1.14–1.18) whose grouping the 1.19
receiver reassembles differently.

**Carried finding — bulk-edit perf regression (UNMERGED qwen R unit; must be
confirmed by C).** At 10,000 blocks with a fixed 10% stride bulk edit (marks,
attrs, moves, conversions, parks), `update_encode` 3.64× and `edit_only` 3.75×
slower at 1.19.1; `edit_only ≈ update_encode` attributes it to the LOCAL WRITE
path (1.19 memory-budget / soft-backoff accounting), not export; merge flat
(1.01×), bytes ~flat. The merged DeepSeek perf workload (different edit shape)
did NOT surface this. **C unit MUST re-measure a bulk-edit decomposition at both
pins** to confirm/refute; if confirmed, record under TR-L06 with analysis and
assess Stage-2/3 hot-path impact (ordinary single-block edit+commit is unchanged
at 0.06 ms per the J unit; bulk paste/import could hit the stress bound).

**Carried finding — JS decode-regression claim:** see the superseded-worker claim
assessment above (not reproduced; C carries the divergent-mark stress case).

**C-unit corpus extension:** the merged Rust corpus covers text/marks/move/
conversion/attrs/trash/unicode; the unmerged qwen corpus additionally covered
split-join, valued marks (link/mention/citation) and a concurrent-peer export leg.
C's cross-runtime conformance must cover those gesture types (TR-L03 requires
marks incl. valued payloads, movement, identity).

## G2 — Binding (TR-B01–B12)

_In progress._ B1 (generic `packages/loro-editorjs` binding core) **LANDED**
(UI `cc5320da`). Orchestrator re-ran in the merged worktree: `bun test` **44/44**
(6 files, real Editor.js 2.31.7 in happy-dom + real loro-crdt 1.19.1),
`tsc --noEmit` clean (strict + noUncheckedIndexedAccess), dependency-boundary
script ok (src/test/examples import only loro-crdt + @editorjs/editorjs + local),
and the independent tarball consumer `{ok:true, blocks:3, wholeDocumentSaves:0,
wholeDocumentRenders:0, fullSnapshots:1, transactions:4, updateBytes:197}`.
The zero-whole-document test is non-vacuous: it monkey-patches the real
`editor.save`/`render`/`blocks.render` with counters and asserts `{save:0,
render:0, blocksRender:0}` after hydrate/typing/split/paste/remote/IME/undo; the
only `.save()` in the bridge is per-block `BlockAPI.save()` (adapted capture).
TR-B01 (contract oracle) met by the re-executed boundary + tarball proof; TR-B03
component suites executed. Integration/live rows B02/B04–B12 stay open for B3's
mounted evidence. D-DE2-06 records the multi-op partial-refusal semantics + B1
limitations.
B4 (carried park-scan fix) **LANDED** (Theorem commit, orchestrator re-ran
doc-session 82/82 incl. the `parking_does_not_rescan_the_roots` guard): park
family 149.99→24.72 ms at 10k blocks, flat in park count; memoized parking node
validated against the `theorem.trash` marker (authority unchanged). Residual
(first-park cold scan) surfaced as a schema-free doc-store-hint follow-up (PLAN).
X2a (registry-owner projection) **LANDED** (Theorem commit; orchestrator re-ran
`cargo test --lib` 30/30 + `--doc` 1/1): `BlockToolDescriptor`/`BlockRegistration`

- `BlockSpec::descriptor()`/`BlockRegistry::registration()`, every field derived
  from the existing per-spec consumers, serde camelCase only, Cargo.toml untouched
  (no ts-rs). Composability test adds a synthetic `callout` extension with no
  per-type code and asserts every field + aggregate follows AND `build()` still
  refuses invalid extensions — TR-B09 readiness at component level (the full row
  needs X2b's route + B5's overlay + UI insert). `version` is a shape tag (digest
  deferred to X2b/B5); nested rule objects keep declaration spelling. The
  pre-existing stale `theorem-surface-registry` fixture test (13/9 vs roster 14/10)
  remains red — X2b's stored-contract migration, not weakened.
  X2b (native block registration route + SDK + UI join key + D1 revision) **LANDED**
  (Theorem `f2fc6e5c7c` + UI commit). Orchestrator re-ran independently (pooled slot-1,
  from `rustyredcore_THG/`): surface-contracts lib **371/0** (`kit_operations_export_is_current`
  passes — the earlier failure was a wrong-cwd stray export dir, removed; `kit_operations`
  unchanged), doc-store `de2_document_updates` **4/4**, server `theorem_document_blocks`
  **4/4** + `theorem_document_updates` **4/4**, SDK **346 pass / 0 fail / 17 skip**,
  UI `src/components/notes/blocks src/lib/theorem` **872/0** with alpha.17 re-vendored
  (`bun install --frozen-lockfile` clean). One effective accessor:
  `theorem-doc-store::registry::{canonical_registry, canonical_registration}` (both
  cached; `note_links`' private copy removed, product/Files take it from there, so
  the vault holds `&'static BlockRegistry` instead of building one per open).
  Route: `GET /api/documents/v2/blocks?schema=<wire>` → `DocumentBlocks`
  (`schema`, `origin`, and the registry's own `BlockRegistration` flattened) —
  read admission, cached registration, camelCase, `origin: "source"` until B5.
  SDK: `client.documents.blocks` generated from `fern/openapi.json` (the block
  components are the one hand-written set in `document_schemas/`, merged by
  `update-environment-contract.mjs`; `theorem-surface-contracts`
  `tests/block_registration.rs` holds them to the roster's real output with
  `additionalProperties: false`, enum coverage, key-set equality, a
  no-drift-negative, and a synthetic `callout` extension that must reach the
  document and still validate — TR-B09 readiness at the wire). Alpha 0.6.0-alpha.17
  packed and re-vendored (`UI:package.json`, `bun.lock`, two-line change). UI:
  `BlockContribution.kind` is the join key onto `blocks[].kind` (deliberately a
  string, not a union: the roster stays the authority); render/insert/available
  roles unchanged; `text-style.ts`/`canonical-outline.ts` still present (B2's
  sunset). Evidence: surface-contracts 371 lib + 7 block_registration + 5
  document_contract; doc-store 49 lib + 4 de2_document_updates; server 4
  `theorem_document_blocks` + 4 `theorem_document_updates` (real router; the route
  cases fail without the route — verified by removing it); theorem-files 78 lib;
  SDK 346 pass / 17 skipped / 0 fail incl. `documents.blocks` 3 and
  `documents.updates` 4; UI `bun test src/components/notes/blocks src/lib/theorem`
  872 pass. Folding in owner decision D1, `DocumentUpdates` gained `revision`
  (the head the pulled bytes produce, i.e. the next transaction's
  `expectedRevision`), additive; the doc-store case proves pull→push closes and
  the server case proves the pair is the head. Not done here: the stale
  `theorem-surface-registry` fixture (superseded for clients by this route, still
  red; refresh-or-retire is a stored-contract decision) and the `text-style.ts` /
  `canonical-outline.ts` deletion.
  **B2 (Theorem adapter) LANDED** (UI `8af443b2`): `TheoremSchemaAdapter` per the
  frozen encoding table, marks GENERATED from the route projection (`referenceKey`
  omitted until D), session lifecycle (snapshot bootstrap + digest verify, incremental
  `transact`, revision verbatim string/BigInt, undo excludes `theorem.inbound.`),
  unknown-kind opaque read-only fallback preserving text+payload, B1 identity fix
  (`adapterId` so TreeID survives reopen), mirror sunset (`text-style.ts` /
  `canonical-outline.ts` deleted, scripts/tests migrated). Orchestrator **CLEAN-INSTALL
  gate**: `rm node_modules` + `bun install --frozen-lockfile` → ONE `loro-crdt` at any
  depth, no `node_modules/@theorem` copies; `bun test packages/document-engine
packages/loro-editorjs src/lib/documents src/lib/sync` **270/0**; `packaging.test.ts`
  mutation-checked regression gate (peers-only + source resolution). The first B2 pass
  had a duplicate-WASM packaging defect (file: copies + devDeps) caught only on clean
  install — fixed at the rule, not a manual arrangement. B1 standalone 72/0, TR-B01
  tarball ok. **B3 (mounted Notes slice) LANDED** (UI `4b03fd1b`): `src/components/notes/engine/`
  mounts Editor.js over B2 for a block-tree note (engine-note one rule), through
  `documents.transact` incremental bytes, registry-generated tools (synthetic `callout`
  appears with no code change), TR-B10 grammar (backtick/hyphen/heading/list/checklist/
  quote/formatting-pairs/`/`-menu/Enter-in-list, one undo group each, IME/escape/code-
  literal guards), canonical readback via `canonicalOutline` (never Markdown/`editor.save()`),
  vite source aliases (single instance, packaging alias gate), Notes design parity.
  Orchestrator re-ran `bun test src/components/notes/engine packages/document-engine
packages/loro-editorjs` **204/0** + `src/components/notes src/lib/theorem` **1216/0**;
  worker full suite 6677 pass / 23 pre-existing fail (verified on baseline). `@` grammar
  now landed via decision D (see below).

**Live rows EXECUTED (orchestrator, 2026-12-02, real stack: built `rustyred-thg-server`
from HEAD + vite UI :3102 + local OIDC, installed Chrome via `E2E_CHROMIUM`).**
Getting the stack runnable exposed and fixed four real defects the component tests
had masked: (1) the runner's `outlineOf` walked `node.children()` without the `?? []`
fallback the proven adapter uses (threw on leaf nodes); (2) `captured.ts` read the
fixture via `node:fs.readFileSync`, which the barrel pulled into the browser bundle
where Vite externalizes it and throws (fatal to the shell) — now a native JSON import;
(3) **B1/B2 imported bare `loro-crdt`, whose `browser.development` condition resolves
to the bundler build** (wasm uninitialized → client `reading 'memory'` crash, and a
second module instance beside the app's `base64`) — now import `loro-crdt/base64`
everywhere (src+tests), matching the app and the no-alias single-install contract;
this unblocked BOTH the client mount and the server proxy; (4) TR-B10's seed was a
single paragraph (Milkdown, not the engine) — now a block tree. Results:

- **TR-B12 PASS (7 steps)** — a real note opens in the engine and saves through
  `transact`: drawn kinds match canonical, typed text reaches canonical storage, the
  save is incremental `updatesBase64` with no Markdown body and no Files write, and
  the projection follows the committed blocks. Closure screenshot captured (engine
  draws heading + bold-marked paragraph + list with the Notes chrome).
- **TR-B05 split/order steps pass; row BLOCKED** by its honest deferrals (nested block
  draw → Stage 5 `scope`; concurrent moves → Stage 3 inbound transport).
- **TR-B10 / TR-B06 / TR-B07 were NOT passed in that execution** (B10's code-fence
  transform did not fire live — `timed out waiting for a code block` — though it
  passes in happy-dom; B06's synthetic `ClipboardEvent` paste did not reach
  canonical; B07's second-client engine mount timed out).
  **Re-executed 2026-12-02 (same stack, a fresh `E2E_DATA_DIR`): green at the rule.**
  The three gaps were five defects, none of them in the tests:

  1. **A hidden pane took the caret.** The notes dock mounts every open note
     (`defaultRenderer="always"`) and hides the ones behind; `NoteEngineEditor`
     restored a pane's remembered caret on mount regardless, so a pane nobody was
     looking at put the document's one selection into itself — typing then landed in
     another note. Fixed: `paneOnScreen` gates the restore (a pane keeps its place;
     it does not take the caret). `bun test` covers the decision table.
  2. **Enter was split twice, by two owners.** Editor.js's own Enter handler splits
     `BlockManager.currentBlock` and moves the caret; the tool also applied
     `insertParagraph` through the bridge. Result: two blocks per Enter, one adopted
     from Editor.js asynchronously (identity bound after the projection it caused),
     so DOM order drifted from the model and a following line landed in the wrong
     block. Fixed at the binding: `NativeTool` declares `enableLineBreaks` (Editor.js
     keeps out of Enter) and the engine tool owns the gesture — split through the
     session, caret carried into the line it made; a list's Enter is another item,
     and Enter on an empty last item leaves the list.
  3. **An empty block had no caret line.** A contenteditable with no child node draws
     no caret and cannot be clicked into (the click landed past the last block, where
     Editor.js adds a block of its own), and `setCaretOffset` did nothing with no
     text node. Fixed: one `<br>` in an empty text-bearing block (`textContent` stays
     empty) and a caret placed in the block itself. This is what let the third
     backtick land in an empty line at all.
  4. **Bytes typed during a commit were dropped** (`packages/document-engine`
     `commit`): `pendingUpdates` was cleared _after_ the `await`, so a keystroke
     authored while the authority was reading (and while the CSRF token was fetched)
     was discarded — the undo after the fence showed in the DOM and never reached
     storage. Fixed: the queue is taken when the commit is sent, and a refusal puts
     the bytes back in front. Failing-first test: "keeps what is typed while a commit
     is in flight for the next one" (fails on the unfixed `commit`).
  5. **The row drove the wrong pane and the wrong caret.** `[data-note-engine]`
     matched every open note, so `:visible` now selects the focused pane; the caret
     is placed and read back before a keystroke; every assertion waits on canonical
     storage instead of a fixed sleep (the 400 ms reads raced the 800 ms save
     debounce). Not weakened: the keys are real keydown/beforeinput/composition
     events, and a keystroke that lands in another block fails the row.

  Re-run results (real stack, `E2E_CHROMIUM` = installed Chrome): **TR-B12 PASS (7
  steps)**, **TR-B10 PASS (14 steps: fence, one undo, divider, `## `, list,
  checklist, bold, escape, code-literal)**, **TR-B06 PASS (4 steps)**, **TR-B05
  BLOCKED** on its two deferrals only, **TR-B07 BLOCKED** on its Stage 3 step only
  (its open claims pass: the second client is not pushed the edit, and reads the
  committed work on reopen). Command:
  `THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine.mjs` (all rows), with
  `E2E_DATA_DIR` naming a fresh stack data directory. Environmental noise observed
  in both runs (404 dictation, 503 terminals, 404 publish/site, 422
  files/suggestions) is unrelated to the engine.
  Blocked/deferred honestly: nested blocks not drawn (Stage 5), no inbound transport
  (Stage 3), conflict report-only (Stage 3 rebase), Notes chrome (Milkdown toolbox/
  marginalia) not merged. Follow-ups: B1 bridge cursor-anchor left-sticky quirk; a
  multi-item list keeps its items when its empty last line ends the list; the older
  `~/.theorem/e2e` store had grown a 1.9 GB journal (a `/api/documents/v2/documents`
  read took 33 s), which is store hygiene rather than an engine matter and is why the
  re-run used a fresh data directory; `packages/loro-editorjs/examples/
independent-consumer` now imports `loro-crdt/base64` like the package (the bare
  entry loaded a second WASM build and the tarball consumer refused with `expected
instance of LoroDoc`).
  TR-B01 contract oracle met (B1 generic + B2 uses public API).
  **B5 (overlay) + B6 (insert/render integration) LANDED** (Theorem `1d09544e65`,
  `6eb9519fee`): B5 content-addressed extension store + `effective_registration` +
  native door `POST /blocks/extensions` (block_extensions 7/7, server blocks 7/7);
  B6 `effective_registry` Cow + all production insert/render call sites switched to the
  tenant-effective registration (no production `canonical_registry` remains; provenance
  guard intact) + SDK `client.documents.registerBlockExtension` (alpha.18). Orchestrator
  re-ran doc-store **128/128** + server blocks **7/7**; failing-first e2e
  `block_extension_documents` registers a callout → inserts via transact → projection/
  snapshot/block_in/reopen. **TR-B09 server/SDK foundation complete; the live UI
  insert+render e2e oracle remains open** (needs the UI insert path + alpha.18 re-vendor

* the B3 runner executed). Follow-ups: snapshot `blocks[].blockKind` classify bucket
  reports an extension as `paragraph` (contract decision; declared kind is in block_in/
  Editor.js); `theorem-sdk-rust` version gate pre-existing. **G2 implementation complete;
  closure awaits live-row execution (server binary + browser). D (@ grammar) landed.**

**D (reference mark + `@` grammar) LANDED** (Theorem `36fe29d1a1`, UI `c33310e0`): the
registry declares a new valued `reference` mark (`InlineToolKind::Reference`, prose
kinds, `expand: none`) whose value is the target serialized as a JSON string via
`MarkValue::Text` — the schema-light path, so **no `MarkValue` structured variant and
no canonical-schema change** (no stop-and-report fired). A **separate key from
`mention`**: mention already carries an opaque record handle (`entity:known`) in the
existing corpora and the Rust readback test, so two payload contracts in one key would
make each reader wrong about the other. B1 encodes/decodes through
`MarkConfiguration.referenceValue: 'json'` (`session.referencesOf` is the typed view;
an undecodable value is left out, not reported as a reference to nowhere); B2's
`referenceKey` is generated from the projection (fixtures refreshed from the real
crate, anchored to `36fe29d1a1`); B3's `@` grammar is pure rules + a `FloatingMenu<T>`
shared with `/`, the lookup composing the **same native verbs Notes reads**
(`documents.list` + `findRecords` over `useClassRegistry`'s non-native classes, no new
data plane), one `transact`/undo group per pick, guards (composing / modifier /
selection / undeclared-kind / escape / mid-word; host with no lookup → literal `@`).
Failing-first proven at each layer (neutered, observed red, restored). Orchestrator
re-ran doc-session all targets **0 failed** + block-registry **30/0** (+1 doctest) +
UI **223/0**. Follow-ups honest: clicking a placed reference to open its target is
TR-O07 (untouched); `@Class/` narrowing + natural-date entries not ported (would pull
the Markdown editor's ProseMirror modules into the engine bundle); no JS→Rust replayed
corpus captured for this mark yet (round-trip proven by the Rust reopen test + the
exact-string JS test; promoting it into `fixtures/xruntime-1.19.1` is a digest-bearing
corpus refresh). An older B1 writer storing an **object** under `reference` degrades to
`Flag` on Rust read and `referencesOf` reports nothing for it (the adapter always
selects `'json'`).

## G3 — Synchronization (TR-S01–S10)

_Prerequisite X1 LANDED; S1 durability foundation LANDED; S2 live transport + Loro adapter LANDED
(component + contract level); TR-S live rows not started._ **S1** (UI `e2dd0c1e`): `src/lib/sync/` domain-
agnostic durability core (SyncHead/SyncSegment/SyncRefused records, createSync state
machine, SyncDomainAdapter<T> + SyncTransport seam) + `LocalStore.writeBatch` atomic
pass-through. Orchestrator re-ran `bun test src/lib/sync` + `local-store-batch`
**39/39** (28 sync + 11 batch); worker mutation-checked each crash-matrix property
(broke impl → named test red). Server-derived acceptedCursor, frozen idempotency
key, atomic coalescing, string revisionPosition (u64-safe), ULID segment ids,
restored-never-auto-sent, refused-retained, account-retirement-uncertain. eslint/
prettier clean; tsc adds no errors over baseline. Pre-existing workbench R16
shared-owner test fails identically with S1 stashed (unchanged test, Web-Locks sim)
— not weakened. Replication gap fixed (new dir git-added). S1 is component-level
(fake store/transport); the db_backed/live TR-S oracles (S2/S3) remain open. Gaps
for S2: time-based backoff, snapshot/cursor bootstrap, D1 revision pair.
**S2** (UI, reviewed by the orchestrator): the live transport and the Loro
domain adapter, `src/lib/sync/loro/` — `session.ts` (the seam onto B1's
`exportUpdate`/`importRemote`/`versionVector`/`doc`, plus the base64 and
version-vector conversions), `transport.ts` (`createDocumentTransport` over
`documents.updates` / `documents.snapshot` / `documents.transact`, and the
refusal classification) and `adapter.ts` (`createLoroAdapter`, composed with
`withTransport`). Protocol: `since` is only ever the stored cursor; a pull
without one, or after a refusal that means the cursor cannot be placed
(`stale_update_cursor`, `projection_mismatch`, `pending_dependency`), reads the
whole head from `documents.snapshot` and names what the snapshot's own bytes
produce; the push is `exportUpdate(acceptedCursor)` with `expectedRevision`
taken verbatim from the pull (position as `BigInt`, `If-Match` as the decimal
string) and the frozen key in both the header and the body; `revision_conflict`
and `idempotency_conflict` pull, fold and retry under a new key; 401/403 is
`refused:signed_out`; 5xx and a connection with no answer are `uncertain`,
retried with the same key and bytes after a doubling wait (500 ms → 30 s) that a
successful cycle clears. Inbound bytes reach the document only through
`session.importRemote`; a pull whose import still waits for history is completed
from the snapshot, and one that is still waiting after that is reported, never
half-applied (D8 territory, not decided here). Four core rules S2 had to state,
because a CRDT payload is a delta where S1's fake supplied its whole state: (1)
an accepted push folds the segments it covered into the base instead of
replacing the base with the frozen bytes — otherwise a reload after a push
restores a bare delta and loses the server's history; (2) `pending()` also
answers the cursor the server holds once its bytes land, frozen as
`inflight.cursorAfter`, because a transaction receipt carries no version vector
and a delta's own version vector cannot be read back from bytes whose history is
missing; (3) `foldHeld` folds a pulled payload like any other part, so a stored
base is always a state; (4) `SyncBackoff` on `flush` (`SyncOptions.backoff`).
Evidence: `bun test src/lib/sync` **62/62** — the 21 crash-matrix tests and 7 of
the 8 record tests unchanged (one round-trip added for the frozen cursor), 13 in
`loro/protocol.test.ts` (real LoroDocs and a server answering the SDK's own
request/answer types: pull→push closure with the D1 revision,
live-VV-never-as-`since`, conflict retry, duplicate delivery under a lost
answer, refused-cursor and projection-mismatch bootstrap,
restored-never-auto-sent, delta-after-reload reconstruct, 2^53+1 position,
pending-history completion) and 20 in `loro/transport.test.ts` (the request
shape the SDK's own types accept, one key in header and body, CSRF refresh under
the same key, and every refusal code/status mapped). Four properties
mutation-checked: revert the accept fold → the reload-restores-everything test
red; revert the cursor forget → the projection-mismatch bootstrap red; remove
the backoff guard → the uncertain-retry red; the fake server refusing a
per-keystroke segment as `pending_dependency` passes only with the coalesced
delta. `tsc --noEmit` adds nothing over the 21-error baseline; eslint and
prettier clean over `src/lib/sync`. Still open: the TR-S db_backed/live rows
(S3), a host wiring the adapter into the editor (S2 is component + contract
level), and D8's divergent-history policy.

X1 update-byte
readback (Theorem `9ebdbc8d32`): `GET /api/documents/v2/documents/:id/updates?since=
<base64 VV>` → `{schema, documentId, updateBase64, versionVectorBase64}`.
Orchestrator re-ran on pooled slot-1: `cargo check` clean; doc-store
`de2_document_updates` **3/3**; server real-router `theorem_document_updates`
**4/4** (convergence to the committed VV + block text, empty delta when current,
cross-doc provenance refusal, malformed/agent-memory refusals, events/snapshot
backward-compat); SDK `documents.updates` **3/3**. Correctness: `updates_since`
refuses a cursor naming ops the document does not hold (`since.sub_iter(&current)`)
because Loro `export` silently clamps a foreign/ahead cursor; zero bytes when
current; whole refusals write nothing; tenant from auth; transport does no Loro
work; additive/native-typed/schema-free (test-only dev-dep). One SDK failure is a
macOS-only install test (`install-claude-desktop.sh`) on a Linux host —
environmental, X1 touches no install files; not weakened. X1 enables TR-S03/S04;
all TR-S rows stay open for the Stage 3 sync framework (offline durability, crash
recovery, reconnect/gap-fill, durable outbox). Infra note: the build-cache volume
filled (ENOSPC); cleaned 150G rebuildable incremental cache to run the server test.

**Mounted Notes and workbench layout.** Notes now keeps authored batches in the
shared outbox before delivery, pulls through the native `updates` route, and
polls a visible editor without echoing a remote edit. A projection mismatch on
a read bootstraps the cursor; on a write it keeps the rejected material without
retrying it. The layout owner uses the same core with revisioned replacement
intents; a conflict preserves the account's winner, and a frozen save survives
an unreachable host. These are local implementation results, not the live
TR-S01–S10 suite.

**Chrome rerun (local, not REL-01).** `THEOREM_RUN_DE2=1 bun
scripts/e2e/document-engine.mjs --check TR-B07,TR-B12,TR-B10,TR-B06` passed B07
(4 steps), B12 (7), B10 (14), and B06 (4) with current UI worktree code and the
existing pooled slot-4 server binary. B07 uses two browser contexts with separate
device stores: the peer sees an incremental edit without remounting its unchanged
block, keeps focus and selection on that block, sends no echo, and sees the edit
on reopen. This run did not cover scroll retention or use newly built Rust changes.

**Later integration rerun was not green.** On the existing slot-4 server,
B12 passed again (7 steps), but B10 and B07 timed out and B06's composed text
did not reach canonical storage. The new same-device TR-S04 run reached the
offline deliveries but timed out waiting for the first edit in canonical
storage. This is not evidence that those rows pass on the final tree. Focused
tests separately cover concurrent append, stale answers, and same-device
checkpoint import; repeat the Chrome rows on a fresh store with a matched
server and UI build.

**Independent-peer recheck (local Chrome).** `THEOREM_RUN_DE2=1 bun
scripts/e2e/document-engine.mjs --check TR-B07` passed all four steps again with
an isolated browser data directory and the existing slot-4 server. The peer
preserved focus and selection on the unchanged block, did not echo the edit,
and read it back on reopen. This recheck did not cover scroll retention, move
conflicts, or the final Rust build.

**Nested editing and concurrent structure (TR-B05, partial).** The worker ran
`THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine.mjs --check TR-B05` twice in
Chrome with fresh browser data directories, the current UI, and the existing
slot-4 server. Both runs had **26 passed steps, 0 failed steps, and 4 blocked
steps**; the full row did not pass. Split, indent, edit, undo, reopen, and
outdent preserved the child's ID. Two independent editors kept both concurrent
moves after a stale-revision retry, preserved both a move and a text edit of
one block, and converged with canonical storage in a move/delete race in which
the block was parked. That observation does not establish delete priority.
Same-parent reparenting and cycle refusal, restart during a queued structural
edit, and visible conflict notices remain open, along with a matched build
rerun. A third run after changing the oracle to read the contested block and
the rest of the tree from one snapshot again reached the same explicit blocked
steps without an assertion failure.

Focused UI verification after the local-lock, checkpoint and Code handler
changes: `bun test src/lib/sync src/components/notes/engine
src/components/handlers/code src/lib/workbench/layout packages/document-engine
packages/loro-editorjs` — **466 passed, 0 failed**. The Code handler preserves
uniform CRLF in its file-owner write; mixed line endings are read-only there.

**TR-S02 partial (local Chrome).** After aborting an attempted delivery,
`--check TR-S02` reconstructed the edit on reload, retried the same key and
bytes on reconnect, and observed the edit once in the canonical snapshot.
Two runs reached the explicit block for the unexecuted crash/ack boundaries
and OPFS inspection. An earlier run timed out before reconnect delivered; the
mounted owner now flushes before polling on `online` and keeps its queue usable
after a callback throws. This does not prove recovery on cold offline sign-in
or concurrent edits from two tabs sharing the same OPFS head.

## G4 — Object graph (TR-O01–O09)

_Seam frozen (STAGE-4-GRAPH.md); owner ruled A–H; S4-1 (class system) and S4-2
(edges/occurrences) delivered._
The Stage 4 scout mapped the owners (note_links occurrence evidence, link edge
identity, commonplace collections, filing placement, schema classes) and the
single-batch commit seam (`commit_with_head`); resolved the Stage 2 identity
UNKNOWN (BlockData.id = TreeID); surfaced the reference-mark and duplicate
`IN_COLLECTION` defects and decisions A–H (all now resolved).

**S4-1 (customizable object class system, TR-O01) — LANDED** (Theorem `3b490b81e1`).
`rustyred-thg-schema` only (`notes_classes` owns the roster).
Decision C interpreted faithfully: **"system type" means _preinstalled_, not the
register's `system: true` flag** — `system: true` is exactly the special-casing C
forbids (unretirable, validation-exempt, system-only fields), so all 15 starting
classes (Page, App, Notebook, Collection, Person, Organization, Project, Meeting,
Task, Query, Image, PDF, Audio, File, Weblink) are ordinary `system: false`
declarations recognised by their `theorem.notes` extension, never by name or flag.
Notes-as-objects needed **no stored-data migration**: `document_claim` reads
`theorem.notes.claim` (`Unclaimed` / `Kinds`) with a backward-compat fallback by
native kind, so an installed Page keeps holding every unclaimed note; the hardcoded
`holds_document(native: &str, …)` name match is replaced by data, so a tenant class
`{"native":"journal"}` holds its own journals exactly as Page holds notes.
`holds_document` runs the same code for starting and custom classes; `Unclaimed`
yields to any other non-retired class naming the kind. `install_notes_classes`
declares absent classes in one batch (cross-references resolve), moves each beside a
tenant name **by class id** (fixes a latent `Person`/`person` collision), and rewires
relations that named a moved class. Person/Organization have **one owner** (registry
declares with the context policy; `life_context` composes; `theorem.crm.built_in`
provenance adopts a pre-registry install — no second class). Uniformity proof
`a_tenant_class_is_validated_revised_linked_and_rendered_like_a_starting_one` runs the
same verbs over `person` (starting) and `vendor` (tenant-declared, provenance removed)
and compares name-erased outcome logs — equal, and non-vacuous (edges, `Updated`,
stale `revision_conflict` asserted; ids differ; `system` false). Worker validation:
schema lib **160/0**, it **6/0**, api **8/0**, server life_context **1/0**;
orchestrator independently re-ran schema lib **160/0** + it **6/0** (pooled slot-1,
default incremental) — matches. Two honest limits (owner calls, not blocking): two classes naming one
document kind both hold those documents (claims not compared for exclusivity —
consistent with G's many-membership); a Person/Organization adopted from a
pre-registry CRM install keeps its declaration (no `theorem.notes` mark → default
icon/tone) until the tenant edits it (a bootstrap declaration-upgrade is the remedy,
deliberately not executed since it touches every tenant's class on first bootstrap).
**TR-O01 uniformity proven at unit/in-memory level; the live native-register oracle
stays open** (no TR-O row claimed from unit tests).

**S4-2 (multi-support edges + TreeID occurrences, TR-O02/O03/O04) — LANDED**
(Theorem `bf5d545a4b`; decision-D schema fixture completed in `bb65910c40`).

- **A (edge record, additive):** `LinkedToRecord<V> = Scored(ScoredLinkRecord<V>) |
Authored(AuthoredLinkRecord)`. The authored arm structurally carries no
  score/generator/model_version/receipt/endpoint-policy (`deny_unknown_fields`), so a
  fake scored payload cannot be stored; `ScoredLinkRecord::validate` refuses
  `Authored`. Deserialize keys off the existing `justification` field, so records
  written before this change read as scored with an empty support set — **no stored
  record rewritten, no edge id moved, no second edge type**. Both arms carry a
  canonical support set (`doc_id`, `revision_position`, `occurrence_id`); a commit
  rewrites only its own document's supports, retires an authored edge only when its
  last support is gone, and a negative learned decision never deletes an authored
  edge. `linked_to_edge_id` lives once in core; the writer gate is arm-aware.
- **B (occurrence locator):** `OccurrenceRecord.block_tree_id` beside the Markdown
  `^id` anchor; `block_occurrence_node_id` stays location-derived (replay-upsert);
  `projection_version` unchanged (optional field, no mass re-projection implied).
- **C (one batch):** `CommitInput.reference_intents` planned by `note_links` into
  occurrence + asserted resolution + edge, appended to the same `commit_with_head`
  augmentation batch. Backlinks are `NeighborQuery::in_` over `LINKED_TO`; the
  per-head `all_current_authored_links` scan is deleted. Refusals before persist:
  `invalid_reference`, `not_a_note`, `not_found`.
- **D (native routes):** `GET /api/documents/v2/documents/:id/references` and
  `?targetId=` backlinks (`theorem-document-references/1`); `referenceIntents` are
  part of the write fingerprint so a replay reproduces its evidence. Reference kind
  is `inline` only — an embed/view asserts nothing (F), a typed relation field is
  another owner's assertion (both refused).

Worker validation: surface-contracts lib **376/0**, link lib **14/0**, doc-store
`--test references` **10/0**, server `--test theorem_document_references` **4/0**.
Orchestrator independently re-ran all four (pooled slot-1, `--locked`) — matches —
and surface-contracts all-targets **402/0** after the schema fix. Class uniformity
proven for documents (preinstalled `page` vs tenant-declared `vendor`, name-erased
logs equal, each target held by its own class via `notes_classes::holds_document`).

**Honest limits (no live TR-O claim):** the named live oracles
(`de2_object_edges`, `de2_object_evidence`, `de2_edge_support`,
`THEOREM_RUN_DE2_LIVE=1`) do not exist and were not invented; TR-O02/O03/O04 stay
`open`/`not_run` at the live class — evidence is the focused substrate + route tests
above. **TR-O02's "a typed relation field reads and writes that same edge" is NOT
yet true:** `rustyred-thg-schema::relation_edge_writes` still writes an edge labelled
with the field key, not `LINKED_TO`. Unifying them is a **non-additive stored-data
migration** at the schema owner (a stop-and-report item), deliberately deferred; the
support set is the shape that migration should write into. Targets are documents; a
CRM _record_ target needs a typed object target and rides with that migration.

Pre-existing branch failures confirmed **not** caused by S4-2 (whole-diff grep touches
no recall/memory-projection/embedding/fulltext code): two MCP recall-sidecar tests
(`theorem_document_projection_is_recalled_*`, recall call returns `Null`), and the
`kit_operations_export_is_current` binding key-order fragility under feature
unification (standalone generation path is green). The `block_registration`
reference-mark schema fixture (decision `36fe29d1a1` declared the mark without
updating the checked-in enum) was fixed in `bb65910c40`.

**Native editor write path follow-through.** The mounted `@` picker stores a
reference mark in Loro and sends incremental updates, not the separate
`referenceIntents` request field. The document-store commit now derives document
reference intents from the accepted mark runs, in UTF-8 byte coordinates on
canonical TreeIDs. Explicit snapshot declarations remain compatible; an
identical marked occurrence is counted once. The existing batch publishes the
revision, occurrence, resolution and edge together. An unavailable target
leaves an unresolved occurrence without an edge; it does not make the note
unwritable. There is still no record-target or legacy backfill claim from this
path.

The focused substrate and real-router checks live in `session_transaction` and
`theorem_document_updates`. The substrate ran with the references and
publication tests (`cargo nextest run --locked -p theorem-doc-store --test
session_transaction --test references --test de2_publication`, **19/19**).
That includes a provenance-only revision retaining its canonical mark's support.
The mounted document-target scenario is separately
selectable with `THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine.mjs --check
TR-O03`. That scenario does not replace TR-O03's rename, alias, historical and
inference oracle. No TR-O row is marked verified by adding these checks.

**S4-3/S4-4 integration.** The registry now declares document and collection
projection blocks through the same typed source field, and the native SDK
exposes the projection read and the two receipted membership writes. The
projection contract carries exact revisions as decimal text. The filing owner
owns the set of collection memberships; saving through doc-store may retire
only the legacy memberships doc-store asserted, not a filing edge. A filing
correction moves its receipt's destination and leaves other shelves in place.
This does not retire `DocCollection` data or cut typed relation writers over
to `LINKED_TO`.

TR-O02 now has the compatible edge identity for a declared relation field;
old unqualified identities and payloads are unchanged. The [expand/contract
plan](STAGE-4-GRAPH.md) names both existing record writers and the traversal
compatibility work. No data sweep or writer cutover was run.

The generated SDK route/transport tests ran with `tsx --test
tests/document-projections.test.ts tests/document-updates.test.ts
tests/document-session.test.ts` (**15 passed**, including a snapshot query
that preserves `9007199254740993`). Those tests establish the generated client
contract, not native-router or mounted projection behavior.
The doc-store `projection` suite passed **11/11** and the surface-contracts
`block_registration` and `projection_contract` suites passed **14/14**, all
with `cargo nextest run --locked`. A twelfth doc-store case for a
cross-tenant target was added after that run and is unverified. The separate
`cargo test --locked -p theorem-doc-session --test reference_projection`
run passed **3/3**, covering stored reference attributes, fenced Markdown
round-tripping, and rejection of undeclared source kinds. The Notes
projection/tool and external consumer Bun suites passed **62/62**.
`cargo test --locked -p rustyred-thg-server --test theorem_document_projection`
did not reach the tests: the pooled Cargo volume ran out of space during
compilation. `--check TR-O07` defines the mounted live, pinned and
missing-document scenario; it has not been run against the new server.

## G5 — Product migration (TR-U01–U08, TR-P01–P08)

### TR-U02 composer profile — mounted candidate, legacy default retained

`?composer=engine` opens the Loro/Editor.js profile in `ComposerEditor` and
keeps it active in that tab across chat navigation and reload. Use
`?composer=markdown` to switch back. The block editor is imported only in the
browser. The draft owns the text; the assistant-ui form still owns Send and
message admission.

**Code blocks are CodeMirror, over the draft.** A code block mounts one
CodeMirror view of its own, and the draft's block stays the editable authority:
every change in the view is one text operation on the block (the minimal text
delta), the view is a projection of the block, and undo/redo in code are the
draft's. Nothing has a second document and nothing serializes the draft twice
(`composer-projection` is still the only serializer). The fence, its language
word, the language picker, copy, Tab indentation, Alt+Down, Control/Cmd+Enter,
and code pastes (a fenced paste or a semantic `<pre><code>`) all go through it.

**One configuration, one rule, two composers.** `chat/composer-code-mirror`
holds the CodeMirror theme, the code block's content attributes and the fence
word's language support, and both composers read it; `chat/code-language-detect`
is the detection rule itself, with the ProseMirror plugin in
`chat/code-language` only placing it in the Markdown editor's document.

**The selection's marks and a link's address are the draft's operations.**
`chat/composer-selection` installs the two controls the composer already had over
a selection -- the formatting toolbar and the field a link's address is typed
into -- as a floating layer of the composer, with no second editor and no
ProseMirror: a press is the session's `mark` operation (one transaction, one undo
step) over a range the draft anchors, and the block is drawn again from the
model. (`selectNodeContents` on a block, or a selection a person made over the
whole line, names an _element_ position: `textOffsetWithin` read any element
container as the end of the view's text, so such a range reached the toolbar as
an empty selection -- fixed at the helper, with `test/selection.test.ts`.) The
layer offers the marks the toolbar already offered (bold, italic, strikethrough,
inline code, link), narrowed to the ones the roster declares; an address is held
to an absolute `http`/`https`/`mailto` (the app's own `safeHref` policy, without
the page-relative forms, which mean nothing in a message) and Enter applies it
without the form sending.

**A link is written once around the reach it covers.** The projection writes
`[text](address)` (and `title "…"`), coalescing the runs a link covers across the
styles over it, so a bold word inside a link is `[**word**](url)` and never two
links side by side; it also closes an existing gap, where an imported
`[a](url)` mark kept its words and lost its address on the way to the message.
The write/import round trip is held by `composer-draft.test.ts`.

**Evidence (real Chrome, this revision).**

- `E2E_CHROMIUM=<Chrome> node scripts/e2e/composer.mjs` — the shipped composer
  (Markdown/Crepe): **28/28**.
- `E2E_CHROMIUM=<Chrome> node scripts/e2e/composer.mjs --profile` — the same
  cases, the same fixtures, through the profile's own gate: **29/29** (the same
  28, plus one assertion that the profile is what mounted).
- The two cases that raise the selection toolbar and give a link its address run
  for both composers: the text is selected where each keeps it, the toolbar's
  items state their name the same way, and the address is typed into the field
  each draws (`.composer-link__address` for the profile,
  `.milkdown-link-edit .input-area` for Crepe). The profile's toolbar and address
  field are `chat/composer-selection`, landed concurrently with this pass; a
  control a composer does not put on screen now fails its case by name instead of
  ending the run at it.
- The profile run also asserts it is the profile that mounted
  (`[data-note-engine]` present, `.milkdown` absent), so a silent fallback to
  the Markdown editor cannot pass as candidate evidence.
- Focused suites: `bun test src/components/chat src/components/notes/engine`
  **518 pass / 0 fail** (includes the composer, draft and Notes engine);
  `bun test packages/loro-editorjs/test` **88 pass / 0 fail**. New focused tests
  cover the fence and paste rules (`composer-code-mirror.test.ts`), the
  CodeMirror surface (`composer-code-block.test.ts`), the draft's pasted code
  block (`composer-draft.test.ts`), a fence typed into the profile opening a
  code block with its word (`composer-engine.test.tsx`), the selection toolbar
  and link address (`composer-selection.test.tsx`: offered over a range and not
  a caret, a press writing the mark, Enter applying the address without
  submitting, an unfollowable address refused, the words still selected after),
  and the element-position read (`packages/loro-editorjs/test/selection.test.ts`).
- Subsequent integration rerun: **619 passed, 0 failed**; `bun run typecheck`
  also passed. The tree helper tests are not the mounted two-peer oracle.

  ```sh
  bun test src/components/chat src/components/notes/engine \
    packages/loro-editorjs/test tests/document-engine-tree.test.mjs
  ```

**Live evidence: the profile through the product (`e2e:composer-live`).** The
browser harness above mounts the composer in a page of fixtures.
`scripts/e2e/composer-live.mjs` takes the same editor through
the real Theorem chat form on the local test stack — UI `:3115`, API `:8415`,
OIDC `:8416`, scripted model `:8417`, the test account `claude-e2e`, a disposable
thread, and its own `E2E_DATA_DIR` — with no IDE, no real provider and no
preference left behind. Run twice at this revision, **all checks passed** both
times:

- The composer states the scripted model (`Model: scripted`) **before** each
  send, and the run record confirms it after (`fixture/scripted`); the run
  aborts if the composer would send with anything else, so no other provider can
  be reached. The account's preferences are read first and put back at the end.
- A draft typed through the editor — `Repair **parser**` (a typed mark pair,
  drawn as one mark over `parser`) then `Shift+Enter`, a fence line
  (three backticks and `ts`) opened with Enter, and the code typed into its
  CodeMirror view — is sent once and stored as exactly this, the only user
  message in the thread:

  ````text
  Repair **parser**

  ```ts
  const parserRepair = `a / b`
  ```
  ````

- Reopening the thread renders that message from durable history (the fence with
  its code, `parser` as strong text) and the stored text is unchanged by the
  read; the reopened composer is still the profile (asked for by URL, never by
  default).
- The existing message editor (`ComposerPrimitive.Edit` over the same
  `ComposerEditor`) is the profile too; appending ` // edited` to the code line
  and resubmitting stores the same draft with that line changed, and nothing
  else.
- Dictation is **blocked on this stack, not passed**: the request to
  `/api/chat/v1/dictation/status` answers `404` because the backend does not mount
  it. Nothing was stubbed to stand in; a live sign-off needs that endpoint.
- The only other non-2xx seen is this stack's own gap: the workspace's
  `terminals` probe answers `503` because no terminal host is bound.
  Both are matched by exact status, method and endpoint, so any other one fails
  the run.

**Two defects the harness found, fixed at the rule.**

- The draft's import boundary (a reopened message, a transcript, a reset on a
  thread switch) was an undo step: undo after a reset walked back through the
  previous draft's blocks. The draft now commits imports under an origin its
  undo manager excludes.
- A projection that replaced the only presented block (an undo of a block
  replacement, a whole-draft replace) let Editor.js insert a block of its own,
  which then sat in the message and took clicks. The binding now drops
  presentation blocks with no durable identity after every projection, not only
  at hydration.

**What this does not establish — the profile is still a candidate.** The exact
send and edit payloads were observed with the local scripted provider. Dictation
did not run because `/api/chat/v1/dictation/status` returned `404`. The legacy
editor remains the default pending maintainer review. The full TR-U02 oracle
is still open, and Milkdown has not been retired (TR-U08).

### TR-U05 publication — Markdown projection verified in doc-store

The doc-store publisher uses the canonical inline mark writer for prose and
headings. The Markdown profile keeps its reader-facing block fallbacks, pins
the output to the hydrated revision, and reports unsupported inline mark kinds
without exposing the targets carried by reference and mention marks. Existing
spec-draft callers still receive Markdown.

The worker passed `cargo test -p theorem-doc-store --test de2_publication
--locked` (3), `cargo test -p theorem-doc-store --lib --locked publish` (2), and
`cargo test -p theorem-doc-store --test spec_draft --locked` (10). These checks
cover the doc-store path, not the existing Files-backed `/api/publish/v1`
surface. That route does not consume this projection. HTML publication, live
publication privacy and fallback checks, and native export/restore of block
structure, marks, and revision history remain unverified. The OKF text and
provenance round-trip does not establish canonical restore.

### TR-U07 legacy native-note migration — mechanism landed, no cutover

The migration mechanism exists as `theorem-doc-store::migration`. Migration is
**deferred for prerelease**: there is no product caller or flag, no editor
opens differently because of it, and no user notes were migrated.

**What a legacy note is (traced, one rule).** One paragraph block whose
`LoroText` holds the note's whole Markdown: `one_paragraph_session`
(`theorem-doc-store/src/product.rs`) on the Rust side and
`note-canonical.ts::encodeNote` on the UI side, read back by `engine-note.ts`'s
`isEditableNote` to choose the Markdown editor. Both readers recognize the old
writer's one-paragraph layout, but they do not share a predicate: the migration
walk omits parked nodes and requires non-blank text. Before exposing a migration
caller, verify that it recognizes known legacy revisions rather than inferring
legacy ownership from a shape that a native single-paragraph note can share.

**What it reuses.** `theorem_doc_session::import_markdown` (the registry's own
Markdown rules; no new parser), `load_all`/`export_markdown` (the document), and
`DocumentProduct::revise` (revision check, idempotency receipt, immutable
history). It adds no canonical writer and no second Markdown reader.

**The one decision is the projection.** A note migrates only when the blocks it
parses into export as exactly the bytes the note holds. Constructs the importer
cannot represent are then caught by the same rule rather than by a second list:
raw HTML (SPEC 4.6 has no HTML path), a link written against a reference
definition, a setext heading whose bytes differ from the `#` form, a nested list
(pulldown flattens nesting), a two-space hard break. A refusal names the first
byte where the two projections part, with a bounded excerpt of each side.

**One class the projection cannot see, so it is named explicitly.** A
`theorem-embed` or `live` fence round-trips byte for byte — as a **code block
with that language**, because the registry declares no kind that projects it. The
Markdown survives; the _card_ does not, and the engine would draw code where the
person had an embed. Those notes are therefore refused
(`legacy_note_unrepresented_block`) rather than migrated into a downgrade. The
refusal has an explicit deletion condition: it goes when the engine claims the
fence (a declared kind whose `MarkdownRule` projects it, or a code view for that
language). Same shape of decision as frontmatter, same reason it is not a silent
conversion.

**Frontmatter is a named refusal — the open product decision.** A YAML head has
no block kind to live in (the registry declares none; a note's properties are
read _from_ its projection), so every note with properties is refused and its
bytes retained. Migrating those needs either a block kind that projects the head
or a document attribute exported above the blocks. Until that is decided, a note
with properties stays in the Markdown editor: TR-U07's "explicit refusal,
retained bytes", not a silent conversion. This does not block prerelease
composer review.

**Evidence executed** (Theorem `feat/document-engine-v2`, in-memory graph store;
no real store touched):

```sh
cargo nextest run --locked -p theorem-doc-store --manifest-path rustyredcore_THG/Cargo.toml \
  --test de2_migration              # component evidence, `local_process`
cargo run --locked -p theorem-doc-store --example legacy-note-preview -- \
  crates/theorem-doc-store/tests/fixtures/legacy-notes           # store-free preview
```

`tests/de2_migration.rs` over 25 checked-in notes in
`tests/fixtures/legacy-notes/`, whose `manifest.json` is the declared outcome
per note. The worker's focused suite passed **13/13**; the corpus records 15
migratable, 8 refused, and 2 no-op cases. The invariant test asserts that for **every** note, migrated or
refused, the projection is byte-identical to what it was and a refusal leaves the
revision and canonical bytes untouched; separate cases pin the migrated note's
original revision still reading back, the replay/second-key idempotency, the
single-paragraph no-churn case, the stale-head `revision_conflict`, and that
other document kinds (a `spec`) are left alone.

**Not claimed.** TR-U07's live oracle (a _copied_ legacy store, interrupted and
replayed, reopened independently, with source-file hashes compared) is
`not_run`: it needs a copied store this unit did not open. TR-U08 is separate
and unstarted here — the Markdown-string writers this mechanism would retire are
the ones the composer/notes units are replacing, and no writer is removed by
this change.

## G6 — Release (REL-01)

_Not started. Requires matched deployed candidate; no deployment authorized by this program yet._
