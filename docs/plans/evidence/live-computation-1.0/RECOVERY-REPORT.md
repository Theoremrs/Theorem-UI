# Theorem Live Computation — Recovery Execution & Evidence Report

> **Claim boundary**: All runs below are **agent-executed diagnostic evidence** (`officialAcceptance: false`, `featureConformance: "not-established"`, `humanAcceptance: "not-assessed"`). The sealed 1.0 acceptance suite was never modified. Moving-experience review, independent evaluator custody, and unexercised production/provider lanes remain separate human/evaluator gates.

---

## 1. User-Visible Moving Product Proofs (Leading Evidence)

Following the recovery brief (`LIVE-COMPUTATION-RECOVERY-BRIEF.md`), the validated artifact owners (`@theorem/sdk`, `@theorem/scenery`, `@theorem/luma`, `@theorem/cables`, `@theorem/three`, `Construction`, revisions, persistence, and the floating glass composer) were preserved and expanded with a domain-independent TouchDesigner-inspired procedural graph runtime & hardware WebGL2 depth-occluded renderer (**`@theorem/procedural`**) plus a domain-agnostic ordinary Theorem App host (`/story/live-app-host`, mounting any ordinary `<script type="text/theorem-source">` App inside Theorem's real `PinnedAppFrame` via `hostedAppDocument` / `esbuild-wasm`).

### Proof 1 — Editable Architectural Pavilion Sequence (`LCR-01`, `LCR-02`, `LCR-05`, `LCR-07`, `LCR-08`, `LCR-09`)

- **Ordinary Theorem App**: `docs/plans/evidence/live-computation-1.0/apps/architectural-sequence.app.html`
- **Saved Editable Package**: `docs/plans/evidence/live-computation-1.0/apps/architectural-sequence.package.json` (`17` causal operators, `19` edges, `1` referenced architectural reference plate asset `sha256: 825c57b71cd5edf74302f39b3fd69a7228ff7ca8dcbd2d3b7643e661c0317541`, pinned `cables.gl` ambient pulse signal op)
- **Moving 16-Second H.264 Recording (`15 fps`, `240` frames, `6.21 MB`)**:
  - `docs/plans/evidence/live-computation-1.0/recovery/proof1/proof1-architectural-sequence.mp4` (`sha256: 17f441bed923fa1163a95cfdf201e7de92db95090442fb922774260b45b96013`)
- **Visual Filmstrip & Screenshots**:
  - 6-panel progression (`0.00s` Wide Amber Plan → `2.80s` Close Plan → `5.40s` 3D Axonometric Extrude → `10.20s` Depth-Occluded Aisle Walkthrough → `14.10s` Radial-Iris Scene-to-Plate Blend → `15.80s` Full Photographic Plate): `recovery/proof1/proof1-filmstrip-6up.png`
  - Focused Operator Network + Live Intermediate Data Viewer (`world:architectural-pavilion-sequence`, `mountedViews: 3`, single clock): `recovery/proof1/desktop-graph-and-inspector.png`
  - Causal disconnect proof (disconnecting `e_m3` removes all 10 overhead canopies `2309 → 1429` edges, `causalPixelDiff: 1.635`, while hall/counters/oculus stay intact; Undo restores exact `2309` edges): `recovery/proof1/desktop-causal-disconnect-canopies.png`
  - Paused direct edit (`countPerSide: 5 → 3`, `camera_rig.offset[0]: 0 → +1.1m`): `recovery/proof1/desktop-direct-edit-paused.png`
  - Responsive phone (`390×844` @ 2× DPR, clear of composer, zero visible sliders): `recovery/proof1/phone-walkthrough.png`
- **Process-Loss Durable Reopen (`LCR-08`)**: Saved `exportPackage()` to disk-backed OS daemon (`PID 54658`), killed daemon with `SIGKILL`, respawned on `PID 54681`, opened in a brand-new browser context & `PinnedAppFrame` → **`digestMatch: true` (`fnv1a32:0fc2913d`), `reopenMeanPixelDiff: 0` (bit-identical pixels), `assetSha256Preserved: true`**.

---

### Host Freeze Point

After Proof 1 passed and mobile/desktop visual polish was verified, the Theorem-UI host code was committed and **strictly frozen**:

- **Frozen Theorem-UI Host Commit**: `a9410eccfb641e5411fd04051312d70f1366f3c4`
- **Verification**: Both Proof 2 and Proof 3 run `git diff a9410eccfb641e5411fd04051312d70f1366f3c4 -- src/ packages/ tsconfig.json` and assert **`hostDiffBytes: 0`**.

---

### Proof 2 — Fresh-Agent Missing Operator Authoring & Live Dual-Fence Extension (`LCR-03`, `LCR-06`)

- **Host state**: Frozen at `a9410ecc` (`hostDiffBytes: 0`). Built-in `@theorem/procedural` catalog intentionally omitted any proximity/camera-approach reveal operator.
- **Agent 1 (`LCR-03 Extension Author`)**: Fresh isolated subagent given ONLY the public `@theorem/procedural` type/world contracts, `architectural-sequence.package.json`, and the plain-language request:
  > *"Reveal the room progressively as the camera approaches, preserve my camera path, and make that reveal reusable."*
- **Authored Artifact**: `docs/plans/evidence/live-computation-1.0/apps/agent1-authored-reveal.json`
  - Authored `geom.proximityReveal` (`sourceSha256: 46242594b898c00b3136624d64dddddac9272c01ab709d4cace7e24ccf9e8d8b`) supporting meshes, curves, AND point clouds, with wavefront accent tinting and orthographic floor-plan bypass (`orthoBlend > 0.65`).
- **Dual-Fence Concurrency & Live State Preservation (`LCR-06`)**:
  - Prepared extension at `t = 7.80s`.
  - While prepared, live time advanced (`7.80s → 9.40s`) AND a human concurrently widened `canopy_proto` (`1.92m → 2.25m`).
  - `world.activateExtension(prep.preparedId)` returned `status: "applied"`, `activeBindingRevision: "binding-2"`, **`preservedConcurrentEdits: ["canopy_proto"]`**, **`liveTimePreserved: true` (`9.40s → 9.40s`)**, **`humanCanopyEditSurvived: true`**, and **`cameraPathUnchanged: true`**.
  - Negative control: concurrent human edit on a node directly targeted by a second prepared edit (`canopy_proto`) returned **`status: "conflict"`** without overwriting human work.
- **Extracted Portable Reusable Component**: `docs/plans/evidence/live-computation-1.0/apps/extracted-proximity-reveal.component.json` (`theorem.procedural-component/1`, `digest: fnv1a32:808c5011`).
- **Moving 16-Second Recording & Visuals**:
  - `recovery/proof2/proof2-architectural-reveal.mp4` (`5.20 MB`, `sha256: c361f2937ba24ff019bd858c19e10eeb6c7280a1796e3818da0da9614f4b7545`)
  - Progressive approach reveal collage (`7.40s → 9.60s → 11.80s → 14.10s`): `recovery/proof2/proof2-reveal-progression-4up.png`
  - Live Operator Network + Authored Operator Inspector (`rev 4 · 18 ops · 21 links`): `recovery/proof2/desktop-authored-reveal-source.png`

---

### Proof 3 — Fresh-Agent Host-Frozen Cross-Domain Reuse (`LCR-04`)

- **Host state**: Strictly frozen at `a9410ecc` (`hostDiffBytes: 0`).
- **Agent 2 (`LCR-04 Cross-Domain Reuse Builder`)**: Brand-new isolated subagent with ZERO transcript from Agent 1 and ZERO access to `architectural-sequence.*` files — given ONLY public `@theorem/procedural` docs and `extracted-proximity-reveal.component.json`.
- **Built Structurally Different Ordinary Theorem App**: **Helical Field Observatory**
  - App HTML: `docs/plans/evidence/live-computation-1.0/apps/helical-field-observatory.app.html`
  - Package: `docs/plans/evidence/live-computation-1.0/apps/helical-field-observatory.package.json`
  - Topology: `13` nodes, `21` edges, `2,600` counter-wound glowing 3D points (`#38bdf8 → #a78bfa` & `#fbbf24 → #fb7185`), `3` glowing 3D helical curves (`572` vertices), pinned `cables.gl` harmonic phase driver, continuous 360° `camera.orbit`, zero room/kiosk nodes (`containsRoomOrKioskNodes: false`).
  - **Verbatim Reuse Proof**: `exactVerbatimReuseMatch: true` — exact source SHA-256 `46242594b898c00b3136624d64dddddac9272c01ab709d4cace7e24ccf9e8d8b` and component digest `fnv1a32:808c5011` reused unchanged between `merge_field` and `render_scene`.
  - **Causal Wavefront Proof**: Active `proximity_reveal` illuminates `1,782 / 2,600` foreground points at `t = 3.50s`; bypassing it illuminates all `2,600 / 2,600` points (`bypassMeanPixelDiff: 2.038`).
- **Moving 12-Second Recording & Visuals**:
  - `recovery/proof3/proof3-helical-observatory.mp4` (`7.27 MB`, `sha256: 5d8f1bb7be17c92ff5f2dc7934f896cde06cb7cbbe8545d826bad9761f0f8bba`)
  - 4-up orbital progression (`0.0s`, `3.5s`, `7.0s`, `10.5s`): `recovery/proof3/proof3-observatory-4up.png`
  - Live Operator Network + Reused `Proximity Reveal` Inspector: `recovery/proof3/desktop-reused-component-graph.png`
  - Responsive phone (`390×844` @ 2× DPR): `recovery/proof3/phone-observatory.png`

---

## 2. Recovery Procedures Matrix (`LCR-01` .. `LCR-09`)

| ID | Procedure | Diagnostic Status | Evidence Artifact |
| --- | --- | --- | --- |
| **LCR-01** | Ordinary Theorem App plan-to-room-to-plate sequence + recording + editable package | Exercised (human gate open) | `proof1-architectural-sequence.mp4`, `proof1-filmstrip-6up.png`, `architectural-sequence.app.html`, `proof1-report.json` |
| **LCR-02** | Causal upstream disconnect/edit changes output while unrelated branches stay stable | Exercised & passed (diagnostic) | `proof1-report.json` (`2309 → 1429` edges, pixel diff `1.635`, exact undo), `desktop-causal-disconnect-canopies.png`, `procedural.test.ts` |
| **LCR-03** | Fresh agent authors genuinely absent operator on frozen host through public contracts | Exercised & passed (diagnostic) | `hostDiffBytes: 0` against `a9410ecc`, `agent1-authored-reveal.json`, `proof2-report.json`, `proof2-reveal-progression-4up.png` |
| **LCR-04** | Fresh second agent reuses extracted component in structurally different 3D point-field App on frozen host | Exercised & passed (diagnostic) | `hostDiffBytes: 0`, `exactVerbatimReuseMatch: true`, `helical-field-observatory.app.html`, `proof3-report.json`, `proof3-helical-observatory.mp4` |
| **LCR-05** | Scene, Graph/Source, and Intermediate Data views share one `worldId`/`runId` & clock | Exercised & passed (diagnostic) | `proof1-report.json` (`mountedViews: 3`, single advance `10.20 → 10.45`), `desktop-graph-and-inspector.png`, `desktop-reused-component-graph.png` |
| **LCR-06** | Dual-fence live activation preserves live time & concurrent unrelated human edits; conflicts on same-node edits | Exercised & passed (diagnostic) | `proof2-report.json` (`preservedConcurrentEdits: ["canopy_proto"]`, `liveTimePreserved: true`, `sameNodeConflictStatus: "conflict"`) |
| **LCR-07** | Explicit deterministic time seek & reproducible MP4 export from saved construction | Exercised & passed (diagnostic) | `proof1-architectural-sequence.mp4`, `proof2-architectural-reveal.mp4`, `proof3-helical-observatory.mp4`, `digestMatch: true`, `reopenMeanPixelDiff: 0` |
| **LCR-08** | Process termination (`SIGKILL`) & fresh-session reopen preserves editable source, assets, and deterministic replay | Exercised & passed (diagnostic) | `proof1-report.json` (`PID 54658 → 54681`, `SIGKILL`, `digestMatch: true`, `reopenMeanPixelDiff: 0`, `assetSha256Preserved: true`) |
| **LCR-09** | Desktop (`1280×800`) and phone (`390×844`) legibility, usable floating composer, zero sliders, no diagnostic clutter | Exercised (human gate open) | `proof1-filmstrip-6up.png`, `phone-walkthrough.png`, `proof3-observatory-4up.png`, `phone-observatory.png`, `sliderAudit: 0/0` |

---

## 3. Reconciled Original 1.0 Traceability (`LC-AC-01` .. `LC-AC-16`)

Strictly aligned to the verbatim definitions in `acceptance/criteria.json` (correcting the earlier mislabeling identified in §3.3 of the recovery brief).

- **Latest Unmodified Sealed Run on Frozen Host (`a9410ecc`)**: `runs/lc1-2026-12-04T17-23-27-558Z/report.json` — **9 / 9 passed (exit 0, 95.2 s)**; no-adapter check exited **2 (BLOCKED)**; checker selftests **20 / 20 passed**.

| Original ID | Exact Spec Meaning (`acceptance/criteria.json`) | Diagnostic Evidence Exercised | Explicit Open / Blocked Residual Gates |
| --- | --- | --- | --- |
| **LC-AC-01** | CPU numerical correctness | `LC-P-01` passed (28 fixed/generated shifted, unstable, high-dim fixtures); M1 mutant killed. | General non-quadratic solvers require separate independent references. |
| **LC-AC-02** | Actual luma WebGPU execution (`@luma.gl/*@10.0.0`, WGSL, resident buffers, Slice D) | `LC-P-02` passed on Apple Silicon Metal-3 (`fallback: false`, `cpuFallbackInvocations: 0`); `slice-d-and-perf.json` tabular (`n=7,257,4096`) & 3D cloud (`n=5,1000`), isolation, migration, 10-cycle disposal soak (`0` leaks). | Independent evaluator trace review; non-Apple WebGPU hardware qualification. |
| **LC-AC-03** | cables runtime & native fidelity | `LC-P-03` passed on pinned `cables-gl/cables@8b26a411`; `cables.test.ts` SubPatchOp extraction; live `cables.signal` ops running inside Proof 1 & Proof 3 ordinary Apps. | Optional full `cables_ui` visual editor canvas (design choice per 1.0). |
| **LC-AC-04** | Versioned semantic connections | `LC-P-04` passed; `live-compute.test.ts`; M5 mutant killed; `ProceduralWorld` causal disconnect (`LCR-02`). | Extended stateful property fuzzing over arbitrary concurrent graph schemas. |
| **LC-AC-05** | Schedules and shared worlds | `LC-P-05` passed; `LCR-05` (`mountedViews: 3`, single clock); `slice-d-and-perf.json` (`10,000` 2D points × 3 views: p95 `17.4 ms`). | Full 60s soak & network-call instrumentation under deployed backend. |
| **LC-AC-06** | **Safe live extension and activation** (dual construction + active-binding fences, live state preservation) | `LC-P-06` passed; `LCR-06` (`proof2-report.json`: concurrent human edit preserved, live time preserved, same-node conflict refused); M2 mutant killed. | Failed codec migration rollback fuzzing across complex schema upgrades. |
| **LC-AC-07** | **Async results and cancellation** (reversed & cancelled late completions keep original bindings) | `LC-P-07` passed (local `python3` subprocesses held, reordered, cancelled); M3 mutant killed. | Real remote provider coalescing, concurrency caps, and retry schedules. |
| **LC-AC-08** | **Durable working packages and effect recovery** (survive process loss; settled effects do not replay) | `LC-P-03` & `LC-P-08` passed (`SIGKILL` store daemon); `LCR-08` (`proof1-report.json`, `SIGKILL`, `digestMatch: true`, `reopenMeanPixelDiff: 0`); M4 mutant killed. | Lost-ack reconciliation against a live external paid provider. |
| **LC-AC-09** | **Agent-authored reusable capability** (ordinary authoring → activation → fresh-agent reuse) | `LC-P-09` passed; **`LCR-03` + `LCR-04`** (fresh Agent 1 authored `geom.proximityReveal` on frozen host → extracted → fresh Agent 2 reused verbatim in 3D Helical Field Observatory). | Human usefulness & integration review. |
| **LC-AC-10** | **Real scientific execution routes** (signed-in public App → `/api/compute/v1` NumPy/SciPy/Matplotlib) | **OPEN / BLOCKED** locally (only bounded local `python3` diagnostic lane in `LC-P-07`). | Requires signed-in Theorem server + live `theorem-compute` NumPy/SciPy/Matplotlib target. |
| **LC-AC-11** | **Image-generation lifecycle** (explicit async effect, durable reusable bytes, paid provider receipt) | **OPEN / BLOCKED** locally (idempotent ledger & durable retained plate bytes exercised in `LC-P-08` & Proof 1, not a live signed-in App paid image-provider invocation). | Requires live configured image-provider credentials & cross-surface receipt verification. |
| **LC-AC-12** | **Native assets and domain provenance** (Smilodon / native source + derived GLB + independent measurement) | Diagnostic SDK + workbench proof (`geometry.ts`: valid binary glTF 2.0 `deriveBinaryGlb`, Smilodon canine `180.3 mm`, jaw `22.4°`, SHA-256 bindings; `LC-P-08` durable bytes). | Real external `.blend` file edit/re-export oracle & rights review remain open. |
| **LC-AC-13** | **Public Scenery and direct product interaction** (ordinary public imports, full workspace, zero sliders, visual review) | `LC-P-09` passed; Scenery 3.0 workbench + Proof 1/2/3 ordinary Apps compiled via `hostedAppDocument` & run in `PinnedAppFrame` (`sliderAudit: 0/0`, desktop + phone screenshots & MP4s). | **Human review** of moving sequences, aesthetics, and pedagogy remains open; signed-in chat `write_app` roundtrip requires live backend. |
| **LC-AC-14** | **Authority and evaluator separation** (scoped authority, independent evaluator custody) | **OPEN / BLOCKED** locally (no portable checker can establish server authority). | Requires live multi-principal backend authorization tests & independent evaluator custody. |
| **LC-AC-15** | **Resource limits, disposal and latency** | `LC-P-02`, `LC-P-05`, `slice-d-and-perf.json` (10-cycle GPU disposal soak `0` leaks; 1280×800 DPR 1, 10,000 2D points × 3 views p50 `16.6 ms` / p95 `17.4 ms`). | Full 60-second sustained workload capture & forced GPU device-loss recovery test. |
| **LC-AC-16** | **Pinned dependencies, licenses and portability** | `LC-P-03` passed; isolated MIT closures for `luma.gl@10.0.0` (`4eab1c68...`, preserving host v9.3.6) and `cables@8b26a411` (`6fa9b949...`); `scenerystack@3.0.0`; zero secrets in exports. | Fresh-machine offline install verification from locked closure. |

---

## 4. Regression & Quality Summary

- **Theorem-UI Unit & App Compiler Tests**: `61 pass, 0 fail` (`629 expect()` calls across `procedural`, `sdk/live-compute`, `luma`, `cables`, `app-check`, `app-operations`, `capabilities/records`); full 53-file foundation suite `489 pass, 0 fail`.
- **Unmodified Sealed 1.0 Suite (`LC-P-01`..`LC-P-09`)**: `9 / 9 pass` on Node `v24.18.0` against frozen host `a9410ecc`.
- **Isolated Product Mutations (`mutation-report.json`)**: `5 / 5 killed` (`M1`..`M5`, `0` survived).
- **TypeScript (`bunx tsc --noEmit` on touched files)**: `0 errors`.
- **Theorem Backend (`conversation_app` Rust tests)**: see commit/handoff log for exact run result.
