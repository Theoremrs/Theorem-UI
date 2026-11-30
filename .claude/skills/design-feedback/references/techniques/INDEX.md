# Technique index

| Technique | Executable now | Guide |
| --- | --- | --- |
| Opaque text contrast | Resolved sRGB pairs with standard thresholds and unknowns | [Color and text](color-and-text.md) |
| Typography targets | Opt-in line-height and approximate reading-measure checks | [Color and text](color-and-text.md) |
| Geometry and affordance diagnostics | Overflow, configurable target rectangles, element position/size deltas | [Geometry and changes](geometry-and-changes.md) |
| Screenshot heatmap | Exact and thresholded pixel differences plus comparison collage | [Geometry and changes](geometry-and-changes.md) |
| Adaptation probes | Narrow viewport, text-spacing override, reduced-motion preference | [Geometry and changes](geometry-and-changes.md) |
| Perceptual palette distances, CVD simulations, saliency, learned visual critique | Additional adapters or specialist tools required | [Extension boundary](#extension-boundary) |

## Extension boundary

Add a new tool when its output improves a specific decision: choosing distinguishable chart colors, resolving an image-backed contrast case, or finding an unlabeled visual control. Specify its input, evidence provenance, confidence or uncertainty, and a test fixture before giving its result authority. A predicted saliency map is not measured eye tracking; a scene parser's bounding box is not proof that a control works.

The `design-oracles` skill, when installed, already evaluates explicit mathematical observations such as OKLab distances, ratios, spacing membership, alignment, and equality. Prefer that existing evaluator for those contracts to inventing a second formula. Native measurement and small vision-model services can later emit compatible localized findings, but this version does not install or run them.
