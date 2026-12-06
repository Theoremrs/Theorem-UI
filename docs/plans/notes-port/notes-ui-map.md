# Theorem UI Notes workspace: code map for the Capacities and Obsidian port

- **Worktree:** `/Volumes/SSD Samsung/var-18/Theorem ui/notes-port-plan-00c785`
- **Branch:** `claude/notes-port-plan-00c785`, HEAD b2794fc5, cut from `claude/notes-object-workspace`.
- **Open PRs (gh, 2026-11-29):** UI PR Theoremrs/Theorem-UI#187 is OPEN. Backend PR Travis-Gilbert/Theorem#992 (`claude/notes-documents-lifecycle`) is OPEN, not merged.

## How to read this

- Every file:line below was read in code. Paths are relative to `src/` unless they start with `scripts/`, `docs/` or `crates/`.
- "not found" means a grep of the named folders found nothing. It is not a guess.
- In the Status column:
  - **e2e** is a Playwright script under `scripts/e2e/` that runs against the real local stack.
  - **unit** is a bun test file.
  - **walked** means the 2026-11-28 handoff says a person walked it in the signed-in app.
  - **code only** means no test was found for it.

---

## 1. Architecture summary

Notes is a mode of the `_chat` shell.

- **Routing.** The routes `notes.tsx` and `notes.$documentId.tsx` render nothing (`component: () => null`). `components/shell/modes.tsx:48` lazy-loads `NotesView`, and `modes.tsx:153` mounts it.
- **Workspace.** On desktop, `NotesView` is a Dockview 8.6.1 workspace (`notes-workspace.tsx`). Its panes are typed specs (`notes-workspace-state.ts`): note, library, record, graph, class, classes and tool.
  - A note pane holds a Milkdown Crepe 7.22.3 editor (`note-editor.tsx`).
  - The other panes are object surfaces (`components/objects/*`).
  - Tool panes are Insert, Format, Style, Info, Graph and Explore. They come from a small zustand registry (`notes-tools.ts`, `notes-tool-defaults.tsx`) and follow the focused pane.
- **Sidebar.** `NotesPanel` holds the workspace switcher, New, Search and Sort, then `ObjectNav`, then the person's sections, folders, notes, Agent notes and Trash.
- **Where data lives:**
  - **Notes** are Theorem Documents v2 documents. The canonical state is a Loro snapshot plus a Markdown projection, written with optimistic If-Match revisions and a three-way merge on conflict.
  - **Folders** are Documents v2 collections and filings.
  - **The sidebar's section layout** is a Documents v2 layout document. This needs backend #992.
  - **Classes, records, collections and saved views** go through Theorem GraphQL: the schema register (`declareSchema`, `invokeRecordVerb`) and data views.
  - **The graph** is built in the browser. Its edges come from records' relation fields, collection membership, `/notes/<id>` links and embeds in Markdown, inferred title "Mentions" and provenance. The neighbourhood read is GraphQL `dataNeighborhood`.
  - **Agent asks** go through chat threads.
  - **Class actions** go through the native tool `class_operation`.
- **Material.** Writing vs Library is a zustand role (`lib/workspace-role.ts`) set from the focused pane. The theme is the `.notes-dock` tokens in `styles.css`.

### File list

| Area | Files |
|---|---|
| Mount and routes | `components/shell/modes.tsx:48,153`; `routes/_chat/notes.tsx`, `notes.$documentId.tsx`; proxy `routes/api/documents/v2/$.ts` |
| Workspace | `components/notes/notes-view.tsx`, `notes-workspace.tsx`, `notes-workspace-state.ts`, `notes-tools.ts`, `notes-tool-defaults.tsx`, `lib/workspace-role.ts` |
| Sidebar | `components/notes/notes-panel.tsx`, `note-sections.ts`, `note-drop.ts`; `components/objects/object-nav.tsx` |
| Note page | `components/notes/open-note.tsx`, `note-panel.tsx`, `note-actions.tsx`, `page-context.tsx`, `page-style.ts`, `note-editor.tsx`, `crepe-markdown.ts`, `note-tools.ts`, `notes-shelf.tsx`, `notes-explore.tsx`, `note-picker.tsx`, `note-excerpt.tsx` |
| Blocks and embeds | `components/notes/blocks/registry.ts`, `blocks/defaults.tsx`, `blocks/block-drop.ts`, `blocks/collection-block.tsx`; `kinds/block-syntax.ts`, `kinds/block-view.tsx`, `kinds/embed-block.tsx`, `kinds/pickers.tsx`, `kinds/upload-client.ts` |
| Objects | `components/objects/object-library.tsx`, `object-inspector.tsx`, `object-graph.tsx`, `object-page.tsx`, `object-panes.tsx`, `object-board.tsx`, `object-actions.ts`, `object-operations.tsx`, `record-menu.tsx`, `record-context-menu.ts`, `use-scope.ts`, `class-editor.tsx`, `class-manager.tsx`, `class-migration.tsx`, `class-operations-editor.tsx`, `class-icon.tsx` |
| Context menu | `components/context-actions/context-actions.ts`, `context-menu.tsx`, `defaults.tsx` |
| Data: notes | `lib/theorem/notes.ts`, `note-canonical.ts`, `note-library.ts`, `note-folders.ts`, `notes-layout.ts`, `note-order.ts`, `note-kinds.ts`, `note-markdown.ts`, `embeds.ts`, `uploads.ts`, `imports.ts`, `link-preview.ts`; `lib/documents/splice-markdown.ts`, `asks.ts`, `ask-store.ts` |
| Data: objects | `components/records/api.ts`, `queries.ts`, `contract.ts`, `field-form.tsx`; `lib/objects/classes.ts`, `register.ts`, `prefs.ts`, `collections.ts`, `scoped.ts`, `views.ts`, `graph.ts`, `connections.ts`, `operations.ts`, `migration.ts`, `evolution.ts`, `portability.ts`, `usage.ts`; `components/crm/api.ts:571` (record history) |
| Reused from Vault and the document screen | `components/handlers/markdown/document-markup.tsx`, `markup.ts`, `markup-host.ts`, `syntax.ts` (only `nodeViewFactoryCtx`), `frontmatter`; `components/handlers/pdf/pdf-handler.tsx` |

---

## 2. Capability table

### 2.1 Notes (pages)

| Behaviour | UI file(s):line | Backend call (file:line) | Status | Spec ID |
|---|---|---|---|---|
| **Create a note.** + New → Note, the sections menu "New note", the empty-state New note, the "New page" tab | `notes-panel.tsx:276` (NewMenu), `:932` (SectionsMenu); `open-note.tsx` (NoNoteOpen); `notes-workspace.tsx:206` (AddTab) | `documents.create`, POST `/api/documents/v2/documents`, kind `authored` (`lib/theorem/notes.ts:124`), via `useNewNote` (`note-library.ts:203`) | e2e `notes.mjs:116-131`; unit `note-library.test.ts` | — |
| **Open and edit a note.** Debounced save and a status pill | `note-editor.tsx:516` (`editNote`); `note-panel.tsx:35` (NoteStatus: Saved / Saving… / Changed elsewhere / Not saved), `:88-101` (conflict banner) | GET `/api/documents/v2/documents/{id}` (`notes.ts:100`); PUT the same path with If-Match (`notes.ts:153`). 800 ms debounce. A 409/412 runs a Loro three-way merge up to 3 times, then shows `conflict` | e2e `notes.mjs:116-322` (typed, saved, reload reads back); unit `note-canonical.test.ts`, `crepe-markdown.test.tsx`, `splice-markdown.test.ts` | OC-15 |
| **Rename a note.** The title is the first line. There is no separate title field | `lib/theorem/notes.ts:67-69` (`titleOf`) | Saved with the revision | e2e `notes.mjs:502` (edit moves a row to top) | — |
| **Move to Trash and Restore.** Trashed notes are read-only | `note-actions.tsx:37` (NoteMenu: "Move to", "Move to Trash" / "Restore", "Close pane"), `:131` (NoteActions); `notes-panel.tsx` Trash toggle | POST `/api/documents/v2/documents/{id}/retirements` or `/restorations` with If-Match (`note-library.ts:106` builder, `:233` call). The Trash list is `documents.list` with `retired=only` (`note-library.ts:141,173`). **Needs #992**; on a main-based server the list answers 400 | e2e `notes.mjs:893`; unit `note-library.test.ts` | — |
| **Hard delete a note** | not found | not found | — | — |
| **Duplicate a note** | not found | not found | — | — |
| **Agent notes.** A folder of agent-encoded notes. Read-only, with a Promote action | `notes-panel.tsx:1124` (AgentNotes); `note-actions.tsx:253` (ReadOnlyNotice → promote) | `documents.list` with `includeAgentEncoded` and `origin=agent_encoded` (`note-library.ts:173`); POST `/api/documents/v2/agent-documents/{memoryDocId}/promotions` (`note-library.ts:253`). **Needs #992** | e2e `notes.mjs:246, 383` | — |
| **Folders.** Create, nest, rename, move, delete; drag a note onto a folder | `notes-panel.tsx:1064` (NewFolder), `:720` (NoteFolderItem), SectionsMenu "New folder inside", "Rename folder", "Delete folder"; `note-drop.ts` | GET `/api/documents/v2/collections?schema=` (`note-folders.ts:235`); POST collections (`:244`); PATCH `collections/{id}` (`:285`); DELETE (`:317`). Moving a note: GET the document, POST `/documents/{id}/filings` (`:340`), then POST `/filings/{receiptId}/corrections` (`:349`) | e2e `notes.mjs:745-822`; unit `note-folders.test.ts`, `note-drop.test.ts` | — |
| **Sections.** The person's sidebar groups: make, rename, delete, fold and drag, with pointer or keyboard | `notes-panel.tsx:448` (NoteSections), `:932` (SectionsMenu: New section, Rename section, Delete section); `note-sections.ts`; `note-drop.ts:158` (arrow keys) | GET `/api/documents/v2/layouts/notes?schema=` (`notes-layout.ts:148`); PUT with If-Match (`:153`, builder `:76`). A stale write is replayed up to 3 times. **Needs #992** (404 without it) | e2e `notes.mjs:551-688`, kept across browsers at `:636`; unit `note-sections.test.ts`, `notes-layout.test.ts` | — |
| **Sort the sidebar.** Recently edited, Date created, A to Z | `notes-panel.tsx:365` (SortMenu); `lib/theorem/note-order.ts:13-19` | Client sort over list positions. Non-edited orders read every page (`note-order.ts:49`) | e2e `notes.mjs:455-502`; unit `note-order.test.ts` | — |
| **Sidebar search** ("Search notes" or "Search the Trash") | `notes-panel.tsx` (ThreadListSearch) → `useNoteLibrary(query, …)` (`notes-panel.tsx:460,463`) | `documents.list` with `query` (`note-library.ts:173`). The backend matches title and Markdown `search_text` (backend commit 2a295bd0b9, on `claude/notes-standard-classes`) | e2e `notes.mjs:356-444` | OC-05 |
| **Note picker search** (embedding a page) | `note-picker.tsx` (Base UI Combobox) | `documents.list` with query and limit 20 (`notes.ts:388`) | code only | — |
| **Command palette search** (Cmd+K) | `shell/command-palette.tsx:55` (shortcut). Groups: Threads (`:40`), Go to (`:69`), Settings | **Notes and objects are not listed** (not found in the palette) | — | — |
| **Page meta row and Related concepts** | `page-context.tsx:35` (class chip and folder chain), `:43-60` (Related concepts) | Reads the class register, the folders and the one-hop graph. No date is shown, because the document summary carries positions, not dates (`page-context.tsx:1`) | e2e `notes-app-artifact.mjs` (opens an App from Related concepts) | OC-14 |
| **Page style.** Width (Prose, Wide, Full), text size, margin on or off | `notes-shelf.tsx:190` (StyleTab), `:178-186`; `page-style.ts` | **None.** zustand persist `theorem-ui:page-styles`, per device | code only | W01 (amendment §3) |
| **Marginalia and person notes.** "Add a note"; Ask Theorem on a selection (Mod-Alt-M) | `note-editor.tsx:121-134` (context action `edit.note`), DocumentMarkup Notes variant; `handlers/markdown/markup-host.ts:84-87` (`askKeymap`) | Person notes are stored in the browser (`lib/documents/ask-store.ts`, zustand persist), not in Theorem. Asks: `chat.threads.create` (`asks.ts:79`), POST `/api/chat/v1/threads/{id}/messages` (`asks.ts:248`), POST `/api/chat/v1/runs/{id}/cancel` (`asks.ts:61`), GET `/documents/{id}/snapshot` (`asks.ts:214`) | unit `asks.test.ts`, `margin-layout.test.ts`, `marks.test.ts`, `passage.test.ts` | — |

### 2.2 Editor, blocks and embeds

| Behaviour | UI file(s):line | Backend call (file:line) | Status | Spec ID |
|---|---|---|---|---|
| **Blocks and slash menu.** Crepe's own groups, plus an "Insert" group from the block registry and "Ask Theorem". Placeholder "Type / for blocks" | `note-editor.tsx:246-258` (`buildMenu` from `blocksFor(…,'page')`); `note-tools.ts:410-421` (`openBlocks` via `menuAPICtx`); `blocks/registry.ts:75,99` | Saved with the note | unit `blocks/registry.test.tsx`, `note-tools.test.ts` | W03 |
| **Default blocks.** Text, Page, Link, Image, File/audio/video/PDF, Code, Equation, Table, Collection table / Kanban / Gallery, Diagram (mermaid), Data (csv), JSON, App or artifact, Conversation | `blocks/defaults.tsx:42-169` | Picker reads: GET `/api/chat/v1/organization` (`organization.ts:314`), GET `/api/chat/v1/projects/{id}/outputs` (`organization.ts:876`) | unit `blocks/registry.test.tsx` | W03 |
| **Insert shelf.** Drag a block or press it | `notes-shelf.tsx:25` (InsertTab), `:82` (`insertBlock`); `blocks/block-drop.ts`; `note-editor.tsx:286` (drop) | — | unit `notes-tools.test.ts` | W03 |
| **Format.** Bold, Italic and Link marks; Text, H1–H3, Quote, Bullet, Numbered, Task and Code blocks | `notes-shelf.tsx:124` (FormatTab); `note-tools.ts:31-34,102-105,218-304` (Milkdown commands) | — | unit `note-toolbox.test.tsx`, `note-tools.test.ts` | — |
| **Floating selection toolbar.** Crepe's, plus "Ask Theorem" and "Add a note" when the page has a margin | `note-editor.tsx` Crepe toolbar group "Theorem" | as for Marginalia | code only | — |
| **Embed blocks.** `theorem-embed` fences of kind file, link, thread, artifact, space and document, plus registry kinds | `kinds/block-syntax.ts` (remark ↔ `theoremBlock` atom); `kinds/embed-block.tsx:319-350` (dispatch), `:73` FileBlock, `:128` LinkBlock, `:147` ThreadBlock, `:192` ArtifactBlock, `:225` SavedArtifactBlock, `:285` SpaceBlock; `kinds/block-view.tsx:63` (document) | Link preview: GET `/api/link-preview/v1/?url=` (`link-preview.ts:158`). Saved artifact: its document head | unit `embeds.test.ts`; e2e `notes-app-artifact.mjs` (OC-14) | W07 |
| **Missing renderer fallback.** The block keeps its reference readable | `kinds/embed-block.tsx:343-349` (`data-missing-renderer`) | — | code only | W07 |
| **Embedded live collection.** Table, Kanban (when the class has a board field) and Gallery; live or pinned snapshot; edit a cell; move a card | `blocks/collection-block.tsx:140`, `:189-193` (views), `:194-215` (live or pinned), `:219` (row context menu); `kinds/pickers.tsx` (`collectionBlock`) | Records: `find_many` (`records/api.ts:246`), `update_one` (`useUpdateRecord`, `queries.ts:222`), `create_one` (`queries.ts:257`). Collections: `collections.ts:54`, then `readRecord` or `fetchNote` per member (`scoped.ts:335`) | unit `blocks/collection-block.test.tsx` | W04, W05 |
| **Images.** Upload, paste or drop into the editor | `note-editor.tsx` ImageBlock `onUpload` and `proxyDomURL` (`:206` blob URL); `note-tools.ts:312-364` | POST `/api/chat/v1/projects/{id}/uploads` (`imports.ts:108`), then POST `/api/chat/v1/library/uploads/{id}/retain` (`uploads.ts:85`). Reads go through `/api/chat/v1/uploads/…` with `theorem().fetch` (`uploads.ts:27,48`) | unit `uploads.test.ts`, `note-tools-image.test.ts` | — |
| **Files, audio, video and PDF** | `kinds/pickers.tsx` (request `media`, `uploadBlock`); `kinds/embed-block.tsx:33-37,73-114`; `handlers/pdf/pdf-handler.tsx:8` (react-pdf over pdfjs-dist, with text and annotation layers) | as for Images | code only | — |
| **PDF annotation or highlight into notes** | not found | not found | — | — |
| **Mermaid and CSV previews** | `note-editor.tsx` `renderPreview` (beautiful-mermaid `renderMermaidSvg`; csv → `DataTable`, `embed-block.tsx:355`) | — | code only | — |
| **Math** | Crepe LaTeX; `note-excerpt.tsx` (katex) | — | code only | — |
| **Links between notes.** A Markdown link to `/notes/<id>` or a `document` embed | `kinds/pickers.tsx` (NotePicker writes `{kind:'document'}`); `lib/objects/connections.ts:27` (regex `/notes/<documentId>`) | — | unit `connections.test.ts` | — |
| **Wikilinks `[[…]]`, `![[…]]` and callouts** | **Not in Notes.** Present only in the Vault editor: `handlers/markdown/editor.tsx:69-72`, `wiki-suggest.tsx` (prosemirror-autocomplete), `syntax.ts:44` (`remarkWikiLinks`), and ofm-callout | Vault uses Theorem Files v1 (`crates/rustyred-thg-server/src/theorem_files.rs:43-89`) | — | W02 (escaping noted in `W02-EDITOR-GATE.md`) |
| **Mentions.** Inferred by title substring of 4 or more characters | `lib/objects/connections.ts:132` | client only | unit `connections.test.ts` | — |
| **@-mention trigger** | not found | — | — | — |
| **`#tags`** | not found (no parser, no tag field; `class-icon.tsx:67` is only an icon) | — | — | — |
| **Daily notes and calendar** | not found in Notes. Vault has daily-note settings (`server/desktop/workspace/folder-settings.ts:18`) | — | — | — |
| **Templates** | not found | — | — | — |
| **Export or import a note** (Markdown file, Obsidian vault) | not found | — | — | — |

### 2.3 Objects: classes, records, collections and views

| Behaviour | UI file(s):line | Backend call (file:line) | Status | Spec ID |
|---|---|---|---|---|
| **Object nav.** All objects, Graph, Pinned (Favorites and pinned classes, sortable), Object types with counts, New <class>, New object type, Manage object types, Collections | `objects/object-nav.tsx:289` (ObjectNav), `:170` (open; Cmd-click opens beside); `notes-panel.tsx:191` | `dataModel` (`records/api.ts:28,46`); collections (`lib/objects/collections.ts:54`) | e2e `notes-resilience.mjs:64` (class count); unit `notes-objects.test.tsx` | OC-02, OC-05 |
| **Create a record of any class.** A Page is a note; an App or Notebook is asked of the agent | `object-actions.ts:53` (useNewObject); `notes-panel.tsx:354` (NewObjectItem) | `invokeRecordVerb create_one` (`records/api.ts:183,191`); the agent through `useAskTheorem` | e2e `notes-app-artifact.mjs` | OC-02, OC-06, OC-14 |
| **Record page.** Field rows plus a Markdown body | `object-page.tsx:48` (the body is the class's `long_text` field), `:263-272` (declares the body field on first words), `:308-318` (debounced save) | `update_one` (`records/api.ts:202`); `declareSchema` (`:87,92`) | code only | OC-08 |
| **Rename or delete a record** | Title through the properties (`object-inspector.tsx:279` RecordProperties); Delete behind a confirm (`record-menu.tsx`) | `update_one`; `delete_one` (`records/api.ts:210`), which retires the record and its links in one write (backend ceaf0e036a) | handoff: OC-04 partial ("nobody has clicked it") | OC-04 |
| **Class create and edit.** Fields, icon, colour, validation policy, context policy, page width, board field; describe a class in words | `class-editor.tsx:190`, `:227` (declare), `:601-627` (segmented settings), `:812` (BoardSetting) | `declareSchema` (`records/api.ts:87-92`) | e2e `notes-class-routes.mjs` (three routes, stale anchor refused); handoff: walked | OC-01, OC-02, OC-07 |
| **Property types.** text, long_text, integer, number, boolean, date, json, enum, enum_many, relation (has many or belongs to one). Text formats: email, url, phone. Number formats: currency, percent, rating | `records/contract.ts:14-28`; `records/field-form.tsx:229-238,505-506` | `declareSchema` | unit (records suites; not mapped one by one) | OC-04 |
| **Schema migration.** Preview, apply with a stale check, undo | `class-migration.tsx`; `lib/objects/migration.ts`, `evolution.ts` | records API | unit `migration.test.ts`, `evolution.test.ts`; handoff: OC-10 walked | OC-10 |
| **Class manager.** Pin, hide, order, retire, delete (confirmed), Retired list | `class-manager.tsx:58`, `:217-253`, `:287` | Pin, hide and order are **local** (`lib/objects/prefs.ts`, zustand persist). Retire: `unpinDeclared` (`records/api.ts:115`). Delete: `deleteRecord` for each record, then retire | handoff: OC-11 walked | OC-11 |
| **Class export and import.** Definitions plus chosen objects; collisions become a new class or a copy | `class-manager.tsx:46-52` (download), `:100-160`; `lib/objects/portability.ts` (format `theorem.object-classes/1`) | Import: `declareSchema` per class, `create_one` per object, then `update_one` for links | e2e `notes-two-workspaces.mjs` (isolation and import); unit `portability.test.ts` | OC-12, OC-13 |
| **Class actions.** Bound Theorem tools, with a preview and receipts | `class-operations-editor.tsx`; `object-operations.tsx` | `class_operation` through POST `/api/environment/v1/tools/class_operation/call` (`lib/objects/operations.ts:113-148`, `native.ts:38-47`) | handoff: OC-09 walked | OC-09 |
| **Collections.** Create in the nav; add or remove from Info; Favorites is a purpose-tagged collection | `object-nav.tsx` ("New collection"); `object-inspector.tsx:363` (FavoriteToggle), `:395` (CollectionsList) | A collection is a record class with a `members` field of object refs. Changes go through `update_one` (`lib/objects/collections.ts:54`) | e2e `notes-app-artifact.mjs` (put into a collection from Info, then undone) | OC-05, W05 |
| **Library views.** Gallery, List, Board (when the class has a board field). Virtualised | `object-library.tsx:86`, `:198-200`, `:506` (gallery), `:575` (table); `object-board.tsx` (dnd-kit; a moved card is `useUpdateRecord`) | `find_many` (`records/api.ts:246`) or `documents.list` (`scoped.ts:84,201,226`) | e2e `notes-resilience.mjs` | OC-05, OC-08, W04 |
| **Sort** (Last updated, Created, Title) and **filter** (class chips, search) | `object-library.tsx:54-66`, `:212-216` (search), `:218-245` (class chips) | `find_many` with `search`, `filters` and `sorts` (`records/api.ts:246`; operators eq, contains, icontains, starts_with, in, is_not_empty) | e2e `notes-resilience.mjs`; handoff: OC-05 partial | OC-05 |
| **Group by** | Only the Board groups, by its one board field (`object-board.tsx`). No general group-by was found | — | — | — |
| **Property filters** (field = value) in the UI | not found. The API supports filters (`records/api.ts:246`), but the library exposes only search and class chips | — | — | OC-05 |
| **Saved views.** Save this view, open, remove | `object-library.tsx:762-839` (ViewsMenu: "Saved views", "Save this view…", "Remove a view") | `dataViews` / `upsertDataView` / `deleteDataView` (`lib/objects/views.ts:106-108,143-146,170-173`). The last shape is remembered locally (`rememberLibraryShape`) | e2e `notes-resilience.mjs:109` | OC-05 |
| **Info pane.** Properties, Collections, Origin, Connections, History | `object-inspector.tsx:82`, tabs `:140-142`, `:243`, `:395`, `:461`, `:504`, `:633-647` | `dataRecord` (`records/api.ts:152`); history: GraphQL `recordChanges` (`components/crm/api.ts:571-573`). Pages have no history: the code shows "Saved in Documents" (`object-inspector.tsx` History) | code only. Known issue: Origin reads "Unknown" (`scoped.ts` `recordEntry` sets `origin: 'unknown'`) | — |

### 2.4 Graph, backlinks and Explore

| Behaviour | UI file(s):line | Backend call (file:line) | Status | Spec ID |
|---|---|---|---|---|
| **Graph.** Global, local (1 or 2 steps) and collection scopes. A Graph/List toggle; filters by class and edge kind (explicit, provenance, inferred, with inferred drawn dashed); a follow variant in the tool pane | `object-graph.tsx:282`, `:52`, `:208`, `:296-297`, `:548-565`, `:572-611`; `notes-tool-defaults.tsx:59-65` | `dataNeighborhood` (`lib/objects/graph.ts:43-50`). Global pages through `useEveryObject` (`object-graph.tsx:319,641`) | handoff: OC-05 graph edges "not walked" | OC-05 |
| **Right-click a graph node** | **not found** (`object-graph.tsx` has no context menu handler) | — | — | W06 |
| **Backlinks, Objects inside, Related content** | `notes-explore.tsx:41` (ListKind), `:62-91`, `:101` | Client-derived from `useObjectGraph` (`lib/objects/connections.ts`) | unit `connections.test.ts` | — |
| **Explore tiles.** Graph, Backlinks, Objects inside, Related, Ask Theorem, Search, Marginalia, Evidence, History | `notes-explore.tsx:134-200` | Asks go through the canvas composer (`lib/theorem/canvas-agent.ts:215-254`, chat threads and messages). Search opens the command palette (`:176-181`), which does not list notes | code only | — |

### 2.5 Workspace, panes and shell

| Behaviour | UI file(s):line | Backend call (file:line) | Status | Spec ID |
|---|---|---|---|---|
| **Tabs and panes.** Open in focus, open beside (to the right), close; tab menu "Move to a pane on the right"; Cmd-click opens beside | `notes-workspace-state.ts:96,116,135,175`; `notes-workspace.tsx:148` (NoteTab), `:440-457` | — | unit `notes-workspace-state.test.ts` | — |
| **Split by dragging tabs** | Dockview's own drag and drop (not wrapped) | — | code only | — |
| **Layout persistence** | `notes-workspace.tsx:63-80` (`readLayout` / `saveLayout`) | **None.** localStorage `theorem-ui:notes-workspace`, per device | handoff: OC-08 bug fixed (e4bcf224) | OC-08 |
| **Route sync.** The focused note becomes `/notes/$documentId` | `notes-workspace.tsx:377-418` | — | code only | — |
| **Tool panes.** Insert, Format, Style, Info, Graph, Explore; follow the focused pane; closed state is remembered | `notes-tool-defaults.tsx:19-67`; `notes-tools.ts:62,107` (`useClosedTools`, `reconcileTools`); `notes-workspace.tsx:356-373` | — | unit `notes-tools.test.ts` | W03 |
| **Library vs Writing material** | `notes-workspace.tsx:233` (PaneActions `data-pane-role`), `:264` (WritingRole); `lib/workspace-role.ts`; `styles.css:311-416` | — | e2e `notes-writing.mjs` (labelled reference and app captures) | W01 |
| **Dark theme** | `styles.css:365` (`.dark .notes-dock`). It does not follow `prefers-color-scheme` (PR #187 known issue) | — | e2e `notes-resilience.mjs` (both schemes) | OC-15 |
| **Phone layout** | `notes-view.tsx` (OpenNote, PhonePane, ObjectLibrary) | — | e2e `notes-resilience.mjs` (widths) | OC-15 |
| **Context menu.** One registry for right-click, the menu key and Shift+F10. Actions: Copy, Move to, Open, Open beside, Open note (canvas), Copy reference, Ask Theorem…, Add a note | `context-actions/context-actions.ts:76,145,152`; `defaults.tsx:112-170`. Wired at `note-panel.tsx:230`, `object-library.tsx:108`, `object-inspector.tsx:521`, `collection-block.tsx:219` and `note-editor.tsx:434` | Asks as above | unit `context-actions.test.tsx`, `note-context.test.tsx` | W06 |
| **Shortcuts** | Cmd+K palette (`command-palette.tsx:55`); Mod-Alt-M ask (`markup-host.ts:84`); Cmd/Ctrl-click opens beside (many); Space, the arrows and Escape drag in the sidebar (`notes-panel.tsx` sensors); Enter and Escape in rename fields (`:758,890`). `@tanstack/react-hotkeys` is not used in Notes | — | e2e `notes.mjs:688` (keyboard dnd); `notes-resilience.mjs` (keyboard paths) | OC-15 |
| **Canvas.** Separate Spaces mode, reusing NoteEditor, pickers and embeds; a canvas embeds in a note as a `space` block | `shell/modes.tsx:155` (`mode === 'spaces'` → Canvas); `components/canvas/canvas.tsx`; `kinds/embed-block.tsx:285` | `spaces.get` GET `/api/spaces/v1/{spaceId}` (`lib/theorem/spaces.ts:72`); `spaces.save` PUT the same path (`spaces.ts:119,216`) | code only (for Notes) | — |
| **Saved App in a note pane** | `note-panel.tsx:150` (SavedArtifactBody), `:289` (APP_KIND) | The document head through `useDocumentArtifact` | e2e `notes-app-artifact.mjs` | OC-14, W07 |

---

## 3. Editor and storage

### Editor stack

- **Crepe and plugins.** Milkdown Crepe 7.22.3 runs through `@milkdown/react` (`note-editor.tsx`). `@milkdown/components` is patched. On top of Crepe:
  - `remarkTheoremBlocks` and `theoremBlockNode` (`kinds/block-syntax.ts`) turn every ```` ```theorem-embed ```` fence into a draggable atom node, which serializes back to the same fence.
  - `theoremBlockView` renders that node through `@prosemirror-adapter/react` 0.5.5 (`kinds/block-view.tsx`).
  - `blockDrop` (`blocks/block-drop.ts`) handles drops.
  - With a margin host, `markupPlugin` and `askKeymap` are added (`handlers/markdown/markup.ts`, `markup-host.ts`).
- **Crepe features in use:**
  - placeholder;
  - CodeMirror code blocks, with `renderPreview` for mermaid and csv;
  - ImageBlock upload and proxy;
  - LaTeX;
  - GFM tables;
  - block handles;
  - a slash menu whose groups are rebuilt through a Vue `shallowRef` when a block is installed;
  - a selection toolbar with a "Theorem" group.
- **Grammar.** remark-parse, remark-gfm and remark-math (`lib/theorem/note-kinds.ts:4-6,95`). No wikilink, callout or tag extension is loaded in Notes. The Vault's editor (`handlers/markdown/editor.tsx`) is a second Crepe setup that does load `remarkWikiLinks` (`syntax.ts:44`), `[[` autocomplete (`wiki-suggest.tsx`) and Obsidian callouts.
- **Round trip.** `useCrepeMarkdown({keepSource:true})` (`crepe-markdown.ts`):
  - The `own` and `shown` refs keep the first load from counting as an edit (`:77-78`).
  - `spliceMarkdown` (`lib/documents/splice-markdown.ts`) writes back only the changed top-level blocks, so unchanged blocks keep their bytes. `W02-EDITOR-GATE.md` records 17 of 18 fixtures passing.
  - Frontmatter is split off first (`handlers/markdown/frontmatter`).
  - Changes from elsewhere come in through `replaceAll`.
- **Not yet measured (per the W02 gate doc):** IME, latency, memory and server readback. BlockNote was evaluated and rejected; Crepe stays.

### Storage

- **Notes.** A Theorem Documents v2 document, schema `theorem-document/2`.
  - **Canonical state.** A Loro snapshot (`lib/theorem/note-canonical.ts`): a "blocks" `LoroTree` with **one paragraph block** whose `text:<id>` `LoroText` holds the **whole Markdown**.
  - **Edits.** `reviseNote` diffs into that one `LoroText` (`LoroText.update`). `mergeNote` does the three-way merge on 409/412. The Markdown projection and a sha256 `contentDigest` are stored beside the snapshot.
  - **When a note can't be edited.** `editable` is false when the note is retired or read-only, when it is an App, or when the canonical state is not exactly one paragraph (`notes.ts`). A document written block-by-block elsewhere therefore opens read-only.
  - **Consequence for a port.** Today there are no block ids inside Loro. Block identity exists only as `block` ids inside embed fences (`newBlockId` → `blk_<uuid>`, `blocks/registry.ts`). Block references or transclusion of an arbitrary paragraph (Obsidian `![[note#^block]]`, Capacities block links) have no stable target yet.
- **Embeds.** JSON inside ```` ```theorem-embed ```` fences: `{kind, id, title?, block?, v, settings?}` (`lib/theorem/embeds.ts`). The kinds are document, file, link, thread, artifact, space and collection. A collection block's `settings` hold the view, `mode` (live or pinned) and, when pinned, a row snapshot (`collection-block.tsx:51-125`).
- **Record pages.** The body is Markdown in the class's `long_text` field on the record (`object-page.tsx:48`), saved by `update_one` with a debouncer. That is a second storage format for "a page", with no Loro and no merge. A conflict surfaces as the register's `revision_conflict` refusal.
- **Folders.** Documents v2 collections plus filing receipts. The home collection is named `Notes` (`note-folders.ts`).
- **Sidebar sections.** One layout document `/api/documents/v2/layouts/notes`, parsed with zod (`notes-layout.ts`).
- **Per device only (not in Theorem):**
  - the Dockview layout (`theorem-ui:notes-workspace`);
  - page style (`theorem-ui:page-styles`);
  - class pin, hide and order (`lib/objects/prefs.ts`);
  - the library's last shape (`rememberLibraryShape`);
  - marginalia person notes (`lib/documents/ask-store.ts`).
- **What the backend already holds that Notes does not read.**
  - `crates/theorem-doc-store/src/note_links.rs` (backend worktree `claude/notes-standard-classes`, in origin/main history) projects the **authored links of each committed note revision** into the graph: `DocLinkOccurrence`, `DocLinkResolution` and `DocLinkProjection`.
  - Its parser (`note_markdown.rs:22-47`) recognises `LinkKind::{Wikilink, Markdown, Embed}` and `Syntax::{Wiki, Markdown}`, so `[[…]]` and `![[…]]` are already parsed server-side.
  - A grep of `rustyred-thg-server` found no HTTP or GraphQL reader named for these records. Whether `dataNeighborhood` returns them was not checked.
  - Notes' backlinks are computed in the browser instead (`connections.ts:27,132`).

---

## 4. Dependency inventory

"Used by Notes" means an import was found under `components/notes`, `components/objects`, `lib/objects`, the note libs, `context-actions` or `handlers/pdf`.

| Package | Version (package.json) | Used by Notes | Where / note |
|---|---|---|---|
| @milkdown/crepe, kit, react | 7.22.3 | yes | `note-editor.tsx`, `crepe-markdown.ts`, `note-tools.ts`, `block-syntax.ts`, `block-drop.ts` |
| @prosemirror-adapter/react | 0.5.5 | yes | `note-editor.tsx`, `block-syntax.ts`, `block-view.tsx` |
| prosemirror-autocomplete | 0.4.3 | no | Vault `handlers/markdown/wiki-suggest.tsx`. The ready-made `[[` and `@` trigger |
| @flowershow/remark-wiki-link | 3.4.0 | no | Vault `handlers/markdown/syntax.ts:13,44`; server `desktop/workspace/markdown.ts`, `rewrite.ts`; `lib/blocks` |
| @moritzrs/micromark-extension-ofm-callout (+ mdast-util) | 0.0.1 | no | Vault `syntax.ts:14-15` |
| remark-gfm, remark-math, unified | ^4.0.1, ^6.0.0, ^11.0.5 | yes | `lib/theorem/note-kinds.ts` |
| loro-crdt | 1.16.4 | yes | `lib/theorem/note-canonical.ts` |
| @codemirror/view; @uiw/react-codemirror | 6.43.15; 4.25.12 | indirect | Only through Crepe's code blocks; no direct import |
| @xyflow/react | 12.12.0 | yes | `object-graph.tsx`; also canvas |
| d3-force | 3.0.0 | yes | `object-graph.tsx` layout |
| @cosmos.gl/graph | 3.5.1 | no | Vault graph |
| @dagrejs/dagre, elkjs | 3.1.1, ^0.12.1 | no | — |
| @tanstack/react-table | 9.3.1 | indirect | `collection-block.tsx` through `components/data-table/table-hook.ts` |
| @tanstack/react-virtual | 3.14.21 | yes | `object-library.tsx`, `pdf-handler.tsx` |
| @tanstack/react-pacer | 0.24.1 | yes | `object-page.tsx` (body save debouncer) |
| @tanstack/react-query, react-router | 5.104.5, 1.170.45 | yes | throughout |
| @dnd-kit/core, sortable | 6.3.1, 10.0.0 | yes | `notes-panel.tsx`, `note-drop.ts`, `note-sections.ts`, `object-nav.tsx`, `object-board.tsx` |
| dockview-react | 8.6.1 | yes | `notes-workspace.tsx`, `notes-workspace-state.ts`, `notes-tools.ts` |
| @base-ui/react | ^1.9.0 | yes | panel, menus, pickers (through coss ui) |
| zustand | ^5.0.15 | yes | registries, page style, prefs, workspace store |
| zod | 4.6.7 | yes | `notes-layout.ts` |
| papaparse | 5.7.0 | yes | `embed-block.tsx` (csv) |
| react-pdf, pdfjs-dist | 11.0.0, 6.3.289 | yes | `handlers/pdf/pdf-handler.tsx:8,16` |
| beautiful-mermaid | ^1.1.3 | yes | `note-editor.tsx` preview |
| katex | ^0.19.1 | yes | `note-excerpt.tsx` |
| @chenglou/pretext | ^1.0.0 | yes, indirect | `handlers/markdown/document-markup.tsx` (margin note heights) |
| cmdk | 1.1.1 | no | — (the palette is the assistant-ui command-palette element) |
| fuzzysort; @tanstack/match-sorter-utils | 4.0.2; 9.2.6 | no | — |
| @tanstack/react-hotkeys | 0.16.0 | no | — |
| @fullcalendar/*, react-day-picker, date-fns | 6.1.22, 10.0.2, 4.4.0 | no | `components/blocks/query-calendar.tsx`, `data-table/ui/calendar.tsx`, `work/*` |
| @headless-tree/react | 1.8.0 | no | Notes folders are a hand-built tree on `ui/filesystem-item` |
| @puckeditor/core | 0.24.0 | no | — |
| @theoremharness/sdk | 0.6.0-alpha.11 (vendored tgz) | yes | `lib/theorem/client.ts:12`. The SDK lacks retire and restore, which go through `theoremJson` |
| yjs | absent | — | The handoff says not to add it beside Loro |
| obsidian (dev, types) | 1.14.4 | no | types only |

---

## 5. Verified gaps and contradictions

1. **Status documents disagree.**
   - `HANDOFF-2026-11-28.md:5-6` says "None of 1.2 is started". It lists OC-06, 07, 13 and 14 as not started and OC-04, 05, 12 and 15 as partial.
   - PR #187's body lists W01..W09 and OC-01..OC-15 as done.
   - The code has the 1.2 pieces: role material, the tool panes, the block registry, the collection block and context actions. Later commits add e2e scripts for OC-07, OC-12, OC-13 and OC-14 (bc5e0487, f5c23e5a, c3eca1a8, 263ede07).
   - These scripts were not run here. Whether they pass now is unverified.
2. **W06 is not complete on the graph.** W06 asks for right-click on "text/block/row/graph node". The shared menu is wired on the page, library rows, inspector connections, collection rows and the canvas, but `object-graph.tsx` has no context menu handler.
3. **W03's "agent" path was not found.** `blocksFor` and `insertBlock` are used only by `note-editor.tsx` and `notes-shelf.tsx`. No agent-side consumer of the block registry exists in `src`.
4. **Explore → Search can't find notes.** The tile opens the Cmd+K palette (`notes-explore.tsx:176-181`), and the palette lists threads, Go to and Settings, but no notes or objects.
5. **The sidebar spec and the nav differ.**
   - BASELINE v1.1 asks for Recent and Saved views in the sidebar. `ObjectNav` has neither. Saved views live only in the library's Views menu, and "Recent" exists only as the sort "Recently edited".
   - The Paper reference nav names Calendar and Explore. Calendar: not found. Explore is a tool pane, not a nav item.
6. **No Obsidian link grammar in Notes.**
   - There is no `[[` wikilink, `![[` embed, `#tag`, callout, `@` mention or block reference.
   - The W02 gate doc records that `[[` is written back as `\[\[` and `#tag` as `\#tag` in edited blocks.
   - All the parts already exist in this repo (Vault: `handlers/markdown/syntax.ts`, `wiki-suggest.tsx`, prosemirror-autocomplete, ofm-callout) and on the backend (`theorem-doc-store/src/note_links.rs`, which parses wikilinks and embeds per revision). Notes uses neither and derives backlinks in the browser from `/notes/<id>` links, embeds and title-substring "Mentions".
7. **Pages have two storage formats.** A note page is a Documents v2 Loro snapshot, with merge-on-conflict. A record's page is a `long_text` field written by `update_one`, with no merge. A port that wants one block model (Capacities objects with a body) has to choose.
8. **The note model is one block, not many.** The Loro canonical state is one paragraph holding all the Markdown. Block ids exist only on embed fences. Block links or transclusion need a block identity that is not there.
9. **Much state is per device.** The workspace layout, page style, class pin/hide/order, the library shape and marginalia person notes are kept in browser storage, not Theorem. Only the sidebar sections are in Theorem.
10. **Backend dependency is unmerged.**
    - Theorem PR #992 is still OPEN (checked with gh on 2026-11-29). Without it, `layouts/notes` answers 404 and the Agent notes and Trash lists answer 400.
    - Search over note bodies, `find_many search` and `includeRetired` are on `claude/notes-standard-classes`, which has no PR per the handoff.
11. **Not found in Notes:**
    - tags;
    - daily notes or calendar (Vault has daily-note settings);
    - templates;
    - duplicate;
    - hard delete of a note;
    - Markdown or Obsidian import and export of notes (only class and object JSON export, `theorem.object-classes/1`);
    - PDF highlights into notes;
    - general group-by (only Board columns);
    - property filters in the library UI (the API supports them);
    - an @-mention trigger;
    - note search in the command palette.
12. **Dates.** The page meta row shows no date, because Documents v2 summaries carry positions, not timestamps (`page-context.tsx:1`). Sorting by "Date created" uses positions.
13. **Small verified defects:**
    - Record origin is "Unknown" (`scoped.ts` `recordEntry` sets `origin: 'unknown'`).
    - The theme follows `.dark`, not `prefers-color-scheme` (`styles.css:365`).
14. **Unused component (left in place).** `NoteToolbox` (`note-toolbox.tsx:89`) is never mounted. Only its `BLOCKS` and `MARKS` lists are imported, by `notes-shelf.tsx:12`.
15. **Two graph stacks.** Notes' graph is @xyflow/react with d3-force. The Vault graph is cosmos.gl over Files v1 `/graph`. Files v1 also already serves `/links`, `/backlinks`, `/search`, `/tags` and `/properties` for folder vaults (`theorem_files.rs:76-81`), but only for files, not Documents v2.
