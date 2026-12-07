# Tool index

All commands start with `node <skill-root>/scripts/feedback.mjs`. Paths are examples; choose the project's actual route and an appropriate evidence directory. Use `--help` for exact options and `capabilities` when the installed version is uncertain.

| Need | Operation | Useful output | Boundary |
| --- | --- | --- | --- |
| Inspect a rendered page | `capture <url> --out <directory>` | Browser screenshot, observations, findings, capture metadata, HTML report | Viewport image plus bounded DOM observations; hidden visual content and full interaction semantics need other evidence. |
| Evaluate existing observations | `inspect <observations.json> --out <directory>` | Structured findings and coverage | Re-evaluates the supplied evidence; does not refresh a page. |
| See what changed | `compare <before-directory> <after-directory> --out <directory>` | Raw difference map, thresholded heatmap, collage, pixel metrics, element movement and resizing | Requires compatible capture conditions; changed pixels are diagnostic. |
| Test adaptation | `probe <url> --out <directory>` | Baseline and controlled variations with their findings | Text spacing, narrow viewport, reduced-motion preference; no claim of complete accessibility or successful user tasks. |
| Inspect an App under construction | `app.check` with `design: true` | Structured design result from the running artifact frame | Requires the updated Theorem client; no screenshot heatmap in this RPC. |
| Choose a measurement technique | [Reference index](references/INDEX.md) | Focused guides and primary sources | Read on demand. |

Pass `--policy <json-file>` to apply explicit typography or target-size preferences. [assets/reading-policy.json](assets/reading-policy.json) is an example profile, not a universal standard. Use `--fail-on-findings` only when the selected checks belong in a test gate; review/unknown outcomes still need interpretation.

Preserve `capture.json`, `observations.json`, `findings.json`, and `screenshot.png` together. The comparison command uses capture metadata and integrity checks to avoid comparing unrelated or altered evidence. The HTML reports are local views of the corresponding JSON.
