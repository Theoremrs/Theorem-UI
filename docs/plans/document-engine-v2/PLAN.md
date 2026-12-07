# Document Engine 2.0 — plan of record

- **Date:** 2026-11-30
- **Spec ID:** SPEC-THEOREM-DOCUMENT-ENGINE-2.0
- **Status:** Remaining Stage 3–5 implementation in progress. The stage evidence is in [EVIDENCE.md](EVIDENCE.md); the checklist at `Theorem:.harness/checklists/SPEC-THEOREM-DOCUMENT-ENGINE-2.0.json` is the single task ledger (validated by `scripts/check-spec-oracles.py`). No Stage 6 release claim.
- **Owner:** Travis-Gilbert. **Orchestrator:** the parent Delta agent (review, spec fidelity, sequencing). **Implementation:** subagents on `deepseek/deepseek-v4.1-flash-1017` (OpenRouter), per the owner's instruction.
- **Repositories:** `Theorem-UI` and `Theorem`, both on `feat/document-engine-v2` (stacked pair; see BASELINE.md).

## Governing sources (version-controlled copies)

| File | SHA-256 |
|---|---|
| `SPEC-THEOREM-DOCUMENT-ENGINE-2.0.md` | `1ce56d304a55ffbc97de6cdcf6361dd4c4acdafe83ca1c262f8536373f04ad8c` |
| `technical-requirements.md` | `576ce075365551da555af0a84e8fea36f7f158d9acd051c9aad069d2f32b3549` |

Originals: `/Users/travisgilbert/Downloads/SPEC-THEOREM-DOCUMENT-ENGINE-2.0.md`, `/Users/travisgilbert/Downloads/technical-requirements(3).md`. The copies are authoritative for this program; requirement text is NOT duplicated into the checklist (rows point at `technical-requirements.md#tr-*`).

Decisions D01–D12 in spec §2 are binding and are not reopened by implementation agents. Interaction reference: Capacities (https://docs.capacities.io), already inventoried by the Notes port (`docs/plans/notes-port/capacities-inventory.md`).

### Superseded prior decisions (recorded, not silent)

1. **Notes-port D14** ("Offline-first local copies? Not now. Stay online with merging.", `docs/plans/2026-11-29-notes-capacities-obsidian-port.md` §5) is **superseded by DE2 D05 / Stage 3**: local-first synchronization becomes a shared framework. NP-SYNC-03 (deferred under D14) is reopened under TR-S01–S10. The Notes-port checklist row stays as historical record; this program's ledger tracks the new obligation.
2. **W02 editor gate** (`docs/plans/notes-redesign/W02-EDITOR-GATE.md`) rejected BlockNote partly on raw-Markdown fidelity. **Superseded for native documents by D01/D08** (Editor.js selected; Markdown is an import/export/publication projection). Its source-file-integrity and import/export regression corpus remains binding for the source path (TR-U04/U05).
3. The Notes-port canonical model (NP-MODEL-01: one paragraph whose `LoroText` holds the whole Markdown) is the mismatch DE2 removes (spec §1). Migration preserves content/IDs/provenance (TR-U07); it is not a rewrite of history.

### Prerelease sign-off (owner decision)

- **Composer first.** The owner will test the real composer before signing
  off. The current opt-in is a review surface, not proof that the new profile
  can replace the default. Keep the chat composer shell, controls, and send
  flow; the change is the editor inside it, not a composer redesign. Use the
  same behavior checks on both profiles.
  See [manual sign-off](MANUAL-SIGNOFF.md) for the preview and steps.
- **Nested editing is required alongside composer.** Verify editing, undo,
  and reopening nested blocks of the same canonical document. Read-only
  transclusion does not count as nested editing.
- **Legacy Notes migration (TR-U07) is deferred**, not passed. Do not migrate
  the owner's existing Notes as part of the review.
- **Document-backed classes are the first promotion target.** Record-backed
  promotion is outside this prerelease slice; do not substitute a shadow record
  or present record-backed promotion as shipped.

## Harness gap

The local harness plan owner (`mcp__theorem__plan_command`, 127.0.0.1:8390) was ECONNREFUSED during the Notes port, and the connected personal MCP server (`travis-theorem-personal.fly.dev`) exposes no discoverable plan/memory tools to this session (two tool searches, zero matches). Per AGENTS.md, this gap is recorded and repository documents are the plan of record; no harness recall/write is claimed.

## Stage plan and orchestration

Sequence is D11: Loro upgrade → binding → local-first sync → graph-native objects → surface migration/retirement, with a mounted vertical slice required along the way. Each stage: workers implement in isolated worktrees → orchestrator reviews diff against spec + standards → `merge_worktrees` → focused validation → small ordered commits on `feat/document-engine-v2` → push the feature branch at stage boundaries. **No merge to main, no deploy** is authorized by this program (spec §10).

| Stage | Work units (worker assignments) | Exit gate |
|---|---|---|
| 0 | Baseline ledger, wiring register, fixture corpus, defect-repro statement (scouts + orchestrator) | G0: TR-001–003 |
| 1 | R: Rust loro upgrade (doc-session/files/ide-runtime/ide-host) + duplicate-lock resolution + CRATE.md. J: UI loro-crdt upgrade (StateReplica, splice, note-canonical, apps, state-document, e2e helpers). S: SDK loro-crdt bump + alpha.17 release + re-vendor. C: cross-runtime conformance (TR-L02/L03) + consolidated perf report (TR-L06) | G1: TR-L01–L06 |
| 2 | Generic binding `packages/loro-editorjs` (publishable, plain Loro adapter, no Theorem imports); Theorem adapter `packages/document-engine` (`@theorem/document-engine`) over the canonical schema + Rust block registry projection; mounted Notes vertical slice through Documents v2 transact; registry-driven tools; interaction grammar. **Carried Stage 1 perf fix:** `DocSession::trash_root()`'s O(roots) scan per park (parks 2.64× at 10k blocks; single park 3.5→9.4 ms) — locate/cache the parking node without walking every root, with a `trash_block` guard test so the scan cannot silently return; also split the JS concurrent-merge perf bundle into per-operation samples | G2: TR-B01–B12 (+P01–P03 binding-relevant) |
| 3 | Shared sync framework (app/session-owned; durable checkpoint + outbox; scoped replication) using Documents v2 transact/changes/snapshot; server transact owner extended to restricted validation; second real consumer (workspace block/layout state) | G3: TR-S01–S10 (+P03/P06–P08) |
| 4 | Direct typed object edges with occurrence support model (extend authored-links records, not replace); promotion/turn-into-object; @-reference → relation commit; CRM/Notes/Graph/agent shared scenario | G4: TR-O01–O09 |
| 5 | Notes/object-body default profile; composer profile; source-file routing (workbench-editor primary, CodeMirror embedded); publication/import; Milkdown retirement audit | G5: TR-U01–U08 + all TR-P |
| 6 | Cross-repo release proof on matched deployed candidate (§11 scenario) | G6: REL-01 |

### Frozen seams (spec §10 dependency contract)

- **Document write owner:** Documents v2 `POST /api/documents/v2/documents/:id/transactions` (`DocumentSessionTransaction`: `updates_base64`, `expectedRevision.position`, idempotency key) → `DocumentProduct::transact` (`theorem-doc-store/src/product.rs:1008`). Sync exchanges real Loro update bytes; snapshots bootstrap/checkpoint only. Multi-doc: `POST /api/documents/v2/transactions` via `theorem_files::DocumentWrite` (`theorem_documents.rs:1714-1720`).
- **Change feed:** `GET /api/documents/v2/events` (`document_changes`). Revisions: `listRevisions`/`readRevision`; head read: `snapshot`.
- **Canonical schema:** `LoroTree` root `blocks` (fractional index, jitter 0), per-block `LoroText` `text:{TreeID}`, `LoroMap` `attrs:{TreeID}` (`kind`, `checked`, `theorem.trash`), Peritext marks configured from the registry (`marks.rs`), `doc.config_text_style` once at root.
- **Identity:** canonical `TreeID` (= `SessionBlockId`) is durable block identity; `BlockData.id` string mapping and Markdown `^id`/`span:` anchors must be inventoried by the Stage 2 binding worker before choosing encodings (spec §6.3). Editor.js presentation IDs are never durable identity.
- **Registry authority:** `packaging/theorem-block-registry` (`BlockSpec` → renderer/serializer/palette/diff-allowlist; `initial_block_specs()`); Rust `export_editorjs`/`import_editorjs` (`theorem.blocks.v1`) is the existing Editor.js contract donor. UI tool configuration derives from this registry; no second block registry.
- **Version precision:** frontiers/version vectors cross JS/Rust without coercing large counters to unsafe JS numbers (TR-S03).

### Named contract extensions and open decisions (within spec allowances)

| # | Decision / extension | Authority | Stage |
|---|---|---|---|
| X1 | **Remote update-byte readback:** `documents.changes` is metadata-only and no typed endpoint returns Loro update bytes. Extend Documents v2 + SDK (backward-compatible, server-first per §10) with incremental update readback (updates-since position/frontier, or feed extension carrying `updatesBase64`). Normal sync exchanges missing updates; snapshots bootstrap/checkpoint only. **LANDED `9ebdbc8d32`** (X1 worker died on a network outage; orchestrator merged, reviewed, re-ran: check clean, doc-store 3/3, server real-router 4/4, SDK updates 3/3). `GET /api/documents/v2/documents/:id/updates?since=<base64 VV>`; refuses foreign/ahead cursors (Loro silent-clamp trap), zero bytes when current, whole refusals write nothing; additive, native typed SDK, schema-free. Enables TR-S03/S04 (still open for the Stage 3 sync framework). | spec §7.2 "extend SDK/server contract if needed"; WIRING §13.4 | 3 (prerequisite LANDED) |
| X2 | **Registry projection Rust→UI (DECIDED D-DE2-04 = native route):** the UI `BlockContribution` registry has no schemas/operations; canonical authority is the Rust `BlockSpec` registry. Serve ONE effective block registration over a native typed route (`GET /api/documents/v2/blocks`, capability-registry pattern), projection type defined at the registry owner (`theorem-block-registry/derive.rs`); generate the wire *types* (ts-rs/SDK) but never bake the roster *data*. UI contribution registry remains the renderer/lifecycle/insert-gesture layer, gaining a canonical `kind` join key. Baked-artifact option rejected (stale 13/9 vs roster 14/10, fails TR-B09); `theorem.blocks.v1` donor rejected (document projection, wrong owner). | D04, TR-B09; WIRING §13.1; X2 scout | 2 |
| X3 | **Transact validation extension:** the original `import_batch` plus dependency check accepted a wrong-document graft. Stage 1 added causal provenance; Stage 3 now composes it with effective-registry mutation validation over the added operations, before publishing the detached state. Focused native tests pass; the mounted sync and edit checks on a matched server remain separate. | spec §7.2; WIRING §5; D-unit de2_loro_import | **1 (TR-L04 verified at `9e02ccebc7`) and 3 (TR-S03 mutation rules wired and locally verified)** |
| X4 | **Workbench source wiring:** `DocumentEdit`/`DocumentSettle` effects have no TS consumer; handlers save via `file-sync`→Files v1. Stage 5 wires the workbench source route to the authorized file owner (text `documentSessions` contract) or explicitly records the unsupported route; embedded CodeMirror remains for browser source blocks. | D09, TR-U04; WIRING §13.2 | 5 |
| X5 | **W02 corpus regeneration:** 15 synthetic fixtures were never committed; regenerate them (and the fixture maker) under this program's fixtures dir for TR-U04/U05; the 3 repo-doc fixtures exist. Binding fidelity guarantees carry over (WIRING §13.6). | spec §3 "preserve its valuable regression corpus" | 5 (capture starts Stage 0/1) |
| X6 | **Durable local adapter:** reuse `@rustyreddb/browser` (OPFS, shared worker) + checkpoint Outcome discipline as the sync framework's local store foundation; no durable outbox exists today — build it there. Honest quota/eviction/private-browsing handling per `storageOutcome` codes. | spec §7.2; WIRING §13.3 | 3 |

### Stage 1 resolved decisions (detail + evidence in EVIDENCE.md)

- **D-DE2-01:** Rust pair `loro 1.19.1 / loro-internal 1.19.2` adopted over spec-initial 1.19.0/1.19.1 — proved by the shared upstream release commit (`449f677e`; JS tag `934563cf` one commit on top, no core diff) and the unchanged wire `VERSION`. Independently established by both R workers.
- **D-DE2-02:** forged-baseline **whole refusal** adopted (TR-L04); test strengthened, not weakened.
- **D-DE2-03:** restricted-import gate compares **op-level state + version vector + replayability**, not change-record grouping (TR-L03 normalized semantics). Caveat: C unit traces whether any consumer depends on imported change boundaries; TR-L05 drill covers intermediate-runtime (1.14–1.18) field snapshots.
- **Carried to C unit:** confirm/refute the unmerged qwen R unit's 10k-block bulk-edit write-path regression (3.64×/3.75×); settle the JS divergent-mark decode claim; extend the cross-runtime corpus with split-join + valued marks; measure cold start + wasm size (+24%, 4,202,950 B confirmed).

### Stage 2 carried follow-ups

- **Park residual (B4 surfaced):** the first park of a session still pays one cold O(roots) scan (~24 ms at 10k blocks); subsequent parks are ~4 µs. Schema-free removal: `theorem-doc-store` persists a parking-node hint and passes it to the session (the B4 memo already validates an id it did not create). Alternative: a document-level pointer container (schema addition — heavier, every projection + restricted-import allowlist must know it). Recommended: the hint, scheduled with Stage 3's doc-store work. Not a G2 blocker.
- `blocks_in_order` reads `theorem.trash` per visited node (inherent to the outline, off the interaction path); measure if outline reads become hot.
- **Reference-mark declaration (Stage 4 scout defect, affects B3):** B1 `placeReference` writes a map-valued `reference` mark the Rust read path drops (not a registry mark key; `mark_runs` skips undeclared keys; non-scalar→Flag). The canonical registry must declare the reference mark/field at the owner (`theorem-block-registry` + `theorem-doc-session`) for references to round-trip. B3's `@`-mention grammar (TR-B10) depends on it — pull the declaration forward into Stage 2 if the slice includes `@`, else Stage 4. See STAGE-4-GRAPH.md decision D. Not a B1 bug (the generic binding correctly delegates mark config to the adapter).
- **Pre-existing B1 index issues (surfaced by the hook worker, verified identical on HEAD — NOT hook regressions):** (1) redo of `addBlock` loses durable identity (`blockIds()` reports the TreeID); (2) deleting a subtree leaves descendant records in the index; (3) `block-removed` after `joinBlock` carries the TreeID. **FIXED by the B1-fix unit (UI commit, orchestrator re-ran 67/67):** identity cache holds only resolved answers + `rekey()` on late identity; `projectSubtreeRemoval` drops descendants ancestors-first; removal belongs to the projection alone (apply paths never remove records), so patches always carry durable ids. Limitation recorded: merged concurrent batches can emit spurious insert/remove pairs for a block that both parks and moves in one batch (net model always correct; per-batch net-visibility coalescing is future work); marking an already-populated subtree after the fact does not retroactively hide descendants (documented in the hook).

### Stage 2 resolved decisions (X2 scout, bound to Theorem@38e7f6244a / UI@648cdcb9)

- **D-DE2-04 (X2 mechanism = native route (a)):** serve the effective block registration over a native typed route; projection type at the registry owner; types generated, data never baked. Rejected (b) baked artifact — the pinned `theoremweb-registry-v1.json` is demonstrably stale (13 blocks/9 toolbox vs roster 14/10) and its guard test asserts inconsistent counts; baking also fails TR-B09 (a registration would need rebuild+redeploy). Rejected (c) `theorem.blocks.v1` donor — it is the document projection (`import_editorjs` would accept registry config as blocks) and the wrong owner. Native-first: the registry is reachable only over MCP today, which is not a legal UI data plane.
- **D-DE2-05 (name B5 — dynamic registration overlay):** TR-B09 (integration, live) requires registering a real extension with a custom schema and inserting via UI + agent/SDK. No dynamic registration path exists today (`BlockSpec` is source-only). The route must be shaped `effective` + `origin` (source roster + persisted overlay, mirroring `api/capability_registry_store.rs:392-402`); the overlay store itself is a separate decided unit **B5**, scheduled in Stage 2 after the projection lands. G2 cannot fully close without B5.
- **Unknown-kind fallback (X2/B2 requirement):** `theorem-doc-session/blocks.rs:145-156` preserves the `kind` attr but returns empty `data` for an unregistered kind, so the Editor.js projection drops the text. X2's "opaque, inspectable, read-only fallback with canonical payload intact" requires the projection to read text without a spec, not just skip. Carried to B2.
- **Join-key gap:** UI contribution ids (`theorem.text`) ≠ canonical kinds (`paragraph`); `renderer_binding` names a `RENDERERS` table absent from both repos. The projection carries canonical `kind`; the UI contribution gains a `kind` field (WIRING §13.1). `text-style.ts`/`canonical-outline.ts` are deleted (X2 sunset), not extended.
- **Stale-artifact reconciliation:** `theorem-surface-registry`'s pinned contract + guard test are inconsistent at this revision (possibly red in CI — unverified by execution). X2b reconciles or supersedes them; `theoremweb-*` identifiers are stored contracts (migration decision, not a rename).
- **D-DE2-06 (B1 transaction semantics, LANDED `cc5320da`):** loro-crdt 1.19.1 has no `doc.transact()` (auto-commit); the session wraps a gesture's ops and calls `doc.commit({origin, message})` once → one commit, one undo step. Single-op gestures (the convenience methods, the norm) refuse atomically (`applied=0`, nothing commits). A multi-op batch whose later op refuses commits the applied prefix and throws `SessionRefusal` with `.applied` set — explicit and recoverable, never silent (Loro cannot roll back uncommitted ops). Strict multi-op atomicity (fork-doc staging or pre-validation) is a B2/B3 refinement if a mounted gesture needs it; recorded, not hidden. B1 limitations carried: adapted block loses focus on an intersecting remote edit (`blocks.update` recreates the instance); `mapRegionOntoHead` is conservative (one region) for multi-region concurrent same-block edits; publishes TS sources (build step is B2/Stage 5); reference native tool ignores marks (hooks present). Mounted-browser rows B05/B06/B07/B10/B12 are B3's live evidence — component tests do not close them.

### X2 delivery sequencing (footprint coordination)

- **X2a (registry-owner projection, RUNNING parallel):** `theorem-block-registry/src/derive.rs` + `lib.rs` only — assemble a `BlockToolDescriptor`/`BlockRegistration` from the existing per-spec consumers, re-export beside `specs()`/`toolbox_entries()`. Disjoint from X1 (doc-store product/server/SDK) and B1 (UI). No ts-rs added to the dependency-light registry crate here.
- **X2b (route + SDK + UI join, AFTER X1 lands):** promote `canonical_registry()` to one public effective accessor (doc-store), add `GET /api/documents/v2/blocks`, generate the ts-rs/SDK wire type, alpha bump + re-vendor, UI contribution `kind` field. Shares the server router + surface-contracts + SDK with X1, so it serializes after X1 to avoid concurrent edits to the same files.
- **B2 (adapter)** consumes B1's public API + X2b's route. **B5 (overlay)** follows X2a/X2b. **B3 (mounted slice)** follows B2.

Open questions deferred to their stages (trace before choosing): full block roster (Stage 2); whether `lib/workbench/files/files.ts` (`client.ide.workspace.files*`) reaches the same store as `theorem-files/1` (Stage 5).

**Stage 4 seams:** `BlockData.id` is the canonical `TreeID` string. References and
their graph evidence publish through `DocStore::commit_with_head`, not an outbox;
edge identity reuses `linked_to_identity_bytes`. The owner resolved A–H in the
[Stage 4 plan](STAGE-4-GRAPH.md#resolved-decisions-owner-rulings--delivery-units).
Implementation can extend the compatible write/read contracts without running a
migration on existing stores. Cutover and live-oracle gates remain separate.

### Package layout (reconciled with existing conventions)

- `Theorem-UI/packages/loro-editorjs` — generic binding. Own package.json/tests/examples; may expose Loro + Editor.js types; MUST NOT import Theorem app internals, auth, or RustyRed (TR-B01). `packages/` currently holds `@theorem/design-feedback`; the repo root is not a bun workspace (no `workspaces` field) — the binding is consumed by path/file dependency like the vendored SDK, and its independent-consumer test proves publishability.
- `Theorem-UI/packages/document-engine` — `@theorem/document-engine`: canonical schema adapter, session lifecycle, operation vocabulary, registry-backed tool descriptors, local working state.
- Sync framework: app-owned under `Theorem-UI/src/lib/sync/` (name finalized in Stage 3 inventory), reusing StateReplica patterns, workbench checkpoint owners and SDK contracts after capability proof.
- Rust: extend existing crates (`theorem-doc-session`, `theorem-doc-store`, `rustyred-thg-server`); no new document database, no new registry crate.

## Verification rules (inherited)

- Rust ladder per `Theorem:CONVENTIONS.md`: changed-package `cargo check --locked` → focused nextest → lib suite → integration `it` → doctests separately; pooled target slots only (`scripts/cargo-slot.sh`); `scripts/check-test-attributes.py` after merges touching Rust.
- UI: `bun test <file>` focused; `tsc --noEmit`; `eslint`; e2e via `scripts/e2e/` harness on the local stack.
- Live-check contract: every live-oracle row names an env-gated command (`THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine.mjs --check TR-…` or `THEOREM_RUN_DE2_LIVE=1 cargo nextest … -E 'test(de2_…)'`). The runner and `de2_*` test families are built by the stage that owns the row. Declared ≠ executed; rows stay `open`/`not_run` until run at a recorded revision.
- Evidence classes follow `check-spec-oracles.py` RANKS; `local_process` = real local processes (incl. mounted app on the local e2e stack), `integration` = real HTTP/SDK/multi-process, `substrate`/`db_backed` = real graph/storage, `production` = deployed. Component tests are evidence toward a row, never completion of a mounted/deployed row.
- Performance targets TR-P04/P05 are **proposed**, not user-approved hardware-independent limits. Stage 0/1 must record the agreed workload/hardware/browser before acceptance claims; the 0-full-serialization and 0-blocking-network invariants (P01/P03) hold regardless.
- TDD per ub-mode: failing test first where honest tests are practical; smallest edit; one decision in one place; no hand-rolled replacements for established libraries (D01/D03); no whole-document hot paths (TR-B02/P01).

## Documents in this directory

| File | Job |
|---|---|
| `PLAN.md` | This plan of record |
| `BASELINE.md` | TR-001 paired-revision/dependency/compatibility ledger |
| `WIRING-REGISTER.md` | TR-002 path register (UI + Rust owners, gaps) |
| `EVIDENCE.md` | Gate evidence register (requirement ID, revision, command, result) |
| `ORCHESTRATION-LOG.md` | Action log (ub-mode): every orchestration action and reason |
| `fixtures/` | TR-003 corpus (captured legacy snapshots/notes/files with digests) |

Theorem-side pointer: `Theorem:docs/plans/document-engine-v2/README.md`. Rust implementation records stay in each crate's `CRATE.md`/`MODULE.md` and are updated in the same change as behavior.
