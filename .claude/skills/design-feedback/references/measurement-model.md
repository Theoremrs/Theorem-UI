# Measurement model

An observation records a capture identifier, environment, evidence kind, element identities and geometry, available text styles, and coverage. A finding records its rule, authority, outcome, measured and expected values, evidence, selector and optional source location, plus a repair suggestion. Keep those associations intact when presenting a result to another model.

## Authority

- **Standard:** A requirement from an applicable external standard. The current text contrast calculation addresses the resolved pair, with exceptions and applicability still requiring judgment.
- **Contract:** A product requirement explicitly chosen for the interface, such as an invariant component recipe. The portable toolkit's initial built-in checks do not infer arbitrary product contracts.
- **Target:** A configurable design preference, such as a reading-width range or a desired control size. The sample policy is a starting point for a particular use case.
- **Diagnostic:** Evidence that points toward investigation, such as clipped geometry, shared displacement, or a changed-pixel map.

Never collapse these into one quality score. A standard can fail while a visual change is intentional, and a target can be exceeded for good reasons.

## Evidence and uncertainty

DOM geometry and computed styles describe a render. A browser screenshot records pixels. Sandbox-reported DOM is supplied by the artifact runtime and cannot be treated as independent verification of hostile code. A token file describes intent. A vision model's label is an inference. Keep each producer's authority and limitations visible.

`unknown` means the check could not be determined from this evidence. `review` means the diagnostic or target merits interpretation. Scan limits, text measurement limits, output limits, and missing modalities belong in coverage. `pass` applies only to the measured rule and its scope.

The collector is bounded. It does not inspect canvas or image semantics, shadow-root contents, nested frame contents, actual glyph font-face selection, or complete occlusion. Unsupported compositing produces unresolved paint. A report with zero detected failures is not a full accessibility or design certification.

## Comparisons

Preserve capture identity and environment metadata. Verify compatible viewport, DPR, browser, theme, motion policy, and resource readiness before interpreting the pixel map. Stable explicit element identities improve geometry matching. Selector identities can shift after inserting a sibling.

Keep global translation and local size changes separate. If a paragraph becomes taller, every following section may move; the heatmap alone cannot explain that causal relationship. Use the geometry deltas to find the earliest relevant layout change, then inspect the associated source and render.
