# Live blocks

Live blocks are code, queries and agents that run inside a folder's notes,
plus tool files and HTML apps that run on their own (plan D9, D13). This page
covers what a person writes, how it runs, and what the code needs from the
rest of the app. The code is in `src/lib/blocks/`, `src/components/blocks/`
and `src/server/desktop/blocks/`. Mentions and per-day formulas, the Embark
layer, have their own page: [embark.md](embark.md).

> **Status.** Live fences (`.live`, `query` and `agent`, with their pinned
> output) were an extension of the Markdown editor, which was removed when the
> editors were consolidated on Editor.js (2026-12-16). They do not run in notes
> today: a note is an Editor.js page, and nothing in a note draws or runs a `.live`
> fence.
> Whether live blocks will be built into notes has not been decided. The
> sections on fences, pinned output and "In the editor" describe how they
> worked, and are kept as the record of that design. Tool files, HTML apps,
> TypeScript Apps, App databases and shared state are unaffected and run today.

## What the app registers

`src/lib/blocks/index.ts` exports what the app registers with the handler
registry. Nothing registers these on its own.

- **`blockHandlers`**:
  - `tool`: `.tsx` files, priority 60. The code editor (40) stays available
    in "Open with".
  - `html-app`: `.html` and `.htm` files, priority 60.
  - `html-folder`: folders, priority 10. The handler's match input does not
    list a folder's files, so every folder matches. A folder without
    `index.html` says so in its panel.
  - The tool and HTML app handlers create new files from a template that
    declares nothing.
- **`liveBlocksExtension`**: gone. It was a `MarkdownExtension` for Crepe (the
  `live_block` node, its input rule and `InsertLiveBlock` command, and a React
  node view), and went with the Markdown editor. Notes register nothing for
  live fences.
- **`blockCodeExtension`**: a `CodeExtension`. For TypeScript and JavaScript
  files it adds two things:
  - last-run values at line ends;
  - a Run control in the toolbar. The file runs as a tool once Run is
    pressed, then reruns when it or what it reads changes.

  Other files get nothing, and the tool views never load for them. Python
  needs host execution, which comes with runs (plan Phase 5).

Each view loads with `React.lazy` the first time it is needed. Registering
the code extension does pull in `@codemirror/state` and `@codemirror/view`,
because `extensions` is synchronous.

## The format

Everything stays readable Markdown, in git, in other editors and for agents.
`src/lib/blocks/format.ts` still parses and writes this format; no editor in
the app reads it for a note today (see the status note above).

### Tool files and embeds

A `.tsx` file is a tool: one cell whose default export is the component it
renders. `![[Tools/Habit tracker.tsx]]` in a note embeds the tool. The
Markdown handler shows an embed as the target's card at zoom 0.5. That is
above `LIVE_ZOOM` (0.4), so an embedded tool always runs. On a canvas, a card
zoomed out below 0.4 shows the tool's last snapshot instead.

### Live fences

A fenced code block is live when its info string has a `{…}` attribute block
with the `.live` class. The attribute block is the one Pandoc, Quarto and
remark-attr use, parsed with `md-attr-parser`.

````md
```tsx {.live #streak}
habits.filter((row) => row.done === 1).length
```
````

- **The language** decides what runs the block:
  - `ts`, `tsx`, `js`, `jsx`, `typescript` and `javascript` are code;
  - `query` is a query block;
  - `agent` is an agent block;
  - any other language marked `.live` stays as written, and its view says
    nothing runs it.
- **`#id`** names the block. Other blocks read its value by that name, and
  a code block's name must be a JavaScript identifier for that to work. An
  unnamed block runs, but nothing can refer to it. When two blocks share a
  name, the first keeps it.
- **Other `key=value` attributes** are kept, and nothing reads them yet.
- **A fence without `.live`** is an ordinary code block.

The fence is kept byte for byte. The transformer slices each live fence from
the source with micromark's positions, inside lists and quotes too. The node
keeps that text in its attributes, so an edit rewrites only the fence that
changed. `src/lib/blocks/format.test.ts` checks the round trip for every
fence form.

### Pinned output

A reader without Theorem sees a pinned result, as Markdown between markers
after the fence:

````md
```tsx {.live #streak}
habits.filter((row) => row.done === 1).length
```

<!-- theorem:output #streak -->

`4`

<!-- /theorem:output -->
````

Pin output writes the current value (a GFM table for rows and query results,
otherwise inline code or a sentence). Update pin replaces it, and Unpin
removes it. A block needs a name before it can be pinned. The pinned output
shows in the editor while a block is not running.

### In the editor

This is how it worked in the removed Markdown editor. Notes do not do this
today.

Type a fence opener with its attribute block and then a space, such as
` ```tsx {.live #name} `. (A space typed straight after the language
makes an ordinary code block first.) Each block shows:

- its language and name (editing the name rewrites the fence's `#id` and the
  pinned output's marker);
- its status, Run, Pin output, Unpin and Hide code;
- its source in CodeMirror, then its result.

In an untrusted folder a block shows its source and the trust control.

That editor saved through the Markdown handler's debounced save. The block
session reads the saved file, so until that save lands, a block whose name
was just changed showed no result.

## Code blocks and tools

A code fence or a tool file is one cell, compiled for
`@observablehq/runtime`.

- **Top-level declarations** become the cell's values. Other blocks read a
  named block's value by its name, as a variable.
- **A block ending in an expression** shows that value.
  `display(value)` shows more values. React elements render, and anything
  else is shown with `object-inspect`.
- **Top-level `await`** works, and so do imports listed in the import map
  (below).
- **A tool's `export default`** component renders. Other exports are
  unwrapped into plain declarations.
- **Builtins:**
  - `display`;
  - `files`: `text`, `json`, `csv`, `bytes`, `list`, `write`;
  - `state(name)`: a collection with `get`, `set`, `delete`, `keys`,
    `entries`, `snapshot`, `subscribe`, and `use()` as a React hook;
  - `run("agent:#id")`;
  - `invalidation`.

  Any other free name is another block's `#id`.

Compilation runs in a Web Worker. Sucrase strips types and JSX and keeps
every line where it was. notebook-kit finds the cell's inputs and outputs.
acorn and magic-string add the `__trace` calls behind last-run values. The
compiled module is cached by the SHA-256 of the compiler version, the import
map and the source:

- in the page;
- in the workspace's app data (`compiled/<key>.json`, through the
  `compiled` route).

So a block compiles once per source on each machine.

## Declarations

A block reaches exactly what it declares, and nothing without a declaration.
Code blocks and tools declare in leading comments:

```ts
// uses: files.read("Data/habits.csv"), state("habits")
// uses: net("api.weather.gov")
```

HTML apps declare in their entry page:

```html
<meta name="theorem:uses" content='files.read("Data/*.csv"), state("habits")' />
```

The list is parsed with acorn as JavaScript call expressions:

| Declaration                | Allows                                                           |
| -------------------------- | ---------------------------------------------------------------- |
| `files.read("Data/*.csv")` | reading and listing matching workspace paths (picomatch globs)   |
| `files.write("Log.csv")`   | writing matching paths                                           |
| `state("habits")`          | the `habits` collection in the workspace's state document        |
| `db("records")`            | the App's `records` graph database, kept in this browser         |
| `net("api.example.com")`   | `fetch` to `https://api.example.com` (the frame's `connect-src`) |
| `run("agent:#weekly")`     | asking for a run of the agent block `#weekly`                    |

Paths stay inside the folder (no leading `/`, no `..`). The page checks every
call against the declarations, parsing each argument with zod.

**Pure and effectful.** A block that declares `files.write`, `net` or `run`
is effectful. It runs only when someone presses Run, and shows "Waiting for
Run" until then. After its source or inputs change it shows "Changed since it
ran". Every other block is pure: it recomputes whenever something it reads
changes, a file it declared or a block it names. Edit `Data/habits.csv` and
only the blocks that read it recompute.

## Query blocks

A query block's body is YAML. The schema borrows Obsidian Bases' `filters`,
`formulas`, `properties` and `views`, and adds `from`. It promises no
compatibility with Bases.

````md
```query {.live #recent}
from: Data/habits.csv
filters: 'done == 1'
formulas:
  hours: 'minutes / 60'
views:
  - type: table
    order: [date, habit, formula.hours]
    sort: [{ property: date, direction: DESC }]
    limit: 3
    summaries: { minutes: Sum }
```
````

- **`from`** is one of:
  - a CSV, TSV or JSON file or glob, one row per record;
  - a glob of notes, such as `Projects/**/*.md`: a row per note, its
    frontmatter as fields;
  - another block, `'#id'`: its rows;
  - `mentions`: this section's mentions;
  - `{ mentions: Heading }`: another section's mentions (see
    [embark.md](embark.md)).
- **`filters`** is an expression, or `and`, `or` and `not` lists of them.
- **`formulas`** are named expressions, read as `formula.name`.
- **`properties`** set display names.
- **`views`** is a list of views, a table by default:
  - `type`: `table`, `list` or `calendar` (FullCalendar);
  - `name`, `filters`, `order`;
  - `sort` and `groupBy` (`direction` ASC or DESC);
  - `limit`;
  - `summaries`: Bases' names, such as `Sum`, `Average`, `Median`, `Range`,
    `Earliest`, `Checked` and `Unique`;
  - `date`: a calendar's date property.

**Expressions** are JavaScript run in QuickJS, never in the page's realm.
Each task gets a 2-second deadline and 64 MiB. A bare name reads the row's
field, and a missing one is `undefined`. Expressions can use:

- `note.`, `formula.`, `mention.` and `this` (the note the block is in);
- `file.` (`name`, `path`, `folder`, `ext`, `size`, `mtime`, `tags`,
  `links`, `hasTag()`, `inFolder()`, `hasLink()`);
- `today()`, `now()`, `date()`, `addDays()`, `daysBetween()`, `list()`,
  `number()` and `sum()`.

A query's value is its views and the first view's rows, so another block can
use it.

## Agent blocks

````md
```agent {.live #weekly}
prompt: Summarize this week's habits in two sentences.
inputs: ["#streak", Data/habits.csv]
trigger: manual
output: Reviews/Weekly.md
```
````

- `prompt` is required.
- `inputs` are block names or workspace paths.
- `trigger` is `manual` (the default) or `{ schedule: "<cron>" }`.
- `output` is where the run writes its result.

The view shows the prompt, the inputs, the trigger and the latest result. Run, and `run("agent:#weekly")` from a block that
declared it, record a request through `src/lib/blocks/runs.ts`. Agent runs
come in plan Phase 5. Until then the result says that nothing ran, and
Phase 5 replaces the requester (`setRunRequester`).

## Trust

A folder's blocks run only once the person trusts the folder.
`WorkspaceClient.setTrusted` keeps trust in app data, never in the folder,
and folders start untrusted. Until a folder is trusted:

- a note's blocks, a tool and an HTML app show their source and a "Trust
  this folder" control;
- the code editor's Run becomes "Trust this folder to run";
- the block listener answers `403` for the folder's cells and apps;
- the compile store refuses writes;
- app links are not issued.

## The sandbox

**Frames.** Every block runs in its own `<iframe sandbox="allow-scripts">`
without `allow-same-origin`, so its origin is opaque.

**Documents.** Its document comes from the block listener, a second
`Bun.serve` on `127.0.0.1:<THEOREM_BLOCK_PORT>`, which is another origin from
the app. The listener:

- answers only requests that name its own host, so a DNS-rebound name gets
  `403`;
- answers only `GET` and `HEAD`;
- serves:
  - `/cell/<ws>/<key>`: a cell's document;
  - `/compiled/<ws>/<key>.js`: its module;
  - `/__runtime/*`: the sandbox runtime;
  - `/vendor/*`: vendored modules;
  - `/app/<token>/<path>`: HTML apps.

**Policy.** Each document gets a Content-Security-Policy:

- `default-src 'none'`;
- scripts only from the listener's runtime, its vendored modules and the
  block's own module, plus the inline import map by hash;
- `connect-src` only for the hosts the block declared with `net`;
- `frame-ancestors` set to the app's origin.

**The bridge.** The frame and the page talk JSON-RPC over a
`MessageChannel`. Only the frame's own window can ask for the port, and only
once. A frame that loads a second document (its code navigated it) is cut
off, and its view offers Reload. Blocks never reach the host bridge.

**Last-run values.** Each top-level value a code block or tool produced is
kept by the SHA-256 of its exact source (`last-run/<hash>.json`). The code
editor shows each value at the end of the line that produced it. An edited
line shows nothing until the code runs again.

**Snapshots.** A frame sends a static copy of itself once it settles after a
change, up to 512 K characters. The copy keeps:

- the document's `<style>` elements;
- form values;
- canvases, as images.

It drops scripts, and stylesheets loaded from elsewhere are not in it. The
page sanitizes it with DOMPurify and keeps the latest 64 in memory, until the
app reloads. A card far out shows the snapshot in a frame with an empty
sandbox, under a policy that loads nothing.

## HTML apps

An `.html` file, or a folder with `index.html`, opens as an app.

- **Loading.** The panel asks the local server for a link to the app
  (`POST /desktop/blocks/app-token`). The link carries a signed token naming
  the workspace and the app's folder. It lasts 12 hours and dies with the
  server; the panel renews it every 6. The listener serves the folder's files
  under that token, never hidden files and never anything above the folder.
- **Pages.** HTMLRewriter reads each page's `theorem:uses` declarations,
  which decide its policy. It adds the import map and the bridge script.
- **The bridge.** The page gets `window.theorem` once `theorem.ready`
  resolves:
  - `theorem.files` (`text`, `json`, `csv`, `bytes`, `list`, `write`);
  - `theorem.state(name)`;
  - `theorem.db(name)`, for a conversation App (see [App databases](#app-databases));
  - `theorem.run(target)`;
  - `theorem.presentation`: `now()` is where the frame is shown (`mode`: `inline`,
    `panel` or `expanded`) and the CSS pixels it may fill (`width`, `height`), and
    `onChange(listener)` hears each change, returning what stops it. The same
    values are on the root as `data-theorem-presentation`,
    `--theorem-available-width` and `--theorem-available-height`; a change never
    reloads the page.

  Everything the page reaches is checked against the entry page's
  declarations.

- **A new revision.** An artifact's App whose source is changed runs again in a
  new frame, hidden until ready, which then takes the old one's place; a change
  that fails leaves the old frame as it was. The page waits to swap while a
  pointer drag or text composition is active and for 3 seconds after the
  person's last change in a form field, so the old revision's own save timers
  can finish first; a new revision therefore shows up to 3 seconds after the
  person stops typing, and an App that saves later than 3 seconds after the last
  change can lose that one save (not the text on screen). `contenteditable`
  areas and fields in an open shadow root hold the swap while typed in but are
  not carried over; a closed shadow root cannot be seen at all. The page relays
  the person's place in form fields from the old frame to the new one (changed
  fields, focus, caret, scroll; never password, file or hidden inputs), reading
  only its shape and size. A new revision with no `theorem:readiness` tag takes
  over only once its document has loaded; it has about two seconds more to
  register an adopter. Fields are restored before the swap: it waits up to two
  seconds for ones not rendered yet, and nothing is set after that. A field is
  matched by its id, its name or a label no other has, never by position alone;
  a checkbox, radio or field in a row whose words changed is left alone.
  Restoring fires the new App's `input` and `change` handlers for fields the old
  revision already committed, and `input` only for text fields the person had
  not committed yet (firing that one `change` when the person leaves that field,
  presses Enter in it, or submits its form, unless the browser already sent one;
  if the keyboard could not be given back to the field, it stays uncommitted
  until the person touches it, though an App that moves focus asynchronously
  after startup can still blur and commit it, and leaving a restored field for
  something outside the page in those 3 seconds delivers `change` just after the
  App's own `blur` handlers). For 3 seconds after the last restored field (or
  until the person acts), host writes (`state`, `files`, `db` changes,
  capability and compute actions) are dropped or refused, not delayed; this
  includes writes that have nothing to do with the restore, and the App is not
  always told. Fields an App replaces itself after the person changed them are
  not carried, unless it registers `theorem.handoff`. Everything else the App
  holds, canvas and game state included, starts again unless it registers
  `theorem.handoff.registerExporter` and `registerAdopter`
  ([the contract agents read](../../src/lib/artifacts/capabilities/records.ts),
  `library:@theorem/ui`, section `revisions`).

- **Running.** An app runs when it is opened: opening it counts as the Run.
  A change to any file in its folder reloads it.
- **One page.** An app is one page. Following a link to another of its pages
  loads a second document, which is cut off, as for any block. Route inside
  the page instead, with the History API or hash changes. Inline scripts and
  styles are allowed.

## Shared state

Each workspace has one Automerge document, `state.automerge` in its app
data. Each `state("name")` collection is a set of `state:[collection, key]`
entries in one flat map (`src/lib/blocks/state-codec.ts`), so two replicas can
write different keys of a collection without racing to create it.

- The page keeps a replica (`src/lib/blocks/state.ts`). Reads are local.
- Local changes go to `POST /desktop/workspace/<id>/state`.
- Other views' changes arrive over `state-events`, and merge in any order.
- The server saves the document after a burst of changes, and when the
  workspace closes.

**Phase 7.** Sync and the phone replace the transport, `StateTransport`,
with one over Documents v2, and the state document follows the workspace's
replication policy (D12). The replica, the bridge and blocks stay as they
are. Until then, state stays on this machine.

## App databases

A conversation App that declares `db("records")` keeps a graph database: nodes
with labels and properties, and edges between them.

```html
<meta name="theorem:uses" content='db("records")' />
<script>
  theorem.db('records').then((db) => {
    db.subscribe({ method: 'queryNodes', args: { label: 'Org' } }, (orgs) => {
      // now, and again after any commit that changes the result
    })
    db.mutate({
      upsertNodes: [
        { id: 'org:a', labels: ['Org'], properties: { name: 'Alder' } },
      ],
    })
  })
</script>
```

- **The calls.** `mutate(batch)` commits one batch atomically. `getNode`,
  `getEdge`, `queryNodes` and `neighbors` read the graph. `query(cypher,
params)` runs read-only Cypher. `subscribe(read, next)` keeps one of those
  reads current. A failure is a `DbError` with the database's own `code`, such
  as `cypher_write_unsupported`, or `owner_record` for a record another owner
  keeps (a `ControlEvent` label, a reserved ID such as `statement:…`, or an
  `_rr_` metadata key). `ownership` is an ordinary property here: no other
  subsystem keeps records in an App's database.
- **Where it lives.** The database is Rusty Red's canonical engine
  (`@rustyreddb/browser`, built from Theorem's `rustyred-thg-browser`) in a
  worker of the page. It is one `.RR` file in the origin private file system,
  the same format and Cypher engine as the native database. A sandboxed
  frame has no storage, so each call crosses the bridge and is checked against
  the declaration first (`bridge.ts`, `app-db.ts`).
- **It belongs to the App, not a revision.** Its directory is named by the
  App's document id. A new revision of the App reads the records the last one
  wrote, and two views of the App on one page share one database: a write in
  one reaches the other's subscriptions.
- **A saved revision reads only.** A pinned revision in the conversation sees
  the App's records as they are now, and its `mutate` fails with `read_only`.
- **This browser only.** The records do not sync. `state(name)` is still the
  choice for data that must follow a person to another device.
- **Several tabs.** Tabs showing the same App use one database. One tab holds
  its file and the others reach it through that tab; when it closes, another
  takes over.
- **History.** Every commit is kept as a past version for 90 days unless the
  declaration says otherwise: `db("records", { historyDays: 365 })`, any
  number of days, zero or more; two different windows for one name are a
  declaration error. The current records are always kept. Each opening of
  the App compacts a database once, when it holds versions more than a day
  past the window its current source declares, cutting them and reclaiming
  their space; a saved revision never compacts. `inspect()` reports the
  window as `historyDays`.
- **Not yet.** Full-text search is not in the browser database. Folder HTML
  apps, cells and page modules have no `db`.

`bun run e2e:app-db` runs this in headless Chromium without a Theorem server,
and with `--built` against a production build.

## TypeScript Apps

A conversation App can be written as TypeScript files instead of one page of
script. It is still one HTML document with one revision history: the page
carries its source files as scripts a browser does not run.

```html
<meta name="theorem:uses" content='db("records")' />
<div id="root"></div>
<script type="text/theorem-source" data-path="main.tsx">
  import { createRoot } from 'react-dom/client'
  import { Table } from './Table'
  await window.theorem.ready
  createRoot(document.getElementById('root')!).render(<Table />)
</script>
<script type="text/theorem-source" data-path="Table.tsx">
  export function Table() { return <table /> }
</script>
```

- **The form.** Each file is a `text/theorem-source` script with a
  `data-path`: `.ts`, `.tsx`, `.js`, `.jsx`, `.css` or `.json`, relative, in
  folders if wanted. The App starts from `main.tsx` (or `.ts`, `.jsx`, `.js`),
  or from the file marked `data-entry`. Files import each other by relative
  path, import browser-compatible npm packages, or import HTTPS ES modules.
  [The import map](#the-import-map) is an offline fast path for Apps, not a
  list of permitted components or packages. A page with no such scripts is a plain HTML App, as before
  (`app-source.ts`).
- **Dependencies.** Add a virtual `package.json` source with ordinary
  `dependencies` to pin package versions (for example
  `{"dependencies":{"@luma.gl/core":"9.2.3"}}`). Explicit version imports
  (`@luma.gl/core@9.2.3` or `npm:@luma.gl/core@9.2.3`) and HTTPS ESM URLs work
  too. npm packages use esm.sh's browser builds; React dependencies resolve
  through the App's own React choice. Build and check share cached responses,
  but only exact versions or immutable URLs pin direct dependencies across
  page loads; transitive ranges are not a saved lockfile. Unversioned
  packages can change on a later page load. Dependencies are fetched by the
  host while building; the frame's declared network policy is unchanged.
- **Build.** When the page is hosted, esbuild-wasm bundles the files and what
  they import into one module, which replaces the source scripts and runs
  last in the body. Imported `.css` becomes a style element. Types are erased,
  not checked. A file that does not build is a problem at its line
  (`export.ts` `bundleAppSources`, `hosted-app.ts`).
- **Check.** tsrs, the Rust port of the TypeScript compiler, checks the same
  files in a worker that loads when an App with source is first shown
  (`app-check.ts`, `app-checker.ts`). The check is strict. It knows React,
  and `window.theorem` exactly as the bridge gives it: those declarations are
  written from `sandbox/app-bridge.ts` by `bun scripts/app-declarations.ts`,
  and a test fails when they are stale. External module declarations are read
  from the metadata on the same module response used for the build, including
  their transitive type imports. Missing declarations or failed fetches are
  reported, never hidden behind a wildcard `any` module. The import map's
  existing other modules remain untyped. An App runs whether or not its check passes; the check and the
  build are separate facts about a revision.
- **Running.** What the App throws and does not catch is sent to the page
  (`frame.error`), which traces it through the bundle's source map to the
  file and line that threw (`app-trace.ts`). The page carries that map,
  holding the App's own files only.
- **Problems.** Build errors, type errors and what the App threw are listed
  above the App with their file and line. **Ask to fix** adds a reference to
  that revision with the problems, for the next turn
  (`appRepairReference`, `app-problems.tsx`).
- **Click to source.** Each element a built App renders carries
  `data-theorem-source`, the file, line and column that wrote it
  (`Table.tsx:26:13`). The App's JSX runtime adds it from the place esbuild
  passes to `jsxDEV`; nothing is written into the App's source. A selection
  or click in the App sends the nearest one, so **Ask about selection** tells
  the agent which element of which file was pointed at.
- **Changing an element.** Pointing at an element shows it above the App:
  its tag, its place, and what its source writes as plain text, which is its
  text when that is all it holds and each attribute written as a string.
  **Apply to source** rewrites that one element in its file and saves the App
  as its next revision; the rest of the page is left exactly as written
  (`app-edit.ts`, `app-element.tsx`). An attribute or child written as code is
  not offered: that change is the agent's, with the selection.
- **Editing.** **Edit source** opens an App built from source one file at a
  time, in tabs, with the whole page as the last tab. A plain HTML App is
  edited as one page.
- **A revision that does not build** leaves the last one that built running,
  with its problems above it. A plain HTML revision replaces the frame at
  once, as before.

- **The agent checks an App.** The page declares the client operation
  `app.check` on every send, so the turn has a tool that builds an App, checks
  its types and runs it off screen, and returns its problems and the text it
  showed (`app-operations.ts`, `app-inspect.ts`). It takes a draft's HTML or a
  published App's document id. The run retains the App's declared network
  access, keeps its state in the frame and gets an empty in-memory database.
  With `design: true`, it also measures the live sandbox DOM at 1024 × 768
  before removing the frame and returns `design`: either `status: measured`
  with a Design Feedback report, or `status: unavailable` with a reason. The
  report separates standards from design targets and diagnostics, localizes
  findings by element/source, and reports unknowns and omitted findings. This
  uses the same portable collector and evaluator as `packages/design-feedback`.
  It is opt-in; `runMs: 0` cannot measure a rendered design. At most 300
  elements are measured and 40 findings are returned, with coverage stated explicitly.
  Measurements are sandbox-reported DOM evidence, not independent pixel proof.
  `picture: true` remains an approximate snapshot reconstruction that omits the
  App's fonts; use the Design Feedback browser capture CLI for screenshot diffs.
  An agent reached through the existing client-operation bridge can request
  this option while checking an artifact; it does not require a new operation.
  `docs/plans/agent-app-feedback.md` has the rest.

`bun run e2e:app-ts` runs this in headless Chromium without a Theorem server,
and with `--built` against a production build.

## Export

A tool's Export writes `Exports/<name>.html`. It is one page that runs
anywhere, made with esbuild-wasm in the page. It holds:

- the tool, the sandbox runtime and the vendored modules;
- copies of the files and state collections the tool declared;
- the same policy a block frame has.

`files.write` and `run` are refused in an export.

## The import map

Blocks import only what the import map lists. The listener serves those
modules from the app itself, so nothing in a block reaches a CDN:

- `react` and `react/jsx-runtime` 19.3.1;
- `react-dom/client` 19.3.1;
- `json-rpc-2.0` 1.8.1;
- `object-inspect` 1.13.4;
- for notebooks ([notebooks.md](notebooks.md)):
  - `d3` 7.9.0 and `d3-dsv` 3.0.2;
  - `htl` 1.0.0;
  - `@observablehq/plot` 0.6.19, built against that `d3`;
  - `@observablehq/inputs` 0.12.0;
  - `@observablehq/runtime` 6.1.0;
  - `@observablehq/notebook-kit/runtime` 2.7.1.

They are exact-version esm.sh builds vendored by
`scripts/vendor-block-modules.ts`. Notebook Kit's library imports d3, Plot,
htl and Inputs from jsDelivr URLs. The script's `ALIASES` send those URLs to
the vendored build of the same package. A dynamic import of anything else
outside esm.sh becomes a rejected promise that names the URL, so nothing
reaches the network. That script writes:

- `src/lib/blocks/vendor/files/**`;
- the import map with each file's `integrity`;
- each file's source URL and integrity, in `vendor/manifest.ts`.

To add a module, add its specifier and exact esm.sh URL to `ENTRIES`, then
run `bun scripts/vendor-block-modules.ts`. Changing the map changes every
compile key, so blocks compile again.

## The web deployment

The block listener's handler, `createBlockHandler`, is a plain function. The
web deployment still needs:

- a block origin of its own, a separate subdomain, that mounts the handler
  with the same sandbox and policies;
- the compile store, last-run values, state and app tokens behind the web
  deployment's workspaces;
- a `StateTransport` over sync (Phase 7).

Pure blocks then run in a phone browser. Effectful ones wait for remote runs
(Phase 5).

## Where the code is

| Concern                | Files                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Format and round trip  | `src/lib/blocks/format.ts`                                                                                                                                   |
| Compile and cache      | `compile.ts`, `compile.worker.ts`, `compiler.ts`, `vendor/`                                                                                                  |
| Graph and sessions     | `runtime.ts`, `session.ts`, `sessions.ts`                                                                                                                    |
| Queries and formulas   | `query.ts`, `embark.ts`, `formulas/`                                                                                                                         |
| Sandbox                | `executor.ts`, `bridge.ts`, `sandbox/`, `src/server/desktop/blocks/`                                                                                         |
| TypeScript Apps        | `app-source.ts`, `app-check*.ts`, `app-checker.ts`, `app-trace.ts`, `app-edit.ts`, `app-inspect.ts`, `app-operations.ts`, `check/`, `scripts/e2e/app-ts.mjs` |
| App databases          | `app-db.ts`, `app-db.worker.ts`, `sandbox/db.ts`, `scripts/e2e/app-db.mjs`                                                                                   |
| State, last run, trust | `state.ts`, `last-run.ts`, `trust.ts`, `src/server/desktop/blocks/state-document.ts`, `store.ts`                                                             |
| Views                  | `src/components/blocks/`                                                                                                                                     |
| Routes                 | [workspace-routes.md](../desktop/workspace-routes.md)                                                                                                        |
| Fixtures               | `test/fixtures/blocks/`: `Today.md`, `Tools/Habit tracker.tsx`, `Data/habits.csv`                                                                            |
