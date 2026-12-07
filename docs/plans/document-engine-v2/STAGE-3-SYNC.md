# Stage 3 — sync core (frozen contract from the sync scout)

Status: frozen from a read-only scout bound UI@695de94f / Theorem@9ebdbc8d32
(source-verified, NOT live-executed; all TR-S rows open/not_run, live required).
The sync CORE is domain-agnostic transport/storage, independent of the editor
binding — buildable in parallel with B2/B3. Implementation gated on the owner
decisions §8 (D1–D8) for the protocol/transport parts; the durability foundation
(S1) is independent of those and may proceed.

## The two sharpest traps (verified)

1. **Pull cursor must be SERVER-derived.** Persist `acceptedCursor` = the
   `versionVectorBase64` of the last pull (or imported snapshot). NEVER send the
   client's live `session.versionVector()` as `since` — after a local push the
   server may not hold those ops, and `updates_since` refuses `stale_update_cursor`
   (`product.rs:1180-1197`). A client using its own VV fails every cycle.
2. **Push is strict head-CAS, pull-to-head-then-push.** `transact` compares
   `expected == snapshot.summary.revision` EXACTLY (`product.rs:1454-1466`) and
   `try_import_connected_batch` rejects pending deps. The only always-valid push
   is `exportUpdate(acceptedCursor)` — one coalesced delta containing the client's
   ops AND their dependencies. Per-keystroke stale segments are refused as pending
   deps. On 409 `revision_conflict`: pull (cursor/bootstrap) → re-coalesce → retry
   with a NEW key.

## X1 contract hole (D1)

`DocumentUpdates` carries no revision pair, but `transact` needs
`expectedRevision{contentDigest, position}`. After a pull the client knows the VV
but not the revision pair. Options: (a) extra `documents.get` per push (correct,
one extra round trip + race); (b) adopt `currentRevision` from a 409 body (fails
once first); (c) **additive `revision` field on `DocumentUpdates`** (recommended;
X1 is frozen with a key-set test `document.rs:1120-1140`, so this is an owner
decision + a legitimate additive test update, not a weakening).

## Foundations to reuse (do NOT hand-roll a second transport/storage)

- `@rustyreddb/browser` (vendored 0.2.0): `mutate(batch)` one atomic commit,
  durable-before-resolve; `queryNodes({prefix})` byte-order scan (queue index);
  shared-mode is **at-least-once across tabs** → every outbox write must be an
  idempotent whole-record upsert keyed by a stable id (never read-then-increment).
  `controlEvents` defaults true (2 graph writes per node — TR-P06 input).
- `src/lib/workbench/layout/checkpoint.ts`: `Outcome<T>` (accepted/refused{code}/
  uncertain/failed), `storageOutcome` (quota/denied/blocked/unavailable/too_large/
  corrupt/account_changed), `createLocalStore({directory,account,open})` account-
  scoped one-node-per-call, `checkpointDirectory(account)`. A second handle over
  the same directory is safe (shared by name). The sync core RECEIVES a store from
  its host; it never opens a database.
- `src/lib/workbench/documents/documents.ts`: the crash-safe pending→accepted loop
  to copy (PendingState inflight/conflicted/refused/uncertain/restored; `restored`
  never auto-sent; `signatureOf` dedupe; persist merges another tab's edits).
- `DraftStore` (`documents/local.ts`): durable pending-intent state discipline.
- No durable outbox exists today (WIRING:171, EVIDENCE:160). `AppDocument.pending`
  (apps.ts:139) is in-memory, lost on reload — the thing to replace.
- Missing seams S1 must add: a `writeBatch`/`mutate` pass-through on LocalStore
  (atomic checkpoint+outbox boundary, keeping Outcome/account mapping); `queryNodes`
  in the wrapper + test-double (`test-storage.ts` only has getNode/mutate/close).

## Live defects carried

- Snapshot preconditions now use Fern's `number | bigint`, matching the
  server's existing u64 query. `TheoremDocumentSession` and `AppDocument`
  carry the received position unchanged; they refuse an already-rounded
  number. Stored `revisionPosition` is decimal text, never a `Number()`
  conversion. The SDK transport test echoes `9007199254740993` as the
  exact query value; the session test also checks `If-Match` and the body.
- `DocumentChangeEvent.position`/`nextPosition` declared `number` in SDK but runtime
  BigInt past 2^53 — declared ≠ runtime contract. Treat feed cursors as
  number|bigint|string. Probe before depending on it.

## Recommended boundary + records

`Theorem-UI:src/lib/sync/` (PLAN:101 reserves it): app-owned, domain-agnostic,
framework-free; receives an account-scoped LocalStore from its host; never opens a
DB, never imports React or `packages/loro-editorjs`; talks to the server only via
`@theoremharness/sdk` typed native methods (updates/transact/snapshot/get/changes) —
NEVER MCP. Records (stable ids, accountId stamped, no ownership/_rr_ keys):
`theorem-sync:head:<tenant>:<kind>:<resource>` (SyncHead: status, baseB64 recoverable
copy, segmentCount/Bytes, acceptedCursor server-derived, revisionPosition STRING,
revisionDigest, inflight{key,payload,expectedPosition,expectedDigest,startedAtMs},
savedAtMs); `theorem-sync:seg:...:<ordinal>` (SyncSegment append-only);
`theorem-sync:refused:...:<atMs>` (SyncRefused retained material). Checkpoint:
append one small segment per committed batch; coalesce (one atomic mutate: delete
segments + upsert baseB64 + update head) at a threshold — ~hundreds of bytes/edit,
not a whole snapshot per keystroke (TR-P06); atomicity removes the segment/head gap.

## Domain adapter seam (TR-S10, one core two payload kinds)

`SyncDomainAdapter<P>` { scope{account,tenant,workspaceId}, recordId, kind:'crdt'|
'revisioned', snapshot/restore/cursor/pending (local), pull/push/classify/applyRemote
(remote, typed native routes) }. Core owns only domain-independent logic: records,
atomic persistence, coalescing, idempotency freezing, retry/backoff, refusal
retention, reconnect, status. No domain semantics, no CRDT in the revisioned path.
Loro adapter maps 1:1 to B1 `exportUpdate/importRemote/versionVector/frontiers` +
`doc.oplogVersion()` for oplog-truth cursor.

## Undo/origin rule (verified)

Commit origins do NOT persist/transmit (loro.rs:5741-5756); `importRemote` only
imports (no commit); `subscribeUpdates` is echo-free. Inbound pull bytes are remote
by transport definition → apply ONLY via `session.importRemote`, never a local
commit/transact re-entry. Rebase (TR-S05) creates new ops under a distinct local
origin (`local:<peer>#rebase`) + a NEW peer (`setPeerId`; no fork) so undo cannot
revert a rebase as a keystroke.

## §8 Owner decisions (do NOT decide in implementation)

- **D1 — DECIDED (c), owner approved:** add an additive `revision{position,
  contentDigest}` field to `DocumentUpdates` (reuse wire `DocumentRevision`), so one
  pull returns both the next VV cursor and the revision pair `transact` needs.
  Backward-compatible; the key-set test updates additively (not weakened). Folded
  into X2b (same files + one alpha.17 SDK tarball). Unblocks S2's pull→push cycle.
- **D2** SDK re-vendor alpha.17 with `documents.updates` — RESOLVED via X2b (it
  bumps + re-vendors the same tarball, which now includes X1's updates + X2b's
  blocks). Vendored alpha.16 has no updates method; Stage 3 transport gates on it.
- **D3** The mounted workbench layout is the second sync consumer (TR-S10).
  It uses the `revisioned` adapter over the existing JSON/CAS authority, not
  Loro. A layout intent keeps its original base revision; a different remote
  winner is a refusal, not content to merge and overwrite. The workspace block
  state transport remains unchanged. The mounted live proof is separate from
  the layout owner's component tests.

- **D4** Push concurrency: strict head CAS (pull→push, 409 retry) vs ancestor/base-VV
  precondition (X3 remaining TR-S03). Lean strict CAS first; ancestor-base later.
- **D5** TR-S01 offline cold reopen: browser app-shell cache (service worker — none
  exists today) in scope, or desktop-host-only claim? Changes the oracle env.
- **D6** Subscription discovery: poll `documents.changes` (scans all tenant nodes,
  product.rs:1943-1972) vs per-document stream. Server + scaling decision.
- **D7** Core location: `src/lib/sync/` (host-owned store) — DECIDED (scout rec,
  PLAN reserved; domain-agnostic, host owns the account store + retirement).
- **D8** Refused-change retention + rebase automatic vs user-confirmed (TR-S05).
  Product behavior.

## Same-device concurrency

Two tabs of one browser account share one device head. The database owner
serializes individual calls, not a read/modify/write sequence. The core now
uses a separate per-account, per-record Web Lock for each local decision. It
re-reads the head inside the lock and releases it before awaiting the server.
A late answer may settle only the key it names, not its replacement.

A freeze takes the durable base and listed segments, not the open tab's live
document. Loro exports from the **accepted cursor**, not the version of the
base snapshot, which can already contain coalesced pending edits. If a quota
refusal leaves a dependency only in memory, the outbox refuses to export
dependent work. An unrelated accepted delivery cannot clear that error. If a
tab is behind the device's accepted cursor, it imports the device base as
inbound work without a local edit or echo.

The shared-store tests hold one append while a second core requests the same
lock, append during a network pull, and check same-device Loro catch-up.
These are not two Chrome tabs on native OPFS. That live interleaving run and
the mounted revisioned-layout conflict remain separate gates.

## Naive traps (avoid)

New OPFS database instead of the account store; localStorage/IndexedDB bypassing
Outcome; StateReplica SSE-to-local-server for documents (not native); revise
whole-snapshot on the edit path; per-keystroke exportUpdate segments (pending-dep
refusal); idempotency key generated in the request path (must be durable before
first attempt); live session VV as pull cursor; revisionPosition as JS number; MCP
tools/call; compacting local history while segments pending (evicts recoverable copy).

## Units

- **S1 (durability foundation, independent of D1/D3–D8):** `src/lib/sync/` record
  family + LocalStore writeBatch pass-through + queryNodes test-double + coalescing
  checkpoint + crash matrix (fake store) + SyncDomainAdapter seam + transport
  interface (real SDK wiring deferred to S2). Parallel to X2b/B2.
- **S2 (protocol/transport):** pull/push/reconnect/bootstrap over SDK updates/transact
  (needs D1 + X2b re-vendor D2). Loro domain adapter.
- **S3 (live TR-S rows):** env-gated runner `scripts/e2e/document-engine.mjs` on the
  local stack; db_backed crash oracle (real OPFS node inspection); second consumer.
