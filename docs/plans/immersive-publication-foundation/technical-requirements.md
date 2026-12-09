# Technical requirements: SPEC-THEOREM-IMMERSIVE-PUBLICATION-FOUNDATION-1.0

This file is the single authored home of the PUB, SURF, XAN, SCENE, GUEST and INT requirement statements.
The spec, the Theorem checklist
(`.harness/checklists/SPEC-THEOREM-IMMERSIVE-PUBLICATION-FOUNDATION-1.0.json`) and
[EVIDENCE.md](EVIDENCE.md) refer to them by ID. Wire shapes live in [CONTRACTS.md](CONTRACTS.md).

Normative preface, as supplied: _"Persist as adjacent technical-requirements.md (or canonical spec
workflow equivalent), with stable IDs below and traceability to work packages. This is normative; use
actual API names/types after inspecting owners, don't invent parallel paths. Add acceptance cases as
permanent automated regression infrastructure, with ATDD first, unit/contract/property/fault tests for
pure/state boundaries and mounted browser/backend proof for journeys."_

## Oracle classes

Each ID names the oracle that can close it. Evidence below that oracle counts toward the ID but never
closes it (§7: "Never upgrade mock/fixture-only to live proof").

| Class here    | Checklist `oracle_class` | What it is                                                                                                        |
| ------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| unit          | `unit_model`             | Pure functions with fixed inputs                                                                                  |
| contract      | `contract`               | A module against its contract (schemas, client against a faked server, react-dom/server)                          |
| property      | `policy_property`        | Seeded random interleavings or inputs over a contract (fast-check is not a dependency; a mulberry32 PRNG is used) |
| owner process | `local_process`          | The real owner in process: the Rust router over its real store in a temp directory                                |
| real mounted  | `integration`            | A running UI and backend driven by a real browser, with authoritative reads of the owners                         |
| live provider | `integration` + live run | Real mounted, plus one bounded real model run on authorized test credentials                                      |

A deterministic provider double (the Rust rule lane) is allowed for transport and recovery. It is not
live-agent acceptance (WP6).

## Requirements

The wording is the brief's, unchanged. "Oracle" is the class that closes the ID.

| ID       | WP  | Oracle                    | Requirement and verification (verbatim)                                                                                                                                                                                                                                                                                                                                                                        |
| -------- | --- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PUB-01   | WP1 | real mounted              | Authorized author publishes exact immutable artifact revision, dependencies/manifest digest and public-safe assets; independent readback + identical package identity on repeat. Real publish/load, not hand-wired test route.                                                                                                                                                                                 |
| PUB-02   | WP1 | real mounted              | Same artifact package under two configured slugs (and hostname resolver test) renders through generic public path. Refresh/direct link works. Unauthorized publish, missing dependency, invalid or incompatible manifest rejected without altering active rev.                                                                                                                                                 |
| PUB-03   | WP1 | real mounted (+ property) | Atomic activation/rollback and visitor pinning; property/fault tests across prepare/commit/crash and concurrent publish. Existing visitors keep pinned revision, new visitors see chosen one. Unpublished source/private IDs/assets/ref metadata cannot leak, even through fallback, network, accessibility, source inspector.                                                                                 |
| PUB-04   | WP1 | owner process             | Existing static published note remains script-free; executable publication has meaningful readable fallback without WebGPU/JS, and source/export round-trip with version negotiation.                                                                                                                                                                                                                          |
| SURF-01  | WP2 | real mounted              | Same production thread/composer, Xanadu and artifact instances projected into named slots via versioned host interface; actual network/run IDs match canonical owners; no secondary chat runtime or duplicate canonical state.                                                                                                                                                                                 |
| SURF-02  | WP2 | real mounted              | Scroll/relocate/pin/change bounds while streaming; one mounted logical surface, draft/selection/focus and run continuity, no duplicate send/subscriber or resource leak; remount/reload recover exact durable state.                                                                                                                                                                                           |
| SURF-03  | WP2 | real mounted              | Guest tries forbidden slot, arbitrary IDs, stale epoch, malformed/oversize bridge message, cross-instance spoof and credential access; all rejected below UI; no host execution of untrusted code. Test CSP/origin sandbox/capability checks and accessibility/keyboard/touch focus.                                                                                                                           |
| XAN-01   | WP3 | real mounted              | Drop submitted user prompt and settled assistant paragraph in Expand zone, each creates a real branch with canonical seed and exact source revision; one elaboration dispatch, streamed in correct place, reopen lineage intact. Normal Xanadu and immersive use same operation.                                                                                                                               |
| XAN-02   | WP3 | real mounted (+ property) | Repeated request with same idempotency key, concurrent retries, failure after branch commit/before send and after send/before acknowledgement, reload/cancel all recover one admitted run/branch per action; assert durable receipts, not UI counts alone.                                                                                                                                                     |
| XAN-03   | WP3 | real mounted              | Move existing placement, drag cancel, hover, stale/deleted/foreign seed, unapproved drop produce no new inference; keyboard/touch explicit equivalent; duplicate distinct intended expansion only on new action. Cancel/failure visible, no silent retarget.                                                                                                                                                   |
| SCENE-01 | WP4 | real mounted (+ property) | Reversible scroll/step/pin/layer sequence, two beats, stable underlying work; property test arbitrary scroll/seek/replay sequences never invoke semantic effects or change durable user objects.                                                                                                                                                                                                               |
| SCENE-02 | WP4 | real mounted (+ property) | Typed events update personalized ending, independent of prose; duplicate/out-of-order/missed events and reconnect converge from authoritative snapshot+cursor; old runtime epoch ignored; two visitors cannot influence each other or base.                                                                                                                                                                    |
| SCENE-03 | WP4 | real mounted              | Inspect live graph/object/source/parameter as authorized; distinguish current vs pinned historical view and real vs replay. GPU fallback, reduced motion, mobile keyboard/touch and screen reader preserve same operations. Measure lifecycle leaks on repeated mount/unmount and scene changes.                                                                                                               |
| GUEST-01 | WP5 | real mounted              | Two anonymous browser contexts receive disjoint scoped workspaces on deliberate use; no allocation or model call on passive visit; same-browser reload resumes; cross-tenant IDs, event streams, cache, memory/retrieval, assets, direct API and forged tokens cannot read/write another workspace.                                                                                                            |
| GUEST-02 | WP5 | real mounted              | Server denies unavailable/unapproved tools, external actions and privileged capabilities even through forged direct calls/bridge/model tool requests. Test concurrent budget reservations, retries, tool/subagent accumulation, expiry, oversized uploads, global cap and cancellation; cannot start new paid work over reserved quota. Fail closed missing policy; no credentials/prompt data in public logs. |
| GUEST-03 | WP5 | real mounted              | Actual auth callback claims visitor work after explicit intent; end-to-end compare pre/post canonical source, lineage, object/revision, placement, receipt, scene checkpoint and thread readback; new account opens same work not fresh chat. Repeat claim idempotent, guest credential revoked; user can continue through normal entitlement path.                                                            |
| GUEST-04 | WP5 | real mounted              | Fault injection at each adoption boundary, competing claims by two accounts, expired/stolen/replayed token, CSRF/session fixation/open redirect, auth cancellation, existing-account collision and cross-origin redirect rejection. Only authorized account sees atomic outcome; no orphaning, duplicate work, or exposure.                                                                                    |
| GUEST-05 | WP5 | real mounted              | Claim during active run, pending send and reconnect; explicit pause/drain/cancel/resume policy, old epoch fenced, no duplicate effects or loss of settled history. Auth reload/return and later reopen restore same state.                                                                                                                                                                                     |
| GUEST-06 | WP5 | real mounted              | Configured expiry/delete and cleanup preserve claimed work and remove unclaimed private/derived state. Logs/metrics redacted; alert on leakage/budget refusal, retention config and storage owner verified.                                                                                                                                                                                                    |
| INT-01   | WP6 | live provider             | Full browser journey through actual public loader->guest authority->normal chat->Xanadu->live artifact operation->scene ending->real test auth->adoption->normal signed-in session->reload. Capture mounted screenshots/video at key steps plus network/run/owner receipts and authoritative pre/post reads. No fake provider responses presented as live.                                                     |
| INT-02   | WP6 | real mounted              | Existing signed-in chat, Xanadu, artifact 1.0/1.1 acceptance and static publishing regressions pass. Run same integrated fixture at desktop and narrow/mobile with touch/keyboard and reduced motion, including blocked GPU/runtime fallback.                                                                                                                                                                  |
| INT-03   | WP6 | real mounted              | Performance/budget evidence: report cold/static vs interactive loading, peak memory/GPU lifecycle, frame/input responsiveness, model/compute spend and concurrent guest workload on named hardware/env; compare to baseline. Quantitative thresholds must be justified and labeled proposed/configurable unless user-approved. No new heavy per-visitor runtime on passive load.                               |
| INT-04   | WP7 | real mounted              | Authored package can be reproduced/inspected and republished without source edits; reference implementation docs expose reusable authoring contract for Phase B. Real route reachable in isolated staging/local, config defaults off for public deployment until gates passed.                                                                                                                                 |

## Boundaries every ID inherits

- Authorization, tenant selection, durable work and billing decisions live in the host and owners
  (Rust `rustyred-thg-server`, the UI server), never in authored JS or a client-only adapter (§6).
- One user action is one semantic operation. Hover, scroll, drag-start and reposition start no
  inference (D5).
- Public paths carry no credential: no cookie or Authorization header is forwarded, and no
  `Set-Cookie` is returned. Guest entry points fail closed until configured (D4, WP5).
- A blocked live gate is recorded by name with its exact missing precondition. It is never replaced
  by a fixture result (§7).

## Traceability

| WP                          | IDs                    | Contract | Owners extended (paths in [WIRING-REGISTER.md](WIRING-REGISTER.md))                                                                   |
| --------------------------- | ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| WP0 Baseline                | all (regression floor) | n/a      | [BASELINE.md](BASELINE.md)                                                                                                            |
| WP1 PUB                     | PUB-01..04             | C2       | `theorem_publish.rs` + `theorem_publish_immersive.rs`, `conversation_apps.rs`, UI publish proxy, `/p/$slug`                           |
| WP2 SURF                    | SURF-01..03            | C3       | `lib/blocks/bridge.ts`, `sandbox/protocol.ts`, `sandbox/app-bridge.ts`, `lib/immersive/surfaces.ts`                                   |
| WP3 XAN                     | XAN-01..03             | C1       | `theorem_xanadu.rs`, `theorem_chat_xanadu.rs`, `theorem_chat_turns.rs`, `lib/theorem/xanadu-expansion.ts`                             |
| WP4 SCENE                   | SCENE-01..03           | C5       | `lib/immersive/{events,work-projection,narrative,ending,scene-state,host-events}.ts`                                                  |
| WP5 GUEST                   | GUEST-01..06           | C4       | Django-Theorem `apps.guests`; UI `server/guest-session.ts`; next: `public_audience.rs`, `theorem-auth.ts` ([PLAN.md](PLAN.md) §GUEST) |
| WP6 Reference + integration | INT-01..03             | all      | `test/fixtures/immersive/reference-publication.html`, `scripts/immersive/publish-reference.mjs`                                       |
| WP7 Handoff                 | INT-04                 | all      | [AUTHORING-SDK.md](AUTHORING-SDK.md)                                                                                                  |
