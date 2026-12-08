# Plan and decisions: SPEC-THEOREM-IMMERSIVE-PUBLICATION-FOUNDATION-1.0

This file records the slices actually delivered, the decisions taken against D1–D6, the deviations
from the brief and current code, the GUEST design with its blockers, and the open risks. Status by ID
is in [EVIDENCE.md](EVIDENCE.md).

## Slices delivered (draft PRs, never merged)

| Order | Slice                                                                     | Repo       | Commit      | Contract | IDs advanced              |
| ----- | ------------------------------------------------------------------------- | ---------- | ----------- | -------- | ------------------------- |
| 0     | Spec and versioned contracts recorded                                     | Theorem-UI | `67d3cee8`  | C1–C5    | all (definition)          |
| 1     | Pure scene, event and surface modules                                     | Theorem-UI | `2f108ca7`  | C3, C5   | SURF-03, SCENE-01..03     |
| 2     | Expand a settled passage into a branch (UI)                               | Theorem-UI | `911c817f`  | C1       | XAN-01..03                |
| 2     | Expand as one durable server operation                                    | Theorem    | `4db27142d` | C1       | XAN-01..03                |
| 2a    | Replay a completed expansion before admission                             | Theorem    | `1771b6ccc` | C1       | XAN-02                    |
| 3     | Immersive publication owner (records, CAS pointer, public projection)     | Theorem    | `997d6747d` | C2       | PUB-01..03                |
| 4     | Surfaces over the bridge; `@theorem/immersive` library; reference fixture | Theorem-UI | `fdb3ed68`  | C3, C5   | SURF-01..03, SCENE-01..03 |
| 5     | `/p/$slug`, host allowlist, package import/export, publication stage      | Theorem-UI | `5b30738d`  | C2, C3   | PUB-01..04, INT-04        |
| 6     | Companion records and checklist                                           | both       | this PR     | n/a      | n/a                       |
| 7     | Spec-review fixes: immersive routes off by default; concurrent-retry test | Theorem    | `e5f27e399` | C2, C1   | PUB-01..03, XAN-02        |

The order was: WP0 baseline, then the contracts, then WP3 alongside the pure WP4 modules, then WP1
(owner first, then UI) and WP2, then an independent review whose findings were fixed in slices 2a, 3
and 5. WP5 stopped at design (below). The WP6 mounted journey was not run.

## How D1–D6 were applied

- **D1.** A revision is an immutable record addressed by `sha256(manifest + source digest)`, with a
  snapshot of the App's HTML. A visitor's page keeps the revision it loaded (`?revision=`). A newer
  active revision is offered, never swapped in. Visitor state lives in the frame only
  (`pinnedAppState(null)`); no visitor writes back to a publication.
- **D2.** Authority stays in owners: publish admission and CAS in Rust, the host allowlist in the UI
  server, surface grants in the host broker. The frame can only declare slots that the host resolves.
  Conversation slots are placeholders until a visitor has a real session. No simulated chat was built.
- **D3.** Three states are kept apart: the immutable revision (Rust), visitor work (canonical chat
  owners, through C1), and narrative/camera/layout state (`narrative.ts`, `scene-state.ts`, pure and
  reversible). `origin: "replay"` events never produce intents (property-tested).
- **D4.** No auth surface was added. Public reads are credential-free. Guest work is design only and
  fails closed (below).
- **D5.** Expand is a separate, deliberate operation (drop on the drag-only "Expand here" target, the
  block menu, the `e` key, or the user-message button). Hover, drag-start and reposition send nothing.
  One action mints one operation id. A pending one is resumed, never re-minted.
- **D6.** Existing owners were extended in place: chat receipts and turns, the publish module,
  `conversation_apps` revisions, the sandbox bridge and `BlockFrame`. No new registry or crate.

## Deviations (each is also in CONTRACTS.md where it changes a shape)

1. **Explicit expand is one server operation.** The existing drop (seed with
   `startDiscussionFromSeeds`, then a separate `sendSideMessageMutation` from the client) stays for
   moving and seeding. Expand is a new route that runs both inner owners under one receipt with
   derived keys. That gives WP3 its single durable receipt, which a client-side pair cannot.
2. **User-message seeds** are pinned as a resource at revision `1`, with lineage only and no
   placement, because placements are block-addressed. **Partial user-prompt paragraph anchors are not
   supported**: no stable canonical anchor exists, so none is fabricated (WP3 allows naming this
   limitation).
3. **A foreign seed is `404`, not `403`** (`xanadu_seed_forbidden` is unused), matching every chat read.
4. **Permanent send refusals** are `xanadu_expansion_send_refused`, not "pending", so the UI never
   offers a resume that cannot finish.
5. **Immersive slugs are their own namespace.** Refusing across notes and immersive slugs would have
   meant changing notes behaviour, and their public paths differ.
6. **Only html-app revisions publish.** The artifact runtime hosts HTML.
7. **`sourceDigest` was added to the public projection** so the page and the export can verify the
   bytes they run or package. The document `contentDigest` cannot be recomputed from the HTML.
8. **A publication frame is scripts-only** (`LIMITED_SANDBOX`). The default App frame's `allow` list
   lets a permission the person granted this origin (geolocation, confirmed in Chromium by the review)
   reach a publisher's code. Phase B may need `fullscreen` or pointer lock: grant those one at a time,
   on review, never the App default.
9. **Host routing is decided by the request host only.** The first cut decided it from the path,
   which let `/P/slug` on Theorem's own host present a publisher's page as the root.
10. **Luma v10 is compute-only.** The reference fixture relaxes the graph on the GPU and draws it
    with a 2D canvas, with a static 2D fallback. No second GPU pipeline exists.
11. **Immersive publications are off by default.** The server mounts the C2 routes only when
    `THEOREM_IMMERSIVE_PUBLICATIONS_ENABLED` is set. The spec forbids a public access switch in this
    task, and merging to `main` deploys, so mounting them unconditionally would have been that switch.

## GUEST (WP5): design, not enabled

Nothing in WP5 is enabled. No route, cookie or config was added, so every entry point is closed by
construction.

What exists to reuse (BASELINE.md):

- The visitor principal: an `audience:public` bearer plus `X-Theorem-Visitor`. The visitor id is
  honoured only for a bearer with that scope. The UI proxy (`src/server/theorem-proxy.ts`) forwards the
  signed-in person's own bearer, so a browser-sent visitor header has no effect there.
- Visitor runs drop tools. Expansion refuses visitors (`xanadu_expansion_visitor_unsupported`),
  because a visitor send drops its context references.

Proposed design, for decision:

1. **Credential.** At the first deliberate interaction, the UI server mints an opaque, host-only,
   `HttpOnly`, `Secure`, `SameSite=Lax` cookie (no `Domain` attribute, so no broad domain cookie) from
   a server-side visitor record. The UI server, not the browser, derives `X-Theorem-Visitor` from that
   record. A client-sent visitor header is always dropped.
2. **Isolation.** Each visitor gets a workspace in a **dedicated guest tenant** named by config, not
   the founder's tenant. That makes cross-tenant isolation structural, and founder data and connected
   accounts unreachable.
3. **Budget.** A reservation owner admits each run against configured per-visitor and global limits
   (turns, tokens, cost, time, storage, concurrency, TTL) before dispatch. Tools and subagents draw
   from the same reservation, and usage is reconciled at settle. A missing limit refuses (fail closed).
   No numbers are invented here.
4. **Claim.** Explicit "keep what you started", then a checkpoint, then the existing OIDC sign-in
   (same-origin callback, state-bound continuation, no token in a URL), then a server-validated claim.
   Each tenant has its own store, so the claim is a **journaled copy with a complete id mapping** into
   the account's tenant: one claim per visitor, idempotent for the rightful account, refused for a
   second. Writes freeze during the claim, and in-flight runs drain or are cancelled with a receipt.
   The guest credential is revoked on success.
5. **Cleanup.** An owner-controlled expiry job removes unclaimed guest workspaces and their derived
   state. Telemetry carries no prompt text.

**Decisions needed before any of this is built (blockers):**

- **B-GUEST-1 Authority.** Which owner records guest workspaces, budgets and the claim journal: the
  Rust control plane (where admission and stores live) or Django-Theorem `apps/tenancy`/`apps/billing`.
  The authorization forbids rewriting the ownership model to pick one.
- **B-GUEST-2 Guest tenant.** Approval to provision one dedicated guest tenant and its store, plus
  where its config lives.
- **B-GUEST-3 Economics.** The configured limits and who funds guest model spend. None are invented.
- **B-GUEST-4 Privacy text.** The notice shown before the first submit: persistence, expiry, model
  processing.

## Open risks

- A permanent send refusal leaves a committed, empty branch. It is visible and resumable once the
  cause is fixed, but it exists.
- Changing the server's default instruction, excerpt budget (7 KiB) or truncation marker changes the
  derived send body. A pending replay across that deploy becomes `chat_idempotency_conflict`.
- A seed deleted between a `202` and its replay leaves the receipt pending forever (it reports the
  seed as missing).
- A key whose request was refused after reservation stays bound to that body. The UI mints a new id
  for a new action, so this only affects hand-made clients.
- Publication frames can no longer go fullscreen or open links in new tabs. Phase B must ask for each
  one.
- **Publication grants are enforced in the host page only.** The broker applies `grants.surfaces`
  and `grants.operations` when slots are declared. The expand route never reads a publication's
  grants and authorizes by owner and seed. This is safe only while slots stay placeholders. Before
  a slot binds to a real thread, the server must check the grant and the slot binding.
- **A host name follows a slug, and slugs are first come, first served.** `THEOREM_PUBLIC_HOSTS`
  maps host to slug only. Until it binds tenant and slug, the intended tenant must hold a slug before
  any host names it.
- **No withdraw.** Rollback moves the pointer, but every revision a slug ever served stays readable
  by its revision address, so a harmful revision cannot be taken down.
- **Visitor scene state lasts one page load** in a publication (`pinnedAppState(null)`, opaque-origin
  frame). Durable personal state waits for GUEST.
- `initialScene` and `entry.guided` are validated, stored and projected, but nothing reads them yet,
  and there is no "skip the guided experience" control (WP6).
- The expansion tests run their turns on the rule lane through a `#[cfg(test)]` seam
  (`expansion_turn_model`). The production request, which names no model and runs on the front role,
  is not exercised by any test.
- Two test-order hazards predate this work and are not fixed here: UI
  `notebook-artifact.test.tsx` leaves a cached CSRF bootstrap that `openui/publication.test.ts` then
  reads, and Rust `theorem_chat_sessions` fails when it shares a process with the chat-turn tests (a
  global model-role binding). Both reproduce on the clean base.

## Follow-ups (not in this phase)

- Add C1/C2 to `packages/theorem-sdk/fern/openapi.json` with `update-xanadu-contract.mjs` and a Fern run.
  Then add a cross-repo contract test that joins the UI parsers to Rust responses.
- A mounted acceptance runner (`scripts/e2e/immersive-publication.mjs`) for PUB-01..03, SURF-01..03,
  XAN-01..03 and SCENE-01..03, extending the `run-immersive-1.1-acceptance.mjs` environment.
- A workspace event stream owner in Theorem, so `immersiveEvents` can be lent to frames (SCENE-02).
- A server-side check of a publication's grants and slot binding, before slots bind to real threads.
- A tenant-bound host allowlist, and a withdraw action for revisions.
- A consumer for `initialScene` and `entry.guided`, with a skip control.
- GUEST, after B-GUEST-1..4.
