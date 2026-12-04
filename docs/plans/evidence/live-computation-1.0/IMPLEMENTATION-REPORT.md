# Theorem Live Computation 1.0 — Implementation & Evidence Report

> **Claim boundary**: All test runs and observations below are **agent-executed diagnostic evidence** (`officialAcceptance: false`, `featureConformance: "not-established"`, `humanAcceptance: "not-assessed"`). Sealed acceptance suite files were never modified. Official feature acceptance remains the responsibility of an independent evaluator and human review.

---

## 1. Candidate Lineage & Branches

| Repository | Base Branch & Commit | Feature Branch | Product Commit (clean, `dirty: false`) |
| --- | --- | --- | --- |
| **Theorem-UI** (`travis-gilbert/theorem-ui`) | `feat/immersive-artifact-framework-1.1` (`e779578fd68c0d22888c09226210a5e521747c2a`) | `feat/live-computation-1.0` | `2fc0dc4d450b939ddfa75bf56abfdafd1cc3b56c` |
| **Theorem** (`travis-gilbert/theorem`) | `feat/immersive-artifact-framework-1.1` (`c42d9d3b381b0975c0e18d2ffba2b33dcbc0e77d`) | `feat/live-computation-1.0` | `70d457b8fd456e289621f47898a622fc61fbf7f8` |

---

## 2. Dependency Isolation, Pins, Licenses & Digests

| Dependency | Pin / Version | License | Artifact / Bundle | SHA-256 | Notes |
| --- | --- | --- | --- | --- | --- |
| **luma.gl v10 closure** | `10.0.0` (upstream `c003f4449f613a24f94b013016811cb5a37c863a`) | MIT (`packages/luma-v10/LICENSE`) | `packages/luma-v10/dist/luma-v10.mjs` | `4eab1c6842edcca5f7588a07dae77291c3daf241cfbc5013c9ee78a870bb77c4` | Isolated closure with own `package.json` & `bun.lock`. Host `@luma.gl/{core,engine,shadertools,webgl}@9.3.6` (`src/components/face/luma.ts`, `@cosmos.gl/graph`) is completely untouched; zero v9/v10 object mixing. |
| **cables.gl core runtime** | `1.0.0+cables.8b26a411.dev.388aec4e` (`cables-gl/cables@8b26a411f43405e5f7a5b205eee07f599baaaf27`, `cables-gl/cables_dev@388aec4ed2dcda7981282e7b3d79afe691fd6b81`) | MIT (`packages/cables-runtime/LICENSE`) | `packages/cables-runtime/dist/cables-core.mjs` | `6fa9b949d5f93b8afbfad2745377c0bed4b3a7668896d4aa14c844660bcbf334` | Built directly from upstream `cables/src/core/index.js` + `cables_dev/shared/client/src/{eventtarget,logger,helper}.js`. No external iframe. |
| **SceneryStack** | `scenerystack@3.0.0` | MIT | `node_modules/scenerystack/package.json` | `175da96483a43b9376f336d462dcb12135e2759cdd8633d2c3284dcadf864c3f` | Reused from Immersive Artifact Framework 1.1; zero visible scalar sliders (`rangeInputs: 0`, `roleSliders: 0`). |

---

## 3. Architecture & Implemented Surfaces

1. **`@theorem/luma` (`src/lib/blocks/luma/{v10.ts,index.ts,slice-d.ts,luma.test.ts}`)**
   - `LumaGradientDescentEngine`: Real WGSL compute shader compiled & dispatched on luma.gl `10.0.0` WebGPU (`webgpuAdapter`). Keeps resident GPU state buffers (`posBuffer`, `coeffBuffer`, `centerBuffer`, `paramsBuffer`) across steps, tracks monotonic `resourceEvents`/`dispatches`/`readbacks` + `shaderSha256`, enforces `cpuFallbackInvocations: 0`, supports explicit state migration (`migrateStateToSuccessor`), and refuses WebGPU-claiming CPU fallback (`probeLumaWebGpuReadiness`).
   - Slice D GPU capabilities (`slice-d.ts`): `runLumaTabularReduction` (columnar affine transform + reduction with unit preservation & empty/non-finite refusal) and `runLumaPointCloudTransform` (3D SE(3)/affine transform + centroid + origin distance with coordinate frame/unit preservation & invalid-shape refusal).

2. **`@theorem/cables` (`src/lib/blocks/cables/{runtime.ts,index.ts,cables.test.ts}`)**
   - `CablesPatchHost` over real `CABLES.Patch` and ES6 `Op` subclasses: custom op registration preserving exact authored source, typed port setting/reading, op linking, reusable `SubPatchOp` extraction/registration, native export/reopen/import (`theorem.cables-native/1`), explicit bridge-transfer accounting, pause/resume, and full disposal.

3. **Expanded `@theorem/sdk` Live Computation Owners (`src/lib/blocks/sdk/{types.ts,port.ts,live-compute.ts,geometry.ts,live-compute.test.ts}`)**
   - Extended `PortDescriptor` (`dtype`, `shape`, `unit`, `clock`, `freshness`, `effects`), `BUILTIN_PORT_CONVERTERS`, and `hasInstantaneousCycle`.
   - `CpuQuadraticExecution` (`ExecutionAdapter`), `TypedPortGraph` (dtype/shape/unit/frame/clock/single-writer/cycle/delay enforcement), `PreparedActivationCoordinator` (dual construction + active-binding revision fences & `successorRun` lineage), `AsyncComputationCoordinator` (out-of-order & cancelled late-completion isolation), `DurableAssetEffectLedger` (idempotent effect reconciliation & conflict refusal), `MultiViewWorldHost` (single `worldId`/`runId` projected across views with explicit render vs. model clock & resource disposal), `compileReusableMeasurement`, and `createLiveConstruction`.
   - Slice C native geometry & provenance (`geometry.ts`): `NativeGeometrySpecimen`, valid binary glTF 2.0 (`deriveBinaryGlb`), landmark/bounding/three-point-angle measurements from native geometry with provenance digests, `createSmilodonStudySpecimen`, `createCantileverBeamSpecimen`, `packageNativeGeometry`.

4. **App Bundling, Declarations, Capability Records & Backend Authoring Guidance**
   - Wired `@theorem/luma` and `@theorem/cables` into `app-libraries.ts`, `app-library-sources.ts`, `app-operations.ts` (description stays `<= 1024 B`), `scripts/app-declarations.ts` → regenerated `src/lib/blocks/check/theorem-app.generated.ts`, and `src/lib/artifacts/capabilities/records.ts` (`library:@theorem/luma`, `library:@theorem/cables`).
   - Updated `Theorem` backend (`rustyredcore_THG/crates/agent/src/operations/conversation_app{.md,.rs,/explorable.md}` and `CRATE.md`) with `@theorem/luma` and `@theorem/cables` guidance and capability links.

5. **Interactive Full-Workspace Workbench (`/story/live-computation-workbench`)**
   - `src/stories/fixtures/live-computation-workbench.tsx` + `src/stories/live-computation-workbench-story.tsx`: full-workspace Scenery 3.0 direct-manipulation stage (grab handle `x₀`, vector handle `−α∇f`, zero sliders, `SceneryProbeGate`, `SceneryCompareKeep`, `SceneryActionBar`), live Apple Silicon Metal-3 WebGPU compute stepping, live `cables.gl` telemetry waveform, live dual-fence `‖∇f‖²` observer activation, Slice D GPU checks, and Slice C Smilodon provenance readout.

---

## 4. Acceptance Criteria Traceability (`LC-AC-01` .. `LC-AC-16`)

### Unmodified Sealed Acceptance Run (`LC-P-01` .. `LC-P-09`)

- **Command**: `/Users/travisgilbert/.nvm/versions/node/v24.18.0/bin/node scripts/e2e/live-computation-1.0-run.mjs`
- **Invokes unmodified**: `<SPEC>/acceptance/run.mjs` on Node `v24.18.0` against clean committed HEADs (`dirty: false`, `patchSha256: null` for both `ui` and `backend`).
- **Result**: **9 / 9 passed (exit 0, 53.45 s, 0 failed, 0 skipped)** — report at `runs/lc1-2026-12-04T16-10-51-950Z/report.json`.
- **No-adapter guard verified**: `<SPEC>/acceptance/run.mjs --out <tmp>` exited **2 (BLOCKED)** as required.
- **Checker selftests verified**: `node --test <SPEC>/acceptance/selftest.test.mjs` — **20 / 20 passed**.

| Criterion | Sealed Case(s) | Diagnostic Evidence Status | Details / Residual Scope |
| --- | --- | --- | --- |
| **LC-AC-01** CPU numerical trajectories | `LC-P-01` | Passed (diagnostic) | Generalized across generated shifted, unstable, and high-dim quadratic fixtures against independent oracle; M1 mutant killed. |
| **LC-AC-02** Real luma.gl 10.0.0 WebGPU & resident buffers + Slice D | `LC-P-02`, `slice-d-and-perf.json` | Passed (diagnostic) | Real Apple Silicon Metal-3 WebGPU (`fallback: false`, `cpuFallbackInvocations: 0`), persistent `gpu-state-pos`, GPU↔CPU Δ `5.84e-8`, Slice D tabular (`n=7,257,4096`, rel err `≤ 2.7e-8`) & 3D cloud (`n=5,1000`, max err `≤ 2.3e-6`), empty refusals, state isolation, migration, 10-cycle disposal soak (`0` leaked buffers). |
| **LC-AC-03** Real cables.gl custom op, typed ports & native roundtrip | `LC-P-03`, `cables.test.ts` | Passed (diagnostic) | Real `CABLES.Patch` + `Op` subclass from pinned `8b26a411`, native export → OS `SIGKILL` process loss → independent import roundtrip, reusable `SubPatchOp` extraction. |
| **LC-AC-04** Typed port compatibility, conversion & cycle/delay rules | `LC-P-04`, `live-compute.test.ts` | Passed (diagnostic) | Enforces dtype/shape/unit/frame/clock/single-writer/instantaneous cycle refusal and explicit converter / delayed feedback edges; M5 mutant killed. |
| **LC-AC-05** One world across views, explicit clocks & hardware latency | `LC-P-05`, `slice-d-and-perf.json` | Passed (diagnostic) | Single `worldId`/`runId` across scene/table/cables views; render frames decoupled from model step; 1280×800 DPR 1, 10,000 2D points × 3 views measured **p50 16.6 ms, p95 17.4 ms, max 17.4 ms** (target ≤ 100 ms). |
| **LC-AC-06** Async scientific computation ordering & cancellation | `LC-P-07`, `live-compute.test.ts` | Passed (diagnostic) | Real `python3` subprocesses held/delivered out-of-order and cancelled; stale/cancelled completions remain historical with original bindings; M3 mutant killed. |
| **LC-AC-07** Prepared activation dual fences & live state capture | `LC-P-06`, `live-compute.test.ts` | Passed (diagnostic) | Dual `expectedConstructionRevision` + `expectedActiveBindingRevision` fences, observer activation preserves live run state, algorithm swap records `successorRun` lineage; M2 mutant killed. |
| **LC-AC-08** Durable reopen after process loss (SIGKILL) | `LC-P-03`, `LC-P-08` | Passed (diagnostic) | Real standalone disk-backed OS daemon terminated with `SIGKILL` and respawned on fresh PID preserves canonical state, assets, and cables package without loss. |
| **LC-AC-09** Reusable authored instrument via real catalog/app owners | `LC-P-09`, `app-check.test.ts` | Passed (diagnostic) | Newly authored measurement compiled, published to catalog, reused in a separate artifact, and served through real Theorem app library owners. |
| **LC-AC-10** Idempotent external effects without replay on reopen | `LC-P-08`, `live-compute.test.ts` | Passed (diagnostic) | Settled effect reconciled by `(operationId, inputDigest)` without provider replay after `SIGKILL`; changed digest refused with `conflict`; M4 mutant killed. |
| **LC-AC-11** Native geometry & provenance (Slice C) | `geometry.ts`, `live-compute.test.ts`, workbench | Passed (diagnostic) | Valid binary glTF 2.0 derivation (`deriveBinaryGlb`), native measurements (Smilodon canine `180.3 mm`, jaw `22.4°`, cantilever beam) bound to native & derived SHA-256 digests. |
| **LC-AC-12..16** Packaging, isolation, zero-slider UX, no silent fallback, disposal | `LC-P-01..09`, `visual/summary.json`, `slice-d-and-perf.json`, `bun test` | Passed (diagnostic) | Zero visible sliders (`rangeInputs: 0`, `roleSliders: 0`), zero page errors, host luma v9 tests green (`components/face/*`), `app-operations` description `<= 1024 B`, 10-cycle GPU/view disposal returns to baseline. |

---

## 5. Additional Verification Runs

- **Theorem-UI Unit & Regression Suites**:
  - `bun test src/lib/blocks/sdk/ src/lib/blocks/luma/ src/lib/blocks/cables/ src/lib/blocks/scenery/ src/lib/blocks/app-check.test.ts src/lib/blocks/app-operations.test.ts src/lib/artifacts/capabilities/records.test.ts src/components/face/`
  - Result: **489 pass, 2 skip (pre-existing NumPy/SciPy optional interpreter tests), 0 fail** (3,315 `expect()` calls across 53 files).
- **TypeScript Typecheck**:
  - `bunx tsc --noEmit` filtered across all added/modified files → **0 errors** (`ZERO_TS_ERRORS_IN_TOUCHED_FILES`). Pre-existing unrelated errors from `e779578f` in untouched files were left unchanged.
- **Theorem Rust Agent Tests**:
  - `CARGO_TARGET_DIR="$SLOT_DIR" cargo test --manifest-path rustyredcore_THG/Cargo.toml --locked -p agent --lib conversation_app`
  - Result: **16 passed, 0 failed**.
- **Targeted Product Mutations (`mutation-report.json`)**:
  - Executed in an isolated temp copy without modifying the working tree (`node scripts/e2e/live-computation-1.0-mutations.mjs`).
  - **5 / 5 killed (0 survived, 0 inapplicable)**:
    - `M1-cpu-constant-step` (`LC-AC-01`): killed (`exit 1`)
    - `M2-drop-active-binding-fence` (`LC-AC-07`): killed (`exit 1`)
    - `M3-apply-stale-cancelled-async` (`LC-AC-06`): killed (`exit 1`)
    - `M4-duplicate-effect-on-retry` (`LC-AC-10`): killed (`exit 1`)
    - `M5-bypass-port-compatibility-verdict` (`LC-AC-04`): killed (`exit 1`)
- **Web Design Guidelines Audit (`/Web-Design-Guidelines`)**:
  - Audited `src/stories/fixtures/live-computation-workbench.tsx` and `src/stories/live-computation-workbench-story.tsx`: verified semantic `<button>` controls, `focus-visible` outlines, `aria-live="polite"`, `Escape` drawer dismissal, `overscroll-contain`, `touch-manipulation`, `text-balance`, `tabular-nums`, `translate="no"` on identifiers, ellipsis loading state, `prefers-reduced-motion` stepping cadence, zero visible sliders, and zero overlaps across desktop/tablet/phone viewports.

---

## 6. Visual Verification Artifacts

Captured from the clean committed HEAD (`2fc0dc4d`) against live Vite + Apple Silicon Metal-3 WebGPU:

- `visual/collage-live-computation-1.0.png` (2×2 composite: desktop light initial, desktop dark live stack at step 4 with WebGPU + cables + Slice D + Slice C + live observer, tablet light 768×1024, phone dark 390×844)
- `visual/desktop-light-initial.png`
- `visual/desktop-dark-live-stack.png`
- `visual/tablet-light.png`
- `visual/phone-dark.png`
- `visual/summary.json` (`sliderAudit: { rangeInputs: 0, roleSliders: 0 }`, `pageErrors: []`, `gpuDeviceInfo: { type: "webgpu", vendor: "apple", architecture: "metal-3", fallback: false }`)

---

## 7. Honest Residual Obligations (Outside Local Diagnostic Scope)

The following remain explicitly **not established** by this local run and belong to independent evaluation / production integration:

1. **Independent Evaluator Custody & Human Acceptance**: Official acceptance requires an independent evaluator to run the sealed suite against its own binding and human review of rendered screenshots and code.
2. **Signed-in Production Backend Compute & Paid Provider Lanes**: `LC-P-07` and `LC-P-08` exercised real local `python3` subprocesses and a real disk-backed OS daemon (`SIGKILL` + respawn), rather than a deployed multi-tenant Theorem server `/api/compute/v1` endpoint or paid external image generation provider.
3. **Full Visual `cables_ui` Graph Editor**: The pinned closure bundles the real `cables.gl` core execution runtime (`cables-gl/cables@8b26a411`); mounting the full upstream `cables_ui` visual patch-editor canvas remains a separate optional authoring surface.
4. **Cross-platform / Non-Apple WebGPU & Full Inherited Matrix**: Verified on macOS arm64 Apple Silicon Metal-3 Chrome; Windows/Linux WebGPU adapters and full multi-root CI matrices were not run locally.
