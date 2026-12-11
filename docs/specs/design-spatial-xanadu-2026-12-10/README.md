# Theorem design mathematics and spatial Xanadu handoff

**Prepared:** December 10, 2026 (America/Detroit)  
**Delivery state:** two authored specifications and acceptance support; application implementation and product acceptance are not claimed.

## Start here

1. [Composable Design Framework 1.2](SPEC-THEOREM-COMPOSABLE-DESIGN-FRAMEWORK-1.2.md) defines the interface-wide design-mathematics refactor: proportional relationships, measurement and layout, typography, color, geometry, materials, reusable components, and migration.
2. [Spatial Surface and Xanadu 1.0](SPEC-THEOREM-SPATIAL-SURFACE-AND-XANADU-1.0.md) defines the rich, genuinely orbitable CAD-like surface, objects as node presentations, and continuity between readable chat and spatial collaboration.
3. [Implementation handoff](IMPLEMENTATION-HANDOFF.md) explains the shared boundaries, useful delivery slices, and remaining work.
4. [Acceptance support](acceptance/README.md) explains how to connect an actual application adapter, run the authored assertions, and distinguish checker diagnostics from product evidence.
5. [Delivery validation](VALIDATION-REPORT.md) records the authoring and checker checks actually performed, including the intentionally blocked product-probe run.

## Decisions carried into both specifications

- Ordinary chat and the spatial workspace share subject identity, references, selection semantics and exact anchors, activity, and component lifecycle. Actual selection and camera state remain scoped to a view and participant. Chat retains an accessible document-flow presentation. It does not acquire a permanent grid, mandatory perspective, or a GPU-rendered text editor.
- The spatial requirement includes an actual camera and coherent 3D ground/objects. A static grid behind separately rotated pictures does not establish that requirement.
- The user’s new dark/light screenshots are a useful current visual reference. They show frameless objects and a connection; still images do not prove orbit, stable selection, underlying CAD editability, shared scene behavior, or persistence.
- A shared Rust core compiled to Wasm for the web and native code for Platinum is desirable. A shared GPU renderer requires a real browser/GPUI integration proof. That optional reuse work must not block the required web experience.
- Existing object, document, canvas, activity, execution, and assessment owners remain authoritative. A display transform is distinct from a domain edit. A visual connection, source reference, and execution dependency have different meanings.
- Theorem’s existing agent-to-UI operations and draft perception work are reconciliation points. The broader application-wide MCP rollout remains a follow-on; these specifications preserve the necessary identities and observation/action seams.

## What is included

The two main specifications contain their acceptance criteria, evidence obligations, migration boundaries, and implementation decisions. The acceptance folder adds portable executable assertions behind a declared application adapter boundary. It does not contain a substitute implementation of Theorem. Use the complete archive when following package-relative links; it includes the referenced baselines, images, and support files alongside the two specifications.

The `references` folder contains supplied visual references, prior specification baselines, and a source ledger. The complete preserved CDF 1.1 folder is historical material: its old validation reports and test outputs are not current results for either new specification. New results belong in a separately identified run, bound to the new specification and actual candidate revisions.

## Reading the evidence status

- **Source inspected:** a code path or declaration was read at a named revision.
- **Reference image:** a supplied image informs the desired appearance or records a visible state.
- **Authored / not run:** criteria or test code exist, but the corresponding product behavior was not executed in this delivery.
- **Blocked:** required application adapter, device, renderer, service, or authoritative evidence is unavailable.
- **Reported/diagnostic:** a portable runner or implementer reports observations without independently protected evaluation custody.
- **Human not assessed:** intended richness, readability, and interaction quality still require a judgment of the actual candidate.

Hashes identify exact files and detect drift. They do not establish access control, independent authorship, or official acceptance. No test count, merged PR, or source inspection automatically accepts the feature.

## Scope of authorization

This delivery writes the requested specifications and acceptance support. It does not dispatch an implementation task, change application repositories, publish a site, merge a PR, or certify the product. The implementing team can use the handoff without reconstructing the preceding conversation.
