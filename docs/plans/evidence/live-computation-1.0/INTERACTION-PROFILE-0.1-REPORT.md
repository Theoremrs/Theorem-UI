# Theorem Artifact Interaction Profile 0.1 — Implementation & Verification Report

**Date:** December 4, 2026  
**Scope:** Additive control language, open control contributions, measured composer/viewport layout, and TouchDesigner-aligned swirling luminous trail field over the retained Live Computation 1.0 & Recovery foundation.  
**Acceptance boundary:** `officialAcceptance: false`, `humanAcceptance: "not-assessed"`. All automated runs below are diagnostic local evidence; human visual review and unresolved production/provider/authority gates (`LC-AC-10`, `LC-AC-11`, `LC-AC-14`) remain explicitly open.

---

## 1. Retained Artifacts Sharing One Coherent Control Language (`AIC-01`)

Both retained procedural Apps — **Architectural Pavilion Sequence** (`apps/architectural-sequence.app.html`) and **Helical Field Observatory** (`apps/helical-field-observatory.app.html`) — were kept byte-for-byte untouched in their saved `ProceduralPackage` graphs, operator topology, authored `geom.proximityReveal` component, camera paths, and media assets. Because control presentation lives in Theorem's shared `@theorem/procedural` stage (`ProceduralStageView`) bound to Theorem's existing `followPresentation` host exclusions, `PinnedAppFrame`, `runningApps`, and `window.theorem.controls` bridge, both Apps immediately resolve the exact same four reusable surfaces:

1. **No default permanent global top toolbar**: zero top title strip and zero top chapter capsules by default.
2. **One quiet frosted-glass Artifact Dock** positioned dynamically `12px` (desktop) / `10px` (phone) directly above Theorem's live measured floating glass composer (`[data-appearance-part="composer"][data-runtime-exclusion]`) via `ResizeObserver` + `MutationObserver` + `visualViewport` — zero hardcoded bottom offsets.
3. **Contextual Subject Interaction**: zero always-visible floating parameter pills at rest (`defaultHandles === 0`); spatial handles project onto the subject only upon selection/focus and suppress offscreen/occluded anchors rather than leaving detached labels.
4. **Selection Inspector + Commands & Construction**: shared `View` picker, `Playback` exact numeric entry + `±0.5s` step popover, `More (···)` actions menu (`Inspect subject`, `Construction`, `Appearance`, open contributed actions, `Undo change`, `Reset view`), and zero visible scalar sliders (`0` `<input type="range">` / `role="slider"`).

![Three procedural Apps sharing Artifact Interaction Profile 0.1 on 1280x800 desktop](interaction-profile/shared-controls-3up-desktop.png)

| Artifact | Primary Dock Controls | Dock Gap Above Composer | Top Toolbar (Default) | Default Floating Pills | Visible Sliders |
| --- | --- | --- | --- | --- | --- |
| Architectural Pavilion Sequence | `Play` · `00:10 / 00:16` · `Walkthrough ⌄` · `···` | `12px` measured (`y=656`, `dockBottom=644`) | None (`false`) | `0` | `0` |
| Helical Field Observatory | `Play` · `00:03 / 00:12` · `Sweep ⌄` · `···` | `12px` measured (`y=656`, `dockBottom=644`) | None (`false`) | `0` | `0` |
| Luminous Trail Field (continuous) | `Run` · `00:04` · `Vortex ⌄` · `···` | `12px` measured (`y=656`, `dockBottom=644`) | None (`false`) | `0` | `0` |

> Note on the Pavilion photographic plate (`asset:pavilion-plate`): retained honestly as a referenced media asset with SHA-256 and provenance visible in `Inspector -> Operator & Data` (`data-asset-provenance`), without presenting it as output of the geometric line renderer or inferring any image generator from appearance.

---

## 2. Unknown-Contribution & Compatible-Presenter Proof on Frozen Host (`AIC-02`)

After freezing host commit `4ae5254b3015513c34ffafaeafd0a45b47add6fc` (following initial freeze `1eff4c02` plus a 1-function host fix preventing non-scalar `read()` objects from stringifying as `[object Object]` in menu rows), an independent authoring agent created `apps/luminous-trail-field-contributed.app.html` and `apps/agent-aic02-contribution.json` using **only** the public `@theorem/procedural` contract (`world.registerContribution`, `world.registerPresenter`, `world.setNodeParams`), with **`git diff 4ae5254b -- src/ packages/ tsconfig.json` = `0 bytes`**:

- **`harmonic-resonance-tuner`** (`role: "field.resonance.tuner"`, `requestedSurface: "dock"`, `priority: 10`, custom floating `panel` presenter `presenter:harmonic-resonance-tuner`): earns the single desktop promoted dock slot (`Resonance`), opens a themed floating panel with live readout summary + 5 exact choice/numeric inputs (0 sliders), and overflows automatically into `More` on compact phone viewports (`390×844`, `dockBudget = 0`).
- **`boost-filament-energy`** (`role: "field.energy.boost"`, `requestedSurface: "dock"`, `priority: 5`): also requested `dock`, so the host placement resolver overflowed it cleanly into `More` with an inspectable placement decision (`resolvedSurface: "more"`) without crowding the dock.
- **`dampen-vortex-surge`** (`role: "field.vortex.stabilize"`, `requestedSurface: "more"`, conditional `available()` + `unavailableReason`): starts disabled and refused (`status: "refused"`) with readable non-color explanation (`"Requires curl strength >= 1.50 (currently 1.35). Raise curl in Harmonic Resonance Tuner first."`). Invoking `"Engage Resonant Peak"` inside `Harmonic Resonance Tuner` raises `curlStrength` from `1.35` → `1.85` (canonical Undo depth +1), automatically unlocking `dampen-vortex-surge`, which then runs and stabilizes `curlStrength` to `1.05` (Undo depth +2).

![AIC-02 custom compatible presenter panel promoted to dock](interaction-profile/aic02-contributed-dock-and-presenter.png)

![AIC-02 overflowed action and conditional unavailable refusal in More menu](interaction-profile/aic02-more-menu-and-refusal.png)

---

## 3. TouchDesigner-Aligned Continuous Procedural Field (`Luminous Trail Field`)

Guided by the corrected TouchDesigner reference (`ScreenRecording_12-02-2026 23-13-49_1(2).mp4`), `apps/luminous-trail-field.app.html` and `apps/luminous-trail-field.package.json` construct a continuous 3D swirling luminous trail & filament-dust field (`54` curl-vortex trails with per-vertex alpha tapering + `3,400` shimmering particles driven by a pinned `cables.gl` harmonic driver and authored `geom.curlTrailField` operator). Because `timeline.continuous: true`, the shared Artifact Dock renders `Run / Pause` and elapsed time (`00:04`) without inventing finite seek chapters, while exposing the three genuine camera viewpoints (`Vortex`, `Stream`, `Axial`) through the shared View picker.

- Moving clip (12s @ 15fps, 180 hardware WebGL2 frames, H.264 MP4): [`interaction-profile/luminous-trail-field.mp4`](interaction-profile/luminous-trail-field.mp4)
- Four-stage progression collage:

![Luminous Trail Field 4-up progression](interaction-profile/luminous-trail-field-4up.png)

---

## 4. `AIC-01` through `AIC-10` Verification Matrix (Real Chrome, Frozen Host `4ae5254b`)

Machine-readable report: [`interaction-profile/aic-report.json`](interaction-profile/aic-report.json) (`hostDiffBytes: 0`).

| Criterion | Status | Observed Evidence |
| --- | --- | --- |
| **AIC-01 Shared presentation** | **PASS (diagnostic)** | Pavilion, Observatory, and Luminous Field all resolve `@theorem/procedural` profile `0.1` (`[data-artifact-dock="true"]`), zero default top toolbar, zero default parameter pills, zero sliders, `12px` measured gap above real floating composer. |
| **AIC-02 Open contributions** | **PASS (diagnostic)** | Frozen host diff `0 bytes` (`4ae5254b`). Three unfamiliar contributions registered via public APIs: `harmonic-resonance-tuner` promoted on desktop / overflowed on phone with custom 5-field panel presenter; `boost-filament-energy` overflowed cleanly to `More` with inspectable decision; `dampen-vortex-surge` refused when unavailable and unlocked causally after raising `curlStrength` to `1.85`. |
| **AIC-03 Common operation** | **PASS (diagnostic)** | Pavilion `canopy-radius`: offscreen guard verified at `t=10.2s` (`0` detached handles); at `t=7.2s`, contextual handle `ArrowRight` (`1.92 -> 2.04`, undo `1`), exact inspector entry (`2.40`, undo `2`), and real Theorem `app.control` RPC (`subject.canopy-radius = 1.58`, listed `7` controls, undo `3`) all hit one `ProceduralWorld` owner; 3× Undo restored `1.92` (`undoDepth: 0`). |
| **AIC-04 Composer continuity** | **PASS (diagnostic)** | Real floating composer expanded from `120px` → `144px` with a 3-line 145-char draft; dock tracked upward keeping `12px` clearance; switching Dusk → Graphite → Pearl, toggling Reduced Motion & Solid Surfaces, and opening Inspector/Construction kept the exact same composer DOM node (`sameComposerDomNode: true`), full draft, and subject selection intact. |
| **AIC-05 Responsive reachability** | **PASS (diagnostic)** | Desktop (`1280×800`, `40px` control heights) and Phone (`390×844`, `44×44px` touch targets, `10px` composer gap). At `125%` root text scale on phone, the scrollable Selection Inspector sheet (`y=134..588`, `dockTop=598`) kept focused numeric inputs visible with `0` horizontal overflow and `0` overlap. |
| **AIC-06 Correct instance** | **PASS (diagnostic)** | Pavilion (`world:architectural-pavilion-sequence#inst-1`) and Observatory (`world:helical-field-observatory#inst-1`) mounted simultaneously in two `PinnedAppFrame` slots. Pending async op on Slot A stayed busy while focus switched to Slot B; cross-instance dispatch on Slot B carrying Slot A's `instanceId` returned `status: "stale-instance"`; releasing Slot A's gate applied `radiusTop = 2.34` solely to Slot A while Slot B remained untouched (`revision: 1`, `orbitRadius: 13.5`). |
| **AIC-07 Keyboard and focus** | **PASS (diagnostic)** | Keyboard-only navigation opens `More` / `Playback` / `Inspector`; `Escape` closes the active panel and restores focus directly to the originating trigger button; typing spaces & arrows inside the composer or `<input type="number">` never triggers transport or handle shortcuts. |
| **AIC-08 Material and states** | **PASS (diagnostic)** | Live computed contrast over worst-case pure-white & pure-black frames: **Dusk** text `12.73:1`, muted `7.17:1`, accent `9.42:1`; **Graphite** text `13.28:1`, muted `7.84:1`, accent `9.00:1`; **Pearl** text `12.09:1`, muted `5.91:1`, accent `6.19:1`; **Solid fallback over bright architectural plate** opaque (`backdropFilter: none`), text `14.62:1`, muted `8.24:1`, accent `9.42:1`. |
| **AIC-09 Ownership and disposal** | **PASS (diagnostic)** | Mounting/unmounting presentation views (`mountedViewCount` `1 -> 2 -> 1`) and detaching control views releases renderer/bridge subscriptions without disposing `ProceduralWorld` (`worldDisposed: false`) or altering `revision`, `currentTime`, or `undoDepth`. |
| **AIC-10 Intentional customization** | **PASS (diagnostic)** | Enabling `Place views along top bar` renders `[data-layout-override-top-bar="true"]` and drops the redundant dock picker without mutating `world.revision` (`7 -> 7`) or `stateDigest`; clicking `Reset layout to default` restores the shared dock cleanly. |

### Additional Visual Evidence

![Dusk, Graphite, and Pearl theme comparison preserving composer draft and scene colors](interaction-profile/themes-3up-comparison.png)

![Responsive 390x844 phone comparison across Pavilion, Observatory, and 125% text-scaled Inspector sheet](interaction-profile/phone-3up-responsive.png)

![Contextual spatial handle on Pavilion overhead ring with right-anchored exact Selection Inspector](interaction-profile/pavilion-selected-handle-and-inspector.png)

![Expanded 3-line composer with Construction operator network and contextual handle](interaction-profile/aic04-expanded-composer-and-construction.png)

![Reduced-transparency solid surface fallback over bright architectural reference plate](interaction-profile/aic08-solid-over-bright-plate.png)

![AIC-10 explicit user top-bar layout override with clean Reset layout control](interaction-profile/aic10-custom-top-bar-override.png)

---

## 5. Regression & Backend Verification

1. **Unmodified Sealed Live Computation 1.0 Suite (`LC-P-01`..`LC-P-09`)**: re-run cleanly on `4ae5254b` → **9/9 PASS** (`runs/lc1-2026-12-04T19-41-03-950Z/report.json`, `officialAcceptance: false`).
2. **Theorem-UI Unit Suites (`bun test`)**: **28 pass, 0 fail (274 assertions)** across `presentation.test.ts`, `luma.test.ts`, `live-compute.test.ts`, `cables.test.ts`, `interaction-profile.test.ts`, and `procedural.test.ts`, plus `app-check.test.ts` (45/45 prior full check) confirming generated declarations (`theorem-app.generated.ts`) match source.
3. **TypeScript (`bunx tsc --noEmit`)**: **0 errors** in all touched files.
4. **Theorem Backend (`cargo test --manifest-path rustyredcore_THG/Cargo.toml --locked -p agent --lib -- conversation_app`, slot-5, commit `609d9ef7a7`)**: **16 passed, 0 failed**.

---

## 6. Remaining Open Gates (Explicitly Preserved)

- **Human visual & interactive review**: required for final design approval of Artifact Interaction Profile 0.1 and the moving clips (`proof1-architectural-sequence.mp4`, `proof2-architectural-reveal.mp4`, `proof3-helical-observatory.mp4`, `luminous-trail-field.mp4`).
- **`LC-AC-10` (Signed-in production scientific Python App route)**: not exercised in local offline harness; remains open.
- **`LC-AC-11` (Paid image-generation provider durable asset workflow)**: not exercised in local offline harness; remains open.
- **`LC-AC-14` (Server-enforced multi-user authority / owner-route denials)**: not exercised against a live multi-user backend deployment; remains open.
- **Physical mobile OS soft-keyboard behavior & live Editor.js/Loro collaborative sync**: simulated via `visualViewport` and local composer float; physical iOS/Android keyboard and collaborative backend persistence remain outside this local verification pass.
