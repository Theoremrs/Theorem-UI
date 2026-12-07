# Stage 3 prerequisite X1 — Documents v2 update-byte readback (frozen contract)

Status: frozen by orchestrator before implementation. Named extension X1,
permitted by spec §7.2 (backward-compatible server/SDK extension). This is a
**server-side prerequisite** for Stage 3 incremental sync; it is independent of
the G2 UI binding (B1/B2/B3) and may be built in parallel. It does not open the
G2 gate — the UI sync integration still waits for the binding.

## The gap (proven, not assumed)

- `GET /api/documents/v2/events` → `product.changes()` → `WireChangeEvent`
  (`theorem_documents.rs:146`) carries **metadata only**: position, documentId,
  revision, operation, actorId, originSurface, projectionDigest. No update bytes.
- `wire_snapshot` (`theorem_documents.rs:926`) returns the **full** canonical
  bytes (base64) — correct for hydration, too heavy for incremental sync.
- `transact` (`theorem_documents.rs:1530`) already **accepts** `updates_base64`
  on the write path; there is no symmetric incremental **read** path.
- Stage 1 proved the canonical snapshot retains full replayable history
  (TR-L02/L03), so a delta can be exported from the canonical doc without a
  storage schema change.

The feed is *discovery* (which documents changed — already exists). What is
missing is *delta retrieval* (the bytes a client lacks).

## Frozen approach (schema-free, native-first, additive)

Add a typed native endpoint that exports Loro update bytes for one document
since a caller-supplied version vector:

- `GET /api/documents/v2/documents/:document_id/updates?schema=<wire>&since=<base64 VersionVector>`
  → `{ schema, documentId, updateBase64, versionVectorBase64 }` where
  `updateBase64` is the Loro update exporting everything the canonical doc has
  after `since`, and `versionVectorBase64` is the doc's current VV (the client's
  next `since`). An up-to-date client gets an empty/zero-length update.
- Derive from the canonical doc (`DocSession`/`LoroDoc` export-from-VV); **no
  storage schema migration**, no new persisted container. Reuse the existing
  export seam in `theorem-doc-session`/`theorem-doc-store`; do not edit
  `theorem-doc-session`'s park/schema code (B4 owns that, already landed).
- Additive wire type in `theorem_surface_contracts` (follow `DOCUMENT_WIRE_SCHEMA`
  + `validate_wire_schema` discipline); additive typed method in
  `packages/theorem-sdk`. **Native typed API + SDK only — never MCP `tools/call`.**
- Backward-compatible: existing `events`, `snapshot`, `transact` contracts are
  unchanged; old clients ignore the new endpoint.
- Provenance: a wrong-document or malformed `since` is refused whole (reuse the
  E-unit provenance guard / `ProductError` refusal codes); never partial.

**Identified consumer:** Stage 3 incremental remote sync (the UI StateReplica
successor pulls the feed for discovery, then this endpoint for the delta).

## Stop-and-report (do not hand-roll)

Stop and report to the orchestrator BEFORE proceeding if any of these hold:
1. The canonical doc does **not** retain full history at this pin (contradicts
   Stage 1) so export-from-VV cannot produce a correct delta.
2. The only way to serve per-change bytes is to **persist update bytes per
   commit** (a storage schema addition). The alternative — additive
   `updateBase64` on `WireChangeEvent` — is a fallback that needs an explicit
   owner decision because it changes durable storage. Do not choose it silently.
3. The wire schema cannot be extended additively without breaking existing
   clients, or the SDK contract requires a breaking change.
4. Loro 1.19.1 lacks a correct export-from-version-vector API on the Rust side.

## Footprint (disjoint from active workers)

- `rustyredcore_THG/crates/theorem-doc-store/src/**` (readback export helper).
- `rustyredcore_THG/crates/rustyred-thg-server/src/theorem_documents.rs` (endpoint).
- `rustyredcore_THG/crates/theorem-surface-contracts/src/**` (additive wire type).
- `packages/theorem-sdk/**` (additive typed client method + test).
- **Not** `theorem-doc-session` park/schema (B4), **not** UI `packages/loro-editorjs`
  or `src/lib/blocks` (B1/B2). No shared program docs except this brief's evidence.

## Validation ladder (pooled slot, exact commands recorded)

- `cargo check --locked` for each changed package (appropriate target).
- Failing-first focused tests: client at VV v receives exactly the missing
  updates and converges to the server state; empty delta when up-to-date;
  wrong-document refused; malformed `since` refused; existing feed/snapshot
  byte-unchanged (backward-compat guard).
- SDK: `npm test` in `packages/theorem-sdk` (additive method test; no regression).
- Affected suite + integration boundary; doctests separately.
- Bind executed evidence to the Stage 3 sync checklist rows it satisfies; keep
  `oracle_class`/`implementation_mode`/`evidence_class`/`substitution_allowed`/
  `live_oracle_required`. A skipped native-gated test is not a pass.

## Review seams (orchestrator REV)

Correctness of export-from-VV (delta completeness + convergence), refusal
behavior, backward compatibility (no existing contract drift), native-first
(no MCP shim), schema-free claim verified, no hand-rolled second registry.
