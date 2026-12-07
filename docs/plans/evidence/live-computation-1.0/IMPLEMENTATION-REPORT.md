# Theorem Live Computation 1.0 — Implementation & Foundation Report

> **See also**: [RECOVERY-REPORT.md](./RECOVERY-REPORT.md) for the leading procedural-construction product proofs (ordinary Theorem App Architectural Pavilion Sequence + 16s MP4, host-frozen fresh-agent `geom.proximityReveal` authoring, and host-frozen fresh-agent 3D Helical Field Observatory cross-domain reuse + 12s MP4).
>
> **Claim boundary**: All runs below are **agent-executed diagnostic evidence** (`officialAcceptance: false`, `featureConformance: "not-established"`, `humanAcceptance: "not-assessed"`). Sealed acceptance suite files were never modified.

---

## 1. Candidate Lineage & Branches

| Repository | Base Branch & Commit | Feature Branch | Key Commits |
| --- | --- | --- | --- |
| **Theorem-UI** (`travis-gilbert/theorem-ui`) | `feat/immersive-artifact-framework-1.1` (`e779578fd68c0d22888c09226210a5e521747c2a`) | `feat/live-computation-1.0` | `2fc0dc4d` (1.0 foundation), `a9410ecc` (frozen host with `@theorem/procedural` + generic App host) |
| **Theorem** (`travis-gilbert/theorem`) | `feat/immersive-artifact-framework-1.1` (`c42d9d3b381b0975c0e18d2ffba2b33dcbc0e77d`) | `feat/live-computation-1.0` | `70d457b8` (`@theorem/luma` & `@theorem/cables`), plus `@theorem/procedural` guidance update |

---

## 2. Dependency Isolation, Pins, Licenses & Digests

| Dependency | Pin / Version | License | Artifact / Bundle | SHA-256 | Notes |
| --- | --- | --- | --- | --- | --- |
| **luma.gl v10 closure** | `10.0.0` (upstream `c003f4449f613a24f94b013016811cb5a37c863a`) | MIT (`packages/luma-v10/LICENSE`) | `packages/luma-v10/dist/luma-v10.mjs` | `4eab1c6842edcca5f7588a07dae77291c3daf241cfbc5013c9ee78a870bb77c4` | Isolated closure; host `@luma.gl/*@9.3.6` (`src/components/face/luma.ts`, `@cosmos.gl/graph`) untouched. |
| **cables.gl core runtime** | `1.0.0+cables.8b26a411.dev.388aec4e` (`cables@8b26a411`, `cables_dev@388aec4e`) | MIT (`packages/cables-runtime/LICENSE`) | `packages/cables-runtime/dist/cables-core.mjs` | `6fa9b949d5f93b8afbfad2745377c0bed4b3a7668896d4aa14c844660bcbf334` | Built directly from upstream core; no external iframe. |
| **SceneryStack** | `scenerystack@3.0.0` | MIT | `node_modules/scenerystack/package.json` | `175da96483a43b9376f336d462dcb12135e2759cdd8633d2c3284dcadf864c3f` | Reused from Immersive 1.1; zero visible scalar sliders. |
| **`@theorem/procedural`** | first-party App library (`dependencies: {}`) | repo | `src/lib/blocks/procedural/` | tracked in `a9410ecc` | Domain-independent TouchDesigner-inspired operator graph + WebGL2 depth-occluded renderer + stage UI. |

---

## 3. Reconciled Acceptance Criteria Traceability (`LC-AC-01` .. `LC-AC-16`)

Aligned verbatim to `acceptance/criteria.json` (correcting the earlier mislabeled rows for `LC-AC-06`..`LC-AC-14`):

- **Unmodified Sealed Run on Frozen Host (`a9410ecc`)**: `runs/lc1-2026-12-04T17-23-27-558Z/report.json` — **9 / 9 passed (exit 0)**; no-adapter guard verified (`exit 2`); checker selftests verified (`20 / 20`).

| Criterion | Exact Spec Title (`acceptance/criteria.json`) | Diagnostic Evidence | Open / Blocked Residual Scope |
| --- | --- | --- | --- |
| **LC-AC-01** | CPU numerical correctness | `LC-P-01` passed; M1 mutant killed. | Non-quadratic reference solvers. |
| **LC-AC-02** | Actual luma WebGPU execution | `LC-P-02` passed (Apple Silicon Metal-3); `slice-d-and-perf.json` Slice D tabular/point-cloud & 10-cycle disposal soak. | Independent trace review; non-Apple GPUs. |
| **LC-AC-03** | cables runtime and native fidelity | `LC-P-03` passed; `cables.test.ts` SubPatchOp; live `cables.signal` ops inside Proof 1 & Proof 3 Apps. | Optional `cables_ui` editor canvas. |
| **LC-AC-04** | Versioned semantic connections | `LC-P-04` passed; `live-compute.test.ts`; M5 mutant killed; `LCR-02` causal graph disconnect. | Stateful property fuzzing across arbitrary schemas. |
| **LC-AC-05** | Schedules and shared worlds | `LC-P-05` passed; `LCR-05` 3-view shared clock; `slice-d-and-perf.json` p95 `17.4 ms`. | 60s soak & deployed backend roundtrip instrumentation. |
| **LC-AC-06** | Safe live extension and activation | `LC-P-06` passed; `LCR-06` (`proof2-report.json` concurrent edit survival & conflict fence); M2 mutant killed. | Failed state-codec migration rollback fuzzing. |
| **LC-AC-07** | Async results and cancellation | `LC-P-07` passed (local `python3` out-of-order & late cancelled completions); M3 mutant killed. | Remote provider coalescing & retry schedules. |
| **LC-AC-08** | Durable working packages and effect recovery | `LC-P-03`, `LC-P-08` passed (`SIGKILL`); `LCR-08` (`proof1-report.json`, `SIGKILL`, `reopenMeanPixelDiff: 0`); M4 mutant killed. | Lost-ack reconciliation against real paid providers. |
| **LC-AC-09** | Agent-authored reusable capability | `LC-P-09` passed; `LCR-03` + `LCR-04` fresh-agent authoring & cross-domain reuse on frozen host `a9410ecc`. | Human review of authored capability integration. |
| **LC-AC-10** | Real scientific execution routes | **OPEN / BLOCKED** locally (local `python3` diagnostic only in `LC-P-07`). | Signed-in Theorem server + live `/api/compute/v1` NumPy/SciPy/Matplotlib target. |
| **LC-AC-11** | Image-generation lifecycle | **OPEN / BLOCKED** locally (idempotent ledger & retained plate bytes exercised, not live paid App invocation). | Live image-provider credentials & cross-surface receipt check. |
| **LC-AC-12** | Native assets and domain provenance | `geometry.ts` (`deriveBinaryGlb`, Smilodon canine `180.3 mm`, jaw `22.4°`, SHA-256 provenance); `LC-P-08` durable asset bytes. | External `.blend` edit/re-export oracle & rights review. |
| **LC-AC-13** | Public Scenery and direct product interaction | `LC-P-09`, Scenery 3.0 workbench (`visual/collage-live-computation-1.0.png`), Proof 1/2/3 ordinary Apps in `PinnedAppFrame` (`sliderAudit: 0/0`). | Human review of moving Apps & signed-in `write_app` chat turn. |
| **LC-AC-14** | Authority and evaluator separation | **OPEN / BLOCKED** locally. | Live multi-principal server authority tests & independent evaluator custody. |
| **LC-AC-15** | Resource limits, disposal and latency | `LC-P-02`, `LC-P-05`, `slice-d-and-perf.json` (10-cycle soak `0` leaks, p95 `17.4 ms`). | Full 60s sustained profile & forced GPU device-loss recovery. |
| **LC-AC-16** | Pinned dependencies, licenses and portability | `LC-P-03`, isolated MIT closures (`luma@10.0.0`, `cables@8b26a411`), `scenerystack@3.0.0`, zero secrets. | Fresh-machine offline install verification. |
