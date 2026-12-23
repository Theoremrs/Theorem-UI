# Implementation handoff: design mathematics and spatial Xanadu

**Date:** December 10, 2026 (America/Detroit)  
**Main contracts:** CDF 1.2 and Spatial Surface and Xanadu 1.0 in this folder.  
**Status:** authored handoff. No application changes or product acceptance execution are represented by this file.

## Intended result

Theorem should feel like one deliberately composed product across its built-in interface and reusable components. The spatial workspace should provide the depth, stable grid, lighting, and real orbiting camera that make the supplied CADrs reference compelling. A CAD object can be the visible body of a node, and an exact paragraph, geometry selection, or live result can become the subject of a Xanadu discussion without losing its origin.

The ordinary conversation remains readable and familiar. A person can carry subjects into spatial work and return to the conversation with their draft, source references, selection context, and live activity intact.

## Reconcile before editing

Pin the actual candidate heads and inspect the user’s current working branches. The screenshot-producing canvas changes may be ahead of the published default branch. Preserve them and other active work. The supplied source revisions are research baselines, not instructions to reset a checkout.

Inspect and reuse existing owners for:

- Design profiles, theme tokens, modules/pages, and saved compositions.
- Object identity, revision, references, selectors, and owner-mediated mutation.
- Document blocks and the currently authoritative editor/CRDT integration.
- Canvas placements and independent mounted view state.
- Xanadu annotations, pinned seeds, discussion activities, participants, observation delivery, and execution lanes.
- Live Apps, procedural-world operations, output views, and native terminal sessions.
- Specification/plan/evidence/assessment records where the implementation workflow uses those services.

The attached older Editor.js/Loro and T3 obligations must be reconciled with subsequently authorized document/nteract migrations. Do not reverse an owner-approved migration merely because an older baseline names its predecessor. Preserve data fidelity and explicitly record the applicable owner and test mappings.

## Shared boundary between the two specifications

CDF 1.2 owns the visual relationship language and its lowering: geometry, layout, proportions, type recipes, color roles, materials, density, focus, and measurement. Spatial Surface and Xanadu owns the camera and coordinate model, view projections, spatial interaction, and transitions between flow and spatial presentations.

Both consume the same existing object/reference owners. Neither introduces a second document database, a replacement conversation runtime, or an independent graph of canonical resources.

An implementation must distinguish:

| State | Owner and consequence |
| --- | --- |
| Canonical resource | Domain/document owner; changes follow that owner’s revision and history rules. |
| Computation | Existing operation/execution owner; placing or viewing an object does not start it. |
| Placement | Saved canvas/page/layout occurrence; moving it does not edit the resource. |
| View | Particular camera, selection, scroll, and presentation state; two views of one object stay distinct. |
| Observation | What a named view actually displayed at a known revision/time; a newer surrounding binding does not rewrite old pixels. |

Names in these documents describe responsibilities. Extend actual contracts instead of creating parallel records merely to match a proposed type name.

## First useful delivery slices

### Slice A — coherent design relationships on real product surfaces

Introduce or extend the bounded design profile/relationship mechanism, and prove it on the existing composer/chat shell, canvas controls, and one dense settings or review surface. Keep semantic content and operation owners unchanged. Exercise width, density, text scale, real font resolution, theme, and focus. Produce actual dark/light and narrow/wide renders.

This is a migration slice, not permission to mark the entire interface refactored. The CDF inventory must retain surfaces that have not migrated.

### Slice B — the scene the user asked for

Use the current canvas and objects to prove a ground grid that belongs to a real scene, with orbit/pan/dolly, orthographic/perspective behavior, readable screen-space labels, and correct picking. Keep the fixed composer and shell controls outside the scene camera. Show camera movement in a recording, not only a final still.

Treat camera orbit, presentation-only object rotation, placement, and actual domain transforms as different actions. Read the authoritative object state before/after view-only changes. Do not satisfy the scene requirement by independently spinning images over a flat background.

### Slice C — an ordinary conversation becomes spatial work

Start from real settled response blocks and an existing artifact. Place references into the workspace, form a discussion from more than one subject, and continue the main thread. Show exact source revision/selection, readable origin trace, draft and scroll continuity, and the same live session after relocation. Return to flow view and reload.

Use the current Xanadu runtime and owner contracts. A parallel fake chat UI, copied strings without source identity, or screenshot-only graph is insufficient.

### Slice D — complete the migration and lifecycle proof

Migrate the remaining first-party surfaces in the CDF inventory. Exercise multiple saved canvases and two simultaneous views of one object, reconnect, stale selections, device loss, render suspension, and undo/history. Confirm the agent action and observation boundary addresses the intended view, rather than the newest mount of a document.

### Optional parallel slice — portable Rust rendering

First qualify any shared Rust math/state core with the same independent fixtures against browser-Wasm and native builds. That proof can stand on its own. If a shared renderer is also pursued, evaluate a bounded `wgpu` rendering prototype on the actual browser and active GPUI Kit workspace. A separate native `winit` window does not prove GPUI embedding. Record resize/DPR, input, clipping, composition order, color/alpha, synchronization, device loss, and resource release.

Prefer common source compiled separately to browser Wasm and native code. Do not promise one binary, one GPU device, universal zero-copy import, or automatic parity from successful Rust compilation. If host integration is unsuitable, retain the same coordinate/selection contract with a supported browser renderer and explicit native follow-up. The mandatory web result stays deliverable.

## Acceptance execution

Read [acceptance support](acceptance/README.md) before running it. Connect the adapter to the actual application and existing browser/native runners. The portable adapter protocol is a testing boundary; it is not a claim that a production API with those names already exists.

The twelve executable probes cover bounded subsets of CDF12-A01–A06 and SSX10-A01–A06. A passing probe does not close its complete acceptance criterion. Follow the recorded residual subgates and the specifications' integration, platform, procedural, and human evidence requirements before claiming criterion completion.

Record the exact spec files, criteria/adapter versions, candidate commit set, runtime build, browser/native host, viewport/DPR, font resolution, GPU/backend, fixtures/seeds, and raw evidence. Derive expected values from the authored criteria and independent calculations rather than the implementation’s own layout solver or serializer.

Run positive controls as well as refusal/invariance cases. A no-op implementation must fail permitted editing scenarios. A compiler success cannot replace a rendered capture. A dispatched action cannot replace completed-effect and visible-revision evidence. Missing adapters and missing graphics devices remain blocked, not passed.

Keep human judgments for visual richness, readable density, compositional coherence, and conversational continuity. Actual protected evaluator credentials and custody are needed before claiming independently governed official results. A locally generated JSON report supplies diagnostic evidence only.

## Remaining work after these two specifications

| Follow-on | What these specs preserve now | Work intentionally left separate |
| --- | --- | --- |
| Application-wide agent/MCP interface | Exact subjects, view addressing, observation and typed-action seams; existing owners and `app.check` validation | Full external MCP service, global discovery/authorization/session support, and every-surface instrumentation rollout. |
| Reusable shell contributions | Design/profile contracts, module/placement/lifecycle discipline | Full CodexHost/Herdr/Hermes extension absorption and user-facing extension management. |
| IDE and changeset components | Stable view/selection and design roles; current review behavior retained | VSRustium diff extraction, generalized multi-domain changeset review, and a detached IDE workspace. |
| Agents and Harnesses pages | Ability to compose consistent views and use the shared surface | Complete page-specific product workflows and configuration capabilities. |
| External Xanadu research | Portable source/selector/lineage contract | Web-wide reverse idea exploration and external corpus ingestion. |

These are separate implementation decisions, not deletions of existing approved work. Dependencies needed for either specified user path remain in scope even when the broader product rollout appears above.

## Delivery evidence to request from an implementer

Ask for coherent candidate revisions, a requirement-to-evidence map, actual scene interaction recording, actual chat-to-spatial continuity recording, dark/light real renders, retained failing cases, and explicit blocked or human-unassessed obligations. The expected endpoint is a reviewable working experience, with source and evidence sufficient to understand its limitations.
