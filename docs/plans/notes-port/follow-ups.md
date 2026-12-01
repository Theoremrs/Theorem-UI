# Notes port: follow-up work

What remains after the Notes port PRs, as of 2026-11-30. The checklist
(`docs/plans/2026-11-29-notes-capacities-obsidian-port.checklist.json`) has
113 acceptance IDs: 6 done, 106 partial, 1 deferred (NP-SYNC-03, D14). Most
partial rows are partial only because their live check in the signed-in app
has not passed yet.

## 1. Close the live checks (largest item)

`scripts/e2e/notes-port.mjs` has a check for each of the 112 live IDs. The
first full run on the local stack (Theorem main-merge f5bc19f15b, UI 8eef1620)
reached 78 checks before the SSD filled and the stack stopped. 7 passed:
BASE-03, SEARCH-02, PROP-04, TYPE-05, QUERY-04, QUERY-10 and TMPL-02.

- The checks were written from the contract before the lanes landed. Some
  call routes the build does not have, and some wait on elements under
  labels the UI does not use. Reconcile each check with the routes and UI
  that were actually built, then make it pass. A rerun of BASE-02, NAV-01,
  LINK-01 and TMPL-01 on a warm stack fails the same way. A probe opening a
  note in the same session showed the editor, backlinks and graph working,
  so the waits are on selectors, not on a broken page.
- Known mismatches:
  - NP-TMPL-01 and NP-TMPL-03 create and list templates through
    `POST`/`PATCH`/`GET /api/schema/v1/templates`. The build keeps a template
    as a note or record with `template_for: <Class>`, found by the Files
    search `[template_for:Class]`, set as a class's default through
    `default_template` on the declaration, and applied through
    `POST /api/schema/v1/templates/{id}/applications` with `class` in the
    body.
  - NP-BASE-04 posts `/rest/objects` without the commonplace credential it
    needs (401 `commonplace_auth_required`). The restart half also needs a
    stack restart between the two runs.
- 34 checks never ran: NP-TASK-06 onwards (the rest of TASK, then MEDIA,
  CANVAS, SLIDES, SHARE, IO, AI, API and others).
- Run on an idle machine with disk to spare. The run fills logs and the
  store, and a cargo build in parallel slows the dev server enough to break
  timeouts. Model checks (AI-*, QUERY-11, MEDIA-05) need a catalog model with
  its credential set on the stack.

## 2. Backend halves still open

- NP-MODEL-02: `migrate_text_bodies` is never called, so existing records
  keep text bodies. Wire it into a one-time migration.
- NP-PROP-01: field types declared by a class wait on the schema registry.
- NP-TAG-03: tag colour has no backend.
- NP-MEDIA-01: per-page PDF extraction for search (NP-SEARCH-05). The
  `extract_pages` test is open too.
- NP-MEDIA-05: the catalog has no model that accepts audio, so a recording
  is stored but not transcribed. Add an audio-capable model to Theorem's
  catalog.
- NP-IO-01, NP-IO-03: `.canvas` to space and `.base` to view conversions on
  import and export.
- NP-IO-02: Capacities CSV collections and class creation on import.
- NP-AI-04: the server-side record when the agent's note tools touch a note
  has no test.
- NP-API-01: the seven note tools are wired with unit tests; no end-to-end
  tool test.
- NP-BLOCK-05: the several-document move needs
  `POST /api/documents/v2/transactions` in the UI's `moveBlocks` shape
  (be-model).

## 3. UI halves still open

- NP-TYPE-05 (D19): the four page layouts are built as settings. Pick the
  default from the renders in light and dark (an owner decision).
- NP-LINK-12: the cosmos.gl switch past 300 objects needs WebGL. Check it in
  the browser on the local stack.
- NP-QUERY-11: the describe-a-query panel has not been sent through a real
  thread.
- NP-API-01: the chat half needs the live stack.

## 4. Routes the app calls that answer with errors

Seen on every page load in the live run:

- `GET /api/files/v1/suggestions` answers 422 for an open note.
- `GET /api/publish/v1/site` answers 404 before a site is set up. Answer
  "no site" instead of an error.
- `GET /api/chat/v1/dictation/status` answers 404.
- Terminal workspace `GET .../terminals` answers 503, and the page throws
  `terminal.set_read_only is not a function` because of the stale
  terminal-wasm bindings (below).

## 5. Contract and SDK gaps

- `theoremJson` calls remain for routes the SDK does not describe:
  response-style list/get/update/delete/restore/revisions, reviews, imports,
  credentials, skill installations, project context, sessions, uploads,
  models and graphql. Describe them in the spec and move the calls to the
  SDK.
- Casing is inconsistent across the Notes routes. Block reads and REST
  reminders are snake_case while the Files feed and Files structs are
  camelCase (be-model and be-index recorded this as a deviation). Pick one
  per surface and record it in the contract.
- Recorded lane deviations to fold into
  `docs/plans/notes-port/contracts.md`:
  - be-model: block `text` keeps its ` ^id` suffix, and `heading_path` holds
    only the strictly enclosing headings. Provenance is `provenanceKind`.
    The agent is identified by an actor-head credential.
  - be-index: the routes added are `POST /templates/expansions` and the
    settings `alias_properties` and `autoUpdateLinks`. Weeks use ISO tokens.
  - be-classes: verbs, class extensions and data-view filters go through
    GraphQL rather than new REST routes. The Weblink preview uses Theorem's
    fetch with no `/api/link-preview/v1`.
  - Sharing UI: public page JSON carries `site: {title, search, graph}`, and
    search and graph read every page from the navigation because there is
    no search endpoint.
- be-publish: share trimming re-POSTs `/shares` and revokes the old share
  only when the id changes. Make share creation idempotent on the server.

## 6. Code cleanups in the port

- `resolve.ts` keeps a private entries cache. Move it onto `useNotePaths`,
  which needs the path index passed to the link API through context.
- `links.ts` keeps tolerant decoders for shapes the SDK now types. Use the
  SDK types directly.
- `publish.ts` `toObject` and the canvas casts work around SDK types. Remove
  them once the spec describes those shapes.

## 7. Defects outside the port

- Theorem main: the `record_form` test
  `a_record_created_in_the_database_is_named_in_its_form_and_read_back`
  fails on main too. The kernel note title is a system field with
  `is_ui_editable` false (commonplace `metadata.rs`, #1120), and main's CI
  does not run the server's lib tests.
- Theorem main: the `durable_vault` NodeQuery error.
- Theorem SDK: the `mods/claude` typecheck runs before its generated
  bindings exist in the SDK typecheck step.
- UI: the terminal-wasm bindings are stale. They cause tsc errors in
  `workbench-*`, `native-activity-drawer` and `terminal-screen`, and the
  runtime error above.
- UI tests:
  - `responses-section` renders without a QueryClient (3 tests).
  - `src/lib/documents/asks.test.ts` (18 tests, its recovery cases added by
    this port) and `table-search-sort` (1) fail in the full run, on an idle
    machine too, and pass alone (39 of 39). An earlier file leaks state into
    them. Find the leaking file by bisecting the run order.
  - The canvas-handler icons mock leaks into later files.
  - `src/lib/workbench/layout/local-store.test.ts` stops with
    `Export named 'RustyRedError' not found` in `@rustyreddb/browser`.
  - `thread-generation` and `live-block-view` interfere with each other.
- UI: `artifact-host` has an unresolved `readOutputs` call.

## 8. Environment

- The SSD's APFS container ran out of space during the live run. Plan the
  next run with the main-merge cargo target gone (retired with this PR) and
  room for the store and logs.
