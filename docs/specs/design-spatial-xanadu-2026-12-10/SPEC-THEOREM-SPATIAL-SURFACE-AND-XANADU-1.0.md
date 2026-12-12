# Theorem Spatial Surface and Xanadu 1.0

**Document ID:** SPEC-THEOREM-SPATIAL-SURFACE-AND-XANADU-1.0  
**Requirement prefix:** SSX10  
**Date:** December 10, 2026  
**Status:** Authored implementation specification; no product acceptance is asserted.  
**Targets:** Theorem-UI, the Theorem engine, and Platinum where a host adapter is qualified.  
**Companion:** [Composable Design Framework 1.2](SPEC-THEOREM-COMPOSABLE-DESIGN-FRAMEWORK-1.2.md).

## 1. Purpose and scope

Theorem will provide a shared spatial surface on which a CAD solid, a paragraph, an image, a running artifact, a notebook result, and an agent discussion can be addressed, inspected, connected, and arranged. A CAD object can appear directly in the scene and expose ports without a surrounding card. The world can genuinely orbit: its ground plane, objects, lighting, depth, and projected attachments respond to one coherent camera. A flat grid behind independently rotating previews does not satisfy this specification.

The same material can also appear in a calm, accessible conversation flow. Chat and spatial work share identities, revisions, references, commands, execution owners, and selection semantics. They need not share a text renderer or an identical composition. Conversation text remains real DOM or native GPUI text with selection, links, keyboard navigation, IME, and assistive technology support.

Xanadu names the interaction model of people and agents jointly working on addressable ideas. The surface extends settled passages, pinned seeds, discussions, participant lanes, provenance, and reverse navigation into space. It does not convert every relationship into an executable wire or every paragraph into a separately persisted object.

The mandatory first outcome is the browser experience. Sharing Rust code between browser and native hosts is desirable and receives a bounded investigation. Successful GPUI GPU embedding, a shared renderer, and a native 3D release are **not prerequisites** for shipping a qualified browser surface. The preferred architecture leaves room for reuse without making optional rendering infrastructure the critical path.

### 1.1 Relationship to existing work

This document adds spatial behavior and cross-view discourse requirements. It preserves the existing ownership, lifecycle, migration, accessibility, and acceptance obligations in [CDF 1.1](references/baselines/SPEC-THEOREM-COMPOSABLE-DESIGN-FRAMEWORK-1.1.md), including CDF-SUR-01–08, CDF-CMP-05–06, CDF-T3-04, and CDF-T3-14. The companion CDF 1.2 governs proportion, typography, color, material, composition, and constructive layout. This specification consumes its resolved profiles; it does not introduce another theme store.

[Xanadu 1.0](references/baselines/SPEC-THEOREM-XANADU-1.0.md), its [technical requirements](references/baselines/technical-requirements.md), [acceptance procedures](references/baselines/acceptance-tests.md), and [acceptance register](references/baselines/acceptance-register.json) retain their original scope and identifiers. This specification adds spatial projections and continuity obligations; it neither replaces those runtime/context requirements nor marks their gates passed. Current authorized corrective work must be reconciled with the included source baseline before implementation.

The [PlayCanvas Artifact Pipeline 1.0](references/baselines/SPEC-PLAYCANVAS-ARTIFACT-PIPELINE-1.0.md) and [Live Computation Recovery Brief](references/baselines/LIVE-COMPUTATION-RECOVERY-BRIEF.md) remain authoritative within their scopes. Existing artifact and procedural-world providers retain their source, execution, clock, revision, resource, control, readiness, and state-transfer contracts. This surface hosts and projects them; it does not replace their owners with a scene graph.

The [Design Lab 1.0](references/baselines/SPEC-THEOREM-DESIGN-LAB-1.0.md) remains a useful adoption and evaluation surface. Full MCP exposure of the application, third-party plugin distribution, arbitrary renderer interoperability, and an IDE rewrite are deferred work. Section 9 defines the seams needed to avoid obstructing that work.

### 1.2 Evidence boundary

The supplied [dark](references/current-canvas-dark.webp) and [light](references/current-canvas-light.webp) screenshots show useful progress: frameless CAD presentations, a visible port and wire, and a larger continuous background. They establish appearance at one instant. They do not establish a shared orbit camera, causal evaluation, stable picking, or lifecycle correctness. The implementation branch represented by those screenshots was not established; implementation must preserve that work and inspect its actual owner before changing it.

The [CADrs reference](references/cadrs-reference.webp) supplies the desired depth, ground, axes, and object relationship. The [TouchDesigner reference](references/touchdesigner-reference.webp) supplies a composition of independently meaningful visual elements; its outer preview window is not required. Neither screenshot establishes a reusable implementation contract.

Source inspection found a real shader grid and camera in CADrs, and a real native 2D topology canvas in Platinum. Those are source facts, not executed acceptance results. The Xanadu conversation reports local corrective commits `d37539bf` in Theorem-UI and `54e8791c` in the engine; this document does not assert that those changes were pushed, deployed, or independently tested. Source references and their limits appear in §12.

## 2. Ownership and distinct relationship structures

**SSX10-R01 — Preserve authoritative owners.** Every visible subject MUST resolve to its existing domain owner, stable identity, and applicable revision. Composition records own placements and bindings; view records own cameras and local display preferences; runtime owners own execution, sessions, and resources. A renderer MUST NOT become an alternative document database, graph executor, CAD model, or conversation history. Removing a placement must not delete its subject. An explicit delete operation must retain the existing owner's authorization and recovery behavior.

**SSX10-R02 — Keep relationship systems distinct.** The implementation MUST distinguish the structures below even where one view renders several of them. A new display relationship must not silently become an execution dependency, provenance claim, shared transform, or permission grant.

| Structure | Meaning and owner | What the surface may do |
| --- | --- | --- |
| Domain content | A CAD construction, document, file, notebook, artifact, agent, or harness | Present it, select supported parts, invoke its existing operations |
| Computational graph | Typed inputs, transformations, outputs, dependencies, and execution policy | Display and edit through its graph owner; show real causal results |
| Scene hierarchy | Render instances, geometry, lights, display transforms, visibility | Build a disposable projection of owner state |
| Discourse structure | Settled contributions, continuations, pinned seeds, participant lanes | Project a flow, margin, or spatial discussion with the same identities |
| Provenance | An assertion about origin, derivation, citation, or execution | Render a distinct navigable relation with its source and revision |
| Composition and placement | A subject's placement in a canvas, page, or flow | Arrange, duplicate a view, relocate, and save a view-specific presentation |

A CAD object used as an input therefore has a CAD owner, a graph binding, and a render instance. These are related identities with explicit mappings. The displayed mesh is not the canonical B-rep or the computational graph. A second placement of the object is not a second kernel, runtime, or simulation clock.

## 3. A real spatial world

### 3.1 Required camera and scene behavior

**SSX10-R03 — Provide an orbitable spatial view.** The browser surface MUST support both perspective and orthographic projections, orbit around a discoverable pivot, pan, focus-preserving zoom, fit selection, fit visible content, and restore a saved or home view. Objects sharing a spatial scene, its ground and axes, and world-anchored annotations MUST respond coherently. Front, side, and top views must be available without changing content. Projection switching must preserve the focused subject and approximately preserve its apparent size.

The initial spatial mode uses a right-handed, Z-up scene, an XY reference plane, a restrained depth background, and a visible but quiet origin when relevant. A domain with another basis uses a declared conversion. A display can offer alternate planes, a neutral stage without a grid, and a flat orthographic graph view. These are view configurations of the same placed subjects.

The required demonstration contains at least two differently placed 3D objects, one transformation, an output, a world-anchored annotation, and a readable screen-space label. Orbit must reveal changing occlusion and parallax. A rotated bitmap, a static CSS grid, or multiple isolated preview cameras cannot pass this demonstration.

Lighting belongs to the view's display environment unless the artifact explicitly owns an authored light. A neutral key/fill environment, restrained contact depth, and optional edge emphasis should keep CAD geometry legible in both themes. Decorative shadows must not imply physical measurement or alter CAD data. Dark and light modes require independent review; merely inverting a background is insufficient.

### 3.2 Grid mathematics

**SSX10-R04 — Implement an adaptive world grid.** The grid MUST be defined in scene coordinates, remain anchored while orbiting or panning, and use a 1–2–5 spacing family:

\[
\mathcal G = \{1,2,5\}\,10^k,\qquad k\in\mathbb Z.
\]

Given the local scene-units-per-logical-pixel estimate \(s\) at the reference plane and a profile spacing target \(p\), choose a member of \(\mathcal G\) near \(sp\) and apply bounded hysteresis during zoom. The initial target is 28 logical pixels, inherited as a useful CADrs starting point rather than a fixed aesthetic law. Major intervals, axes, and an optional unit cue distinguish scale. Grid spacing and labels refer to the declared scene unit; a decorative workspace unit must never be mislabeled millimeters.

Perspective requires evaluating projected spacing and derivatives rather than assuming one scale across the screen. Lines MUST antialias, fade when crowded or nearly edge-on, avoid shimmering through zoom, and respect actual scene depth. The grid does not write an opaque foreground plane over models. Its contrast, major/minor hierarchy, axis colors, and line widths derive from CDF semantic roles. Color must not be the only axis cue. A unit and origin inspector makes the reference recoverable without permanent clutter.

CADrs implements a shader grid with derivative-based line antialiasing, distance/grazing fades, and adaptive 1–2–5 steps. Its math is an implementation reference; its Bevy material is not a browser or GPUI component ready to mount unchanged. [S1–S3] Bevy also publishes a browser example pairing `InfiniteGridPlugin` with a real 3D camera, light, and objects. This is a concrete source reference for a Rust-backed grid scene, not evidence that the example has been integrated or tested in Theorem. [S12]

### 3.3 Coordinate contract

**SSX10-R05 — Name every coordinate space and unit.** The host MUST expose a versioned transform contract covering domain-local coordinates, scene coordinates, placement transforms, camera view, projection, logical viewport coordinates, and raster coordinates. A transform or bound without its space, unit, view identity, and freshness is invalid at an interoperation boundary.

For a domain point \(x\), the conceptual path is:

\[
x_{\mathrm{clip}} = K_v V_v P_i U_d x,
\qquad
x_{\mathrm{logical}} = B_v\,\operatorname{divide}_w(x_{\mathrm{clip}}).
\]

Here \(U_d\) converts the declared domain basis and units, \(P_i\) is the presentation instance's placement, \(V_v\) is the view camera, \(K_v\) is its projection, and \(B_v\) maps normalized coordinates into the logical viewport. Raster scaling is a separate host conversion. CSS pixels and native logical pixels must not be multiplied by device-pixel ratio twice. The backend adapter declares and normalizes its clip-depth range, Y direction, pixel origin, winding, alpha, and color-space conventions.

| Space | Required treatment |
| --- | --- |
| CAD or other domain coordinates | Preserve source units and precision; retain the original geometry owner |
| Scene coordinates | Declared basis and unit; finite transform values; explicit domain conversion |
| Graph/layout coordinates | Logical workspace units or an explicit plane; never infer CAD dimensions from layout pixels |
| Screen attachments | Logical viewport pixels with a view and presented-frame generation |
| GPU targets | Physical pixels, actual target dimensions, and format; account for independent adaptive raster scale |

Inverse projection is a ray, not a unique 3D point. Dragging requires a selected plane, surface, axis, or other explicit constraint. At large coordinates, a view may rebase its rendering origin while retaining exact canonical positions and a disclosed origin offset. A rebase may not move a saved anchor. Bounds and picking must be tested during resize, DPR changes, partial clipping, and dynamic resolution.

**SSX10-R06 — Separate camera, placement, display rotation, and domain edits.** The implementation MUST make these four operations distinguishable in interaction state, persistence, undo, and command receipts:

| Action | Changes | Does not implicitly change |
| --- | --- | --- |
| Orbit, pan, or zoom the view | A view camera | Geometry, computation, other users' cameras |
| Move or arrange an object on a canvas | Its placement in that composition | CAD dimensions, source coordinates, runtime identity |
| Turntable or inspect a presentation | A view/instance display orientation or animation | The authored CAD feature history |
| Transform the actual model | The domain owner's validated transform operation | Unrelated placements or execution policy |

There MUST be a discoverable navigation mapping for mouse, trackpad, keyboard, and supported touch input. The chosen mapping must coexist with text selection, graph connection, and domain manipulation; active navigation intent cannot be guessed solely from what happened to be under the pointer. Escape cancels a gesture, releases capture, and leaves an intelligible state. Continuous turntable motion is opt-in, stoppable, and suspended for reduced-motion preference or when it interferes with reading and manipulation. Navigation alone must not execute a graph.

## 4. Subjects, ports, and exact selection

**SSX10-R07 — Support frameless presentations.** A presentation MUST be able to render a mesh, image, text passage, plot, or other supported output directly on the surface without a mandatory enclosing rectangle. A card remains a legitimate optional composition when it serves the content. Selection outlines, labels, handles, and port affordances are host contributions that can be revealed progressively; removing a card must not remove naming, focus, operations, or accessibility.

Frameless does not mean invisible interaction. A selected CAD subject must expose a clear selected state, its semantic label, its usable ports, and its available operations. Hover can reveal additional controls, but keyboard and touch users require equivalent discovery. Labels and controls can stay screen-aligned while the subject rotates. If an object is offscreen or occluded, its selection and relevant connection must remain recoverable through an accessible list or an explicit reveal action.

**SSX10-R08 — Bind visible ports to real typed graph endpoints.** Input, Transformation, and Output remain the three user-facing graph roles. Each visible port MUST reference an actual owner endpoint with a type/schema, direction, cardinality, revision policy, and execution implications. A wire must correspond to a valid computational relationship, or be explicitly marked as a noncomputational relation. Rejected connections preserve the prior graph and explain the incompatible contract.

A CAD body's output port may be visually attached to the whole object's projected bounds without representing a particular face. A face-level operation requires a face-capable domain adapter. Ports maintain a usable logical-pixel hit target as the camera moves. World anchors and screen routing must update in the same presented generation, and routes should avoid shell controls and text. An optional geometry-facing attachment cannot cause a wire to disappear silently behind the object; occluded or offscreen endpoints require an understandable indicator or reveal path.

The computational graph remains causal. The reference slice is a CAD source bound to a transformation whose parameter actually changes a resulting object or measured output. Changing placement must not masquerade as a parameter change. Cycles, asynchronous outputs, feedback, and side effects follow existing graph rules. Spatial proximity is never an execution authorization.

**SSX10-R09 — Anchor meaning before geometry.** Durable anchors MUST identify the subject and the exact revision or explicit live-follow policy. Subanchors use owner-defined stable identities where available: settled text blocks and ranges, CAD persistent names, notebook cell/execution identities, artifact semantic entities, and diff hunk/base identities. A screen rectangle, DOM index, GPU picking index, triangle number, or array offset alone is not a durable anchor.

For CAD, rebuilds can change topology. The adapter must distinguish exact resolution, owner-supported remapping, ambiguous resolution, and lost references. A geometric nearest match cannot silently replace an exact face citation. CADrs's persistent naming work illustrates why operation history and aliases matter; it does not guarantee that every imported CAD format has stable subentity identity. [S4] Unsupported subentity anchoring must be reported honestly and fall back to the object/revision, with the user's context preserved.

**SSX10-R10 — Fence selection to the presented view.** A selection/pick result MUST carry owner and subject identity, applicable model revision, view and surface-instance identity, presented frame or generation, and optional semantic subentity. Projected bounds additionally carry the coordinate space and camera/viewport generation. A delayed pick from a previous view, disposed instance, model revision, or materially changed camera must be rejected or explicitly revalidated before mutation.

CPU ray picking, GPU ID buffers, and owner-provided semantic hit maps are permitted. The contract must not depend on one implementation. Pixel inspection and semantic inspection complement one another: semantic data establishes what a thing means, while a rendered capture and hit test establish what the person actually saw. When a third-party artifact supplies only pixels or coarse bounds, the capability record must not claim exact semantic selection.

**SSX10-R11 — Commit through existing commands.** Human gestures and agent operations MUST converge on the same validated owners, revision fences, authority checks, and result receipts. Local drag previews can update at frame rate; durable commits occur at supported gesture boundaries. Retry/idempotency rules come from the owner. A composition update spanning multiple owners must use an existing transaction mechanism or an explicit staged protocol with partial-failure recovery; it must not claim atomicity without support.

The CRDT layer can converge replicated edits, but it does not establish compatible port types, valid CAD topology, acyclic computation, or authority. Those invariants require owner validation. Placement changes, camera changes, annotation edits, and graph execution remain separately observable command categories.

## 5. Many views of the same work

**SSX10-R12 — Preserve multiple canvases and placements.** A subject MUST be placeable in multiple canvases, a conversation, and appropriate page compositions without duplicating its source or unintentionally starting another runtime. Canvases have stable identities and independent arrangements. A deliberate duplicate/fork of content must be distinguishable from an additional placement. Removing a canvas view must not end a terminal, simulation, or agent run still retained by its runtime owner or another placement.

**SSX10-R13 — Scope view state explicitly.** Camera, projection, local selection, hover, hidden relation layers, and transient interaction state MUST be scoped to a view and participant. Shared composition arrangement, optional shared presentation settings, and persisted camera bookmarks must be separately named. A second canvas must not inherit the first canvas's camera accidentally. Remote edits or live observations must not refit the human's camera automatically. “Follow presenter” is an explicit, escapable mode.

An Agents or Harnesses page may use these same placement and inspection capabilities while presenting a readable list, form, or board. Basic configuration must remain usable without first learning a node graph. The underlying resource identity and command policy are shared; the composition is chosen for the task.

### 5.1 Chat is another projection

**SSX10-R14 — Keep one material identity across flow and space.** Conversation flow, margin discussion, and spatial continuation MUST reference the same settled contributions, artifacts, documents, live runtime sessions, and applicable drafts. Opening or relocating a live terminal must preserve its actual session, scrollback/selection where supported, and input routing; a screenshot or a newly launched process is not equivalent. An existing artifact must retain its runtime identity or perform an explicit qualified state-transfer protocol when a host replacement is unavoidable.

The flow view remains orderly and readable. It may use the same material/background vocabulary with reduced grid contrast or no visible grid, no forced perspective, and content-appropriate reading width. Sharing the surface model means shared addressability and operations, not rendering ordinary chat into a GPU texture. A paragraph does not need a card, a port, or a separate object record merely to be selectable and cited.

**SSX10-R15 — Continue from exact settled seeds.** A spatial discussion MUST be able to begin from one or more pinned, settled contributions or exact revisions. Its seed record preserves origin, revision, optional range/subanchor, and the relation to the continuation. Choosing “follow current” is explicit and distinguishable from pinning. Moving the placement between flow, margin, and a workspace must not rewrite the source contribution or erase where the discussion began.

Relocation MUST preserve composer draft, attachments, pending submissions, active document binding, and supported undo history. An active IME composition or unresolved gesture must complete, transfer safely through an existing contract, or delay the switch with a recoverable state. A duplicate presentation can coexist with the original; the user must be able to tell whether they moved a view, opened another view, or intentionally forked content. The existing composer/send implementation remains the owner.

### 5.2 Relationship and attention behavior

**SSX10-R16 — Make discourse and provenance navigable.** Computational, discourse, citation, derivation, and placement relationships MUST have distinct semantics and inspectable origins. Their visual treatment must distinguish them without depending on color alone. They may be shown as separate relation layers or on focus to avoid a permanent web of lines. Both forward navigation and return to the exact source context must work, including multiple parents. A visual move must not alter the intellectual relationship.

**SSX10-R17 — Support independently progressing participants.** A discussion MUST support independently running human/agent participant lanes and their actual run states. Observation after a tool batch is a typed observation or event attached to the appropriate run/context; it must not be inserted as a fabricated user message. Tool output, a proposed change, accepted content, and an executed result remain distinguishable. A conversation's linear reading order is a projection, not a requirement that only one participant can progress.

**SSX10-R18 — Respect attention and interaction ownership.** Agents MAY place results and propose arrangements within their granted scope, but MUST NOT steal the human's camera, active selection, typing focus, pointer capture, or active draft. A result can appear in an activity area or with a restrained location indicator. Reveal, inspect, follow, and apply are explicit actions. Local human manipulation has priority over passive remote updates; conflicts must use the existing owner's supported resolution and preserve enough context to recover.

A spatial context can therefore hold a paragraph, a pinned CAD face, a live plot, and several participant lanes around one question. Their commonality is an addressable subject and provenance. Spatial adjacency provides working context; it does not assert that all of them share a computational type or that an agent may read every nearby resource.

## 6. Shell, composer, and accessibility

**SSX10-R19 — Protect the bottom composer and shell controls.** The established bottom composer MUST remain a usable, stable overlay. The surface host publishes occlusion and interaction-exclusion regions for the composer, sidebar, menus, inspectors, and other shell controls. Scene gestures and wire hit tests must not capture input intended for those regions. Fit/reveal operations must account for the visible work area, not center a selected object behind the composer. Resize and expanded composer states must update those regions coherently.

The grid may visually continue beneath translucent shell material if the CDF contrast and material rules allow it. That continuity grants no hit-testing permission beneath the shell. An object partially obscured by the composer must remain selectable/revealable through a safe route. Avoid adding permanent navigation furniture that competes with the composer; provide compact contextual navigation controls and keyboard equivalents.

**SSX10-R20 — Preserve real text and semantic alternatives.** Chat, labels requiring selection, editable documents, and native controls MUST retain accessible DOM/GPUI semantics appropriate to the host. Canvas subjects need a coordinated semantic representation with names, roles, state, supported actions, and discoverable graph endpoints. Keyboard users must be able to select a subject, inspect it, navigate relevant relationships, connect compatible ports through an equivalent command, and return to the composer.

Visual transform and accessible reading order are related deliberately, not through arbitrary GPU draw order. The surface must preserve focus through renderer remount, spatial/flow switches, and fallback. Reduced motion, text scaling, high contrast where supported, touch targets, and assistive technology must be tested in the actual host. A screenshot comparison cannot prove these behaviors.

## 7. Rendering architecture and optional Rust reuse

### 7.1 Host and provider boundary

**SSX10-R21 — Use the existing surface lifecycle.** Each renderer adapter MUST satisfy the existing CDF surface contract and declare the subject representations, selection fidelity, projection modes, host versions, and fallback that it supports. Mount, update, resize, DPR changes, visibility, suspend/resume, capture, failure, and disposal must be explicit and idempotent. Disposal invalidates its instance and pick generations; a new mount receives a new instance identity.

The surface coordinator owns view composition and interaction routing. A provider owns its rendering implementation and GPU resources within the declared boundary. Existing PlayCanvas procedural/artifact contracts retain their source and clock owners, readiness gates, cancellation, control operations, and frame state-transfer semantics. A third-party artifact that cannot join the shared scene may remain a composited view with a declared limitation. A texture or iframe portal alone must not be advertised as geometrically integrated with the shared scene.

No requirement implies one renderer for every output. Rich text, CAD geometry, retained 3D scenes, plots, media, and a sandboxed application can have different providers. The common contract is identity, coordinates where applicable, lifecycle, selection, theme inputs, command routing, and evidence. Sharing a GPU device or context is an optimization requiring qualification, not the definition of universality.

### 7.2 Recommended implementation decision

**SSX10-R22 — Make reuse separable from delivery.** The implementation SHOULD isolate camera mathematics, coordinate conversion, adaptive grid selection, input-intent state, picking records, and semantic identity mapping into a small deterministic core. A shared Rust implementation compiled to WebAssembly for the browser and to native code for Platinum is a preferred candidate when the bounded spike demonstrates a net benefit. The browser release MUST remain deliverable through an existing qualified provider using the same contract if that reuse is not ready.

“Rust/Wasm reuse” means reuse of source and contracts across target-specific builds. It does not mean running the browser Wasm binary as the native desktop renderer. Wasm executes application logic; drawing still reaches the browser's GPU API and shaders. Native builds likewise use an actual graphics backend. A versioned transport boundary must carry serializable semantic data, not language pointers, GPU handles, or application internals.

| Candidate | What evidence supports | Recommended role and limit |
| --- | --- | --- |
| Existing browser provider, including qualified PlayCanvas integration | The existing artifact specification already defines scene/control/lifecycle seams | First browser route if it can satisfy the real shared-scene requirements; do not silently replace procedural owners |
| Shared Rust math/state core | Pure coordinate, camera, grid-level, and identity functions can be host-independent | Small optional reuse target with cross-target fixtures; avoid transferring high-frequency bulk geometry through JSON |
| `wgpu` | Rust native graphics APIs and browser WebGPU/WebGL2 targets are documented; reviewed docs version is 31.0.1 | Candidate shared rendering implementation after capability and host-embedding tests; no forced dependency bump or parity claim |
| CADrs/Bevy components | CADrs provides real camera/grid/naming behavior, at its pinned Bevy 0.20.0-dev and wgpu 30 family | Borrow algorithms or narrow modules under compatible licenses; do not import a whole Bevy application into GPUI by assumption |
| `three-d` | Its primary README describes native OpenGL and browser WebGL2 rendering | A possible bounded compatibility spike; not selected merely because it compiles on two targets |
| `iletki` 0.1.1 | Its published API separates camera/input/math, `OrbitRig`, `InfiniteGrid3DLayer`, and per-view state under a host-supplied wgpu device | A narrow viewport candidate to inspect before building equivalent infrastructure; Wasm support, GPUI embedding, dependency compatibility, and license suitability remain unverified here |

The research version of a dependency is not an adoption pin. The implementation records exact selected versions, feature flags, shader targets, binary/build identities, and licenses after qualification. CADrs is dual MIT/Apache-2.0 at the inspected pin; copied material requires its applicable attribution and license treatment. [S1, S5–S8, S13]

**SSX10-R23 — Qualify native GPU interoperation separately.** A shared native renderer or GPUI surface integration MUST pass a bounded host spike before being adopted as an implementation dependency. The spike uses the active `apps/platinum-desktop` GPUI Kit family, not an older root workspace. It must establish actual image presentation, clipping/rounding, alpha and color correctness, pixel orientation, resize/DPR, input mapping, render scheduling, synchronization, resource ownership, disposal, and device-loss behavior.

The inspected Platinum workbench pins GPUI Kit 0.12.0 and implements its topology view using native GPUI `canvas` and `PathBuilder`. That is useful evidence for a native view/interaction seam, but does not prove an embedded external 3D renderer. An older root-tree compositor demonstrates that platform-surface interoperation has been attempted in the project; it is not a qualified bridge for the active workbench. No zero-copy path, shared texture handle, or cross-platform synchronization strategy is assumed. [S9–S11]

Time-box the spike to one implementation iteration with written success/failure criteria and a named owner. If it fails, record why, keep the browser path, and preserve the host contract for later work. Native reuse may remain blocked without representing browser failure. A native 3D release, when claimed, must independently pass the applicable acceptance cases.

## 8. Performance, failure, and recovery

**SSX10-R24 — Provide honest capability and fallback states.** The host MUST distinguish a qualified 3D backend, a qualified lower-feature backend, temporary renderer failure, and no usable 3D rendering. Unsupported WebGPU may select a qualified WebGL path; that fallback must advertise real limits. Without a qualified GPU path, retain accessible subjects, text, graph structure, saved placements, and owner operations that remain valid. A static thumbnail can aid recovery but must not be reported as a working orbitable scene.

Fallback must not discard a draft, rebuild canonical CAD from a lossy mesh, or restart execution merely because presentation failed. Returning to a renderer restores semantic state and allocates fresh GPU resources. Recovered pixels are insufficient if identity, selection, or controls are wrong.

**SSX10-R25 — Measure bounded workloads.** The release MUST publish actual workload, device, OS, browser/host, GPU/driver, target dimensions, DPR/raster scale, dependency pins, and frame/input timings. The minimum browser qualification fixture contains 100 placed subjects, 150 visible computational or discourse relations, two CAD models totaling at least 250,000 rendered triangles, ten readable text subjects, one active procedural result, and the live bottom composer. At least two additional canvases retain placements of some of those subjects, with one visible at a time and shared execution identity.

On the declared reference desktop at a 1440×900 logical viewport, test DPR 1 and 2 for 60 seconds of scripted orbit, pan, zoom, selection, and typing after warm-up. The initial browser qualification thresholds are p95 frame interval ≤33.4 ms during continuous interaction, p95 pointer-to-visible-response ≤100 ms, and no unexpected single interaction stall over 250 ms attributable to the surface. These are authored product contracts for the declared fixture/device, frozen before evaluation; they are not universal standards. A separately recorded 60 Hz/16.7 ms target is desirable and does not replace the qualification thresholds. Device class and thermal/power state must be recorded; results do not generalize to all devices.

Report geometry preparation and cold-start times separately from steady-state rendering. Keep text input responsive during slow preparation. Use visibility, culling, dirty updates, bounded queues, and level-of-detail where appropriate. Hidden placements must not create duplicate evaluation or simulation clocks. Suspended views stop unnecessary continuous rendering. The implementation must declare memory/resource budgets for its qualified backend before evaluation rather than selecting them after observing the result.

**SSX10-R26 — Recover from cancellation and GPU loss.** Preparation, mesh updates, captures, and asynchronous picks MUST be cancellable or safely discard stale completion. Device/context loss, renderer crash, suspend/resume, visibility changes, and rapid mount/unmount must preserve owners and prevent use-after-dispose behavior. A stale completion may not attach resources or selection to a replacement instance. Recovery must not replay a side-effecting graph operation automatically.

Evaluate 20 mount/dispose cycles and repeated switching between canvases. Record live surface instances, callbacks, event subscriptions, render loops, GPU allocations where instrumentable, and process memory trend after cleanup/settling. Require zero live instance-owned resources according to the adapter's tracked registry after disposal, no extra execution clocks, and no monotonically growing retained-resource count. Process/GPU allocator caching is reported separately; an unexplained trend cannot be dismissed by a self-reported “disposed” Boolean.

## 9. Migration and agent-facing seams

**SSX10-R27 — Migrate by projecting existing work.** Adoption MUST begin by inventorying the actual current canvas, graph, CAD adapter, conversation/Xanadu, composition, artifact, and desktop owners. Preserve existing node IDs, graph endpoints, source references, drafts, running sessions, and user placements. Convert the current flat camera into an explicit orthographic view; give existing 2D placements a declared plane without inventing CAD units. New spatial settings must be versioned and have a reversible migration or a retained pre-migration snapshot.

Unknown optional extension data must round-trip; unsupported required schemas must fail visibly without destructive rewriting. Users can return to a calm flow or flat graph view. Removing old rendering paths is a later step, after actual parity evidence, not a prerequisite for the first spatial slice. Concurrent sidebar and composer work must not be overwritten by this adoption.

**SSX10-R28 — Expose a semantic observation and command seam.** The surface MUST provide internal discovery of view identity, visible subjects, selected exact anchors, supported operations, actual capabilities, current interaction mode, occlusion regions, and bounded activity changes. Mutations route through R11. This seam must be usable by the current workbench/app-control/perception architecture and a later MCP adapter without building a second UI authority.

An observation names its subject/view/revision/frame freshness and distinguishes semantic state from visual evidence. A bounded observation after a gesture or tool batch is preferable to flooding agents with every pointer move. Captures can show what a person saw; semantic deltas can describe what changed. Neither confers permission to read other canvases or execute nearby nodes. Sensitive content and actor scope follow existing access controls.

Batch operations may prepare a coherent graph or arrangement and commit through supported owner mechanisms. They must report actual per-operation receipts and partial failures. The application does not need to call itself through MCP to use this seam internally. Broad MCP tool catalog design, remote exposure, external client authorization, and replacement of the full app-check workflow remain explicit subsequent work.

## 10. Acceptance and evidence

Acceptance requires both observed product behavior and independent assessment. The companion acceptance package supplies executable future-adapter checks for A01–A06; these do not implement the product. Each executable probe covers only its documented subset of the broader acceptance case. Passing it cannot close residual procedural, integration, platform, or human subgates; those still require the evidence listed below. The remaining cases below are mandatory authored procedures with evidence requirements. A missing live adapter or a backend needed for the claimed milestone is **blocked**, not passed. A checker self-test establishes checker behavior only.

Evidence must bind the exact specification bytes, product commit/build, suite and adapter closure, provider and shader versions, environment, fixture seed, raw command receipts, captures, and measured traces. The evaluator must control the actual candidate and evidence collection; hashing an application-provided success report is not independent verification. Outcomes distinguish authored/not-run, blocked, failed, passed, stale, and human-not-assessed. No aggregate pass may hide an unrun requirement or native/browser limitation.

| Acceptance ID | Requirements | Procedure and independent oracle | Required evidence and fault control |
| --- | --- | --- | --- |
| **SSX10-A01** | R05, R10 | Exercise orthographic and perspective coordinate fixtures across viewport offsets, two DPRs, resize, and a changed raster scale. Compare independently calculated landmark projections and analytic ray/plane intersections with observed hit results. Logical projection roundtrip error ≤0.25 px on bounded visible fixtures; world intersection tolerance is max(10⁻⁸ scene units, 10⁻⁶ × fixture distance). | Actual bounds, matrices/conventions, captured landmarks, pointer results, presented generations. Reject a DPR-doubled adapter, incorrect Y/depth convention, and a stale frame. Do not use the production helper as its own oracle. |
| **SSX10-A02** | R03, R06 | Orbit the shared scene, switch projection, rotate one presentation, move one placement, then execute a domain transform. Compare owner revisions, placements, camera records, and multiple visible landmark changes. | Capture sequence proves grid/object parallax and changing occlusion; owner receipts prove only intended state changed. Reject object-only spinning over a static grid, camera changes that mutate geometry, and navigation-triggered execution. |
| **SSX10-A03** | R12, R13 | Open the same live subject in two canvases and flow; change one camera and one placement; close/reopen views and reconnect. Independently inspect owner identity and execution count. | View-state records, runtime/session identities, receipts and captures. Reject shared-camera leakage, duplicate execution, reset-on-observation, and deletion caused by removing one placement. |
| **SSX10-A04** | R14, R15, R20 | Pin settled text and artifact revisions, begin a multi-parent continuation, type a draft with attachments, relocate flow→space→flow, and move a live terminal view. Check exact source anchors, draft content/history, session identity, and real keyboard text behavior. | Original and final owner records, input/output continuity, draft/attachment receipts, accessibility observations and captures. Reject cloned terminal sessions, seed retargeting, rewritten source, or lost draft/IME content. |
| **SSX10-A05** | R09, R10, R11 | Pick a CAD subentity, alter model revision and camera before a delayed command, and retry. Move a placement without authorizing execution. Resolve an intentionally lost/ambiguous anchor. | Independent owner log and before/after graph counts. Stale or ambiguous commands are rejected/revalidated explicitly; no placement-triggered execution. Reject nearest-face substitution, array-index identity, replayed side effects, and a false transaction claim. |
| **SSX10-A06** | R21, R24, R26 | Disable the preferred backend, exercise qualified fallback, induce actual device/context loss using the host's supported test mechanism, restore, then complete a stale asynchronous operation after disposal. | Real backend/capability records, loss/recovery traces, resource registry and recovered-owner checks. Unsupported injection is blocked with reason, not simulated success. Reject thumbnail-as-3D, lost drafts, and stale writes into a new surface. |
| **SSX10-A07** | R04 | Sweep zoom continuously through multiple decades and orbit from overhead to grazing angles in both themes. Compare reported grid steps to independently enumerated 1–2–5 values and check fixed world landmarks. | Video or timed frames, scale/step data, human assessment for shimmer, density, contrast, depth and axis readability. Reject screen-fixed grid, invalid spacing, wrong units, and grid drawn over opaque geometry. |
| **SSX10-A08** | R07, R08 | Connect a frameless CAD subject to a real transformation/output. Change a domain parameter and verify the output independently. Attempt an incompatible port and select by keyboard/touch equivalent. | Owner graph, computed result, port mapping, wire/selection captures; domain oracle such as known dimension or volume. Reject decorative wires, hardcoded output, hover-only ports, and lost ports during orbit. |
| **SSX10-A09** | R19, R20 | Expand the bottom composer, select/type/IME-edit text, scroll a sidebar, open a menu, and attempt canvas gestures over each occlusion region at multiple window sizes. Fit an object initially hidden behind the composer. | Native/browser input trace, accessible focus/actions and capture of final reveal. Reject click-through, scroll hijacking, overlay-hidden fit, and focus loss. Include real assistive technology and reduced-motion review. |
| **SSX10-A10** | R16, R17, R18 | Run two participant lanes from multi-parent pinned seeds while the human edits and orbits. Navigate provenance back to exact origins. Reveal a proposed result explicitly. | Run/events and origin records plus focus/camera timeline. Reject fabricated user messages, unexplained source retargeting, attention theft, and computational/discourse link conflation. |
| **SSX10-A11** | R22, R23 | Conditional subgate **core**: for a shared Rust-core claim, execute the same independently authored math fixtures against browser-Wasm and native builds. Conditional subgate **native-renderer**: only for a native/shared-renderer claim, qualify actual GPUI presentation separately on each claimed OS/backend. | Core evidence: build pins and independent fixture outputs. Native-renderer evidence: actual native captures/traces for alpha, orientation, clipping, resize, input, loss and disposal. Report subgates separately. A successful core-reuse proof does not depend on GPUI GPU embedding and does not establish it. Either optional subgate may remain blocked while browser acceptance proceeds. |
| **SSX10-A12** | R25, R26 | Run the declared workload and lifecycle sequence on the recorded device matrix. Independently capture frame/input timings, runtime ticks and resource counters, including hidden and suspended views. | Raw 60-second traces, percentile calculation, cold/steady timings, allocation trend, 20-cycle cleanup report. Reject extra clocks, unbounded queues, render loops after disposal, and post-hoc budgets. |
| **SSX10-A13** | R01, R02, R21, R27, R28 | Migrate a saved current canvas with existing IDs, live artifact, unknown optional metadata and a recoverable snapshot. Inspect owners, command receipts, capabilities and observation scope. Attempt unsupported required data. | Pre/post records and reverse migration/recovery, actual provider lifecycle/control evidence, schema/capability inspection. Reject a second authoritative store, flattened source, silent metadata loss, and overbroad observation access. |
| **SSX10-A14** | R01–R28, as applicable | A person completes the core CAD→transform→output task, revisits it from chat, continues from exact material with an agent, and recovers a lost view. Assess the intended experience in dark/light themes and calm/spatial modes. | Recorded task, explicit assessor notes and unresolved findings. Judge depth, readability, relationship clarity, navigation confidence, composer stability and whether the work feels continuous. Automated checks cannot mark this human gate passed. |

### 10.1 Qualification boundaries

The browser milestone requires A01–A10, A12–A14 for the delivered browser/provider set. A11's core subgate applies to a shared Rust-core claim; its native-renderer subgate applies only to a native/shared-renderer claim. Neither gates the browser milestone. Every relevant existing CDF and PlayCanvas obligation remains applicable; these new IDs do not replace their acceptance inventories. A provider claiming fewer capabilities must expose the limit and be evaluated for the behavior it actually supplies.

The first reference run must include one current Chromium-class browser with a qualified GPU path and a second independent browser/graphics path. Record exact versions. Safari/WebKit, touch, and native OS behavior cannot inherit a Chromium pass. If the second path lacks a working full renderer, demonstrate the honest fallback and retain that platform's full-3D status as blocked. The release description must state the qualified support boundary precisely.

## 11. Milestones and adoption order

| Milestone | Deliverable | Exit condition |
| --- | --- | --- |
| **S0 — Owner and adapter inventory** | Confirm current canvas/Xanadu implementation, screenshot branch, domain references, procedural providers, composer ownership, and native host versions; map this specification to existing contracts | Named owners and migration plan; no replacement store or inferred deployment |
| **S1 — Shared spatial browser slice** | One real orbitable scene, adaptive world grid, frameless CAD, real port/transform/output, projection switch and exact picking | A01, A02, A05, A07, A08 with genuine product evidence; CDF visual review |
| **S2 — Continuous work across views** | Many canvases, shared runtime placement, calm flow, exact seeds, spatial discussion, participant lanes, safe composer | A03, A04, A09, A10 and focused A14; drafts/sessions preserved |
| **S3 — Resilience and migration** | Capability fallback, loss recovery, cancellation, bounded resources, current-canvas migration and internal observation seam | A06, A12, A13 and complete browser A14; all applicable existing gates retained |
| **S4 — Optional reuse qualification** | Shared Rust/Wasm core and, if justified, shared renderer plus native GPUI host adapter | A11-core for shared math/state; A11-native-renderer and applicable native interaction/lifecycle cases only for a rendering claim; separately published scope/platform status |
| **S5 — Subsequent extensions** | Broader MCP/tool exposure, more domain adapters, richer agent/harness compositions, additional output types | New scoped work with real capability and acceptance records; no implied completion from S1–S4 |

S4 can proceed alongside the browser work and can stop without blocking S1–S3. The first implementation should prove continuity with one complete working path. Expanding provider count is useful after identity, selection, provenance, and lifecycle are sound.

## 12. Sources and adoption limits

Source inspection date is December 10, 2026. Pinned source links establish what was read; they do not certify compatibility or successful execution. Local baseline references above are included with the delivery so their existing requirement IDs remain available.

| Ref | Primary source | Established fact and limit |
| --- | --- | --- |
| **S1** | CADrs [`ground_grid.rs`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/crates/cadrs_app/src/ground_grid.rs) and [`ground_grid.wesl`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/crates/cadrs_app/src/ground_grid.wesl) at `ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec` | Shader-based world grid, antialiasing/fades and material behavior; narrow algorithm reference, not a GPUI component |
| **S2** | CADrs [`camera.rs`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/crates/cadrs_app/src/camera.rs) and [`viewport.rs`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/crates/cadrs_app/src/viewport.rs) | Z-up camera, projection/ray operations and adaptive grid fitting; source evidence only |
| **S3** | CADrs [`node_graph.rs`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/crates/cadrs_ui/src/node_graph.rs) and [`studio_nodes.rs`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/crates/cadrs_app/src/node_view/studio_nodes.rs) | Generic node presentation and a domain-specific Part Studio projection support separating graph UI from canonical commands |
| **S4** | CADrs [`naming.rs`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/crates/cadrs_kernel/src/naming.rs) | Persistent naming and rebuild resolution illustrate the need for exact/ambiguous/lost reference states |
| **S5** | CADrs [`Cargo.toml`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/Cargo.toml), [`LICENSE-MIT`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/LICENSE-MIT), [`LICENSE-APACHE`](https://github.com/netrondev/cadrs/blob/ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec/LICENSE-APACHE) | Inspected Bevy 0.20.0-dev/wgpu 30 dependency family and dual licensing; adoption requires a deliberate compatible pin |
| **S6** | wgpu [`README`](https://github.com/gfx-rs/wgpu/blob/866211c609bb0c2021de2e0d6cbe76889eded92f/README.md) at `866211c609bb0c2021de2e0d6cbe76889eded92f`; [`wgpu` 31.0.1 docs](https://docs.rs/wgpu/31.0.1/wgpu/) | Rust native backends and browser WebGPU/WebGL2 are documented; backend support does not prove GPUI embedding or equal feature/performance support |
| **S7** | [wgpu project site](https://wgpu.rs/) | Primary architectural overview; not a Theorem integration or native texture-sharing guarantee |
| **S8** | [`three-d` primary README](https://github.com/asny/three-d/blob/0e5ece5fe124fa21b92fd96fe3e4bbb4357dbf03/README.md) at `0e5ece5fe124fa21b92fd96fe3e4bbb4357dbf03` | Native OpenGL/browser WebGL2 alternative; exploratory candidate, no adoption decision or GPUI qualification |
| **S9** | Platinum [`apps/platinum-desktop/Cargo.toml`](https://github.com/Theoremrs/Platinum/blob/1c488f5c8de5a53a76ff4e09b5d67fcf4993be94/apps/platinum-desktop/Cargo.toml) and [`platinum-desktop/Cargo.toml`](https://github.com/Theoremrs/Platinum/blob/1c488f5c8de5a53a76ff4e09b5d67fcf4993be94/apps/platinum-desktop/crates/platinum-desktop/Cargo.toml) at `1c488f5c8de5a53a76ff4e09b5d67fcf4993be94` | Active inspected native workspace pins GPUI Kit 0.12.0; an implementation must recheck its actual target branch |
| **S10** | Platinum [`topology_canvas.rs`](https://github.com/Theoremrs/Platinum/blob/1c488f5c8de5a53a76ff4e09b5d67fcf4993be94/apps/platinum-desktop/crates/platinum-desktop/src/topology_canvas.rs) | Actual GPUI 2D canvas/PathBuilder interaction, per-view layout/camera persistence; does not establish external 3D surface interop |
| **S11** | Platinum older root [`src/scene.rs`](https://github.com/Theoremrs/Platinum/blob/1c488f5c8de5a53a76ff4e09b5d67fcf4993be94/src/scene.rs) and [`THEOREM-PATCH.md`](https://github.com/Theoremrs/Platinum/blob/1c488f5c8de5a53a76ff4e09b5d67fcf4993be94/vendor/gpui-pre-apple/THEOREM-PATCH.md) | Older platform-surface compositor precedent, including orientation/format handling; explicitly not a qualified bridge for the active GPUI family |
| **S12** | Bevy [Infinite grid browser example](https://bevy.org/examples-webgpu/dev-tools/infinite-grid/) and its [`infinite_grid.rs`](https://github.com/bevyengine/bevy/blob/b3bdd75becaffe9a16677cf5bae5bd6d198f052b/examples/dev_tools/infinite_grid.rs) source at `b3bdd75becaffe9a16677cf5bae5bd6d198f052b` | Official example of a 3D camera, ground grid and scene objects; inspected source pin, not a qualified Theorem integration dependency |
| **S13** | [`iletki` API documentation](https://docs.rs/iletki/latest/iletki/), resolved to version 0.1.1 when inspected | Published viewport-layer and host-device API makes it a focused research candidate; no Wasm/native-host qualification or Theorem zero-copy route is established |

The implementation decision should be revisited when the bounded spike supplies actual evidence. The durable design is the common material, coordinate, selection, lifecycle, and discourse contract. A renderer is one replaceable participant in that design.
