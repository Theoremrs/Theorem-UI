---
name: design-feedback
description: Improve rendered web interfaces and generated App artifacts using executable design feedback, screenshot heatmaps, DOM geometry, text contrast, typography targets, and controlled layout probes. Use for visual regressions, measurable UI consistency, readability and clipping problems, before/after comparisons, or giving an agent a design feedback loop. Provides a portable Node toolkit and an optional Theorem App inspection adapter. Native collection, general vision interpretation, and whole-product accessibility certification are outside its current coverage.
---

# Design Feedback

Use measured evidence to guide a small, purposeful design iteration: observe the result, identify the relevant discrepancy, make the change, and check its effect. Keep the user's design intent and the actual rendered interface in view.

Run the bundled Node CLI with any coding agent that can read files and execute commands. Resolve paths from the directory containing this `SKILL.md`. For a fresh environment, read [portable setup](references/portable-setup.md); it includes exact installation commands, a runnable example, and verification. Theorem integration and the companion `design-oracles` skill are optional.

## Choose the evidence

Read [INDEX.md](INDEX.md) to select an operation. Read only the linked technique needed for the task. The bundled CLI is `scripts/feedback.mjs`; invoke it with Node using the absolute skill root. Its `capabilities` command describes the installed version and coverage.

- For a running page, capture the actual browser render and inspect its observations. Use an existing story or stable route when possible.
- For a proposed visual change, capture before and after under the same conditions, then compare them. Keep an intentional reference only when fidelity to a reference is part of the user's request.
- For suspected adaptation problems, probe viewport size, text spacing, or reduced-motion preference. Read the resulting screenshots and localized findings together.
- For a Theorem App artifact, use the existing `app.check` operation with `design: true` when its schema advertises support. This measures the running sandbox DOM. Read [the artifact integration guide](references/artifact-integration.md) for limits.
- For an image or a native view without a collector, inspect the available visual evidence and state which measurements are unavailable. A screenshot alone does not supply trustworthy DOM semantics, text styles, or target behavior.

## Run the feedback loop

1. Establish the requested outcome and relevant conditions: content/state, viewport, DPR, theme, and browser. Use a deterministic fixture for comparisons when available. Add `data-design-id` attributes to important elements if the structure will change.
2. Obtain evidence with the smallest useful operation. Read JSON findings, coverage, and omitted counts; open the screenshot or report when a visual judgment is needed. A measurement from a sandbox is reported evidence from that sandbox.
3. Prioritize actual defects and explicit product contracts. Treat chosen typography/target-size ranges as configurable targets. A layout or palette can intentionally differ from a reference while satisfying the user's objective.
4. Change the underlying component, token, or layout rule, then rerun the affected check in the relevant state. Inspect changes in geometry separately from pixel changes so downstream movement is not mistaken for many independent defects.
5. Finish when the requested result is achieved and material risks are checked. Report the result, supporting evidence, and concrete remaining gaps. Ask the user only when an unresolved preference or consequential decision requires their judgment.

Scale the process to the task. Independent components can be worked on in parallel. A small fix needs no new planning document, prescribed story framework, or separate human approval ceremony.

## Interpret findings correctly

Preserve `standard`, `contract`, `target`, and `diagnostic` authority and the separate `pass`, `fail`, `review`, and `unknown` outcomes. The toolkit reports measurements, not a beauty score. An unknown paint, incomplete scan, or omitted result is never a passing check.

Use unrounded contrast measurements for thresholds. Resolve unsupported paint with additional evidence; do not replace a gradient or image with an invented flat background. A CSS font-family request is not proof of the actual font face. Typography ranges depend on language, content, font metrics, and the intended use. Text-spacing overrides test whether the layout tolerates user preferences; they are not mandatory default typography.

Changed pixels show where to look. Decide whether the change is intended using the user's request and the associated geometry and screenshots. Report environment incompatibility instead of resizing or aligning images to conceal it. Preserve the original captures.

References and specialized tools can extend the evidence. If available, use the `design-oracles` skill for explicit token relationships, spacing membership, ratios, and other declared mathematical contracts. Use specialist perception only as an additional evidence producer with its own confidence and coverage; it does not automatically give a language model native visual understanding.

## Runtime

The core inspection command needs Node 20 or newer and no third-party packages. Browser capture/probes and PNG comparison use Playwright Core, pngjs, and pixelmatch. The launcher looks for dependencies beside the toolkit, in the current project, and in configured host module locations. If missing, install the pinned dependencies from `scripts/toolkit/package.json` in an appropriate working environment and set `DESIGN_FEEDBACK_NODE_MODULES` to its `node_modules` directory. Use a supported local browser with `--executable`; read the precise flags in the CLI help.

The toolkit source is maintained in Theorem-UI's `packages/design-feedback`; `scripts/toolkit/manifest.json` records the bundled source revision and hashes. Repository access is unnecessary to run this copy. Make interface changes in the target project; modify the toolkit only when the task calls for extending it, and update its provenance when doing so.
