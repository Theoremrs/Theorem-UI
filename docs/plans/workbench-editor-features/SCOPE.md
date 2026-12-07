# Workbench editor features: scope under the owner-authoritative architecture

Status: proposed scope, 2026-11-30. Parent record:
[theorem-workbench-0.2](../theorem-workbench-0.2/PLAN-AND-PROGRESS.md), the
[ratatui-code-editor qualification](../evidence/ide-ratatui-code-editor.md)
(IDE-033), and SPEC-THEOREM-IDE-0.1 §4/§11. This document scopes the eight features
worth borrowing from `ratatui-code-editor` 0.0.6 **without borrowing its ownership
model**. The library owns its rope and history; Theorem's editor is a synchronized
view over a document the owner holds. Every feature below is a presentation or
view feature unless it explicitly routes through an existing owner.

## The architecture these features live in

- **One text authority.** `src/lib/workbench/documents` (OT, `ot-text-unicode`) owns
  text. `workbench-text`'s rope is a local projection; changes leave as owner-format
  operations at an expected revision; the owner decides acceptance. No feature may
  introduce a second buffer, a private undo, or a private apply.
- **Revision-keyed presentation.** Every cache, fold, mark, diff base and outline is
  bound to the owner revision it was computed against. A stale artifact refuses or
  recomputes; it never silently paints or selects old state (the IDE-018 rule).
- **View-local by default.** Folds, marks, selection and cache are per-view
  presentation state. Persisting them is an explicit, versioned presentation
  resource (spec §5), never evidence the domain changed.
- **Browser parity or honest availability.** A native-only provider is feature-gated
  and reported through capability discovery (spec: an unsupported native library is
  reported honestly). No unconditional native dependency in shared logic — the
  arboard lesson. Tree-sitter, if adopted, pins ≥0.27 (the 0.26 wasm `#error` guard)
  and gates every grammar behind a feature.
- **Performance budget.** ≤50 ms p95 local feedback on the declared `ide_perf`
  fixtures is maintained, not re-spent. Expensive work (parse, diff, re-wrap) is
  bounded by the visible region or moved off the synchronous draw path. The
  coordinate fix (IDE-032) removed the document-scaling walk; `layout::line_rows`
  re-wrap is the recorded next ceiling and F6 addresses it.
- **Presence-compatible targets.** Every mark, fold, diff hunk and selection range is
  publishable as a semantic target with stable identity + revision. Geometry
  invalidates on resize/scroll/fold; an offscreen or folded target remains an
  inspectable reference. Agent marks carry agent identity and goal/task reference;
  human takeover fences conflicting input; selection/copy alone cancels nothing.

## F1 — Inline diff with deleted-line previews (very high)

**Borrow:** the library's diff concept — base-vs-current rendering, deleted ghost
lines, focused diff with configurable context, expandable unchanged sections
(`set_original_code`, `set_diff_focus_context`).

**Placement:** `workbench-editor` render + view state over `workbench-text`
coords/layout. The base text is read from the documents owner **at an explicit
revision** (or the SCM owner for working-tree-vs-HEAD); hunk structure reuses the
`workbench-changes` model where it already exists.

**Authority rules:** the base is an owner revision reference, not a private copy
that drifts. Diff is computed presentation. Accept/reject/stage routes through the
existing SCM/document owner operations and returns their receipts — never a private
apply. Ghost deleted lines are read-only render rows: not in the rope, not
selectable, not editable, not semantic targets for editing (inspectable references
only).

**Hard part:** layout must distinguish ghost rows from real rows so motion,
selection, grapheme/cell mapping and semantic targets stay correct across them.
Coords tests extend to ghost-row boundaries.

**First gap to verify:** an owner operation that reads text at a named revision.
If the documents owner does not expose one, that is the first backend slice, not a
client-side workaround.

**Acceptance sketch:** diff against owner base at revision R; an owner edit
transforms or recomputes, a stale base refuses with refresh; ghost rows refuse
selection/edit; hunk accept reaches the owner and carries its receipt; p95 within
budget on the 10,000-line fixture with diff enabled; browser parity (pure
computation, no native dependency).

**Size:** L.

## F2 — Visual marks and annotations (very high)

**Borrow:** visual marks (gutter/inline region markers); extend to annotations the
product already owns (diagnostics, review comments).

**Placement:** a marks module in `workbench-editor` (view state). Annotation
rendering consumes the language provider's diagnostics and the comments owner
through their existing ports — the editor renders, never authors. Presence
integration through `presence-target` semantic targets.

**Authority rules:** marks are view-local drafts unless explicitly saved as a
versioned presentation resource. A mark bound to revision R shows its stale state
when the revision moves; it maps only through a known owner mapping (the search
`mapLocation` rule), never by guessing from a line number. Annotations carry their
owner's revision and identity; the editor adds no provenance of its own.

**Acceptance sketch:** mark created on a range at R; an edit inside the range
transforms or marks stale per the documented rule; two views mark independently;
an agent mark renders with agent identity and goal reference; reduced motion
respected; browser parity.

**Size:** M.

## F3 — Tree-sitter incremental highlighting (high)

**Borrow:** the performance design — incremental parse on edit, highlight only the
visible region, cache per region. Not the dependency shape (16 unconditional
grammars).

**Placement:** a highlight-provider seam in `workbench-editor/tokens.rs` (today:
host token spans). An optional native provider crate, feature-gated; grammars
behind per-language features, enabled only for languages the workspace declares;
tree-sitter pinned ≥0.27.

**Authority rules:** highlighting is presentation. Host token spans remain the
diagnostic-consistent source when the language provider is available; the local
provider is a fallback/enhancement, never a second semantic authority. Parse state
is keyed on revision and fed owner-acknowledged deltas.

**Browser:** host spans remain the browser path until a wasm grammar strategy is
qualified (pre-built grammar `.wasm` loaded host-side is a separate research slice).
Until then the native provider reports its availability honestly.

**Acceptance sketch:** edit/scroll re-highlights only the visible region; cache
invalidates by revision+range; no grammar compiles with the feature off; the wasm
bundle is unchanged with the feature off; p95 budget held; absent provider falls
back to host spans without a error-shaped hole.

**Size:** L (dependency qualification dominates; incremental parse is tree-sitter's).

## F4 — Code and Markdown folding (high)

**Borrow:** fold ranges with gutter toggles (keyboard and mouse), fold queries for
code, heading structure for Markdown.

**Placement:** fold view state in `workbench-editor`; folded-row collapse in
`workbench-text` layout. Markdown ranges come from `workbench-markdown`'s
revision-coherent pulldown-cmark parse (already in the tree, already wasm). Code
ranges come from F3's fold queries or the language provider — Markdown folds ship
first, code folds follow their range source.

**Authority rules:** folds are per-view presentation. An owner edit inside a fold
unfolds or marks the fold stale per a documented rule — never silently drops the
edit from view. A folded range remains a semantic target (inspectable reference).
A saved fold layout is an explicit versioned presentation resource.

**Acceptance sketch:** fold/unfold preserves caret and selection sanity; coords
tests pass across folded boundaries; two views fold independently; Markdown folds
match headings at the current revision; browser parity for Markdown; code folds
native-first with honest availability.

**Size:** M–L.

## F5 — Word and line selection ergonomics (high)

**Borrow:** word/line snap on drag, consistent word-wise motion, double-click word /
triple-click line (the last two exist — verify and extend rather than rebuild).

**Placement:** `workbench-editor/widget.rs` + a word-boundary helper in
`workbench-text` coords (Unicode word segmentation; check the existing
`unicode-segmentation` dependency before adding anything).

**Authority rules:** selection is view state, published as a semantic target. It
reads text; it never writes. Selection refuses ghost rows (F1) and respects folded
boundaries (F4).

**Acceptance sketch:** word/line snap correct on CJK, ZWJ emoji, combining marks and
tabs (property tests in the coords style); drag snap matches double-click semantics;
shift-motion extends across line breaks as today; browser parity.

**Size:** S–M.

## F6 — Visible-region caching (high)

**Borrow:** per-visible-region caching, keyed so scrolling and editing stay smooth.

**Placement:** row-level wrap cache in `workbench-text/layout.rs` (`line_rows`
re-wrap is the recorded 7–74 ms ceiling) and a render/highlight cache in the
`workbench-editor` draw path, keyed by (revision, row range, width, theme, fold
state). `visible.rs` already bounds the work; this caches its results.

**Authority rules:** a cache entry is valid only for its owner revision; stale
entries can never paint. Invalidation on edit/resize/theme/fold is explicit. Memory
is bounded by viewport + margin, never by document size.

**Acceptance sketch:** re-wrap cost proportional to changed rows, not document
length; `ide_perf` jump/page/scroll p95 improves or holds; hit/miss observable in
tests; bounded memory on the 10,000-line fixture; browser parity.

**Size:** M.

## F7 — Customizable keybindings (high)

**Borrow:** user-configurable bindings instead of a fixed map.

**Placement:** the `keybinds` crate (already in the tree) resolved through the
existing appearance/settings owner — user-editable appearance is canonical; no new
config store. `workbench-editor` input routing consumes the resolved bindings.

**Authority rules:** bindings are user settings through the existing owner. No
binding bypasses composition hold, grapheme-safe input, read-only guards or agent
input fencing. Defaults are unchanged for existing users; conflicts resolve
deterministically and are reported.

**Acceptance sketch:** a rebind persists through the settings owner and survives
reload; per-view overrides work; fenced input is still refused under any binding;
reduced motion and composition behavior unchanged; browser parity.

**Size:** M. Schedule after F5 so input routing settles once.

## F8 — Markdown outline navigation (high)

**Borrow:** structured navigation over the document (the library's marks/folds
imply it; the product's Structure view requires it).

**Placement:** outline model from `workbench-markdown`'s existing parse; navigation
through the existing reveal/place path; exposed through the language-neutral
Structure provider and Search Everywhere (spec §5/§6), not a private panel index.

**Authority rules:** the outline is derived from the owner revision; a jump selects
the exact source range at the current revision, with the same stale/map rule as
search results. No second parse authority.

**Acceptance sketch:** outline matches headings at revision; an edit updates it; a
jump lands on the exact range; the outline appears in Structure and Search
Everywhere; browser parity.

**Size:** S–M.

## Delivery order

1. **F1 inline diff** — very high, independent of tree-sitter; verify the
   base-revision read first.
2. **F2 marks/annotations** — very high, independent; presence integration.
3. **F6 visible-region caching** — protects the perf budget before F1/F3/F4 add
   draw-path work.
4. **F5 selection ergonomics** — small, independent.
5. **F8 Markdown outline** — small, uses the existing parse.
6. **F4 folding, Markdown first** — code folds follow their range source.
7. **F3 tree-sitter provider** — native-first, dependency qualification gate.
8. **F7 keybindings** — after F5, so input routing settles once.

## What is explicitly not borrowed

The library's ownership model (private rope, private history, whole-document
`set_content`), its unconditional grammars, its `arboard` clipboard, and its
fork-forever maintenance shape. The upstream alternative remains open: an
external-buffer/revision-aware seam plus feature gates in `ratatui-code-editor`
(upstream issue #14 is the hook) would change F3's economics and is worth a PR if
the native provider slice proves the seam design.

## Evidence plan

Each feature appends acceptance cases under a workbench/0.3 ledger revision (the
0.2 IDs stay stable), with the same evidence fields and the same stance: local and
component evidence is `partial`, live product scenarios are their own tier, and
nothing is `passed` by a document check. The `ide_perf` harness gains a fixture per
feature that touches the draw path; owner-contract tests stay unchanged; every
native dependency is qualified under the pinned browser target before it ships.
