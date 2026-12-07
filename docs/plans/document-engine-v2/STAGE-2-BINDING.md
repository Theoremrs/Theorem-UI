# Stage 2 — Loro–Editor.js binding architecture contract

Binds SPEC-THEOREM-DOCUMENT-ENGINE-2.0 §6 (read it in full; this doc freezes the
seams, it does not replace the spec). Gate G2 = TR-B01–B12 + TR-P01–P03
(binding-relevant). D01–D04 are non-negotiable: Editor.js is the surface, Loro is
the live engine, the binding is reusable/generic, Theorem's registries stay
authoritative. **No whole-document `save()`/`render()`/JSON/Markdown on any
ordinary edit or remote-patch path (TR-B02/P01).**

## Units and dependency order

| Unit | Package/scope | Depends on |
|---|---|---|
| B1 | `Theorem-UI/packages/loro-editorjs` — generic binding core | Stage 1 (loro 1.19.1) |
| B4 | `Theorem` doc-session `trash_root` park-scan fix + guard test (carried Stage 1 perf) | — (parallel, disjoint) |
| B2 | `Theorem-UI/packages/document-engine` (`@theorem/document-engine`) — Theorem adapter + registry projection | B1 public API |
| B3 | Mounted Notes vertical slice through Documents v2 transact + interaction grammar | B2 |

B1 and B4 run first (parallel). B2 after B1 merges. B3 after B2. Each unit: TDD,
smallest coherent edit, no commit (orchestrator reviews + commits), report
executed evidence. Workers do NOT edit shared program docs.

## B1 — generic binding `packages/loro-editorjs`

Publishable independently. Dependencies: `loro-crdt` 1.19.1, `@editorjs/editorjs`
2.31.7 (verified latest stable). **MUST NOT import Theorem app internals, auth,
RustyRed, or the canonical schema** (TR-B01). Own package.json/tests/examples;
the repo root is not a bun workspace, so it is consumed by path/file dependency
like the vendored SDK. An independent-consumer example with a PLAIN Loro schema
adapter proves publishability + the dependency boundary.

Public API (names proposed; freeze the shapes, refine naming in review):

1. **`SchemaAdapter` interface** — the binding addresses a Loro schema THROUGH an
   adapter; it is not a second CRDT schema (spec §4). The adapter exposes: the
   block tree container; per-block text/attrs container addressing; block kind +
   durable identity; the mark/style config; tree topology (roots/children/parent);
   and the coordinate spaces for offsets. A plain adapter (generic LoroTree +
   LoroText) ships for the independent test; Theorem's canonical adapter is B2.
2. **`LoroEditorSession`** — wraps a `LoroDoc` + adapter. Owns the transactional
   operation vocabulary (spec §6.1): insert/delete text, split/join blocks,
   mark/unmark, add/move/trash blocks, change kind, update attrs, place/remove
   reference, update structured fields. Each operation carries identity, origin,
   transaction group and causal context; offsets use EXPLICIT coordinate spaces
   (UTF-8 bytes / Unicode scalars / UTF-16) converted at the boundary, never
   guessed. Subscribes to model changes and emits **affected-block projection
   patches** (not whole-document). Local edits commit through Loro; the session
   exposes incremental update bytes for the durability/sync owner (B2/Stage 3).
3. **`EditorBridge`** — binds an Editor.js instance to the session. Maps Editor.js
   presentation block IDs ↔ canonical durable IDs via a **stable reversible
   mapping** (never array index, block text, or fresh-random-on-mount; spec §6.3).
   Routes Editor.js block mutation events / `beforeinput`/`input` / composition /
   selection / paste / drag-drop into session operations. Applies inbound
   projection patches to affected views ONLY; inbound patches MUST NOT re-enter
   the outbound gesture path (no echo). Preserves focus/selection/scroll on
   non-intersecting remote edits; reconciles intersecting edits/composition
   against the causal baseline (never discard IME composition).
4. **Tool bases** — `NativeTool` (emits semantic operations, subscribes to model,
   updates own presentation; required for text/heading/list/reference/high-frequency
   edits) and `AdaptedTool` (captures ONLY affected tool data against a known
   block/frontier baseline via `BlockAPI.save()`, schema-aware diff → minimal ops;
   origin/generation checks, local ownership, async ordering; overlapping
   same-block edits use causal base or verified merge; unknown/lossy conversions
   refused or explicitly represented, never last-writer-wins full-block replace).
   `editor.save()`/document-wide `render()` are NOT mutation primitives.
5. **Undo** — local Loro `UndoManager` semantics; undo a user transaction without
   undoing remote work; exclude remote origins; retain peer during undo lifetime;
   selection transform with stable cursor anchors + documented nearest-valid
   fallback. Disable competing DOM/plugin undo. State persisted-vs-session undo
   boundary honestly (no promise of in-memory undo surviving restart).
6. **Nesting** — canonical tree is authoritative; Editor.js's flat block list is a
   presentation. A nested tool may mount child views (incl. a child Editor.js
   instance) ONLY against the same session + subtree; no independent child
   snapshots or competing undo stacks. Preserve tree invariants on move/cycle/
   delete/undo/concurrent reparent.

Tests (TR-B01–B08, B11 at component level): independent consumer builds/runs;
zero whole-document saves after hydration during typing/format/move/paste/remote/
undo (instrument it); identity survives move/conversion/reopen; nested same-session;
marks/Unicode/IME coordinate conversion; remote projection touches only affected
views + no echo; undo excludes remote; lifecycle/dispose no leaked subscriptions.
Mounted-browser obligations (B05/B06/B07/B10 full) are B3's live evidence.

## B2 — Theorem adapter `packages/document-engine`

Consumes B1 public API only. Owns:

- **`TheoremSchemaAdapter`** — maps the canonical schema (frozen seams in PLAN.md):
  `LoroTree` root `blocks` (fractional index jitter 0), `text:{TreeID}`,
  `attrs:{TreeID}` (`kind`/`checked`/`theorem.trash`), registry-derived Peritext
  marks. Reuse the `blocks_in_order` walk semantics (canonical-outline.ts is the
  Stage 1 test mirror — replace, don't grow a second authority). **Trace the
  `BlockData.id` (String) ↔ `TreeID` mapping and the Markdown `^id`/`span:` anchor
  mapping before choosing encodings** (spec §6.3; WIRING §5 UNKNOWN).
- **Registry projection (X2)** — the Rust `theorem-block-registry` `BlockSpec`
  roster is authoritative (kinds, schemas, conversions, toolbox, tunes, sanitize,
  operations). Derive Editor.js tool config/toolbox/slash/Insert/tunes/agent
  descriptors from ONE effective registration; a new valid registration appears
  without a central per-kind UI switch (TR-B09). **Open seam B2 must trace and
  propose:** how the UI obtains the Rust registry — existing SDK route? generated
  contract artifact? the `export_editorjs` (`theorem.blocks.v1`) donor? If no
  native route exists, add one at the owner (AGENTS.md native-first), do not
  hand-copy the roster into TS. The Stage 1 `text-style.ts` mark mirror is
  temporary and MUST be replaced by this projection. Unknown/disabled kinds keep
  an opaque, inspectable, read-only fallback with canonical payload intact.
- **Session lifecycle** — open over Documents v2 (`snapshot` bootstrap → LoroDoc),
  commit through `transact` (`updatesBase64` + `expectedRevision{contentDigest,
  position}` + idempotency key), remote via `changes` feed. Stage 2 slice may use
  the existing validated ONLINE commit seam (spec §6.6); durable offline sync is
  Stage 3. Version precision: never coerce large counters to unsafe JS numbers.
- Operation vocabulary wired to canonical operations; no Markdown write-through.

## B3 — mounted Notes vertical slice (TR-B12, B05–B07/B10 live)

Mount Editor.js as the Notes editor over B2 for a real document, through transact,
with independent canonical readback (no Markdown intermediary). Registry-driven
toolbox/slash/Insert. Interaction grammar (spec §6.6, TR-B10): third backtick →
code block immediately (cursor inside), third hyphen → divider + usable following
paragraph immediately, `#`+space → heading, list/checklist markers, formatting
pairs, `/` insert/convert, `@` scoped object lookup — all through the normal
transaction/undo path, ONE undo group, literal-entry escape, no trigger inside
code/escaped/IME. Preserve the Notes-port design/layout (not a visual reset);
cached opening, per-pane focus/selection/scroll survive navigation. This is a
SLICE — full surface migration + Milkdown retirement is Stage 5.

## B4 — park-scan fix (carried Stage 1 perf, Rust)

`DocSession::trash_root()` (`theorem-doc-session/src/lib.rs:220-235`) walks every
root reading `theorem.trash` on each park — O(roots), parks 2.64× at 10k blocks
(single park 3.5→9.4 ms). Locate/cache the parking node without scanning every
root; keep identity + tree invariants. Add a `trash_block` guard test so the
O(roots) scan cannot silently return; re-run `loro_bulk_perf` to prove the park
family flattens. Update doc-session CRATE.md.

## Review gates (orchestrator)

Every unit reviewed against: spec §6 + TR-B/P rows; REV-001–006 (correctness,
concurrency, stale state, cleanup, recovery); **composability** (no hand-rolled
editor/CRDT, no hardcoded per-kind switches, registry-driven, generic binding free
of Theorem imports); **no whole-document hot path** (instrumented); stable identity;
coordinate-space correctness. Re-execute checks before commit. Mounted/deployed
rows are not closed by component tests alone.
