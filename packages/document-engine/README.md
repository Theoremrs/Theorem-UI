# `@theorem/document-engine`

Theorem's Document Engine 2.0 adapter: the canonical Loro block schema, the
registry projection an editor derives its tooling from, the Editor.js projection,
and a Documents v2 session that commits incremental update bytes.

It consumes `@theorem/loro-editorjs` (the generic binding) and the SDK's wire
types; it does not import app sources, React, the state store or the UI layer.
`node scripts/check-dependency-boundary.mjs` holds that boundary.

## What it owns

| Module             | Authority it implements                                                                                                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/schema.ts`    | theorem-doc-session's canonical layout: a `blocks` LoroTree with fractional index jitter 0, `text:{TreeID}`, `attrs:{TreeID}`, identity = the `TreeID`, the `theorem.trash` parking node |
| `src/registry.ts`  | the effective block registration (X2b route): marks, expansions, kinds, declared fields, toolbox and shortcuts                                                                           |
| `src/values.ts`    | `blocks::attr_value`, `checked_flags`, `set_checked`, `rows_field`, `items_value`                                                                                                        |
| `src/canonical.ts` | `blocks_in_order` / `is_content_block` — the canonical outline two runtimes compare                                                                                                      |
| `src/editorjs.ts`  | `blocks::save`, plus the opaque projection of a kind this build does not declare                                                                                                         |
| `src/session.ts`   | Documents v2: `snapshot` bootstrap, `transact` commit of incremental bytes                                                                                                               |
| `src/revision.ts`  | a revision position carried verbatim, never coerced                                                                                                                                      |

The encodings are frozen in
`docs/plans/document-engine-v2/STAGE-2-B2-ADAPTER.md`. Do not re-derive them.

## Identity

A block's durable identity is its Loro `TreeID`. The canonical engine has no
second, logical id (`SessionBlockId` _is_ the TreeID), so the adapter reports the
node's own id and writes no `id` attribute — writing one would be destructive,
not redundant, because `blocks::load` clears every attribute of a block it
rewrites. The adapter therefore declares no `newBlockId`: a block added or split
gets the identity its node was created with, and the binding asks the adapter for
it after creating the node.

## Marks

`markConfiguration(registration)` is the union of the registration's inline tools
— every declared mark key with the registry's expansion. It is generated, never
hand-kept: Loro binds a key to one expansion for a document's life and
`configTextStyle` REPLACES the whole configuration, so a partial map silently
disables the marks it forgot.

`referenceKey` is the registration's own reference mark. When the roster declares
a valued `reference` mark (it does: `InlineToolKind::Reference`, added by owner
decision D, STAGE-4-GRAPH.md), `markConfiguration` configures that key and sets
`referenceValue: 'json'`, because the canonical read path keeps **string** mark
values (`marks::MarkValue::Text`): the binding serializes `{type,id,...}` to a
JSON string for the mark value and `referencesOf` parses it back. A roster that
declares no reference mark yields no `referenceKey`, and `reference-place` is
refused by Loro rather than stored under an undeclared key.

## Opening and committing

`TheoremDocumentSession.open` reads the head, bootstraps the snapshot against
that revision (`expectedPosition`/`expectedDigest`), verifies the bytes against
`revision.contentDigest`, and binds a `LoroEditorSession` whose undo excludes
`theorem.inbound.` — the same prefix the canonical engine excludes, so a local
undo never reverts work that arrived from elsewhere.

`commit(idempotencyKey)` sends only the incremental bytes Loro emitted for local
transactions (`subscribeUpdates`), with `expectedRevision{contentDigest,
position}` carried verbatim and the position also stated as `If-Match`. A commit
with nothing authored is refused here; the bytes are kept if the authority
refuses, so a retry sends the work rather than losing it.

The bytes a commit sends leave that queue when it is sent, not when the answer
arrives: a person types through a save (and a commit waits for a CSRF token
first), so a keystroke that lands while the authority is reading is the _next_
commit's work. A refusal puts the sent bytes back in front of that work.

A revision position is a u64. `exactPosition` is the one place the wire's
`number | bigint` meets an API typed as `number`, and it refuses a value this
runtime cannot hold exactly rather than rounding it (`apps.ts:170`'s
`Number(position)` is the defect this replaces). The >2^53 transport guard itself
belongs to the sync owner (TR-S03).

## A kind this build does not declare

The Editor.js projection reads such a block _without_ a spec: its text and every
attribute it carries, under the names the document stored them, marked
`readOnly`. The canonical engine returns an empty `data` map for the same block
(`blocks.rs:145`); that loses a document the editor could not have written but
must still be able to show.

## The registration, and the capture

At runtime the registration comes from the native route
(`client.documents.blocks()`), and `TheoremDocumentSession` is opened with that
value.

`fixtures/blocks-registration.json` is a _capture_ of the same registration, taken
from `theorem-block-registry`'s own `registration()` (Theorem @ `f2fc6e5c7c`), for
the callers that have no server: the cross-runtime corpora, the benchmark and the
component suites. Nothing at runtime reads it. See `fixtures/README.md` for how to
regenerate it — it is one command, and it is the only data in this package.

## Validating

Run these from this directory with the repository root already installed
(`bun install` there); this package has no node_modules of its own.

```sh
bun test                    # adapter encodings, marks, projection, session lifecycle
tsc --noEmit                # this package's own strict config
node scripts/check-dependency-boundary.mjs
```

Changing the roster means regenerating the capture and re-running the affected
suites (`src/lib/documents`, `scripts/xruntime`).

## How the two packages resolve, and why it is declared

`@theorem/loro-editorjs`, `@theoremharness/sdk` and `loro-crdt` are PEERS here,
and `loro-crdt`/`@editorjs/editorjs` are peers of the binding. Both packages are
consumed as source through the root `tsconfig.json` `paths` map, not as installed
copies.

That arrangement is a correctness requirement, not tidiness. `loro-crdt` is a
WASM CRDT that keeps state per module instance: a second copy makes
`instanceof LoroDoc` false and every document operation refuse. Bun installs a
package's `dependencies` and `devDependencies` into every copy it makes of it, so
declaring the CRDT as a devDependency (for a package-local test run) or the
binding as a `file:` dependency (which is copied, not linked) puts a second copy
on disk whose location depends on a hoisting heuristic. `test/packaging.test.ts`
holds both halves: the CRDT and Editor.js stay peers of the binding, the binding
and the SDK stay peers of this package, and the copy an importer at either
package's source would load is the same one.

## How the app bundle finds them

By name, as source: the root `vite.config.ts` aliases `@theorem/document-engine`
and `@theorem/loro-editorjs` to `packages/*/src/index.ts`, which is the same
resolution the root `tsconfig.json` `paths` map gives tsc and the tests. Nothing
in the app imports a path into `packages/`, and `loro-crdt` is deliberately not
aliased, so it resolves to the one root install. `test/packaging.test.ts` reads
the vite config and fails if either alias stops pointing at source, or if the
CRDT ever gains one.

The alternative considered and not taken: making `packages/*` a bun workspace.
It would work, but it changes how every package in the repository installs to
solve one resolution, and the alias keeps the single instance with no install
change.
