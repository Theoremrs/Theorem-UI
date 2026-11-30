# Portable setup

## Requirements

Use Node.js 20 or newer and npm. The skill is a normal folder with Markdown instructions and JavaScript tools; any coding agent with file and terminal access can use it. The standalone tools run without a Theorem checkout, account, server, or agent-specific runtime. The optional App bridge only applies when a connected Theorem client advertises it.

Keep the whole folder together. Browser executables and `node_modules` are deliberately not bundled. Installing dependencies or a browser needs network access unless they are already available locally.

## Set up once

Run these commands from the folder containing `SKILL.md`:

```sh
npm ci --prefix ./scripts/toolkit --ignore-scripts
node ./scripts/feedback.mjs capabilities
```

This installs the locked dependencies next to the toolkit, without changing the application being reviewed. The pure `inspect` and `capabilities` commands also work before installing those dependencies.

For capture and probe, either provide an existing supported browser with `--executable /path/to/browser`, or install the Chromium build for this pinned Playwright version:

```sh
node ./scripts/toolkit/node_modules/playwright-core/cli.js install chromium
```

On Linux, a browser may also require operating-system libraries. Follow the actual launch error for missing libraries; do not assume a browser download installs them. A `--no-sandbox` option exists for containers that cannot launch Chromium with its sandbox; use it only when that environment requires it.

Use toolkit-local dependencies for predictable versions. The optional `DESIGN_FEEDBACK_NODE_MODULES` variable can point to an existing `node_modules` directory. Host-specific fallback variables are conveniences, not prerequisites.

## Inspect and improve a page

Start the target application's development server using its own project instructions, then capture its actual URL. For example:

```sh
node ./scripts/feedback.mjs capture http://127.0.0.1:3000 --out ./evidence/before --width 1280 --height 900
```

Read `evidence/before/findings.json` and its coverage. Open `report.html` or `screenshot.png` when a visual judgment is needed. Make a focused change in the target application, then capture and compare under the same viewport, scroll position, theme, browser, and fixture state:

```sh
node ./scripts/feedback.mjs capture http://127.0.0.1:3000 --out ./evidence/after --width 1280 --height 900
node ./scripts/feedback.mjs compare ./evidence/before ./evidence/after --out ./evidence/comparison
node ./scripts/feedback.mjs probe http://127.0.0.1:3000 --out ./evidence/probes
```

Pass the same `--executable` option to each capture/probe command when using an existing browser. Compare and inspect do not launch a browser. Capture uses a fresh browser context; it does not import a person's signed-in profile. Prefer a local fixture or route that the fresh context can actually access.

To apply the included example typography targets, add `--policy ./assets/reading-policy.json` to capture, inspect, or probe. These ranges are adjustable design targets, not universal standards. Keep a useful design even when a minor target needs an intentional exception.

Exit code 0 means the operation completed, not that every design requirement passed. `--fail-on-findings` makes measured failures exit with code 1; invalid input, tool errors, and incompatible comparisons exit with code 2. Review and unknown findings still require interpretation.

## Verify the tools

The portable copy includes the original toolkit tests and an HTML fixture:

```sh
npm test --prefix ./scripts/toolkit
```

Browser tests are skipped unless `DESIGN_FEEDBACK_TEST_BROWSER` names an actual browser executable. Set `DESIGN_FEEDBACK_TEST_NO_SANDBOX=1` only when the test environment requires it. A skipped browser test is not a passing browser check.

For an end-to-end smoke check, capture `scripts/toolkit/test/fixtures/design.html` through an absolute `file:` URL. The same fixture with `?variant=fixed` provides a revised version for a comparison. Preserve separate output directories.

The toolkit manifest records its upstream source and hashes. It is provenance information, not an installation dependency. Optional UI metadata under `agents/` can be ignored by agents that do not understand it.
