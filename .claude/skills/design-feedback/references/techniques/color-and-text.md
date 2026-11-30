# Color and text

## Contrast

For an opaque sRGB pair, the WCAG ratio is `(lighter luminance + 0.05) / (darker luminance + 0.05)` using linearized sRGB luminance. Evaluate the full-precision number against the threshold. Ordinary applicable text uses 4.5:1; large applicable text uses 3:1. CSS size and weight inform the large-text threshold. Exemptions such as inactive controls, decorative text, and logos still require applicability review.

Do not compute a false pass for a gradient, image, transparent foreground, unresolved canvas, filter, or blend mode. Obtain pixel evidence or use a paint-aware measurement adapter. Increasing contrast is a possible repair; changing font size solely to cross a threshold may conflict with hierarchy and layout.

Source: [W3C, Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).

## Typography

Line-height and reading-measure checks are opt-in targets. The bundled example is a policy to discuss or adapt, not a mathematical proof of readability. A line length that works for one language, typeface, task, and display can be unsuitable for another. Mixed inline content and truncated measurements may prevent a reliable reading-measure result.

Use the actual rendered geometry to investigate wrapping and clipping. A CSS font-family list records a request; it does not identify the face used for each glyph. When font fidelity matters, add font provenance or browser font inspection and keep that evidence with the capture.

The text-spacing probe increases line height, paragraph spacing, letter spacing, and word spacing to the WCAG test settings. Check for loss of content or function after the override. These settings are not required authored defaults.

Source: [W3C, Text Spacing](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html).
