# Notes port: backend contracts shared by the backend and UI lanes

This file is the agreement between the lanes that build the Notes port in parallel (plan: `docs/plans/2026-11-29-notes-capacities-obsidian-port.md`). The backend lanes implement these shapes in the Theorem repository; the UI lanes call them. When a backend lane has to change a shape, it records the change in its own report and the integration step reconciles both sides.

Conventions follow the existing Files API (`rustyred-thg-server/src/theorem_files.rs`, base `/api/files/v1`):
- Wire fields are snake_case. The generated SDK exposes them in camelCase.
- Every read takes `schema` (the vault schema string the UI already sends) and, where it is about one note, `path` (vault path, `<folder>/<title>.md`).
- Writes take `Idempotency-Key`. Content writes take `If-Match` (the content hash), as `PUT /content` does today.
- Errors use the existing Files error envelope and codes.

Until the SDK is regenerated (NP-BASE-03), UI code calls a new route through one function per route in `src/lib/theorem/notes-index.ts`, typed with the shapes below, so the switch to SDK methods touches one file.

## Files API additions (`/api/files/v1`)

### Resolution, `obsidian-resolve/3` (NP-LINK-02, NP-LINK-05, NP-LINK-07)

`GET /resolve?schema&target&from` keeps its current request. The response gains:

```json
{
  "schema": "...",
  "path": "Work/Plan.md",
  "entry_id": "doc:...",
  "matched": "path | name | alias",
  "alias": "Bob",
  "fragment": { "kind": "heading | block", "value": "Setup", "exists": true },
  "candidates": [{ "path": "Work/Plan.md", "entry_id": "doc:...", "title": "Plan" }]
}
```

- `path` is absent when the target is unresolved or ambiguous.
- `candidates` lists every tied match when the target is ambiguous (two or more), and is empty otherwise. A tie is never guessed.
- Order: relative path, vault path, shortest unique name (case-sensitive before case-insensitive), then aliases from frontmatter `aliases` and the declared aliases field.
- `RESOLVER_VERSION` becomes `obsidian-resolve/3`, so `reresolve_links` rebinds stored links.

### Links and backlinks (NP-LINK-03, NP-LINK-04, NP-LINK-07, NP-LINK-10, NP-BLOCK-03)

`FilesLink` (both `GET /links` and `GET /backlinks`) gains:

```json
{
  "kind": "wikilink | markdown | embed | related | property",
  "property": "project",
  "fragment_exists": true,
  "context": { "text": "the line around the link", "start": 12, "end": 29 },
  "from_entry_id": "doc:...",
  "resolved_entry_id": "doc:..."
}
```

- `kind: "property"` is a wikilink found in a frontmatter value; `property` names the key.
- `fragment_exists` is present when the link has a `heading` or `block`, and is false when the target lacks it.
- `context.text` is the source line with the link inside it; `start` and `end` are UTF-16 offsets of the link within `text`.

### Unlinked mentions (NP-LINK-06)

`GET /mentions?schema&path&limit` returns plain-text occurrences of the note's title or aliases in other notes, outside existing links and code.

```json
{ "schema": "...", "mentions": [
  { "path": "C.md", "entry_id": "doc:...", "title": "C", "line": 4,
    "text": "we shipped Project Alpha last week", "start": 11, "end": 24,
    "matched": "title | alias", "value": "Project Alpha" }
] }
```

Turning a mention into a link is a normal `PUT /content` with `If-Match`, done by the UI.

### Search (NP-SEARCH-01, NP-SEARCH-02)

`GET /search?schema&query&limit` keeps its request. Operators: `path:`, `file:`, `content:`, `line:(...)`, `block:(...)`, `section:(...)`, `task:`, `task-todo:`, `task-done:`, `tag:`, `[prop]`, `[prop:value]`, quoted phrases, `OR`, `-negation`, `/regex/`. `FilesSearchHit` gains:

```json
{ "entry_id": "doc:...",
  "matched": "title | alias | body",
  "blocks": [{ "block_id": "k3x9", "line": 7, "heading": "Setup", "text": "..." }] }
```

`block_id` is present when the block carries `^id`. The index persists and updates per revision rather than rebuilding per query.

### Tasks (NP-TASK-01)

- `GET /tasks?schema&status=open|done|all&path` returns `{ "tasks": [{ "path", "entry_id", "line", "text", "status": " " , "block_id", "due" }] }`. `status` is the checkbox character.
- `POST /tasks/status` with body `{ "path", "line", "status": "x", "expected_hash" }` ticks one item through a merged revision of its note and returns the new content hash.

### Property catalog (NP-PROP-01, NP-PROP-03)

- `GET /properties/catalog?schema` returns `{ "properties": [{ "name": "due", "type": "date", "count": 12 }] }`. Types: `text`, `list`, `number`, `checkbox`, `date`, `datetime`, `tags`, `aliases`, `link`. A note with a class takes its class's declared field type (D7); a note without one takes the tenant's type for that name.
- `PUT /properties/catalog/{name}` with `{ "type": "date" }` sets the tenant-wide type for unclassed notes.
- `POST /properties/renames` with `{ "from", "to", "dry_run": true }` returns `{ "plan_id", "changes": [{ "path", "before", "after" }] }`; repeating it with `"dry_run": false, "plan_id"` applies it as one authored revision per note and returns `{ "applied": n, "undo_plan_id" }`. Undo applies the inverse plan the same way.

### Tags (NP-TAG-03)

`POST /tags/rewrites` with `{ "op": "rename | merge | delete", "from": "#ml", "to": "#machine-learning", "dry_run": true }` returns the same plan shape as property renames, and applies the same way. Nested children move with their parent on rename.

### Daily, weekly and monthly notes; templates (NP-DAILY-01, NP-DAILY-05, NP-TMPL-02)

- `POST /periodic` with `{ "period": "day | week | month", "date": "2026-11-29" }` and an `Idempotency-Key` opens or creates exactly one note for that period and returns `{ "path", "entry_id", "document_id", "created": true }`. Concurrent calls for one period return the same note.
- `POST /periodic/appends` with `{ "period": "day", "date", "markdown" }` appends blocks to that note, creating it first if needed (NP-NAV-09, NP-API-01).
- Settings gain `periodic: { day: { folder, format: "YYYY-MM-DD", template }, week: {...}, month: {...} }` (the existing `daily_notes` setting maps onto `day`), `auto_update_links: true`, and `new_note_folder`.
- Template expansion at creation: `{{date}}`, `{{date:FORMAT}}`, `{{time}}`, `{{time:FORMAT}}`, `{{title}}`, with Moment-style tokens as Obsidian uses them.

### Renames rewrite links (NP-LINK-08)

No new route. When a document's title changes (its Files path changes), theorem-files plans and applies the same link rewrites a move plans, when `auto_update_links` is on. Each rewrite is an authored revision of the linking note and shows in the events feed.

### Foreign import and Markdown export (NP-IO-01, NP-IO-02, NP-IO-03)

- `POST /imports/foreign/plans` (multipart: `archive` zip, `preset: obsidian | capacities`) returns `{ "plan_id", "summary": { "notes", "folders", "attachments", "canvases", "bases", "properties", "unresolved_links" }, "warnings": [...] }`.
- `POST /imports/foreign/{plan_id}/applications` applies it, resumably, and returns `{ "import_id", "tag": "import/2026-11-29-..." }`.
- `POST /imports/foreign/{import_id}/undo` retires everything that import created.
- `GET /exports/markdown?schema&paths=a.md,b.md` (or `scope=all`) returns an Obsidian-compatible zip: Markdown with YAML frontmatter, attachments, `.canvas` files.

## Documents v2 additions (`/api/documents/v2`)

- Summaries (list and get) carry `created_at` and `updated_at` (NP-BLOCK-09).
- `GET /documents/{id}/revisions` lists `{ "revisions": [{ "revision", "at", "author": { "kind": "person | agent", "id" }, "summary" }] }`; `GET /documents/{id}/revisions/{revision}` returns that revision's Markdown and snapshot (NP-HIST-02). Restore is a normal revise with the old content.
- `DELETE /documents/{id}?permanent=true` removes a retired document for good, and `POST /trash/emptying` removes every retired document (NP-HIST-01, D15: never automatic).
- `GET` and `PUT /layouts/workspace` hold one revisioned workspace document per person: `{ "revision", "active": "default", "layouts": { "default": { "dockview": {...}, "views": {...} } }, "preferences": {...}, "history": [{ "entry_id", "at" }] }` (NP-NAV-05, NP-NAV-06, NP-NAV-08). Same If-Match pattern as `layouts/notes` on #992.

## Publishing (`/api/publish/v1`, NP-SHARE-01, NP-SHARE-02)

- `POST /shares` with `{ "object_ids": ["doc:A"], "include": ["doc:B"] }` returns `{ "share_id", "url", "objects": [...] }`. `GET /shares/{id}/references` lists what the shared objects link to, for the dialog's trim step. `DELETE /shares/{id}` revokes, cascading to included objects not shared some other way.
- `GET /site` and `PUT /site` hold `{ "title", "slug", "home", "entries": ["Folder/", "Note.md"], "navigation": "folders | explicit", "search": true, "graph": true }`.
- `POST /site/plans` returns `{ "plan_id", "added": [...], "changed": [...], "removed": [...] }`; `POST /site/publications` with `{ "plan_id" }` publishes exactly that plan.
- Public, unauthenticated: `GET /public/shares/{share_id}/{entry_id}` and `GET /public/sites/{slug}/{path}` return `{ "title", "html", "markdown", "links": [{ "href", "published": true }], "navigation": [...] }`. Links to unpublished pages come back with `published: false` and render as plain text.

## Canvas (`theorem-canvas`, `/api/spaces/v1`, NP-CANVAS-01..05)

- The existing per-object mutation route gains `connect`, `restyle_edge`, `label_edge` and `disconnect` mutations (edge `from_side`, `to_side`, `from_end`, `to_end`, `color`, `label`, per JSON Canvas 1.0), and a `group` object type with `label` and `background`. All go through the same authority rules.
- `GET /spaces/{id}/jsoncanvas` exports, and `POST /spaces/jsoncanvas/imports` imports, preserving node order, ids and unknown keys.

## DOM contract between UI lanes

The editor lane renders a wikilink or `@` mention as:

```html
<a class="note-link" data-note-link="Project Alpha#Setup" data-entry-id="doc:..." data-resolved="true|false|ambiguous" href="/notes/<documentId>#Setup">Project Alpha</a>
```

The navigation lane attaches hover peek, the peek key and open-target modifiers to `a.note-link` and to `a[href^="/notes/"]`, so neither lane edits the other's files.

### Reminders: listing an object's reminders (NP-TASK-06)

- `GET /api/reminders/v1/reminders?object_id=<id>` returns `{ "reminders": [{ "id", "object_id", "field", "at" }] }`, the object's pending reminders, so a reopened page shows its reminder and Cancel. It sits beside `POST /api/reminders/v1/reminders` and `DELETE /api/reminders/v1/reminders/{id}` in the Tasks section of the wave-2 contract, with the same item shape as the create answer.
