# Immersive publication foundation: versioned contracts

Parent: [SPEC-THEOREM-IMMERSIVE-PUBLICATION-FOUNDATION-1.0](SPEC-THEOREM-IMMERSIVE-PUBLICATION-FOUNDATION-1.0.md).
Requirements: [technical-requirements.md](technical-requirements.md).

This file is the single authored home of the wire shapes introduced by Phase A. Each contract names
the existing owner it extends. Nothing here creates a parallel store, chat runtime, identity or
capability authority. Implementations cite the section ID (C1–C5). A contract listed here is a design
commitment; whether it is implemented and verified is recorded only in [EVIDENCE.md](EVIDENCE.md).

## C1. Xanadu expansion — `theorem.xanadu-expansion/1` (XAN)

**Owner extended:** `rustyred-thg-server/src/theorem_xanadu.rs` (route) composing
`theorem_harness_runtime::start_discussion_from_seeds` (seeded branch, lineage, placement) and the
existing chat send handler `theorem_chat_turns::send_message` (message + `pending_turn` + run, keyed).
No new store, outbox table or run dispatcher.

`POST /api/xanadu/v1/expansions`

Headers: `Idempotency-Key: <operationId>` (minted by the client once per deliberate user action and
reused on every retry/reload of that action), `X-CSRF-Token` (existing bootstrap token).

```jsonc
{
  "projectId": "string",
  "seed":
    { "kind": "chat_block", "threadId": "…", "messageId": "…", "blockId": "…", "revisionId": "…" }
  | { "kind": "chat_message", "threadId": "…", "messageId": "…" },
  "instruction": "optional, 1..=2000 chars; absent = server default elaboration instruction",
  "placement": { "surface": "discussion" | "immersive", "slot": "optional ≤64 chars" } // optional, layout metadata only
}
```

Server behavior (normative detail lives in TR XAN-01/02/03):

1. Admission is the existing `mutation_context` (tenant write scope, CSRF, idempotency key) plus the
   existing turn admission. A visitor principal is refused with `xanadu_expansion_visitor_unsupported`
   until GUEST lands (C4), because the send path strips visitor `contextReferences`.
2. The expansion reserves its own receipt (operation `discussion.expand`) under the request's key.
   A completed receipt replays (`reused: true`) without touching any inner owner.
3. The seed is resolved **canonically on the server**: a `chat_block` must be a settled assistant
   block at exactly `revisionId`; a `chat_message` must be a persisted user message (message IDs are
   immutable: an edit creates a new message, so the ID is its own exact revision). Text is read from
   the store; the client never supplies seed text. A partial paragraph of a user message has no
   canonical anchor and is not accepted.
4. Seed step: `start_discussion_from_seeds` under the derived key `xexp-seed:<sha256(operationId)>`.
5. Send step: the existing send handler under the derived key `xexp-send:<sha256(operationId)>`,
   `If-Match` = the seeded thread's creation revision (stable across replays because it is read from
   the seed step's stored result), `contextReferences` = one `message` passage whose excerpt is the
   server-read canonical text, and `text` = instruction or the server default.
6. The expansion receipt completes only after the send returns its run. A failure between steps
   leaves the expansion receipt pending; replaying the same key resumes each inner owner from its own
   receipt, so at most one branch, one message and one run (`chat-turn:{branch}:{message}`) exist per
   operation.

Response `201` (or `200` with `receipt.reused: true` on replay):

```jsonc
{
  "record": {
    "schema": "theorem.xanadu-expansion/1",
    "operationId": "…",
    "status": "dispatched",
    "seed": {/* canonical seed refs as resolved */},
    "threadId": "…",
    "branchId": "…",
    "messageId": "…",
    "runId": "…",
    "placement": {/* echoed layout metadata or null */},
    "lineage": [/* XanaduLineageAssertion from the seed step */],
  },
  "receipt": {/* ChatMutationReceipt of discussion.expand */},
  "run": {/* the send handler's run handle */},
}
```

Named failures (problem+json `code`), as implemented:

| Status     | Code                                   | Meaning                                                                                                                                                                                                                                                |
| ---------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 404        | `xanadu_seed_not_found`                | Missing, deleted, or another principal's seed (one opaque answer, like every chat read)                                                                                                                                                                |
| 409        | `xanadu_seed_not_settled`              | The assistant message is still provisional                                                                                                                                                                                                             |
| 409        | `xanadu_seed_revision_stale`           | The block is not at `revisionId`; detail names the current revision                                                                                                                                                                                    |
| 422        | `xanadu_seed_kind_unsupported`         | Wrong seed kind for the message's role, or an empty user message                                                                                                                                                                                       |
| 422        | `xanadu_expansion_instruction_invalid` | Instruction blank or over 2000 characters                                                                                                                                                                                                              |
| 422        | `invalid_chat_request`                 | Malformed body or unknown field                                                                                                                                                                                                                        |
| 403        | `xanadu_expansion_visitor_unsupported` | Visitor principal (until GUEST)                                                                                                                                                                                                                        |
| 409        | `chat_idempotency_conflict`            | Same key, different request (a refused request keeps its key bound)                                                                                                                                                                                    |
| 202        | `xanadu_expansion_pending`             | A step failed transiently (5xx, 408, 425, 429); replay the same key. Carries `threadId`/`branchId` once the seed step committed                                                                                                                        |
| send's 4xx | `xanadu_expansion_send_refused`        | The branch committed but the send refused the turn (e.g. no usable model credential, revision conflict). `cause` names the send's code; the branch is visible, nothing is retargeted, and replaying the same key after the cause is fixed completes it |

Amendment (2026-12-08, implementation): `xanadu_seed_forbidden` is not used; a foreign seed is
indistinguishable from a missing one (`404 xanadu_seed_not_found`), matching every existing chat read.
`xanadu_expansion_send_refused` was added so a permanent refusal is never presented as resumable.
A completed receipt is read (request hash, owner principal included) **before** turn admission runs,
so a lost response replays as `200 reused` even when admission would now refuse a new turn
(Theorem `1771b6ccc`).

Moving or undoing a placement stays on the existing placement routes and never calls this route.
Cancel uses the existing `POST /api/chat/v1/runs/:runId/cancel`.
User-message seeds are pinned to the message at revision `1` (`ResourceRevision::Number`) with
lineage only; they do not create a placement (placements are block-addressed today).

## C2. Immersive publication — `theorem.immersive-publication/1` (PUB)

**Owner extended:** `rustyred-thg-server/src/theorem_publish.rs` (`/api/publish/v1`), its admission
(`admit_write`), deployment-store records and the UI publish proxy. The notes site records
(`publish-site:*`, `publish-slug:*`, `publish-publication:*`) and the script-free public notes path are
unchanged. Activation follows the CAS pointer pattern of `theorem-doc-retrieval::swap_active_generation`.

Manifest (author input; normalized by the server):

```jsonc
{
  "schema": "theorem.immersive-publication/1",
  "title": "≤200 chars",
  "description": "≤1000 chars",
  "artifact": {
    "documentId": "…",
    "position": "decimal string",
    "contentDigest": "sha256:…",
  },
  "runtime": {
    "artifactRuntime": "theorem.artifact-runtime/1",
    "surfaces": "theorem.immersive-surfaces/1",
  },
  "grants": {
    "surfaces": ["thread", "composer", "xanadu-branch", "artifact-inspect"],
    "operations": ["xanadu.expand"],
  },
  "initialScene": {
    /* opaque JSON ≤ 8 KiB, e.g. { "chapter": "…", "beat": "…" } */
  },
  "fallback": { "text": "plain/markdown ≤ 16 KiB, shown without JS/WebGPU" },
  "entry": { "guided": true },
}
```

Owner routes (tenant write + CSRF + idempotency, like every publish write):

| Route                                                                        | Effect                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/publish/v1/immersive/:slug/revisions`                             | Validate manifest and dependencies, read the exact pinned `theorem.app` revision from the document owner, verify its digest, snapshot the source (≤ 1 MiB) into an immutable revision record addressed by `revision = sha256(canonical(normalized manifest + source digest))`. Same content ⇒ same revision (idempotent). Does not change what is active. |
| `POST /api/publish/v1/immersive/:slug/activate` `{revision, expectedActive}` | CAS the slug's active pointer from `expectedActive` (null = none) to `revision`; pointer keeps `previous`. Conflict ⇒ `409 publish_activation_conflict` with the observed value; active pointer unchanged.                                                                                                                                                |
| `POST /api/publish/v1/immersive/:slug/rollback` `{expectedActive}`           | CAS back to the pointer's `previous` (refused when there is none).                                                                                                                                                                                                                                                                                        |
| `GET /api/publish/v1/immersive/:slug`                                        | Owner view: pointer and staged revisions.                                                                                                                                                                                                                                                                                                                 |

Public routes (no credential, `Cache-Control: no-store` like notes):

| Route                                                            | Effect                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/publish/v1/public/immersive/:slug`                     | Public projection of the active revision: `{schema, slug, revision, title, description, runtime, grants, initialScene, fallback, entry, artifact: {contentDigest, source}}`. Never document IDs, tenant, positions, owner fields or unactivated revisions. |
| `GET /api/publish/v1/public/immersive/:slug/revisions/:revision` | The same projection for a revision that has been active on that slug at least once (visitor pinning). Anything else is `404`.                                                                                                                              |

Named failures: `publish_manifest_unsupported`, `publish_manifest_invalid`, `publish_grant_unsupported`,
`publish_dependency_missing`, `publish_dependency_mismatch`, `publish_artifact_too_large`,
`publish_slug_taken`, `publish_activation_conflict`, `publish_rollback_unavailable`,
`publish_revision_not_found`.

Hostname resolution is a UI-server (Worker) concern: `THEOREM_PUBLIC_HOSTS` maps an allowlisted
`Host` to an immersive slug. Unset ⇒ no hostname resolves (default). No DNS is changed by this work.

**Amendment 1 (as implemented, Theorem `997d6747d`, `theorem_publish_immersive.rs`).** These fill in
what the table above left open; where they differ from it, they win.

- Every owner write answers `{record, pointer, receipt}`: `record` summarises the revision
  (`revision, title, stagedMs, activated, artifact{documentId, position, contentDigest},
sourceDigest, sourceBytes`), `pointer` is `{active, previous, updatedMs}`, `receipt` is
  `{operation, slug, revision, reused}`. Stage answers `201`, or `200` with `reused: true` for
  content already staged; activating the active revision again is `reused`.
- `GET /api/publish/v1/immersive/:slug` (tenant read) answers `{slug, pointer, revisions}`, newest
  first, never the source.
- Statuses: `422` for `publish_manifest_unsupported`, `publish_manifest_invalid`,
  `publish_grant_unsupported`, `publish_dependency_missing`, `publish_dependency_mismatch`,
  `publish_artifact_too_large`; `409` for `publish_slug_taken`, `publish_activation_conflict` (with
  `expected` and `observed`), `publish_rollback_unavailable`; `404` for `publish_revision_not_found`.
  The existing `publish_not_found` (404, a slug the caller does not hold or nothing active) and
  `publish_request_invalid` (400, malformed activate/rollback body) are reused.
- `expectedActive` must be present (it may be `null`). Repeating a rollback is refused as a stale
  conflict, so it is never applied twice. The `Idempotency-Key` is required and, as for the other
  publish writes, not stored: content addressing makes stage idempotent.
- Only html-app revisions publish (the form `theorem.artifact-runtime/1` hosts); another form is
  `publish_dependency_mismatch`.
- Immersive slugs are a namespace of their own (`publish-immersive-slug:{slug}`), independent of
  notes-site slugs; one tenant holds a slug, claimed once by insert-if-absent.
- The public projection's `artifact` also carries **`sourceDigest`**, the `sha256:` of `source`
  itself. The document `contentDigest` covers the whole document record and cannot be recomputed
  from the HTML, so readers check `sourceDigest`: the UI stage and package export refuse to build
  from bytes that do not match it.
- **Off by default.** The server mounts these routes, owner and public alike, only when
  `THEOREM_IMMERSIVE_PUBLICATIONS_ENABLED` is `1`, `true`, `yes` or `on`. Otherwise every immersive
  path is an unrouted `404`: nothing can be staged, activated or served, and the UI's `/p/:slug`
  shows not-found. Merging this code therefore switches on no public access; enabling it is a
  deployment decision (spec §1, §7).
- Slugs are claimed first come, first served across tenants. `THEOREM_PUBLIC_HOSTS` maps a host to a
  slug, not to a tenant, so the slug must already be held by the intended tenant before a host
  names it.
- Rollback moves the active pointer only. A revision the slug ever served stays readable at
  `/revisions/:revision` so visitors keep their pinned version, and there is no withdraw action yet
  (PLAN.md, Open risks).

## C3. Composable surfaces — `theorem.immersive-surfaces/1` (SURF)

**Owner extended:** the existing sandbox bridge (`src/lib/blocks/sandbox/app-bridge.ts`, JSON-RPC over
`MessagePort`, zod-validated `PageMethods`) and the artifact runtime host. No global registry.

Frame → host requests:

| Method             | Params                                                            | Result                                                                           |
| ------------------ | ----------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `surfaces.declare` | `{ version: 1, slots: SlotDeclaration[] }` (≤ 16 slots, ≤ 16 KiB) | `{ epoch, slots: { name, handle?, status: "mounted" \| "refused", reason? }[] }` |
| `surfaces.update`  | `{ epoch, name, bounds }`                                         | `{ status }`                                                                     |
| `surfaces.release` | `{ epoch, name }`                                                 | `{ status }`                                                                     |

`SlotDeclaration = { name: /^[a-z][a-z0-9-]{0,31}$/, kind: "thread" | "composer" | "xanadu-branch" |
"artifact-inspect", bounds: { x, y, width, height, unit: "viewport" | "px" }, anchor?: { mode: "pinned" |
"scene", worldPoint?: [x, y, z] }, requires?: string[] }`.

The host decides: a kind the publication's `grants.surfaces` does not list is `surface_not_granted`;
an unknown kind `surface_kind_unsupported`; a wrong `version` `surface_version_unsupported`; an
oversize or malformed message `surface_message_invalid`; a request carrying a previous epoch
`surface_epoch_stale`. Handles are opaque and epoch-scoped; the frame never receives thread, branch,
workspace, tenant or principal IDs, and cannot name one to bind. The host resolves each handle to an
instance it owns (the visitor's or signed-in person's own thread/branch).

**Amendment 1 (as implemented, UI `fdb3ed68`).** A frame whose host lends no surfaces (every App
outside a publication) answers every `surfaces.*` call with `surface_unavailable`. The frame SDK is
`window.theorem.surfaces.{declare, update, release, onChange}`; scene events arrive through
`window.theorem.immersive.onEvent` (method `immersive.watch`, notification `immersive.event`) and are
re-parsed and dropped when they name another workspace. A publication's frame runs with
`LIMITED_SANDBOX` (scripts only, no `allow` features, popups, forms or top navigation).

**Amendment 2 (working demo 1.1, 2026-12-12).** A fifth kind, `cad-part`, shows an editable
part that the publication carries in its own source: `SlotDeclaration` gains `part?: /^[a-z][a-z0-9-]{0,31}$/`,
required on a `cad-part` slot and refused (`surface_message_invalid`) on any other kind. The host
reads `<script type="model/x-featurescript" data-part="<part>">` from the digest-verified App
source, solves it on the CADrs kernel (`cadrs_featurescript` in `spatial/`, a wasm worker) and draws
it in the slot; the frame never receives the kernel or the mesh. A visitor's edits stay in their
browser (`localStorage`, keyed by slug and part). The server's grant list
(`theorem_publish_immersive.rs` `SURFACE_KINDS`) accepts `cad-part` and orders it last.

Each call answers an outcome, not a bare result: `{ ok: true, result }` or
`{ ok: false, code, message }`, where `code` is one of the refusals above or `surface_unavailable`.
`declare`'s `result` is the `{ epoch, slots }` shown in the table. For `update` it is
`{ status: "updated" | "not-mounted" }`, and for `release` `{ status: "released" | "not-mounted" }`.
`grants.surfaces` and `grants.operations` are enforced here, by the host page's broker, when slots
are declared. The server does not read a publication's grants: the expand route authorizes by owner
and seed alone. That holds only while slots are not bound to real threads. Before they are, the
server must check the grant and the slot binding (PLAN.md, Open risks).

## C4. Visitor session and claim (GUEST) — contract status: owner built, off by default

**Owners:** Django-Theorem `apps.guests` (decided 2026-12-08; full rules in its `docs/guests.md`) and
the UI server's `server/guest-session.ts`. The Rust guest principal, its reservation calls and the
claim copy are not built (PLAN.md §GUEST).

Browser ↔ UI server (`/api/guest/v1/session`, no ids ever reach the browser):

| Call   | Answer                                                                                                                                                                 |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `{guest: null}` with no cookie (no call, no allocation); `{guest: {state, expiresAt, budget}}`; `{guest: null, ended: true}` and the cookie cleared when it is refused |
| `POST` | Same-origin JSON only. `201 {guest, resumed: false}` + `Set-Cookie` on a new start; `200 {guest, resumed: true}` when the cookie still resolves; `409 guest_signed_in` |

`budget` is `{limitMicros, spentMicros, heldMicros, remainingMicros}`. Refusals are `{code}`: the
control plane's own `guest_*` codes pass through; anything else, and any missing configuration, is
`503 guest_unavailable` with no cookie. The cookie is `__Host-theorem_guest` (production: `Secure`,
`HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`).

Trusted servers ↔ Django-Theorem (`/internal/guest`, a `guest:admit` key minted for the guest tenant):

| Route                                    | Caller    | Purpose                                                                                       |
| ---------------------------------------- | --------- | --------------------------------------------------------------------------------------------- |
| `POST /workspaces`                       | UI server | Start: `{workspaceId, tenantSlug, projectSlug, state, epoch, expiresAt, budget, credential}`  |
| `POST /workspaces/resolve`               | UI server | `{credential}` → the workspace without its credential; every unusable credential is `401`     |
| `POST /reservations`                     | Rust      | `{workspaceId, epoch, runKey}` → hold; `201` new, `200` replay; `402`/`429`/`503`/`409`/`410` |
| `POST /reservations/{id}/settle`         | Rust      | `{costMicros}`; idempotent for the same cost                                                  |
| `POST /reservations/{id}/release`        | Rust      | Return the hold unspent                                                                       |
| `POST /claims/continuations`             | UI server | `{credential}` → single-use `{continuation, expiresAt}`                                       |
| `POST /claims`                           | UI server | `{continuation, credential, workosUserId, tenantSlug}` → `{claimId, state, source, target}`   |
| `POST /claims/{id}/complete`, `/abandon` | Rust      | `{mapping, receipt}` (one-to-one) revokes the credential; abandon unfreezes                   |
| `GET /purges`, `POST /purges/{id}`       | Rust      | Expired workspaces whose store data must be removed                                           |

Bearer secrets (`thg_…` credential, `thc_…` ticket) travel only in bodies and cookies, are stored
only as digests, and are never logged. Money is integer micros.

## C5. Scene events and narrative — `theorem.immersive-events/1`, `theorem.immersive-scene/1` (SCENE)

**Owner extended:** host-side projection over existing producers (per-run SSE `run.event` frames with
`seq`, expansion receipts, thread readback). There is no workspace-level event stream in Rust today
(BASELINE.md); the envelope below is produced by a thin host adapter and is the contract a future
server stream must match.

```jsonc
{
  "v": 1,
  "workspace": "opaque handle", "epoch": 3, "seq": 41,
  "kind": "message.admitted" | "message.settled" | "branch.created" | "run.status" | "artifact.changed" | "object.selected",
  "origin": "user" | "agent" | "replay",
  "operationId": "optional", "causationId": "optional",
  "refs": { /* opaque handles only */ },
  "data": { /* kind-specific, bounded */ }
}
```

Projection rules: per epoch, apply in `seq` order; a duplicate `seq` is ignored; a gap holds later
events and asks for a snapshot `{ epoch, cursor, state }`; an envelope from an older epoch is dropped;
`origin: "replay"` events update the projection but never produce operation intents. Scroll, frame
ticks and seeks are local and cannot call any operation.

Narrative: `{ v: 1, chapters: [{ id, beats: [{ id, span: [start, end] /* normalized 0..1 */, layers, camera? }] }] }`.
`camera` is `{ x, y, z, zoom }` at the beat's end. The beat moves to it from the previous beat's
camera. The first beat starts from the identity camera, and a beat without a camera holds the
previous one.
`beatAt(progress)` and layer state are pure functions of progress, so any seek sequence is reversible.
Personal scene state is `{ v, beat, choices, overlay }`, serialized with a version and migrated or
reset (never thrown away silently) when the version is unknown. The ending is a pure function of the
projected work state and the authored ending table.
