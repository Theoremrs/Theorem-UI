# TR-003 fixture corpus

Old-version documents, captured from the writer that produced them, so an
upgraded runtime can be shown to open them unchanged (DE2 TR-L02) instead of
being trusted to. Each corpus is a directory named after the library version
that wrote it, with a `manifest.json` naming that version, the exact capture
command, and the sha256 of every file.

| Corpus                      | Writer                                                | Read by the test                                                                                                                |
| --------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `js-1.16.4/`                | `loro-crdt@1.16.4` through Theorem's own JS writers   | `src/lib/documents/loro-upgrade-compat.test.ts`, and Rust's `tests/cross_runtime.rs` (verbatim copy there)                      |
| `compat-1.13.9/`            | Rust `loro` 1.13.9 through `theorem-doc-session`      | `src/lib/documents/xruntime-conformance.test.ts` — cross-runtime leg of TR-L02 (verbatim copy of the Rust repository's fixture) |
| `xruntime-1.19.1/rust/`     | Rust `loro` 1.19.1 through `theorem-doc-session`      | `src/lib/documents/xruntime-conformance.test.ts`                                                                                |
| `xruntime-1.19.1/exchange/` | both runtimes, in two processes at once               | `src/lib/documents/xruntime-conformance.test.ts`, and Rust's `tests/cross_runtime.rs` (verbatim copy there)                     |
| `xruntime-1.19.1/js/`       | `loro-crdt@1.19.1` through the canonical block schema | Rust's `tests/cross_runtime.rs` (verbatim copy there; this corpus is written here)                                              |

## `js-1.16.4`

Captured 2026-12-01 with `bun scripts/fixtures/loro-js-fixtures.ts --theorem <Theorem checkout>`
from `Theorem-UI` branch `feat/document-engine-v2` while `package.json` still
pinned `loro-crdt` `1.16.4` — before the bump to `1.19.1`, because a corpus
written by the new version proves nothing about the old one.

| Path                                                | What it is                                                                                                                                                                                                                                   |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `note-canonical/note.snapshot.loro`                 | `encodeNote()`: a new note's canonical snapshot, one paragraph block whose `LoroText` holds the Markdown (Unicode, emoji, CJK, Markdown marks).                                                                                              |
| `note-canonical/note.revised.snapshot.loro`         | `reviseNote()` over that note: a second revision that keeps the first revision as history.                                                                                                                                                   |
| `note-canonical/expected.json`                      | The Markdown both must still read as.                                                                                                                                                                                                        |
| `workspace-state/updates/01..04.bin`                | The four incremental updates a `StateReplica` pushes to `POST /desktop/workspace/:id/state` for three collections of block state.                                                                                                            |
| `workspace-state/state.snapshot.loro`               | `StateDocument.snapshot()` after applying them: the bytes of `<dataDir>/state.loro`.                                                                                                                                                         |
| `workspace-state/expected.json`                     | The collections both must still read as.                                                                                                                                                                                                     |
| `block-sequence/base.snapshot.loro`                 | A canonical document in the layout `theorem-doc-session` writes: paragraph (with a link, bold, italic), heading, checklist, code.                                                                                                            |
| `block-sequence/updates/01..06.bin`                 | One incremental update each: text insert, mark, attribute change, tree move, text delete, partial unmark.                                                                                                                                    |
| `block-sequence/final.snapshot.loro`                | The snapshot after all six.                                                                                                                                                                                                                  |
| `block-sequence/expected-outline.json`              | The semantic outline — id, attributes, text, mark runs in document order — that both the base plus the updates and the final snapshot must read as.                                                                                          |
| `rust-doc-session/document.{loro,editorjs.json,md}` | Byte-identical copies of `Theorem:rustyredcore_THG/crates/theorem-doc-session/fixtures/` at commit `1835cd5b96d7a10184643bd2d23abe9d4b31ed09`: a canonical snapshot **Rust** loro 1.13.9 wrote, with its Editor.js and Markdown projections. |

The note and workspace-state captures come from the app's real writers, so their
block ids carry a **random peer id** (neither writer calls `setPeerId`, and
nothing in the app does). A re-capture therefore produces different ids and
different digests for the same content: the corpus is pinned once, and the test
asserts content, identities, marks and merge behaviour — not that a fresh
capture matches byte for byte. `block-sequence/` and `rust-doc-session/` are
byte-reproducible.

## Making a capture

```sh
# Before changing the loro-crdt pin in package.json:
bun scripts/fixtures/loro-js-fixtures.ts --theorem ../Theorem
```

The output directory is derived from the installed `loro-crdt` version, so a
later version's capture lands beside the old one rather than over it. Do not
regenerate a capture to make a failing compatibility test pass: a failure after
the upgrade is the finding TR-L02 exists to produce.
