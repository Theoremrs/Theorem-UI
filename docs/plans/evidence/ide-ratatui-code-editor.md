# ratatui-code-editor qualification (IDE-033; spec section 11 gates)

Qualifies `ratatui-code-editor` 0.0.6 as the workbench IDE's editing widget, against the five gates
SPEC-THEOREM-IDE-0.1.md section 11 names: owner-sync adapter, Ratatui compatibility, Tree-sitter
target build, host clipboard replacement, licenses.

**Verdict: not adopted, on native or in the browser.** It passes two gates (Ratatui, license) and
fails three (owner sync, Tree-sitter wasm build, clipboard). Owner sync is the deciding gate and it
is architectural: the library has no seam for an external document owner, so its private rope and
private undo become a second authority. That second authority reverts an agent's accepted edit —
reproduced at runtime against the published crate in section 6.2.

The other finding reframes the task. This work was commissioned because the editor measured too slow
(IDE-032). **The cost was not in the editing widget's painter.** It lives in Theorem's own
`workbench-text` coordinate layer, which any widget — including this replacement — would still pay.
Swapping the widget would have fixed nothing. Section 7 records the diagnosis, the fix, and the
before/after numbers.

All measurements: Apple M1 Max, 10 cores, 32 GiB, macOS 27.0.1, rustc/cargo 1.96.1 (the toolchain
`terminal/rust-toolchain.toml` pins), native release. The recorded baseline in
`docs/plans/evidence/ide-performance.json` is a 4-core Xeon 2.1 GHz Linux container on the same
toolchain and the same fixture; the two machines' before-numbers agree in ordering and magnitude
(7.1), and the before/after comparison here is same-machine, same-instrument.

Probe crates: `/tmp/rce-qual` and `/tmp/rce-adapter`, both on
`ratatui-code-editor = { version = "0.0.6", default-features = false }`. No gate rests on reading the
library's source alone; each has a command and an observed result. Nothing in the Theorem-UI worktree
was changed to produce the library findings; the only worktree change is the coordinate fix in
section 7.

## 1. Version pinned, and what changed since the first evaluation

The prior record (`ide-third-party-modules.md`) evaluated 0.0.6 and deliberately left the browser
question open: "a missing wasm C sysroot here and is not proof the crate cannot build elsewhere."
That question is closed here, having actually obtained a sysroot (3.2).

| | |
| --- | --- |
| Latest published | 0.0.6, published 2026-07-07T12:49:43Z, not yanked |
| Newer releases | none. crates.io `max_version` is 0.0.6; the `master` branch Cargo.toml still reads 0.0.6; the only tags are `v0.0.4` and `v0.0.5` |
| Features | `default = ["crossterm"]`, `crossterm = ["dep:crossterm"]`, `bench-internals = []` — one optional dependency in the whole manifest |
| License | MIT |

`default-features = false` removes crossterm and its 21 dependents, and nothing else:

```
cargo tree --prefix none | sort -u | wc -l   # 109 unique crates with default-features = false
                                             # 130 with defaults on
```

`arboard` and all sixteen grammars survive the reduced feature set:

```
$ cargo tree -i arboard
arboard v3.7.0
└── ratatui-code-editor v0.0.6
    └── rce-qual v0.0.0
```

No published version feature-gates the clipboard and none feature-gates tree-sitter, so the
mission's first fallback — "a newer version with feature gates" — does not exist. Upstream issue #14
("Feature-gate Tree-sitter language support", opened 2026-08-18) asks for exactly that and has no
pull request.

## 2. Gate: Ratatui compatibility — PASS

The library depends on `ratatui-core ~0.1.0` only; it has no runtime dependency on `ratatui` (its
`ratatui ~0.30` entry is a dev-dependency for its own tests and benches). The workbench pins
`ratatui = 0.30.1`, which requires `ratatui-core ^0.1.1`. The two unify:

```
$ cargo tree -i ratatui-core
ratatui-core v0.1.2
  ├── ratatui v0.30.2
  │   └── rce-qual v0.0.0
  ├── ratatui-widgets v0.3.2
  │   └── ratatui v0.30.2
  └── ratatui-code-editor v0.0.6
      └── rce-qual v0.0.0
```

One `ratatui-core v0.1.2`, no duplicate, so `impl Widget for &Editor` uses the same trait the
workbench draws with. The resolved `ratatui` was 0.30.2 — a caret requirement accepted the patch
release; the workbench's own lockfile keeps its pin.

## 3. Gate: Tree-sitter target build — FAIL on wasm32-unknown-unknown

Native first. The crate builds and runs for `aarch64-apple-darwin` with `default-features = false`:
`Finished dev profile in 5.02s`, exit 0, 109 unique crates, all sixteen grammars' C compiled by `cc`
without incident. A clean `cargo build --release` took 26.5 s wall into a 391 MB target directory
(255 MB of it `release/deps`) — the per-checkout compile cost the workbench would inherit for grammar
support it does not use, since syntax colour comes from the host's token spans
(`workbench-editor/src/tokens.rs`), not from a parser inside the widget.

The grammars are sixteen hard, non-optional dependencies — typescript, rust, javascript, python, go,
java, c, c-sharp, cpp, html, css, yaml, json, toml-ng, bash, md — with no feature gate and no hook to
inject an external `Language`. `Editor::new("text", …)` selects no parser, yet every grammar still
compiles. No plain-text mode avoids them, and `rust-embed` bakes all `langs/*/*` query files into the
binary regardless.

Three honest browser attempts:

**3.1 Plain check, Apple clang 21.** `cargo check --target wasm32-unknown-unknown` → exit 101. The
earlier record's diagnosis was correct as far as it went:

```
warning: tree-sitter-rust@0.24.2: src/tree_sitter/parser.h:10:10: fatal error: 'stdlib.h' file not found
error: failed to run custom build command for `tree-sitter-rust v0.24.2`
```

Apple clang knows the target (`clang --print-targets` lists `wasm32 - WebAssembly 32-bit`) but ships
no libc headers for it.

**3.2 A wasm C sysroot, obtained.** Nothing was installed; Homebrew already had `llvm@22` and
`wasi-libc` on this machine. Pointing `cc-rs` at them, plus the per-triple header directory (the
sysroot has no generic `include/`, only `include/wasm32-wasip1/`, `wasm32-wasip2/`, `wasi/` …),
clears the `stdlib.h` error entirely:

```
S=/opt/homebrew/opt/wasi-libc/share/wasi-sysroot
CC_wasm32_unknown_unknown=/opt/homebrew/opt/llvm@22/bin/clang \
CFLAGS_wasm32_unknown_unknown="--sysroot=$S -isystem $S/include/wasm32-wasip1" \
cargo check --target wasm32-unknown-unknown
```

So "missing sysroot" is now disproven as the blocker: with a real sysroot the grammars get past their
C headers and hit a harder wall.

**3.3 The upstream version guard.** With headers resolved, the build fails on a deliberate `#error` in
`tree-sitter-language` 0.1.9, reached from `tree-sitter-c` 0.24.2, `tree-sitter-c-sharp` 0.23.5,
`tree-sitter-css` 0.25.0 and `tree-sitter` 0.26.13 itself:

```
error: failed to run custom build command for `tree-sitter-c-sharp v0.23.5`
  cargo:warning=~/.cargo/registry/src/.../tree-sitter-language-0.1.9/wasm/unsupported/tree-sitter-0.26/stdio.c:1:2:
    error: "tree-sitter 0.26 is incompatible with this version of tree-sitter-language on
           wasm32-unknown-unknown; upgrade tree-sitter to 0.27 or newer"
```

That guard file is exactly one line: `#error "tree-sitter 0.26 is incompatible …"`.
`ratatui-code-editor` 0.0.6 pins `tree-sitter ~0.26`, which will not accept the 0.27.2 that
`cargo info tree-sitter` reports as latest, and a consumer cannot widen another crate's requirement.
This is not fixable by toolchain, environment or lockfile. (`tree-sitter` 0.26's own `wasm` feature
pulls `wasmtime-c-api` to load grammars *on the host*; it is not a wasm32 target build.)

**Conclusion.** The sixteen unconditional grammars cannot reach `wasm32-unknown-unknown` as
published. Native is fine; browser is not, and the cause is an upstream version pin rather than
anything about this container.

## 4. Gate: host clipboard replacement — FAIL, independently

`arboard` is unconditional (section 1) and is reached only from `Editor::set_clipboard` and
`Editor::get_clipboard` in `src/editor.rs`, which call `arboard::Clipboard::new()`; the struct also
keeps a fallback `clipboard: Option<String>`.

The earlier record assumed arboard might be harmless on wasm because its dependencies are all
target-gated. That inference is wrong, and the build shows it. `arboard` 3.7.0 does not compile for
wasm32-unknown-unknown on its own merits, with no tree-sitter involved:

```
error[E0433]: cannot find `Clipboard` in `platform`
  --> arboard-3.7.0/src/lib.rs:82:38
   | Ok(Clipboard { platform: platform::Clipboard::new()? })
error: could not compile `arboard` (lib) due to 8 previous errors
```

The eight errors cover `Clipboard`, `Clear`, `Get` and `Set`. The cause is in arboard's own
`src/platform/mod.rs`, which has exactly three backend branches:

```
#[cfg(all(unix, not(any(target_os = "macos", target_os = "android", target_os = "emscripten"))))]  # x11rb
#[cfg(windows)]
#[cfg(target_os = "macos")]
```

`wasm32-unknown-unknown` is a bare target: not `unix`, not `windows`, not macOS. No branch matches, so
`platform` is empty and the type does not exist. This is a **second independent browser blocker**, not
a symptom of the tree-sitter one — clearing the grammars would not clear the clipboard.

The spec requires that no native clipboard dependency run in shared logic (IDE-002), so the seam has
to be replaced rather than compiled. The workbench already routes clipboard through the host
(`widget.rs` reports `Reaction.clipboard` and never keeps a buffer; the panel asks the host), so the
patch is to swap `set_clipboard`/`get_clipboard` onto that host seam. That is a vendor patch,
covered in section 8.

## 5. Gate: licenses — PASS

MIT, declared in the published manifest and read from the unpacked crate. No NOTICE beyond the
license, no copyleft, and no open obligations question of the kind that blocked `ratatui-markdown`
(`LicenseRef-sysl-1.0`). Vendoring a patched copy would require keeping the MIT notice, which follows
the pattern already in this tree (`workbench-changes/LICENSE-ELY`, `workbench-layout/LICENSE-HERDR`).

## 6. Gate: owner sync — FAIL, and it is architectural

Spec section 4.1: "A new widget's internal buffer and undo stack must not silently replace this
protocol." Section 4.2: "Undo reverses the user's recorded edit contribution according to the owner's
history semantics; it must not silently revert an agent's intervening accepted work."

The library offers no seam for an external owner. `Code` holds `pub(crate) content: ropey::Rope`;
`Code::new` always builds its own rope; there is no buffer trait, no callback that supplies text, and
no way to adopt a rope Theorem owns. `Editor::code_mut()` exposes `Code`, whose
`tx`/`commit`/`insert`/`remove`/`undo`/`redo` are `pub`, so its internals are reachable — but reaching
them still leaves two ropes kept equal only by copying text between them. The only text-setting API
is `Editor::set_content(&str)`, which does `tx(); remove(0, len); insert(0, content); commit()` and
therefore records an undoable whole-document replacement on every owner revision.

Every result below comes from `cargo run --release` in `/tmp/rce-adapter` against the published crate,
on the 10 000-line / 2 154 668-byte workbench fixture.

### 6.1 Sync-in is O(document) per revision, and is attributed to the person

Ten owner revisions (an agent inserting one line each), each imported through the only available API:

```
owner rev 0: set_content   5.6ms -> 2 change events covering 1524682 scalars
owner rev 1: set_content   6.4ms -> 2 change events covering 1524696 scalars
…
owner rev 9: set_content   7.0ms -> 2 change events covering 1524808 scalars
10 owner revisions: 49.1ms in set_content (4.9ms/revision)
```

Two failures in one measurement. The cost is whole-document *per revision*, not whole-document once:
a 14-scalar agent edit costs 1.52 M scalars to import. And `set_change_callback` reports that import
as a delete of the entire document followed by an insert of the entire document — which an adapter
would have to translate into owner edits, so the owner receives the *person* rewriting a document the
*owner* just changed. Theorem's own sync sends the difference at the new revision and transforms
pending edits past it (`workbench-editor/src/sync.rs`), and the owner decides acceptance. Mirroring
cannot express that.

### 6.2 The private undo reverts an agent's accepted edit (IDE-008)

After those ten syncs, one Ctrl+Z:

```
undo: 3.2ms; agent notes 10 -> 9; 0 event(s) reported to the change callback
  widget text now DIVERGED from the owner's authority (2154794 vs 2154808 bytes; 14 differ)
  => the private undo REVERTED the agent's accepted work: YES (IDE-008 violation)
  => the owner was told about it: NO - undo/redo never notify the callback
```

The library's undo stack holds the owner's own revisions as though they were the person's edits, so
undoing the person's work steps back through the agent's accepted work and destroys one of its lines.
Worse, the owner is never told: `Code::notify_changes` is called only from `commit()`
(`src/code.rs:461`), while `actions::Undo::apply` calls `code.undo()` and `reset_highlight_cache()`
with no commit and no notify. The widget's text diverges from the authority and the authority cannot
see it, veto it, or transform past it. The requirement is that undo route through the owner's history
semantics; the library's history is private, hard-coded (`History::new(1000)` in `Code::new`) with no
setter, no clear and no disable.

### 6.3 No read-only seam

The owner can mark a document read-only (`OwnerSync::make_read_only` → `EditSession::set_read_only`,
enforced by `EditSession::guard_edit` returning `EditError::ReadOnly`). The library has no read-only
mode; `read_only`, `readonly` and `read-only` do not appear in its source. Inserting into a document
the owner had declared read-only succeeded:

```
[4] a read-only document accepted an insert: "!hello"
```

Enforcing it would mean never routing keys into `input`/`apply`, which reduces the widget to a passive
renderer and forfeits the editing behaviour the adoption was for.

### 6.4 Why no adapter can be written over the published API

To preserve authority an adapter must: keep the Theorem session as the only text; push owner
revisions in without touching the library's undo stack; suppress the library's undo/redo and route
them to `EditSession::undo`/`redo`; translate the change callback into `TextChange`/`ScalarChange`
under the expected-revision and stable-operation-identity discipline; and hold caret and selection
through owner changes. None of these is reachable publicly: there is no way to set text without
recording undo, no way to clear its history, undo is silent to the only notification hook, and there
is no buffer seam. The two guards Theorem relies on — result generation and session epoch — have
nothing to hook either, because the callback carries no revision and no operation identity, only
`(start_row, start_col, end_row, end_col, text)`.

The remaining route is a vendored patch adding a buffer trait and deleting the private history. That
is a fork of the widget's core, kept forever, and section 8 weighs it against the evidence.

## 7. Performance: the cost center was Theorem's, not the widget's

The adoption premise was IDE-032: on the 10 000-line fixture, native release p95 of 161 ms typing /
191 ms cursor-down / 275 ms page-down / 164 ms undo / 3 380 ms jump-to-ends, against a ≤ 50 ms target.
That number was traced before any adapter or fork was written.

It is a document-scaling problem in `workbench-text`, not a painting problem.
`Coords::grapheme_index` walks grapheme clusters **from offset 0** to the requested scalar.
`SourceView::position_at` computed the caret's column as a difference of two absolute indices —
`grapheme_index(caret) − grapheme_index(line_start)` — reading every cluster before the line and
discarding them. The editor panel calls `position()` twice per frame (the status bar in
`chrome.rs::status_right`, the semantic tree in `chrome.rs::nodes`), so one keystroke paid four
document-length walks — and eight when text was selected, because each of those two sites also
counted the selection as a difference of two absolute indices.

Measured on the declared fixture, one column computed both ways (the bounded form timed as a batch
of 1 000 calls and divided, since a single call is below the clock's resolution):

| caret depth | column by absolute index | column by bounded count |
| --- | --- | --- |
| line 1 000 | 85.6 ms | 10.2 µs |
| line 2 500 | 219.4 ms | 9.8 µs |
| line 5 000 | 445.0 ms | 10.6 µs |
| line 7 500 | 687.8 ms | 10.3 µs |
| line 9 999 | 952.5 ms | 0.28 µs |

Successive runs of the probe vary by a few percent at the shallow end and more at the deep end;
the bounded form reads about 10 µs for a full line (0.28 µs for the short final line). The scaling
is the finding, not the exact milliseconds. The probe originally measured an empty range — the
caret sat at the line start, so `clusters_between` hit its early return and reported ~0.01 µs; an
OCR review caught it, and the probe now counts a real line-start-to-line-end span at every depth.

That table is the diagnosis. Cost grows with distance from the top of the file — about 10.7× the
time for 10× the depth, essentially linear in the scalars crossed — which is exactly the baseline's
shape. On this machine the same fixture opened in 3.7 ms with the caret at scalar 0 and jumped to the
document ends in 3 912 ms with the caret at scalar 1 524 668; the recorded container baseline shows
the same signature at 3 380 ms for the jump. The harness could not even reach the middle of the
fixture to begin sampling — it walked 2 744 of 5 000 lines in 60 s, and every phase stopped at its
30 s cap. No editing widget owns this code: `position()`, the status text and the semantic tree are
Theorem's, and any widget would be fed through them.

The fix is one coherent rule rather than a per-caller patch: `Coords::clusters_between(start, end)`
counts only the range asked about, and `position_at`, `status_right` and `nodes` use it instead of a
difference of absolute indices. `grapheme_index` stays for genuinely absolute positions (the
composer's screen-reader description, "caret at character N"), now carrying its cost in its
documentation and a pointer to the bounded form. Tests in `coords.rs` pin both forms to agree on
every boundary pair across the Unicode shapes the fixture uses, so the rule cannot drift.

### 7.1 Before and after

Same instrument (`terminal/tests/ide_perf.rs`, native release, 10 000-line / 2 154 668-byte fixture of
long ASCII, CJK, combining marks, ZWJ emoji, flags and tabs), same machine, before and after. The raw
measurements of both runs are in `ide-editor-perf-coordinate-fix.json` beside this file; `before.json`
was captured on this working tree with the change absent, `after.json` with it in place, and nothing
else differed.

| path | recorded baseline (4-core Xeon container) | before, this machine | after, this machine | ≤ 50 ms p95 |
| --- | --- | --- | --- | --- |
| type-character → frame | 161.1 ms | 237.8 ms | **2.09 ms** | pass |
| cursor-down → frame | 191.0 ms | 234.9 ms | **1.63 ms** | pass |
| page-down → frame | 275.2 ms | 392.8 ms | **4.12 ms** | pass |
| undo → frame | 163.8 ms | 263.5 ms | **1.39 ms** | pass |
| jump-to-document-end-and-start → frame | 3 380.0 ms | 3 912.1 ms | **1.79 ms** | pass |
| semantic tree after edit | 220.8 ms | 353.5 ms | **1.11 ms** | (no budget) |
| type-character, update only | 60.7 ms | 70.5 ms | **0.58 ms** | (no budget) |

Every phase now completes its planned samples instead of stopping at the cap: typing 200/200,
cursor-down 200/200, page-down 101/101, undo 101/101, jump 51/51, and the setup walk reaches all
5 000 lines in 1.17 s instead of 2 744 lines in 60 s. `stoppedAtTimeCap` is false everywhere. The
whole editor fixture fell from 216 s to 3 s.

This machine's `before` column sits 1.2–1.7× above the recorded baseline, which is the two machines'
difference (an M1 Max against a shared 4-core Xeon at 2.1 GHz) applied to the same scaling walk; both
show the same ordering and the same document-scaling signature. The comparison that decides IDE-032
here is the same-machine before/after.

### 7.2 What remains, stated honestly

Nothing in the editor fixture is over the ≤ 50 ms p95 target after the fix. Three limits stand:

- **This is not browser input-to-paint.** `ide_perf.rs` times `update`, then `view` (the whole
  workbench frame into a ratatui `Buffer`) and `semantics`. The DOM write, layout, paint and
  compositing in Ratzilla are not measured, and no analysis or language service runs beside it. The
  spec's target *is* input-to-paint, so IDE-032's browser half stays `unavailable`, exactly as
  `scripts/ide-perf-fixtures.mjs` records it. Calling the target met in the browser from these numbers
  would be a false claim.
- **The other fixtures were not re-measured.** The fix lives in the shared coordinate layer, so
  `search`, `files`, `diagnostics`, `changes` and `pickerAndLayout` benefit where they cross the
  editor. The baseline's one non-editor overrun — files filter over 100 000 entries at 133 ms — is in
  the file picker, not in `grapheme_index`, and this change does not touch it. It remains over budget
  and remains outside this agent's footprint.
- **`layout::line_rows` is the second document-scaling walk.** It slices a whole line to a `String`
  and segments every cluster, and `rows_between`, `advance` and `top` call it once per line between
  the viewport top and the caret: 7 to 70 ms to re-wrap 1 202 to 12 001 rows on
  this fixture. It is bounded in
  practice — `rows_between` takes a `limit` and returns as soon as the viewport is covered — so it
  never dominated. The probe test records it as a ceiling rather than a passing cost, and it is the
  obvious next target if a future fixture makes it real.

## 8. Decision

`ratatui-code-editor` 0.0.6 is **not adopted**, on native or in the browser. Two of five gates fail
for the browser and one fails everywhere. Owner sync is the deciding gate: the library cannot be
driven as a projection of Theorem's document owner without becoming a second authority that reverts
accepted agent work (6.2) and rewrites the whole document per revision under the person's name (6.1).
Section 11 gates adoption on an owner-sync adapter existing; over the published API it cannot exist.

The mission's ordered alternatives, weighed against that evidence:

1. **A newer version with feature gates** — does not exist (section 1).
2. **A vendored patched copy** with the clipboard seam replaced by the host clipboard and a
   documented tree-sitter wasm strategy. Technically reachable for the browser: patch out `arboard`
   (section 4), bump `tree-sitter` to ≥ 0.27 to clear the guard (3.3), or ship grammars as pre-built
   `.wasm` loaded through a web-tree-sitter-style host. It does not pay for itself. The patch would
   also have to add a buffer seam and delete the private history to satisfy section 4.1 — a fork of
   the widget's core, kept forever — and it lands *after* the measurement shows the widget was never
   the bottleneck. The cost center was fixed by one bounded counting rule in Theorem's own coordinate
   layer (section 7).
3. **Native-only adoption** — unavailable, because the owner-sync gate fails on native too. Taking the
   library natively while `workbench-editor` stays in the browser would split the editing widget across
   targets, duplicate the document into two ropes, and still break IDE-008 natively.

The browser Ratzilla requirement is **not dropped**; it is preserved by keeping the one widget that
qualifies for it. `workbench-editor` remains the editing widget on both targets, and the wasm bundle
still builds (section 9). No capability/discovery availability report is needed for an unadopted
library — nothing was switched in, so there is no unsupported native library to report. The honest
report is this document, and IDE-033's record is now closed rather than open.

What would change the verdict: an upstream release that (a) bumps `tree-sitter` to ≥ 0.27 or gates the
grammars behind features, (b) makes `arboard` optional with a host-clipboard seam, and (c) accepts an
external buffer, or exposes a revision-aware change feed with no private undo. (a) and (b) are one
upstream pull request; (c) is the architectural one and the one that matters to Theorem. Until then,
the features actually wanted from this library — folding, diff presentation, marks — are built over
the existing seam, which is what section 11 scoped them as in the first place.

## 9. Verification

With the fix in the worktree, on the final state of this change:

```
cd terminal && rustfmt --edition 2024 --check <the four changed files>            # clean
cd terminal && cargo clippy --offline -p theorem-workbench-text \
  -p theorem-workbench-editor --all-targets -- -D warnings                        # Finished, exit 0
cd terminal && cargo test --offline -q -p theorem-workbench-text \
  -p theorem-workbench-editor                                                     # 330 passed, 0 failed
cd terminal && cargo test --offline --workspace                                    # 2 354 passed, 0 failed, 3 ignored
cd terminal && sh build.sh                                                         # wasm32 release + wasm-bindgen, exit 0
```

The workspace run: 2 354 passed, 0 failed, 3 ignored, exit 0, every result block `ok`. That is the
2 349 baseline plus the 5 tests this change adds (four equivalence tests on the new rule in
`coords.rs`, one measurement probe in `ide_perf.rs`). The 3 ignored are the two `#[ignore]` measurements in `ide_perf.rs`, which are run explicitly in
release, and one pre-existing ignored measurement in `workbench-layout/src/lib.rs` ("manual BSP
allocation and traversal scaling profile"). No assertion was weakened and no test was removed or
re-scaled to make a number look better.

One pre-existing flaky test is worth recording, because a green final run hides it. In the root
package, `theo::tests::the_face_reserves_the_first_cells_of_the_status_row_and_nothing_else_moves`
compares two `frame()` captures of the status row, and that row carries a wall-clock spinner, so the
comparison fails on a glyph phase (`⠦` against `⠧`) rather than on any layout or authority rule. It
is intermittent in isolation and unrelated to this change: 15 runs with this diff stashed on a clean
`HEAD` failed 2, and 15 runs with it applied failed 1. The definitive full-workspace run above is
green, so this record does not carry that failure, but the next reader should know the suite has a
time-sensitive check. It is outside this footprint (`terminal/src/theo.rs`) and is not fixed here.

Plain `cargo test` at the terminal root reports 303, not the baseline's 2 349, because the workspace
has a root package and `cargo test` there tests only that package. The baseline figure is the
**workspace** run.

The wasm run: `Finished release profile [optimized] target(s) in 50.11s`, exit 0, so the browser
bundle builds with the change. `terminal/build.sh` writes it to `src/terminal-wasm` (gitignored).

One environment note: the first workspace attempt on this machine died with `No space left on device`
in the shared pooled target directory (`/Volumes/SSD Samsung/cargo-target`, 34 GB, on a volume at
100%). Zero test failures in that attempt — every error line was a write, dep-info or temp-dir
failure. Reclaiming this agent's own probe artifacts (the `rce-*` directories and the tree-sitter
grammar build outputs they created) freed enough space for the run above to complete. The pooled
directory is shared with the other agents working this branch, so nothing outside this agent's own
footprint was removed.

Two pre-existing lints are outside this change and are reported rather than fixed, because they sit
in files this footprint does not own. Both were confirmed to be **identical on a clean `HEAD` with
this diff stashed**:

- `cargo clippy --all-targets` reports 4 findings, all in the root package's own library: 2 in
  `terminal/src/activity.rs`, 1 in `terminal/src/theo.rs`, 1 in `terminal/src/workbench.rs`
  (`needless_borrows_for_generic_args`, `collapsible_if`, `unneeded_return`). The same four appear at
  the same paths with this diff removed, and `terminal/tests/ide_perf.rs` appears nowhere in the
  output. This change's own crates are clean under `cargo clippy --all-targets -- -D warnings`.
- `cargo fmt --check` reports 46 diffs, beginning in `terminal/crates/workbench-composer/src/composer.rs`
  and `terminal/crates/workbench-core/src/agent.rs`.

Documentation records: `terminal/crates/` carries no `README.md`, `CRATE.md` or `MODULE.md` for any of
its fourteen crates, so there is no existing crate-record style to update for this change, and
introducing the first one here would be churn rather than a record. The coordinate rule and its cost
are recorded where the next reader will meet them — on `grapheme_index` and `clusters_between`
themselves — plus this evidence file.

### 9.1 Independent reproduction (parent review)

Re-run on the same machine after integration, at commit `794ccf49` (which also applies
`clusters_between` to the Markdown panel's selection count — the last difference-of-absolute-indices
site; the composer's uses are genuinely absolute and stay). Scoped lib suites: workbench-text
59 pass, workbench-editor 36 pass. The release cost probe reproduces the scaling: column by
absolute index 85.9 ms at line 1 000 rising to 958.0 ms at line 10 000, bounded count ~10 µs for a
full line (the probe was later corrected to measure a non-empty span; see §7); re-wrap ceiling 7.4–74.3 ms. The declared-fixture probe reports editor p95
typing 1.95 ms, cursor-down 0.78 ms, page-down 2.56 ms, undo 0.55 ms, jump-to-ends 0.56 ms,
every phase at its planned samples with no time-cap stop. The markdown-panel suite (102 tests)
and scoped clippy `-D warnings` are clean after the coherence commit. The files fixture remains
over budget (61.9 ms p95 filtering 100 000 entries on this run), as recorded above.

## 10. Commands that produced the library findings

Run in `/tmp/rce-qual` and `/tmp/rce-adapter`, both on
`ratatui-code-editor = { version = "0.0.6", default-features = false }`, native
`aarch64-apple-darwin` unless noted.

```
cargo build                                              # native, exit 0; 5.02s warm, 39.4s cold
cargo build --release --target-dir /tmp/rce-qual-rel      # 26.5s, 391M target dir
cargo tree --prefix none | sort -u | wc -l                # 109 (default-features = false)
cargo tree -i arboard                                      # unconditional, still present
cargo tree -i ratatui-core                                 # one unified v0.1.2
cargo check --target wasm32-unknown-unknown                # exit 101: 'stdlib.h' not found
CC_wasm32_unknown_unknown=/opt/homebrew/opt/llvm@22/bin/clang \
CFLAGS_wasm32_unknown_unknown="--sysroot=/opt/homebrew/opt/wasi-libc/share/wasi-sysroot \
  -isystem /opt/homebrew/opt/wasi-libc/share/wasi-sysroot/include/wasm32-wasip1" \
cargo check --target wasm32-unknown-unknown               # headers clear; now the 0.26 #error guard
cargo run --release                                        # the owner-sync probe, sections 6.1-6.3
```

Crates.io facts came from `https://crates.io/api/v1/crates/ratatui-code-editor` and
`.../0.0.6/dependencies`; the manifest, license and call sites from the unpacked tarball at
`~/.cargo/registry/src/index.crates.io-*/ratatui-code-editor-0.0.6`.
