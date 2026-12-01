# SPEC-THEOREM-DOCUMENT-ENGINE-2.0

**Status:** Proposed implementation authority · **Date:** November 30, 2026 (America/Detroit)  
**Primary repositories:** `Theoremrs/Theorem`, `Theoremrs/Theorem-UI`  
**Integration branch:** `feat/document-engine-v2` in both repositories  
**Companion:** [Technical requirements and verification gates](technical-requirements.md)

## 1. Intent

Turn Theorem's written surface into a block-native, extensible document framework and make ordinary interaction local-first. The same framework must support Notes, the chat composer, dynamic object pages, embedded working artifacts, and future agent-operable surfaces. It is not a redesign of Notes alone.

The user should be able to write, format, move, nest, convert, connect, and promote content with immediate feedback. An object created in Notes must remain the same graph object when opened in CRM, traversed in Graph, displayed in a collection, or used by an authorized agent. Documents and objects remain useful during temporary network or service failures.

**Governing principle: one durable world, many specialized editing and presentation surfaces.**

The current mismatch is that the frontend edits a structured document through a Markdown string while the backend already maintains Loro block trees. Remove that mismatch rather than replace Markdown serialization with whole-document JSON serialization.

## 2. Named decisions

The following are requirements for this spec, not options for the implementation agent to silently reconsider.

| ID | Decision |
|---|---|
| D01 | Editor.js is the selected web block-editor framework. Build the binding it needs; do not reopen an editor-library bakeoff based on Markdown export fidelity. |
| D02 | Loro remains the live document representation. The existing Theorem document model and RustyRed committed state retain durable authority. Neither Editor.js JSON nor the DOM becomes canonical storage. |
| D03 | Build a reusable Loro–Editor.js binding with native transactional tools and explicitly bounded compatibility adapters. Ordinary edits must not serialize or rebuild the entire document. |
| D04 | Theorem's block registry, object schema registry, domain operations and artifact owners remain authoritative. Editor.js consumes those contracts. |
| D05 | Local-first synchronization is a shared framework, not a Notes hook. Interaction, durability, remote acceptance and derived computation are separate lifecycles. |
| D06 | Every first-class Theorem object resolves to a canonical graph node. Linking two objects produces a real, traversable, typed graph edge, with appropriate provenance and authorization. |
| D07 | Separate a block's placement/identity from the graph object it contains or references. Ordinary prose need not become a graph object until explicitly promoted. |
| D08 | Native document editing uses structured blocks; Markdown and HTML are import/export/publication projections. Actual source files retain source fidelity and use the existing source editor. |
| D09 | Adopt the existing Rust workbench editor for the primary dedicated Markdown-source experience; retain CodeMirror where an embedded browser source editor is appropriate. Do not implement another Markdown editor. |
| D10 | Use corresponding dedicated branches in both repositories. Preserve compatible Notes-port work; retire superseded production paths only after verified replacement. |
| D11 | Sequence: Loro upgrade → binding → local-first synchronization → graph-native objects → integrated surface migration and retirement. A mounted Notes/composer vertical slice is required along the way; no dormant framework accepted as complete. |
| D12 | Human, agent, and extension operations converge on the same domain owners. Optimistic local visibility does not imply a remote permission grant or successful external side effect. |

## 3. Source baseline and reconciliation

The following references ground this spec in inspected source, not a claim that the deployed application is at these revisions.

- [Theorem-UI #199](https://github.com/Theoremrs/Theorem-UI/pull/199), inspected head `4fd8dcd033c2c070c88482f3f2680209bb62309b`: Notes UI port, SDK alpha.16, editor and object functionality.
- [Theorem #1284](https://github.com/Theoremrs/Theorem/pull/1284), inspected head `1ae8e468d87d344e22258cb8de3b4fe2ac1da24b`: corresponding server port, Documents v2, Files, schema, object/link services.
- [Current UI note save path](https://github.com/Theoremrs/Theorem-UI/blob/4fd8dcd033c2c070c88482f3f2680209bb62309b/src/lib/theorem/notes.ts), [Milkdown bridge](https://github.com/Theoremrs/Theorem-UI/blob/4fd8dcd033c2c070c88482f3f2680209bb62309b/src/components/notes/crepe-markdown.ts), [source-preserving Markdown splice](https://github.com/Theoremrs/Theorem-UI/blob/4fd8dcd033c2c070c88482f3f2680209bb62309b/src/lib/documents/splice-markdown.ts), [composer](https://github.com/Theoremrs/Theorem-UI/blob/4fd8dcd033c2c070c88482f3f2680209bb62309b/src/components/chat/composer-editor.tsx).
- [Document session](https://github.com/Theoremrs/Theorem/blob/1ae8e468d87d344e22258cb8de3b4fe2ac1da24b/rustyredcore_THG/crates/theorem-doc-session/src/lib.rs), [block data and conversion](https://github.com/Theoremrs/Theorem/blob/1ae8e468d87d344e22258cb8de3b4fe2ac1da24b/rustyredcore_THG/crates/theorem-doc-session/src/blocks.rs), [block registry](https://github.com/Theoremrs/Theorem/blob/1ae8e468d87d344e22258cb8de3b4fe2ac1da24b/packaging/theorem-block-registry/README.md), [document store ownership](https://github.com/Theoremrs/Theorem/blob/b113ee97ddaece533e2b4ee634e416bd36378320/rustyredcore_THG/crates/theorem-doc-store/CRATE.md).
- [Authored link projection](https://github.com/Theoremrs/Theorem/blob/1ae8e468d87d344e22258cb8de3b4fe2ac1da24b/rustyredcore_THG/crates/theorem-doc-store/src/note_links.rs), [workspace StateReplica](https://github.com/Theoremrs/Theorem-UI/blob/86b8e9056e38997d8481add28c2445f47c016123/src/lib/blocks/state.ts), [Rust source editor](https://github.com/Theoremrs/Theorem-UI/blob/86b8e9056e38997d8481add28c2445f47c016123/terminal/crates/workbench-editor/src/lib.rs), [editor dependency evidence](https://github.com/Theoremrs/Theorem-UI/blob/86b8e9056e38997d8481add28c2445f47c016123/docs/plans/evidence/ide-third-party-modules.md).

The inspected Notes frontend writes Markdown through Files under a base hash; the server reconciles it into the canonical document. The Milkdown bridge reports serialized text and preserves untouched Markdown spans through a splice/normalization path. The composer serializes synchronously on document changes and may serialize again for caret-relative trigger positions. Notes use an optimistic in-memory query entry and a debounced remote save. Those mechanisms have useful protections but do not establish durable local-first editing. The existing workspace `StateReplica` is an incremental Loro precedent, not proof of a crash-safe general synchronization implementation.

The backend already has a `LoroTree` of blocks, per-block `LoroText` and marks, maps of block attributes, block conversion, snapshot/revision support, and a graph persistence owner. The current source also distinguishes source code ownership from collaborative prose. Do not erase that distinction during the migration. The existing authored-link path records revision → link occurrence and resolution evidence; it does not, in the inspected path, establish the requested direct object relationship.

The earlier [W02 editor gate](https://github.com/Theoremrs/Theorem-UI/blob/4fd8dcd033c2c070c88482f3f2680209bb62309b/docs/plans/notes-redesign/W02-EDITOR-GATE.md) rejected BlockNote in significant part because of raw Markdown fidelity. Supersede that technology decision for native documents. Preserve its valuable regression corpus for source-file integrity and explicit import/export behavior. The [writing workspace amendment](https://github.com/Theoremrs/Theorem-UI/blob/4fd8dcd033c2c070c88482f3f2680209bb62309b/docs/plans/notes-redesign/WRITING-WORKSPACE-AMENDMENT-v1.2.md) remains relevant for layout, object classes, dynamic blocks, context actions and continuity except where this spec changes editor and synchronization ownership.

Both Notes PRs were open at the last inspection. Their reported partial acceptance and runtime errors are not evidence of completed integration. At branch creation, record exact current heads, ancestry, outstanding requirements and SDK compatibility. Branch from the reviewed, integrated pair if available; otherwise use an explicitly stacked pair with the exact prerequisite revisions. Do not merge either PR, alter main, or deploy as a side effect of authoring this spec. See TR-001–003.

## 4. Framework composition and ownership

Use the following conceptual packages/interfaces. Names are proposed implementation names; existing owners should be extended or re-exported rather than duplicated.

| Layer | Owns | Must not own |
|---|---|---|
| `loro-editorjs` | Generic Editor.js bridge, editor events, tool adapters, block identity mapping, cursor/selection mapping, projection patches, undo integration | Theorem graph/schema, HTTP credentials, durable authority, app-specific UI |
| Theorem document engine (`@theorem/document-engine`, or existing SDK package namespace) | Canonical schema adapter, document session lifecycle, operation vocabulary, registry-backed tool descriptors, local working state | A second block registry or independent Editor.js persistence format |
| Theorem sync framework (name chosen in inventory) | Local storage, outbox, subscription/resume, batching, retry, receipts, scoped replication, domain adapter lifecycle | Domain semantics, arbitrary graph-write authority, editing gestures |
| Existing Rust `theorem-doc-session` / `theorem-doc-store` / `DocumentProduct` | Canonical block semantics, validated snapshots and update transactions, accepted revisions, document history | Browser presentation, uncommitted client UI state |
| Existing RustyRed schema/object/link owners | Graph object identity, classes, typed relationship semantics, authorization, committed edges and evidence | Editor DOM, duplicate CRM or Notes records |
| Existing block/operation/artifact registries | Extensible semantic block declarations, applicable operations, artifact execution and renderer ownership | Replacing graph or document authority |
| Editor.js surface profiles | Notes, object-page body, composer, embedded blocks | Independent storage or domain-specific backend write paths |
| Workbench source editor / embedded CodeMirror | Source buffers, editing, selection, syntax, source diff | A second file authority or implicit rewriting of native rich documents |

The generic binding must be publishable/testable independently with a plain Loro schema adapter. It may expose Loro and Editor.js types. It must not require a Theorem installation. The Theorem-specific adapter maps the existing canonical document representation to this generic binding, including stable logical IDs, tree topology, attributes, rich text marks and references. Both packages use explicit public entrypoints, documented contracts, examples, versioning, tests, and dependency direction; no deep imports from Notes or app globals.

The generic binding is not a second CRDT schema Theorem must migrate to. It receives an adapter that can address the existing schema. The existing graph is the accepted durable authority; each client can own a durable pending working replica without making unacknowledged content globally authoritative.

## 5. Stage 1 — Loro modernization

Upgrade before writing the new editor integration. The inspected UI pins `loro-crdt` 1.16.4 and the Rust document-session crate pins `loro` 1.13.9. The November 24 upstream release is [loro-crdt 1.19.1](https://github.com/loro-dev/loro/releases/tag/loro-crdt%401.19.1). Its notes identify Rust `loro-internal` 1.19.1 as compatible with `loro` 1.19.0. Thus the target is the latest compatible stable package pair, **not identical version numbers by assumption**. Verify package registries and the full resolved lock graphs at implementation time; the initial expected targets are JS 1.19.1 and Rust 1.19.0 with the applicable 1.19.1 internal fix. Record any intentional deviation and its proof. Editor.js starts from the verified [2.31.7 release](https://github.com/codex-team/editor.js/releases/tag/v2.31.7), or a newer verified stable release if explicitly recorded before binding work.

Inventory every Loro consumer, including native document and code surfaces, browser and WASM bundles, workspace blocks, files and other stores, tests, vendored SDKs and deployment binaries. Avoid an accidental incompatible second version through transitive dependencies. Establish the release compatibility matrix and lockfile policy; do not mechanically replace every import without checking its role. Keep the prior dependency pins and representative old snapshots as regression fixtures.

Prove old Rust and JS documents load in the new runtimes; new Rust → JS → Rust and JS → Rust → JS incremental updates converge with marks, identity, movement, metadata and history preserved. Compare normalized semantics and frontiers, not necessarily byte-for-byte re-encoding; preserve exact existing committed bytes, hashes and referenced revisions where the document contract requires it. Test malformed, missing-dependency and wrong-document updates. Preserve accepted historical revisions and existing exact-snapshot guarantees. Determine and prove the supported rollback/mixed-version window before deploying writes from the upgraded runtime.

Profile memory and encode/import costs before and after against actual Theorem workloads. New upstream memory and flush optimizations are opportunities to measure, not evidence of a current improvement. Stage gate: TR-L01–L06.

## 6. Stage 2 — Loro–Editor.js binding

### 6.1 One transaction path

User interaction → editor gesture adapter → validated local document operation → Loro transaction → incremental change notification → affected presentation patches and pending durability/sync work.

Incoming change → authorized session update/reconciliation → Loro import → affected presentation patches. Inbound patches must not re-enter the outbound gesture path. Opening, viewing, focusing, rerendering, and receiving presence are not authored edits.

Native tools use the binding's operations directly: insert/delete text, split/join blocks, mark/unmark, add/move/trash blocks, change kind, update attributes, place or remove reference, and update supported structured fields. Operations carry appropriate identity, origin, transaction group and causal context; offsets use explicit coordinate spaces. Tools must not extract every block into a JSON document and reimport it on each change.

Editor.js exposes block-specific mutation events, tools, and targeted block APIs; it is not a fine-grained rich-text CRDT engine. Implement native transactional text tools that account for browser `beforeinput`/`input`, composition, selection, paste, deletion, formatting, drag/drop and cross-block operations. Browser events are inputs to the adapter, not a guarantee that every event supplies a usable delta. When an input cannot be captured exactly, reconcile the affected block against its causal baseline; do not guess a position or overwrite the current remote head.

### 6.2 Two classes of tools

| Tool class | Behavior |
|---|---|
| Native transactional | Emits explicit semantic operations, subscribes to model changes, updates its own presentation. Required for ordinary text, headings, lists, references and high-frequency interactive edits. |
| Adapted compatibility | Captures only affected tool data against a known block/frontier baseline; schema-aware diff produces minimal supported changes. Appropriate for bounded lower-frequency tools, not a whole-document fallback. |

Editor.js's full `save()` and document-wide `render()` are not mutation primitives. Full hydration, deliberate import/export, explicit diagnostics and off-path checkpoints have bounded uses; they do not justify whole-document work on typing, movement, formatting or remote updates. Use `BlockAPI.save()` only for bounded affected-block adapters, with origin/generation checks, local ownership and async ordering. For overlapping same-block edits, use a causal base or verified merge and preserve both intents where supported. Unknown/lossy conversions are refused or explicitly represented; keep data and provide a safe fallback. No last-writer-wins full block replacement disguised as a text delta.

### 6.3 Identity, trees and marks

The canonical Loro tree ID, logical block ID (including any existing external/Markdown anchor mapping), Editor.js presentation ID and graph object ID have different lifetimes. Inventory their existing mappings before choosing encoding. A block move, conversion, reparent or editor restart must not invent a different durable identity. Use stable reversible mapping or explicit retained identity records. Never use array indexes, block text, or a fresh random ID on mount as identity. Duplicate/paste creates new placement IDs while retaining referenced object identities unless explicit duplication is requested.

Represent nesting in the canonical tree. Editor.js's ordinary block list is a presentation, not proof of arbitrary nesting support. A nested tool may mount child views, including an Editor.js instance if necessary, only against the same session and the relevant subtree. No independent child snapshots or competing undo stacks. Preserve tree invariants on moves, cycle attempts, deletion, undo and concurrent reparenting. Extend the core with a narrowly maintained adapter/patch if the public API is insufficient; document the reason, upstream candidate and regression tests. Do not silently substitute another editor or flatten the model to make the selected one pass.

Loro marks are canonical for supported prose. Convert browser text/mark positions explicitly between UTF-8 bytes, Unicode scalars and UTF-16 where applicable; honor Loro style expansion configuration. HTML from tools is a bounded presentation/compatibility input, not authoritative content. Preserve known marks, inline references and citations; sanitize untrusted paste and plugin content.

### 6.4 History, selection and composition

Use local Loro UndoManager semantics for document edits. Undo a user's transaction without undoing remote work; retain the same peer during the applicable undo lifetime. Record/transform selections with stable cursor anchors and documented nearest-valid fallback. Preserve active editor state through React rerenders, workspace layout changes, remote nonintersecting edits and view switches. Define and test persisted versus session-local undo boundaries; do not promise that an upstream in-memory undo manager persists through process restart without an implemented restoration contract. Preserve document history and committed revision access regardless.

IME must not be interrupted by background patches; defer or reconcile overlapping changes against the composition baseline and never discard typed composition. Ordinary edits affect only touched blocks. A remote deletion of the focused block preserves unsaved intent and moves focus predictably; no global remount. Disable competing DOM or plugin undo where it would bypass the canonical transaction history. Source-buffer undo remains with its source owner.

### 6.5 Registry-driven tooling

Use the existing block registry as the authoritative source of supported kinds, schemas, conversions, publication and operations. Derive Editor.js tool configuration, toolbox, slash menu, Insert shelf, block tunes/context menu and agent insertion descriptors from a common effective registration. Distinguish built-in and extension-provided definitions only by provenance and permissions. A new valid tool registration should appear without adding a central UI switch for each kind. A missing/disabled tool retains an opaque, inspectable, read-only fallback with its canonical payload intact.

Curate [Awesome Editor.js](https://github.com/editor-js/awesome-editorjs) as a source of implementations, not a dependency list. Candidate reviews:

| Candidate | Desired use | Required adaptation |
|---|---|---|
| Official paragraph/header/list/delimiter tools | Core grammar and editing | Native binding transactions; same-transaction shortcuts |
| [Toggle blocks](https://github.com/kommitters/editorjs-toggle-block), [columns](https://github.com/calumk/editorjs-columns) | Nested authoring/layout | Same tree/session, stable IDs, scoped views and undo |
| [CodeMirror tool](https://github.com/alexiej/editorjs-codemirror) | Embedded code editor reference | Reuse Theorem's installed CodeMirror and actual source owner |
| [Link autocomplete](https://github.com/editor-js/link-autocomplete), [annotation](https://github.com/VolgaIgor/editorjs-annotation) | Object picking, citations, comments | Typed references and real graph operations; scoped queries |
| [Drag/drop](https://github.com/kommitters/editorjs-drag-drop) | Block rearrangement | Canonical move/reparent, not delete/recreate |
| [Table](https://github.com/editor-js/table) | Ordinary authored table | Schema-bound fields and targeted changes; not a copied graph collection |
| [React renderer](https://github.com/moveyourdigital/editorjs-blocks-react-renderer) | Read-only presentation reference | Preserve existing publication and semantic projection authority |

Do not adopt a plugin's own undo/history, auto-save, secondary document, or arbitrary HTML execution. Audit versions, license, dependencies, maintenance, accessibility, read-only mode, lifecycle cleanup, security, and actual binding behavior before registration. Retain the existing artifact renderer and execution sandbox; tool code hosts a view and supported commands, not unbounded capability access.

### 6.6 Interaction grammar

At an appropriate empty block start, the third backtick creates a code block immediately and positions the cursor inside it; the third hyphen creates a divider and a usable following paragraph immediately. `#` plus space, list/checklist markers, formatting pairs and other supported shortcuts convert through the normal transaction/undo path. `/` opens applicable insert/convert actions; `@` opens scoped object lookup/creation. No extra whitespace or Enter is required for the two three-character rules. Do not trigger inside literal code, escaped text, prohibited contexts or unfinished IME composition. Paste/code behavior is intentional and tested. Undo restores the prior text and structure as one action; provide a literal-entry escape. Keyboard, touch, clipboard, multi-block selection, and screen-reader interactions are product requirements, not post-launch polish.

Stage gate: TR-B01–B12. Deliver a mounted real document vertical slice now; it may use the existing validated online commit seam until Stage 3, but no Markdown write-through and no durable-offline claim yet.

## 7. Stage 3 — Local-first synchronization framework

### 7.1 Four distinct responsibilities

1. **Immediate interaction:** the live session applies valid local edits and renders without awaiting network or expensive derivation.
2. **Local durability:** persist the working checkpoint and pending operation/outbox atomically (or with proven recoverable ordering). Report local durability only after the local store acknowledges it.
3. **Remote acceptance:** send authorized incremental updates or typed commands, apply receipts and remote changes, reconcile conflicts and resume after interruption.
4. **Derived computation:** search indexes, link enrichment, publication, embeddings, and expensive artifact/query work happen off the interaction path where semantics permit. Stamp derived output with the accepted source revision and discard stale completions. Canonical document/reference changes and mandatory edge consistency are not optional asynchronous side effects.

A local-only draft can be immediately editable; local durability is not the same as remote acceptance. For object creation, deletion, publication, external actions and other domain operations, show pending intent where appropriate. Do not label an external effect complete before its authoritative receipt.

### 7.2 Domain-independent sync contract

Reuse existing SDK contracts, RustyRed browser/local facilities, workbench persistence/queue owners and workspace `StateReplica` patterns after inventorying capabilities and proven production reachability. Extend them where justified. If the current browser store cannot meet the durability and recovery requirements, choose a supported local adapter with explicit migration/authority boundaries; do not silently substitute memory or a second cloud database. Browser storage is scoped by authenticated account/workspace and authorized resource; native storage follows existing device policies. Handle quota, eviction, private browsing and unavailable persistence honestly.

The framework needs a scoped resource/session identity, checkpoint with causal/version metadata, pending update/command envelope, stable operation/idempotency identity, dependency ordering, acknowledgments and refusal classifications, local/remote subscriptions, and explicit recovery. Documents use Loro updates and version vectors/frontiers; typed graph/domain commands can use conditional revisions and server receipts. Do not force all domain data into CRDT maps. Separate local physical storage and synchronization policy from graph semantics. Persist an outbox entry before removing the only recoverable copy of an edit. Acknowledgment and checkpoint/outbox retirement are recoverable under crashes; duplicate delivery is harmless.

Document updates travel through the existing authenticated Documents v2 transaction owner (extend SDK/server contract if needed), using real update bytes and validated operations. A snapshot may bootstrap or checkpoint a replica; normal sync exchanges missing updates, not whole editor exports. Preserve version position precision across JS/Rust (do not coerce large counters to unsafe JS numbers). Server validates accepted base/frontiers/dependencies, identity, schema, ACLs and allowed mutations including operation history, not only final net state. Keep a validated accepted checkpoint separate from pending work.

### 7.3 Reconciliation and lifecycle

Local state vocabulary: **applied → locally durable → queued/synchronizing → remotely accepted**, with explicit conflict, refusal, offline and persistence-failure states. State may overlap (a durable edit remains pending remotely). Expose unobtrusive, truthful status and recovery controls; never display Saved if only memory contains the edit. On open, render authorized cached state first and refresh asynchronously; uncached data may need a fetch, with useful fallback. Warm the selected/likely document and registry where inexpensive, and lazy-load heavy renderers.

Sync is application/session-owned, not tied to React components. Closing a pane, switching documents or switching applications does not cancel owed work. Browser exit cannot guarantee background processing; durable recovery on reopen is mandatory. Bound queues, caches, open sessions, retry rates and resource use. Coalesce compatible edits without losing their causal history or idempotency. Use worker-hosted storage/encoding/compaction when measured appropriate, but do not assume moving a function into a worker fixes durability or performance. Reconnect resumes from a known cursor/frontier, requests gaps, handles out-of-order/duplicate updates and reboots from a validated checkpoint when needed.

For rejection or nonmergeable conflict, retain the rejected intent as a recoverable local branch/overlay. Do not import unauthorized operations into the accepted replica or retry permanently invalid bytes forever. If rejected operations are causally required by later local operations, rebase/replay valid semantic intents against the accepted checkpoint with an appropriate fresh peer lineage; preserve rejected material for explicit recovery. Never reuse a peer/counter sequence for different operations. Never silently overwrite the user with a remote snapshot. Scope account changes and permission revocation: stop old-scope workers, reject stale responses, protect cached data and pending exports according to policy; no cross-account reuse.

Stage gate: TR-S01–S10. Documents prove the complete lifecycle. A second actual consumer (prefer existing workspace block state or layout state) uses the same sync framework with its domain adapter, durable queue and reconnect path; merely sharing a utility or a mocked transport does not prove reuse. Other surfaces migrate incrementally after this gate.

## 8. Stage 4 — Graph-native object model

### 8.1 Objects, blocks, references, views

**Object = canonical graph node. Relationship = typed edge between canonical graph nodes.** A document is a document object or a body owned by an object according to the existing schema/document ownership contract. A block is a durable placement within a document. A reference identifies an object (or optionally a stable block within an object/document); a view determines how the referenced content is presented. These are not interchangeable identities.

Reuse the existing RustyRed schema registry, record identities, link operations, Documents v2, collections/data views and object class declarations. A Person in CRM, Notes, Graph and agent context resolves to the same node, not four synchronized copies. Its body, attachments and supported actions belong to the appropriate existing owners. No duplicate object table or editor-owned graph. User-defined classes are peers of built-ins, with stable class/property/relationship type identities, declared cardinality/validation, fields, views and applicable operations. Schema evolution and type changes use controlled migration with previews, history and safe refusal; existing object IDs and links remain stable.

### 8.2 Direct edges with evidence

Explicitly referencing an object from a document creates a traversable object-to-object edge after authoritative acceptance; the original inline or block occurrence remains evidence and supplies the backlink location. Typed relationship fields (e.g. Person → Organization) read and write the same canonical edges that Graph and CRM traverse; do not store competing authoritative foreign-key values in a document or UI cache. Define which existing owner is responsible for each relation kind and how schema validation and policy apply.

The existing authored-link occurrence/resolution/provenance records must be preserved and extended rather than discarded. A direct edge is a materialized graph relationship, not just a record containing a target ID. Use a stable edge identity and explicit support model: a relationship may be supported by one or several authored occurrences or independent assertions. Distinguish a semantic relationship asserted by the user from a mention/reference and a model-proposed inference. An ordinary mention does not assert `WORKS_AT`, `KNOWS`, or any other inferred fact. Inferred/proposed relations retain evidence, status, provenance and applicable acceptance policy; they must not silently become asserted relationships.

Example: a meeting-note object mentions a Person twice. Both occurrences support the same current mention relationship; removing one leaves the relationship intact; removing the last retracts that support. An independent CRM relationship or separate authored assertion is unaffected. Renaming the Person does not change its node ID or erase the link. Unresolved textual aliases preserve an unresolved occurrence and never fabricate a resolved edge or silently create an object. Re-resolution, retirement, restoration, merge and deletion must update current supported edges consistently while retained history still describes the past. Query outgoing/incoming graph edges through existing authorized traversal; backlink occurrence evidence remains separately available.

The authoritative write path must make document reference + corresponding edge/evidence coherent under retries, crashes and concurrent changes. Prefer one existing conditional graph commit/batch where applicable, including cross-document/object operations; if an existing owner cannot provide that invariant, extend it. A durable staged intent/outbox is acceptable only with explicit pending visibility, recoverable completion and no presentation as committed until the coherent result exists. Do not permit a visible accepted dangling reference, half-promoted object or false success. Derived indexes may lag, but source revisions and graph relationship truth must be inspectable.

### 8.3 Direct manipulation and promotion

- `@` picks an existing object using scoped local search plus asynchronous refresh; selecting an object inserts a typed reference and schedules/commits the matching relation. Creation is an explicit separate action, not fuzzy-name side effect.
- Select a block or several blocks → Turn into object → choose existing class or create a class through its authorized registry → preview the body/fields → promote. The accepted operation creates one graph object, transfers or copies content according to the named mode, preserves provenance and replaces the selected placement with a reference when requested. Use stable request IDs and atomic/recoverable publication. Failure leaves original content recoverable. Undo is a domain-aware compensating operation, not deletion of an object now referenced elsewhere.
- Drag an object into a document or collection: reference/add membership without duplicating the object. Move an existing block: retain block identity. Duplicate explicitly: create a new object only when the user chooses duplication, with defined relation policy. Remove a reference: do not delete its target.
- Open references in place, peek, show card, inline mention, transclude, or open full object page. The presentation changes, identity does not. Prevent recursive embeds and permission leaks. Live and pinned revision references are distinct, and historical views must not silently display today's results as past evidence.
- A graph relationship can be created from Notes, CRM, Graph, an agent operation or SDK caller via the same validated semantic owner. Typed edge edits must converge across the views. Context menus, slash menus, graph actions and agent tools discover the same applicable operation definitions.

### 8.4 Life agent and CRM

Implement one shared vertical scenario: define or use Person, Organization, Project, Meeting/Note and a custom class. Create/link records in CRM and Notes, traverse real typed edges in Graph, and use the actual agent SDK/harness tool to inspect the authorized object/relationship context. The agent should propose a relationship or edit, respect its authorization and confirmation policy, commit through the same operation owner, and have the result appear in Notes and CRM. This demonstrates the object substrate; it does not expand the spec into a complete life-agent product or CRM redesign.

Stage gate: TR-O01–O09.

## 9. Stage 5 — Product surface migration

### 9.1 Notes and dynamic documents

Mount Editor.js as the default native Notes and object-body editor over document sessions. Retain existing library navigation, collections, properties, tags, tasks, references, bookmarks, agent editing, history, artifact blocks and contextual action registries from the Notes port as applicable. The new editor should be the interaction layer for the existing design, not a visual reset. Cached opening, focus, selection, cursor, scroll and per-pane editor state must survive navigation and panel changes. Background refresh must not flash a loading screen over existing authorized content. Use distinct empty/unavailable/stale/failed states.

Initial supported tool set: paragraph, heading, marks, divider, nested lists, task/checklist, quote/callout, code/source view, inline/object links and citations, image/file reference, ordinary table, registered artifact and live collection. Use the same registry for richer extensions such as notebooks, graphs, simulations, equations and custom object views. Unsupported kinds retain lossless fallback and remain inspectable. Artifact runtime state is not text-block content; a slider, computation, or live view refresh must not trigger document serialization or replace a document revision unless it actually changes the document reference or declared document state. Lazy-mount heavy interactive runtimes, retain cached fallback and preserve their existing lifecycle/permissions.

### 9.2 Composer

Build a compact Editor.js profile over the same binding and operation grammar. The composer owns a live local draft, not a native Note in the graph for each keystroke. It may use a scoped local document session with a draft-specific durability policy and explicit send semantics. Preserve existing attachments, file/object references, capability chips, commands, dictation, pasted-text attachments, quoting, editing, accessibility, and keyboard behavior; Enter sends according to existing product configuration outside code/composition/menus, Shift+Enter and code-block newline remain correct. Use typed reference/directive positions instead of serializing the draft and guessing text caret offsets for trigger lookup.

At submission, capture a stable draft revision and serialize/project it once for the model/provider message contract. Submission must include the latest completed edits, typed attachments and references; edits after capture become a separate next draft. Use existing delivery/idempotency and retry semantics; do not clear an unaccepted message without recoverable state. Provider Markdown/text payload is an output, not the editor's authoritative representation. Local draft persistence can checkpoint out of band. If the composer profile exposes a new binding/core limitation, repair it in the shared binding, not a competing Markdown architecture.

### 9.3 Actual source files

A real `.md` file retains its original source bytes and source-file history. Route full source editing through `workbench-editor`/`workbench-text` and the existing Markdown preview panel (`pulldown-cmark`, `tui-markdown`), with the appropriate existing file owner; a browser embedded CodeMirror route remains appropriate for source blocks or where the workbench is not mounted. The Rust workbench is already a source-editing widget, not Ratatui as a text database. Preserve the existing non-CRDT source ownership and revision/OT contract. Do not create a second file store or put repository code into the prose CRDT. Verify the actual Files/IDE adapter because existing CodeMirror file handlers and workbench ownership are not necessarily wired together today.

For code blocks, use the registered block/source contract and embedded CodeMirror or workbench source view as appropriate. Resolve whether a block references a source object or holds an existing scalar/code payload; respect that owner's explicit source operations and history. Do not execute code on text edit. For raw Markdown, offer preview plus source, and explicit conversion/import to a native structured document if desired. Export Markdown/HTML through the existing publication owner, with documented fallbacks for objects/artifacts. Exact native restore uses canonical document data and references, not a lossy Markdown export.

### 9.4 Retire the old path

Inventory every Milkdown consumer and remaining Markdown serializer, including standalone file handlers, composer, note markup/agent-edit plugins, artifact embed adapters and tests. Migrate production consumers to the appropriate structured or source path. Remove obsolete Milkdown dependencies, patches, redundant adapters, and write-through paths once the real replacements pass. Keep explicit Markdown import/export and source fidelity functions only where those features still need them. No permanent flag or dual authoritative editor path. A bounded rollout/rollback may retain a read-only compatible path or prior deploy until the transition is proven; name its deletion condition. No silent fallback to full Markdown or JSON write on ordinary edits.

Stage gate: TR-U01–U08 and integrated release gates.

## 10. Branch, sequencing and deployment

Use `feat/document-engine-v2` in both repos. Proposed package paths are to be reconciled with existing workspace/SDK conventions in the first change; publish the library API boundary regardless of physical layout. Keep stage-specific reviewable commits/PRs or stacked sub-branches on the coordinated integration branches. No merging/deploying main is authorized by this spec alone.

| Stage | Delivery / dependency | Exit proof |
|---|---|---|
| 0 | Establish paired base, inventory owners and current traces; reproduce reported serialization/loading defect | Versioned baseline, ownership map, reproducible traces, outstanding Notes-port compatibility ledger |
| 1 | Upgrade Loro Rust + JS; compatibility and rollback | Old state, new updates, retained history, cross-runtime conformance |
| 2 | Generic binding and Theorem adapter; mounted native document slice | Precise local changes, real backend readback, stable identities, no whole-document hot path |
| 3 | Shared sync framework, documents + second real consumer | Offline edits and crash recovery, duplicate/out-of-order/rejected updates, convergence, durable receipts |
| 4 | Object graph and relationship operations | Real direct edges with evidence; CRM/Notes/Graph/agent share identity |
| 5 | Surface profiles, source routing, migration and retirement | Notes and composer behavior; actual source files preserved; no superseded production writer |
| 6 | Cross-repo release proof | Signed-in mounted app at matching deployed SDK/server candidate, measured workloads and fault cases |

Dependency contract: freeze operation, version, scope and identity seams at the beginning. Do not build the general sync runtime before Stage 2 proves its incremental model, but design the binding without hardcoding HTTP or React cache ownership. A small production-facing slice at each gate prevents a collection of unused libraries. Use the existing SDK generation/release pipeline; deliver a backward-compatible server first where necessary and verify UI compatibility before cutover. If a change is not backward-compatible, use a tested coordinated upgrade/rollback or named migration with backup, verification and recovery. Never claim a fixture or component-only test as proof of the deployed product.

## 11. Integrated acceptance scenario

Use a real authenticated workspace, the new server and the actual mounted app. No mock API or fake graph for this scenario.

1. Reopen a legacy note, verify its content, identity, marks, existing links and artifact references. Edit a paragraph without rewriting unrelated blocks or original repository files. Open and edit a raw Markdown file using the source editor; verify unchanged bytes outside the intended edit.
2. Create a native Note. Type three backticks, enter code, leave the code block, type three hyphens at the appropriate next paragraph. Create/nest/move blocks; undo and redo. Test Unicode and IME, then switch notes and return without losing focus state or edits.
3. Work while the backend is intentionally unavailable. Edit a cached note and create a local draft; prove acknowledged local data survives reload/process termination. Open the workspace again offline and recover pending content. Reconnect; verify accepted revisions and no duplicate effects.
4. Two independent peers (one real agent edit through the domain path and one human editor) change the same and different blocks. Verify converged canonical state, retained identities, valid marks, and local undo without deleting remote edits. Induce a refusal and preserve rejected work separately.
5. In Notes, promote selected content to a custom typed object; reference an existing Person and Project. Inspect direct graph edges and occurrence provenance. Open the same Person from CRM, change a property/typed relationship, and see the updated identity/state in Notes and Graph. Remove one of two mentions and then the last; verify independently asserted edges survive. Use the agent's actual tools to traverse and propose/commit an authorized change.
6. Insert an existing saved interactive artifact and a live collection. Interact with the runtime, verify state persists through its own owner and does not cause unrelated document serialization. Close/reopen and inspect both a current and a historical revision. Simulate unavailable renderer/server and retain useful fallback.
7. Open chat, compose a rich draft with reference, attachment, slash command and code block. Ensure typing never serializes the full draft. Submit while network latency is injected; accepted message matches the captured draft; delivery retry does not duplicate the message or erase the next draft.
8. Record the same mounted interaction on warm and cold paths, online and offline, small and large documents, and matching server/UI revisions. Verify all technical requirements applicable to the release and show evidence of removal of superseded writer paths.

## 12. Explicit non-goals and boundaries

- No new canonical document database, separate CRM graph or editor-defined document ontology.
- No migration of all RustyRed data to CRDTs; domain constraints retain their existing authority.
- No arbitrary third-party Editor.js plugin installation without validation; no broad expansion into a marketplace.
- No generic DOM-to-native transpilation; the generic binding is an editor bridge and native clients consume shared domain contracts.
- No byte-lossless Markdown export of arbitrary native objects. Source-file editing is the exact-source path.
- No complete life-agent redesign, all-surface offline migration, complete new CRM, or new artifact runtime in this spec. Prove the shared framework and two real sync consumers, then extend the other consumers under their own scopes.
- No reliance on an always-running browser background worker, best-effort unload request, or unacknowledged in-memory cache for durability.
- No permanent dual-authority write path, unused registry, or performance claim based only on unit tests.

## 13. Source and upstream references

- Editor.js [configuration/change events](https://editorjs.io/configuration/), [block API](https://editorjs.io/blockapi/), [block manipulation](https://editorjs.io/blocks/), [tool contracts](https://editorjs.io/tools-api/), [save output](https://editorjs.io/saving-data/), [release](https://github.com/codex-team/editor.js/releases/tag/v2.31.7).
- Loro [release 1.19.1](https://github.com/loro-dev/loro/releases/tag/loro-crdt%401.19.1), [JS API](https://www.loro.dev/docs/api/js), [undo](https://www.loro.dev/docs/advanced/undo), [version vectors/frontiers](https://loro.dev/docs/tutorial/version).
- [Awesome Editor.js](https://github.com/editor-js/awesome-editorjs), [Capacities](https://capacities.io/) as interaction reference, [CodeMirror](https://codemirror.net/) as embedded source editor.

**Final invariant:** Editor.js is the interactive surface; Loro is the live document engine; RustyRed owns accepted durable objects and relationships; synchronization connects local working state with authorized durable state; Markdown is a language of source and interchange, not a bottleneck for every interaction. The person and agent operate on the same objects, and the environment responds immediately.
