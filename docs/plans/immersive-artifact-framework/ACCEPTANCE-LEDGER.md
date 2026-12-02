# Acceptance ledger — Immersive Artifact Framework 1.0

The parent reviewer's oracle for "full spec implemented". Each AC is
passed/failed/unverified with a real receipt, never asserted from a worker's claim.

**CORRECTED 2026-11-30 (WP6 prep):** the earlier ledger mis-mapped several TR/AC
labels. This version uses the EXACT spec-zip definitions (TECHNICAL-REQUIREMENTS.md).
Status key: ✅ passed (receipt) · 🟡 partial (receipt + named gap) · ⬜ unverified/gap · ❌ failed.
Evidence classes (spec §Acceptance): source saved ≠ build ≠ runtime ≠ operation performed
≠ result retained ≠ work reopened. A unit test is not an integrated-shell receipt.

| AC | Spec title (TR) | Status | Receipt / named gap |
|---|---|---|---|
| AC-01 | Operate the subject (TR-01 direct interaction/construction) | 🟡 | Reference constructions + inspector-hidden journey 12/12 real Chrome: gradient move/step, pendulum grab+add bob+duplicate+drag, trust add/duplicate; scene stays while asking; agent builds via acts; no inspector. Real signed-in shell integration pending (AC-24) |
| AC-02 | Equivalent inputs, equivalent meaning (TR-02 semantic ops/transactions) | 🟡 | WP2-core: pointer/keyboard/agent same {x,y}+result-ref, out-of-range refused each route, drag interrupt (Escape/blur/removal) no extra commit, dedup. Mounted real-browser input paths pending |
| AC-03 | Change the view without changing the experiment (TR-03 identity/distinct state) | 🟡 | ObjectRef durable + tombstone resolve (WP2/3). View-move/surface-move + array-reorder picking + historical-observation digest pending |
| AC-04 | Reuse outside the original construction (TR-04 definitions/closure) | 🟡 | WP3 extract/duplicate/delete + dependency closure w/ cycle refusal. Instantiate-twice independence + shared-definition adopters + missing-dependency import pending (WP5b/WP6) |
| AC-05 | Write while the scene remains present (TR-05 full workspace/composer) | ✅ | WP1 real-shell 36/36: draft/caret preserved, glass transmission, scene mounted behind, exclusions published. Mobile keyboard/safe-area polish follow-up |
| AC-06 | Move, conceal, and recover (TR-06 stable runtime lifecycle) | 🟡 | Host identity across surfaces + adapter dispose proven. GPU context-loss recovery + create/dispose resource-growth measurement pending |
| AC-07 | Same inputs under different rendering schedules (TR-07 clocks/seeking/branching) | 🟡 | WP6-run2 run.ts RunCoordinator: steps=observation time (frame-independent); step only advancing call; stop exact discrete (past/missed refused); seek reuses forkRun + branch world factory + restore/replay + index/time/digest verify (original future kept); capability-gated. 13 tests + test-bites. Published on `@theorem/sdk`'s entry (`RunCoordinator`, WP-PublicSurface). Gap: real-engine integration + seeded-RNG input source through an App |
| AC-08 | Edit during preparation (TR-08 prepared revisions/migration) | 🟡 | WP3 prepared conflict/fork + revision basis. Runtime migration/activation-boundary state, stale retired-callback, intervention-at-boundary-once pending |
| AC-09 | Fail one target, use another (TR-09 capability discovery) | 🟡 | WP4-backend per-provider discovery (missing uv lists remotes) 5/0+integration. Execute-through-available-target from a REAL authoring turn pending |
| AC-10 | Compare the numerical model (TR-10 scientific Python) | 🟡 | WP6-science science.ts: AnalysisRequest=compute ComputeRequest + ScienceBinding (object/revision/run/moment/inputs-by-digest); env identity from receipt lock_digest; stillBinds gates late/cancelled (retained under own run, writes nothing); reopenAnalysis by reference; SCIENCE_LIMITS page/job cadence boundary. Published on `@theorem/sdk`'s entry (`Science`, `bindingOf`, `reopenAnalysis`; the compute/browser ports are the SDK's own, WP-PublicSurface). Proven vs compute fake (no live /api/compute/v1 receipt); numerical expectations live. HTTP route + real target pending |
| AC-11 | Build and interrupt a physical toy (TR-11 Rapier) | 🟡 | Pendulum reference (Rapier world, grab/release/add bob/duplicate/drag/checkpoint) — journey 12/12 + unit 3/0; parent fixed intervene input-shape bug (BobState→Point) so drags reach the world. Mid-gesture removal + incompatible-checkpoint recovery pending |
| AC-12 | Editable trust-rule toy (TR-12 game runtime/Phaser) | 🟡 | WP4-adapters Phaser 4.2.1 (same interface, camera projection). Trust-rule toy add/remove participants + recorded seeds + scene-replace cleanup WP5b |
| AC-13 | Two views of one construction (TR-13 renderer independence) | 🟡 | WP4-adapters three+Phaser draw one model, anchors agree ±1.5px, resize retains scene (30/30). Geometry-vs-experiment export inventory + rebuild-one-renderer-without-run pending |
| AC-14 | Reexecute without duplicating the experiment (TR-14 notebook lifecycle) | 🟡 | WP5a stageOutputOf supported-output + neutralizeRecordedControls + re-run identity pinned. Full marimo AND Observable host journey (one control/one runtime, kernel-close) pending |
| AC-15 | Couple motion and measurement (TR-15 bounded composition) | 🟡 | WP5a projection + WP6-science coupled.ts (constructor=projectComposition; boundaryCounts integral; duplicate-step refusal; settle applies only succeeded/non-stale/still-binding, retains rest in arrival order). Live coupled model + delay/reorder association proven. Published on `@theorem/sdk`'s entry (`Coupling`, `boundaryCounts`, WP-PublicSurface). Gap: real workspace/renderer/engine wiring; conversion projected not invoked; no UI consumer |
| AC-16 | Kill and reopen (TR-16 durable ack/recovery) | 🟡 | WP2-core save→reopen + WP4 checkpoint vs FAKE backend. Real process-kill before/after ack + storage-disconnect pending/recovered pending |
| AC-17 | Continue elsewhere (TR-17 independently editable package) | 🟡 | WP2-package round-trip + safe import; continuation e2e 12/12 (agent B extends from package+public SDK); offline package opens network-disabled (inspection). Full offline manipulate/save/re-export (runner editing half) + real fresh-env pending |
| AC-18 | Preserve unfamiliar and older work (TR-18 safe imports/migrations) | 🟡 | WP2-package 18 import-safety tests + non-destructive migration + future-version identifiable. Fork-older→upgrade original-unchanged pending |
| AC-19 | Take control during a demonstration (TR-19 shared control/interruption) | 🟡 | WP6-run2 interaction.ts SharedControl: human outranks agent; act forces entry agent via dispatch + expectedRevision staleness; pause outlives gesture/disconnect until explicit resume; lease lapses/releases; ask/select mutation-free. 14 tests + test-bites. Product decision: no auto-resume on disconnect (defensible). Published on `@theorem/sdk`'s entry (`SharedControl`, WP-PublicSurface). Gap: host take-on-pointer-down wiring in a real shell |
| AC-20 | Move the subject and change the assumption (TR-20 annotations/evidence binding) | 🟡 | Presentation annotate layer + object SubjectRef. State-specific run/revision/step evidence binding + assumption-change invalidation + delete-retain-history pending |
| AC-21 | Challenge the gradient-descent explanation (TR-21 mathematical validity) | ✅ | WP6-science descent-oracle.test.ts: INDEPENDENT oracle (own R·diag·Rᵀ quadratic + trace/det eigendecomposition + recurrence) challenges kit eigenpairs/curvature/multipliers(0.65,0.95625,-0.6,0.8)/eigenmode-vs-world-x/view-rotation/orthogonal-transform/stability-boundaries/zero-projection. Parent verified independence + 13 algebraic legs/0 fail; worker live NumPy 2.5.5/SciPy 1.18.1 15/15 (parent could not re-run live leg here: no interpreter). 21 mutations bit |
| AC-22 | Complete the experiment without dragging (TR-22 accessible manipulation) | 🟡 | WP3 semantics.ts derived model + keyboard perform + bounded announcements + focusAfterLoss. Real assistive tech + touch/magnification/narrow recordings pending |
| AC-23 | Another agent continues the construction (TR-23 authoring SDK/model context) | 🟡 | Continuation e2e 12/12: agent A authors via public API→package; request assembles in budget (23152/24576B); unavailable provider named; agent B extends unseen structure via only public SDK; request states facts package lacks. WP-PublicSurface: the entry now publishes the whole orchestration surface (run, control, coupling, adapter contract, science) and the SDK record documents it; the three records come to 28,541B of sections with a minimal body, so the budget is 32 KiB and nothing drops (`continuation.test.ts`). Scripted agents (caveat); real model-request comparison pending |
| AC-24 | Complete the end-to-end continuation (TR-24 integrated release evidence) | ⬜ | GAP: full real-shell author→…→reimport across layouts/themes/provider-absence/offline/context-loss/failed-migration; all reference adapters; performance profile (p95≤50ms input, frame≤25ms, 100 bodies/100 constraints, 30-min soak, 100 create/dispose→baseline). Final integration |

## Genuine gaps to close (were masked by the mis-mapped ledger)

AC-07 (clocks/seeking), AC-10 (scientific Python), AC-19 (shared control/lease),
AC-24 (integrated release evidence + performance). Plus integration upgrades for the
🟡 rows: real-backend durable (AC-16), real-authoring-turn discovery execution (AC-09),
annotation evidence-binding (AC-20), second-agent continuation (AC-23), mathematical
oracle (AC-21), runtime migration/activation (AC-08).

## Review method (parent)

For each delivery: verify projection claims IN SOURCE, check ownership boundaries +
orthogonal seams + extension points + capability honesty, run focused tests + typecheck
independently, cross-check UI against web-design-guidelines, and update this ledger with
the actual receipt at the correct evidence class. A worker's "pass" is a hypothesis until
reproduced here. Story fixtures/screenshots alone do NOT establish integration (TR-24).
