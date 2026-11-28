# W02 editor gate: BlockNote 0.57.0 against Milkdown Crepe 7.22.3

Run 2026-11-28 for amendment v1.2 section 2. The tree was `claude/notes-object-workspace` at `a7bb795c`, plus another session's uncommitted UI edits. Those edits don't touch the Crepe plugin chain, `crepe-markdown.ts`, `notes.ts`, `note-canonical.ts`, `block-syntax.ts` or the folder Markdown editor.

## Decision

**Keep Milkdown Crepe on both production paths, Theorem notes and folder Markdown files, and extend it. BlockNote is not adopted for either path.**

- **BlockNote fails on both paths, and no edit pipeline exists to fix.** It fails more gate items than Milkdown does.
  - Its Markdown goes in through HTML and comes out through `blocksToMarkdownLossy`.
  - 0.57.0 has no mdast or remark hook.
  - It turns every soft line break into a hard break.
  - It drops table alignment, HTML comments, note frontmatter, reference definitions and relative links.
  - It gives every block a new random id on each open.
- **Milkdown fails the strict items too.** The first edit normalizes the whole document (see below).
- **"Extend Milkdown" means two pieces of work:**
  - A source-aware save that splices only the changed top-level blocks into the original bytes against the verified base.
  - Fixes for the constructs it rewrites today: note-path frontmatter, code fence meta, reference links, wikilink, `#tag` and `~sub~` escaping.
- **Production Milkdown never writes on open.** Measured below.
- **The extension is built** and re-measured in "After the extension" below. An edit now rewrites only the blocks it changed, on both routes.

## Gate table

Routes:

- **note:** the whole text through the NoteEditor configuration (Crepe with `remarkTheoremBlocks`, `theoremBlockNode` and `useCrepeMarkdown`).
- **file:** the body after `splitFrontmatter` through `handlers/markdown/editor.tsx`.

There are 18 fixtures: 15 synthetic files and 3 repo docs (`docs/blocks/live-blocks.md` at 29,658 B, the v1.2 amendment at 17,758 B, and `docs/learnings/2026-11-08-document-positions-may-be-bigints.md` at 850 B).

| Gate item                                      | BlockNote 0.57.0                                                                                                                                                                                                                                                                                           | Milkdown, production                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No-op open/save byte identity                  | **measured fail**. Serializer byte-identical on 3/18 (11 embed, 12 Unicode, 15 embed fallback). The second pass is unstable on 5/18 (02, 06, 08, 09, r1). On a mounted editor, `onChange` fires 0/18 with `initialContent` and 1/18 with `replaceBlocks` after mount, so it needs an app-side guard.       | **measured pass** for open: no write and no report on open, flush or unmount, notes 18/18. Files 18/18: 0 writes, bytes unchanged. Guards: `crepe-markdown.ts:79`/`:59` (`own`), `notes.ts:266` `editNote` early return, `handlers/markdown/editor.tsx:290-311` (`shown`). The serializer alone is identical on 4/18 (09, 11, 12, 15). Second pass stable 18/18. |
| Paragraph edit keeps unrelated spans           | **measured fail**. Equals ideal on 3/18. Unrelated lines changed: note -537/+591, file -522/+591. r1: -410/+494.                                                                                                                                                                                           | **measured fail**. Equals ideal on 4/18. Note -215/+230, file -64/+73. r1: note -131/+146, file -1/+16. On both engines the edit is -1/+1 against the editor's own normalized form (18/18), so the churn is first-save normalization.                                                                                                                            |
| Nested lists, tables, code fences, math, links | **measured fail**. List nesting kept. Table alignment lost (05, 14). Indented code becomes a paragraph; a bare fence becomes ` ```text ` (06). `$$` math is changed with `\` breaks (07, 14). Relative links dropped ×3 (r1). 165 soft breaks become hard breaks (r1).                                     | **measured fail**. Meaning kept except code meta. List markers and indentation rewritten. Tables re-padded, alignment kept. Fence meta lost (`ts title="example.ts" {1,3}` becomes `ts`); tildes become backticks. Math kept. Reference links inlined; bare URLs become `<autolinks>`.                                                                           |
| Citations and footnotes                        | **measured fail**. Footnote definitions survive but each gains a trailing `\`. Reference definitions collapse into one hard-broken paragraph, so all 3 reference links stop resolving (08).                                                                                                                | **measured fail**. Footnotes kept (2/2 definitions and references). The 3 reference definitions are removed and inlined into links: meaning kept, source form lost.                                                                                                                                                                                              |
| Embeds (`theorem-embed`)                       | **measured pass** (data only). The fence is a plain `codeBlock` with language `theorem-embed`. Its bytes are kept in no-op and edit on 11, 14 and 15, on both routes. No Theorem embed block exists in BlockNote.                                                                                          | **measured pass**. The `theoremBlock` atom keeps the raw fence JSON (`ref`). Fence bytes are kept in no-op and edit on 11, 14 and 15, on both routes; the whole file is identical on 11 and 15. `ref` kept on move 3/3.                                                                                                                                          |
| Unknown directives and extensions              | **measured fail**. Directives gain hard breaks (10). HTML comments deleted, `<kbd>` stripped, `<details>` becomes a bullet (09: 8 HTML nodes lost). Wikilinks kept as text with added breaks (13).                                                                                                         | **measured fail**. `:::note`, HTML and comments kept (09 identical). `::youtube[Video]` becomes `::youtube\[Video]`. Note path escapes `\[\[wikilinks]]` and `\[!warning]`. Both paths escape `#tag` to `\#tag` and turn `~sub~` into `~~sub~~` (13).                                                                                                            |
| Unicode                                        | **measured pass**. 12 (CJK, emoji, RTL) byte-identical in no-op and edit on both routes.                                                                                                                                                                                                                   | **measured pass**. Same fixture, same result.                                                                                                                                                                                                                                                                                                                    |
| IME                                            | **not measured**. The headless DOMs (happy-dom, jsdom) have no composition input; this needs a real browser.                                                                                                                                                                                               | **not measured**. Same reason.                                                                                                                                                                                                                                                                                                                                   |
| Move, undo and reopen identity                 | **measured fail**. In-session, on the mounted editor, 18/18 pass: the move changes the text, undo restores the text and every block id, redo reapplies, and the moved block keeps its id (the embed `codeBlock` on 11, 14, 15). On reopen, block ids are stable on **0/N on every fixture** (0/260 on r1). | **measured pass**. Move, undo and redo 18/18 through the note flow. Embed `ref` kept on move 3/3. Milkdown has no per-block ids. The identities that exist survive: the note's one Loro block, through `reviseNote` (readback 18/18), and the embed target id inside the fence JSON (byte-kept).                                                                 |
| Concurrent agent and human edits (notes)       | **measured fail**. Merged as `save()` does after a 409/412 (`mergeNote`). Both edits survive 18/18. Equals ideal on 3/18. The agent's line arrives intact on 8/18. On 01 the agent text is glued onto the heading (` [agent]# Field notes`), turning the heading into a paragraph.                         | **measured fail**. Both edits survive 18/18. Equals ideal on 4/18. The agent's line is intact on 4/18; the human save's normalization rewrites the agent's bytes. The merge itself passes: a byte-exact edit as the control equals ideal 18/18.                                                                                                                  |
| External file edits                            | **not measured**. No BlockNote file adapter exists.                                                                                                                                                                                                                                                        | **measured pass**. With a clean view: 0 writes, disk bytes kept 18/18. With a dirty view: 0 writes, disk keeps the external text, and the "changed on disk while you were editing" banner shows 18/18.                                                                                                                                                           |
| Missing renderer fallback                      | **measured pass** for data: fixture 15 (unknown kind `benchmark.chart` with version and payload, plus a malformed-JSON fence) is byte-identical. The rendered fallback is **not measured**.                                                                                                                | **measured pass** for data: same fixture, byte-identical on both routes. The rendered fallback is **not measured**, because the React node view isn't mounted headless.                                                                                                                                                                                          |
| Revision readback                              | **not measured**. No adapter onto the Loro state exists.                                                                                                                                                                                                                                                   | **measured pass** on the client. The snapshot the real save path persists decodes (`noteMarkdown`) to the saved projection 18/18, and the persisted text equals the harness output 18/18. Server revision and history readback is **not measured**: no store ran, and the local Theorem at 127.0.0.1:8390 refused the connection.                                |
| Interaction latency, memory                    | **not measured**. Headless.                                                                                                                                                                                                                                                                                | **not measured**. Headless.                                                                                                                                                                                                                                                                                                                                      |

## After the extension

Re-run 2026-11-28 on the same 18 fixtures, through the same harnesses, with the extension in place:

- **`lib/documents/splice-markdown.ts` does the source-aware save.**
  - It lines up the top-level blocks of the original bytes, of the editor's writing on open, and of its writing now.
  - It diffs the editor's blocks with jsdiff and splices only the changed blocks into the original bytes.
  - A block changed in place takes the edit on its own spelling, through a Loro text merge: fence info, a bare URL, `__strong__` and an unescaped `#tag` stay as written.
  - Reference definitions, which Milkdown never shows, keep their place.
  - A result is kept only when Milkdown reads it back as the document it shows; otherwise the editor's text is saved, as before.
- **Where it runs:**
  - The folder Markdown editor uses it on every save.
  - The note editor turns it on with `useCrepeMarkdown({ keepSource: true })`.
- **The note route now splits frontmatter off**, as the file route does. Milkdown shows the body, and the frontmatter is handed back as written.

| Gate item                                | Before                                    | After                                                                     |
| ---------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------- |
| Paragraph edit keeps unrelated spans     | Equals ideal 4/18 on both routes          | **Equals ideal 17/18 on both routes**, note and file                      |
| Concurrent agent and human edits (notes) | Agent line intact 4/18, equals ideal 4/18 | **Agent line intact 18/18, equals ideal 17/18**; both edits survive 18/18 |
| No-op open/save                          | 0 writes 18/18                            | 0 writes 18/18, unchanged                                                 |
| External file edits                      | Clean: 0 writes; dirty: banner 18/18      | Unchanged                                                                 |
| Move, undo, redo (notes)                 | 18/18                                     | 18/18, unchanged; Loro readback 18/18                                     |

**The one miss is r2, and it is not a byte loss.** The harness types ` (edited)` at the end of a bold run, and ProseMirror carries the bold onto text typed there. A person typing at that spot gets the same result, and every other byte of the file is kept.

**Tests in the repo:**

- `lib/documents/splice-markdown.test.ts` has 12 tests against a stand-in normalizer.
- `components/notes/crepe-markdown.test.tsx` has 3 tests on a mounted Crepe:
  - Frontmatter is not shown.
  - Opening saves nothing.
  - An edit keeps the frontmatter and untouched blocks as written, LF and CRLF.
  - All 3 fail with the frontmatter split taken out.

**Still not measured:**

- Interaction latency, memory and IME. The runs are headless.
- Server revision and history readback against a live store.

## Numbers

Parse and serialize times are medians of 15 runs, in ms. Milkdown ran on Bun 1.4.3 with the repo's happy-dom 21.0.4 preload, through Crepe `parserCtx`/`serializerCtx`. BlockNote ran on Node 22.23.1 with jsdom 29.1.1, through `ServerBlockNoteEditor`. The two DOMs differ, so compare orders of magnitude only.

| Fixture              | Bytes  | Milkdown note        | BlockNote note      | Milkdown file        | BlockNote file      |
| -------------------- | ------ | -------------------- | ------------------- | -------------------- | ------------------- |
| r1 live-blocks       | 29,658 | 35.3 / 16.8          | 80.0 / 62.9         | 39.7 / 17.0          | 62.1 / 49.0         |
| r2 amendment         | 17,758 | 15.7 / 3.0           | 9.1 / 8.4           | 9.6 / 1.9            | 10.3 / 9.5          |
| r3 learning          | 850    | 0.68 / 0.30          | 1.34 / 1.00         | 0.73 / 0.35          | 1.30 / 1.14         |
| synthetic, 174–499 B |        | 0.25–1.7 / 0.07–0.44 | 0.52–9.9 / 0.47–7.1 | 0.24–2.3 / 0.07–0.41 | 0.44–5.7 / 0.52–4.4 |

Building a Crepe editor and running its first parse took 7.8–208 ms headless; on r1 it took 157 ms on the file route and 208 ms on the note route.

Bundle sizes come from esbuild 0.28.2 with `--bundle --minify --format=esm`, React external, and `gzip -9`:

| Bundle                                                                                                            | Single file JS raw / gzip | With `--splitting`: entry / all JS (gzip) | CSS raw / gzip  |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------- | ----------------------------------------- | --------------- |
| BlockNote core + react minimal (`BlockNoteEditor`, `BlockNoteSchema`, `useCreateBlockNote`, `BlockNoteViewRaw`)   | 6,062,667 / 1,376,820     | 264,152 / 1,371,899 (27 files)            | 43,193 / 7,770  |
| Milkdown surface the production editors import (Crepe default features, kit, react, `@prosemirror-adapter/react`) | 2,793,698 / 926,869       | 363,590 / 960,476 (125 files)             | 75,469 / 10,430 |

- **BlockNote's lazy chunks** are 25 locale dictionaries (the largest is `ar`, 609 KB raw) plus emoji data.
- **Milkdown's total** is mostly CodeMirror language modes and KaTeX.
- **This is not like for like.** The BlockNote set has no UI kit (Mantine, shadcn or Ariakit), no code highlighting and no math. The Milkdown set includes all three.
- **Yjs** is only a peer dependency of `@blocknote/core` and is absent from the minimal bundle.

## Package versions and licenses

Read from the installed `package.json` files.

- **BlockNote, installed in scratch:**
  - `@blocknote/core`, `@blocknote/react` and `@blocknote/server-util` 0.57.0, MPL-2.0.
  - `@tiptap/core` and `@tiptap/pm` 3.34.0, MIT.
  - `prosemirror-model` 1.25.13, `prosemirror-view` 1.42.9, MIT.
  - `yjs` 13.6.33, `y-prosemirror` 1.3.7, `y-protocols` 1.0.7, MIT. These are peers needed by `ServerBlockNoteEditor`.
  - `jsdom` 29.1.1, `react` and `react-dom` 19.3.1, `esbuild` 0.28.2, MIT.
  - Transitive licenses are MIT, ISC, BSD, Apache-2.0, MIT-0, CC0-1.0 (`mdn-data`) and BlueOak-1.0.0 (`lru-cache`).
- **Not installed:** `@blocknote/xl-multi-column` is "GPL-3.0 OR PROPRIETARY" in registry metadata. `@blocknote/mantine` and `@blocknote/shadcn` are MPL-2.0.
- **Repo:**
  - `@milkdown/crepe`, `kit`, `react`, `core`, `transformer`, `preset-commonmark`, `preset-gfm` and `components` 7.22.3, MIT.
  - `@prosemirror-adapter/react` 0.5.5, `prosemirror-model` 1.25.12, `prosemirror-view` 1.42.9, MIT.
  - `remark-parse` 11.0.0, `remark-gfm` 4.0.1, `remark-math` 6.0.0, MIT.
  - `loro-crdt` 1.16.4, `katex` 0.19.1, `@codemirror/view` 6.43.15, `happy-dom` 21.0.4, MIT.

## What would have to be true for BlockNote to pass later

1. **A source-aware adapter writes, not `blocksToMarkdownLossy`.** It parses with source positions, maps each editor block to a source range, and patches only the changed blocks' bytes against a verified base: `expectedHash` for files, If-Match plus the Loro base for notes. Unchanged spans keep their bytes. That includes line endings, soft breaks, padding, list markers, frontmatter, comments, footnotes, reference definitions, fence info and relative links.
2. **Every construct in the fixture set is an editable custom block with an exact serializer, or an opaque source block.** That covers table alignment, `$`/`$$` math (the MPL packages have no math block), HTML, directives, wikilinks and tags, and `theorem-embed` as a typed block that keeps its raw fence.
3. **Block ids come from Theorem, not BlockNote.** They would come from the Loro tree for native documents and from the source mapping for files, so they are stable across reopen (0/N today) without a second persistence layer. Yjs stays out as an authority.
4. **`onChange` on load is never treated as an edit**, the same guard Milkdown has. `replaceBlocks` fires it today.
5. **The gate is re-run in a real browser** for IME, interaction latency, memory and the rendered embed fallback. Server revision and history readback is run against a live store. Any UI kit and the XL packages get a license review first.

## Evidence

The harnesses and outputs are in the session scratch directory, `/private/tmp/claude-501/-Users-travisgilbert-Theorem-ui/69fb815c-bdcf-42b7-9cdc-cbd111b54a0b/scratchpad/w02`. They are not committed, and the scratch directory can be cleared.

- **Scripts:**
  - `scripts/make-fixtures.mjs` builds the fixtures.
  - `bn/roundtrip.mjs` and `bn/mounted.mjs` run BlockNote.
  - `mk/serialize.test.ts`, `mk/noteflow.test.tsx` (the real `useCrepeMarkdown`, `editNote`/`save` and Loro, with the client mocked) and `mk/fileflow.test.tsx` (the real `MarkdownPanel` over `fakeWorkspace`) run Milkdown.
  - `mk/merge.ts` and `mk/semantic.ts` run the merge and semantic comparisons.
  - `mk/noteflow-splice.test.tsx`, `mk/fileflow-splice.test.tsx` and `mk/merge-splice.ts` are the same runs with the extension.
- **Outputs:** `results/` holds per-fixture output, diffs and JSON summaries.
