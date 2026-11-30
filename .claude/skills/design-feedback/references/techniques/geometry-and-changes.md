# Geometry and changes

Use the heatmap to locate change and the geometry report to understand it. The raw `raw-diff.png` map includes exact pixel changes and fine raster differences; the thresholded `heatmap.png` map suppresses some differences including antialiasing. Neither indicates whether the result is better. Preserve the configured threshold in the report.

Compare under a controlled environment. A changed viewport, scroll position, or browser version can invalidate a pixel comparison. Do not rescale or automatically register the images to hide the mismatch. A deliberate viewport change belongs in a probe and should be interpreted as an adaptation test.

Element geometry records document and viewport coordinates. Stable `data-design-id` values let the comparison relate the same element after a refactor. When all downstream elements move by the same amount, inspect the preceding content or container change before treating each displacement as an independent bug.

Overflow can be intentional. A code block with a working horizontal scroller differs from text clipped by a fixed-height card. Inspect the element's scrollability, content, and actual screenshot. A small target rectangle warrants investigation but is not sufficient by itself to fail WCAG target size: inline links, spacing, equivalent controls, and other exceptions matter.

The reduced-motion probe records evidence under the preference and describes its limits. Finishing or pausing animations for a static screenshot does not verify animation quality, motion reduction, keyboard focus, or a complete user task. Use the existing project's interaction tests when that behavior is the requested outcome.

Sources: [W3C, Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [Playwright screenshots](https://playwright.dev/docs/screenshots), [pixelmatch](https://github.com/mapbox/pixelmatch).
