# The authoring path: what an artifact turn actually gives the model

Measured 2026-12-02 against the stack at **http://localhost:3108**, by signed-in
requests to that stack (UI 3108 → Nitro proxy → Theorem API 8402), and by
running this worktree's own send code. No model turn was made for this trace;
nothing in the live lane was restarted. Line references are the sources as they
stood when written (Theorem-UI `5255ad71`, Theorem `b90840a584`).

## Verdict

On that stack, an artifact turn loses the framework contract twice before the
model sees anything:

1. **The UI drops it.** `clientSurfaceTurnOptions()` puts 51 capability record
   ids on the send (`src/lib/theorem/client-surface.ts:40-43`). The pre-registry
   backend refuses the field, and the compatibility fallback rewrites the body
   without it — `src/lib/theorem/send-recovery.ts:60-76`, the drop at **:69**,
   retried only for a first send at **:218-231**.
2. **The backend that accepts the retry has no contract to give.** The API
   process behind 3108 is the pre-registry build: it has no
   `ClientSurface.capabilities` field, no `/api/artifacts/v1/**` routes, no
   capability index in the turn's tool catalog, and its instructions for
   authoring are the two `write_app`/`read_app` tool descriptions of that build.

So the model is asked to build a durable, explorable artifact by a build that
never heard of the artifact registry, from a turn that explicitly declares the
page can show nothing. The result is what the user saw: a centred article with
a control panel, or an inline scrolling card.

**A turn that dropped capabilities cannot count as a successful test of the
framework.** It is a legacy turn. Any AC-01…AC-24 evidence taken from one —
including "the agent wrote an App and it rendered" — measures the pre-framework
contract, not this one.

## The two builds in play

|                  | UI                                                           | Theorem API                                                              |
| ---------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Serving          | `bun .output/server/index.mjs` on 3108, `E2E_UI_BUILT=1`      | pid 80526 on 8402, `~/.theorem/e2e/bin/rustyred-thg-server`               |
| Started          | build dated 2026-12-02T01:44:50Z (`.output/nitro.json`)       | 2026-12-01 20:45 (process start)                                         |
| Identity         | carries the capability send **and** the fallback (verified in the built chunks: `clientSurface:{...capabilities:[...fPt]}` in `terminal-screen-DVfOsdyC.js`; the fallback in `client-rPA7SIdq.js`) | the **pre-registry** build — identified as upstream `37ad24b0cf` (2026-11-17 15:23 UTC): its `ClientSurface` is `{ revision: u64 }`, it has no `artifact_capabilities` module, and the `write_app`/`read_app` descriptions quoted in §3 appear in the running binary verbatim |
| On disk          | `.output/`                                                   | `rustyred-thg-server` **542,158,848 bytes, 2026-12-02 04:54** (rebuilt, registry present) — the Nov-17 build is kept as `rustyred-thg-server.nov17.bak`, 1,003,742,200 bytes, mtime Nov 17 11:41 |

**The rebuilt binary is already at the documented path; the running process
predates the copy.** `REAL-SHELL-STACK.md` records that 04:54 rebuild; what it
does not record is that the stack was never restarted onto it, so the process
started at 20:45 still answers the pre-registry contract. The stack must be
restarted for the rebuild to be used. That rebuild (04:54) also predates the
contract-text commits landing at 05:45 (`conversation_app.md`,
`conversation_app/explorable.md`, the capability records), so the *capability
plumbing* needs no build but the *new contract words* still need one.

## 1. The send path, and where it is cut

| Step | Where | What it does |
| ---- | ----- | ------------ |
| Build the surface | `src/lib/theorem/client-surface.ts:28-44` | `clientOperations` (7–20 names) and `clientSurface: { ...kit.revision, capabilities: [...DISPLAYED_CAPABILITIES] }` (`:40-43`); the record ids are `src/lib/artifacts/capabilities/records.ts:1448` |
| Attach to the turn | `src/lib/theorem/runtime.tsx:1127` | spread into `theoremTurnOptions`, which `runTurn` (`:978-1020`) hands to the SDK adapter |
| Onto the wire | `@theoremharness/sdk` `dist/assistant-ui.js:526-535` | `client.chat.messages.send({ threadId, branchId, text, ...turnOptions })` — the turn options are **flat body fields**, so `clientSurface` and `clientOperations` travel as written |
| Same origin | `src/server/theorem-proxy.ts:119-192`, route `src/routes/api/chat/v1/**` | forwards to `THEOREM_API_URL` with the person's bearer |
| **The cut** | `src/lib/theorem/send-recovery.ts:60-76` | on `422` `invalid_chat_request` with detail exactly ``unknown field `capabilities`, expected `revision` `` (`:61-66`), **`:69`** removes `capabilities` and returns a rewritten body |
| Retry | `src/lib/theorem/send-recovery.ts:218-231` | fires only when `!existing && response.status === 422`; the rewritten body is persisted under the same idempotency key (`:225-228`) and re-sent |

The fallback is deliberate and tested (`src/lib/theorem/send-recovery.test.ts:246-292`,
`:352-368`): it exists so a page keeps working against a server from before the
artifact capability registry. Three properties of it matter here:

- it fires on **every** send, not once — each new send re-attempts the full body
  and re-drops;
- it drops `capabilities` **silently**: no console, no toast, no receipt, no run
  metadata, nothing the person or a reviewer can see;
- on a recovery replay (`existing` set) it does **not** run, so that path fails
  hard instead — the two behaviours disagree about the same incompatibility.

## 2. What went on the wire (captured)

Captured by running the repo's own `clientSurfaceTurnOptions()` through
`createSendRecovery()` with the live stack's `422` body as the answer (a
temporary harness, since deleted — the same 422 was independently produced by a
real request to 3108, see §3).

First attempt — what the page meant to send:

```json
{
  "text": "…",
  "branchId": "…",
  "clientOperations": ["app.check", "app.control", "python.run", "workbench.read", "workbench.act", "ui.present", "ui.view"],
  "clientSurface": {
    "revision": 0,
    "capabilities": ["format:observable", "format:generative-ui", "format:a2ui", "component:views.linked", "component:views.graph", "component:views.tree", "component:views.timeline", "component:views.param", "component:Header", "component:Text", "component:Caption", "component:Image", "component:Divider", "component:Diagram", "component:Map", "component:Fact", "component:Button", "component:Select", "component:Input", "component:DatePicker", "component:Checkbox", "component:Slider", "component:RadioGroup", "component:CheckboxGroup", "component:Form", "component:Card", "component:Col", "component:Row", "component:Spacer", "component:Badge", "component:Box", "component:Tabs", "component:ListView", "component:ListViewItem", "component:Steps", "component:Timeline", "component:Table", "component:Markdown", "component:Chart", "component:Citation", "component:Alert", "component:Carousel", "component:Icon", "component:Graph", "component:View", "component:a2ui.Video", "component:a2ui.AudioPlayer", "component:a2ui.Modal", "format:html-app", "format:openui", "format:marimo"]
  }
}
```

After the fallback — all the backend ever received:

```json
{
  "text": "…",
  "branchId": "…",
  "clientOperations": ["app.check", "app.control", "python.run", "workbench.read", "workbench.act", "ui.present", "ui.view"],
  "clientSurface": { "revision": 0 }
}
```

Fifty-one record ids — every format and component record this page draws (libraries
are left out on purpose: a library has nothing of its own to show) — and with
them the only thing that tells a turn what this page can show. The rest of the
turn is identical and the chat still works, so nothing downstream can tell it
apart from a turn whose page really does render nothing.

## 3. What the retried turn reached

Signed-in probes against 3108 (status, body shape):

| Request | Result | Reading |
| ------- | ------ | ------- |
| `POST /api/chat/v1/threads/{id}/messages` with `clientSurface.capabilities` | `422` `{"type":"/problems/invalid_chat_request","code":"invalid_chat_request","detail":"unknown field `capabilities`, expected `revision`"}` | the fallback's trigger, byte for byte |
| same body without `capabilities` | `428` `thread_revision_required` | the field was the only obstacle: the body passes validation |
| `GET /api/artifacts/v1/capabilities` | `404`, empty body | route absent |
| `PUT /api/artifacts/v1/capabilities` (CSRF) | `404`, empty body | route absent — the page's record publication cannot land |
| `GET /api/artifacts/v1/{host,libraries/@theorem/spatial,documents/x}` | `404`, empty | route family absent |
| `GET /api/apps/v1/anything` | `404`, empty | route family absent |
| `GET /api/chat/v1/runs/{id}/model-requests` | `404`, empty | **the model-request capture endpoint does not exist on this build** — there is no way to read what the model was sent |
| `GET /api/chat/v1/runs/{id}` | `404` with a `chat_resource_not_found` problem body | control: a missing *resource* answers structured, a missing *route* answers empty |
| `GET /api/chat/v1/projects`, `GET /api/chat/v1/models` | `200`, `401` unauthenticated | control: these routes exist |

The publication the UI depends on fails once per session:
`syncCapabilityRecords` (`src/lib/artifacts/capabilities/publication.ts:43-47`)
reads (`:21-28`, 404 ⇒ undefined) and then `publish` (`:30-40`) 404s; the query
at `:50-58` retries once and the component (mounted at
`src/components/shell/signed-in-chat.tsx:44`) renders `null`. **Nothing surfaces.**
Theorem therefore holds no interface records at all, on top of having no route
to hold them.

### What the model was told instead

The authoring instructions on that build are the two tool descriptions from
upstream `37ad24b0cf` (`rustyredcore_THG/crates/agent/src/operations/conversation_app.rs`
at that commit), which the binary carries verbatim (both phrases matched in the
running binary's strings):

> `write_app` — "Save an App yourself, in this turn. Pass title and html, the
> complete App document, to make a new App; add documentId and the revision you
> last read to revise an existing one. … Use it for an App or a change small
> enough to write now; start builder work for anything larger. …"

That is the whole artifact contract on the live stack: one HTML document, saved
in the turn. No save forms, no libraries, no `search_tools` records, no
`describe` of a format contract, no mention of investigation, objects,
operations, gestures, runs or measurement — and no guidance block at all, because
`turn_guidance`'s append of the App guidance
(`rustyredcore_THG/crates/agent/src/conversation.rs:30-37`) was introduced on
2026-11-23, six days after this build.

## 4. Where the contract lives on the rebuilt backend (the gates it must pass)

Each gate below is code in the Theorem worktree; each is a place the contract can
be lost even after the backend is rebuilt.

1. **The field is admitted.** `ClientSurface` now has
   `#[serde(default)] capabilities: Vec<String>` with `deny_unknown_fields`
   (`crates/theorem-surface-contracts/src/client_operation.rs:84-90`), parsed at
   `rustyred-thg-server/src/theorem_agent_stream.rs:2559`. Until the running
   build is the one with this, gate 1 fails and the send never carries the page.
2. **The page's records reach Theorem.** `GET/PUT /api/artifacts/v1/capabilities`
   (`theorem_agent_stream/artifact_capabilities.rs:47-50`, `:82-90`, mounted at
   `theorem_agent_stream.rs:2322`). The UI publishes on sign-in; the records are
   stored per tenant and merged with host records on each turn. A 404 here (today)
   or a UI publication that never retries means the interface half is empty.
3. **The turn's capability index is built.**
   `artifact_capabilities::install(job, &mut catalog)` at
   `theorem_agent_stream.rs:7650`: merges the interface's records with the host's,
   and builds `CapabilitySession { displayed: job.control.client.displayed_capabilities(), … }`
   (`artifact_capabilities.rs:451-463`). `displayed` comes straight from
   `clientSurface.capabilities` (`theorem_agent_stream/client_operations.rs:236`,
   `:242-243`). **With the fallback in place this set is empty** — the second way
   the same contract is lost, now silently inside the rebuilt backend.
4. **Availability is derived from `displayed`.**
   `CapabilitySession::availability`
   (`crates/theorem-surface-contracts/src/artifact_capability.rs:473-500`):
   `display = displayed.contains(record.id)`, and when it is not,
   `missing: ["no page is attached to this turn to show it"]`. `usable()` is
   `display || execute.is_some()` (`:435-441`). Unusable records are still
   returned by `search_tools`, ranked down (`agent/src/artifact_capabilities.rs:118-140`)
   and reported with that `availability` block (`:168-190`). So a capabilities-less
   turn on a rebuilt backend reads: *here are the formats; your page can show none
   of them.* A model that then writes a plain article is following the evidence it
   was given.
5. **The prompt carries the standing contract.**
   `turn_guidance` appends `conversation_app::guidance(catalog.artifact_capabilities())`
   when the catalog has `write_app` (`agent/src/conversation.rs:30-37`); that is
   `STANDING_GUIDANCE` = `conversation_app.md` (`agent/src/operations/conversation_app.rs:46`)
   plus "This host advertises these save forms: …" and the library line computed
   from the index (`:102-136`). This block is what the model actually reads, and it
   only exists in a build that has these files — another reason the Nov-17
   process produces a legacy artifact.
6. **Discovery answers.** `search_tools` / `describe` serve the index
   (`agent/src/artifact_capabilities.rs:118-230`); the ids the page declares must
   be ids Theorem holds, or they resolve to nothing.

## 5. Fix locations, in order

**F1 — run the backend that has the registry (no build needed).** Restart the
stack so its API child is the build now at `~/.theorem/e2e/bin/rustyred-thg-server`
(542,158,848 bytes, Dec 2 04:54 — the registry build), rather than the Nov-17
process that has been answering since 20:45. This changes gates 1–4 from
"absent" to "present". The Nov-17 build stays at `rustyred-thg-server.nov17.bak`.

**F2 — `src/lib/theorem/send-recovery.ts:60-76` — stop dropping capabilities in
silence.** Keep the retry (a page must not lose chat against an old server), but
make the degradation a recorded fact rather than an invisible rewrite:

- return the degradation with the response (or record it in the run's metadata),
  so the thread can say "this turn ran without the page's capabilities";
- make it visible in the composer/reply rather than only in session storage;
- mark such a turn in any evidence path, so it can never be counted as an
  artifact-framework run;
- decide the replay case (`:218-231` skips the fallback when `existing` is set) and
the first-send case the same way — today they disagree.

**F3 — `src/lib/artifacts/capabilities/publication.ts:30-58` — a 404 on the
record publication must not be silent.** A build whose records Theorem does not
hold cannot author artifacts with this contract; surface the failure (a status at
least, and ideally gate artifact authoring on a successful publication) instead of
returning `null`.

**F4 — the Theorem source (owner side, for the next build).** The capability
contract text being written now is what gate 5 reads; the rebuild that carries it
still needs a pooled Cargo slot:

```bash
cd "<Theorem worktree>"
CARGO_TARGET_DIR="<pooled slot>" CARGO_PROFILE_RELEASE_DEBUG=0 \
CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_STRIP=symbols \
CARGO_BUILD_JOBS=4 cargo build --locked --release -p rustyred-thg-server \
  --manifest-path rustyredcore_THG/Cargo.toml
cp "$CARGO_TARGET_DIR/release/rustyred-thg-server" ~/.theorem/e2e/bin/rustyred-thg-server
```

**F5 — use the capture endpoint the rebuild adds.**
`GET /api/chat/v1/runs/{run_id}/model-requests` and
`…/model-requests/{request_id}` (`theorem_agent_stream.rs:2291-2292`,
`theorem_agent_stream/model_requests.rs`) record the exact system prompt, tools
and messages of a run. After F1, "what did the model receive" is a read, not an
inference — and any artifact turn can be checked for its capability declaration
before its output is judged.

## 6. How to verify after the restart

Signed-in, from the UI origin (the proxy carries the bearer). The probes below
were sent with the stack's own saved session (`~/.theorem/e2e-release-live/browser-state.json`
cookies) plus the CSRF token from `GET /api/chat/v1/bootstrap`; the same requests
work from `context.request` in a browser context carrying that state.

```js
POST /api/chat/v1/threads/thread-probe/messages  {text, branchId,
  clientSurface:{revision:0, capabilities:['format:html-app']}}
// before: 422 unknown field `capabilities`, expected `revision`
// after:  422 for another reason, or 428/404 — never the unknown-field detail
GET /api/artifacts/v1/capabilities      // 404 only until the UI published; then 200
GET /api/chat/v1/runs/{runId}/model-requests  // 200, with the request bodies
```

Then one real artifact turn, and read its `model-requests`: the system prompt must
contain "This host advertises these save forms:" and the record ids the page
declared must appear as `display: true` in `search_tools` hits. If the run carries
no `clientSurface.capabilities`, or the hits say *no page is attached to this turn
to show it*, the turn is a legacy turn however good the output looks.

## 7. What this trace does not establish

- **No live model turn was made.** The model-facing text on the Nov-17 build is
  established from that build's own inputs (upstream `37ad24b0cf`), matched
  against the running binary's strings, not read out of a run — the running build
  has no `model-requests` endpoint to read it from.
- The 04:54 rebuild was not re-verified function by function; it was verified to
  *contain* the capability route, the availability text, `format:html-app`, the
  guidance sentence and `model-requests`. Its behaviour is unmeasured here because
  the live process is not it.
- Whether any particular earlier evidence run (`docs/plans/evidence/immersive-1.0/`)
  was taken on a capabilities-carrying turn. Any that was not is legacy-turn
  evidence and should be re-taken after F1. The stack's own log records run
  starts and completions but no request bodies, so it cannot separate the two
  either — which is the other reason F5 matters.
