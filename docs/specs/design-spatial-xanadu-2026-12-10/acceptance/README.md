# Executable acceptance probes for CDF 1.2 and SSX 1.0

**Current state: authored checks; product execution blocked.** There is no live product adapter or candidate environment in this bundle. The Python code runs, evaluates supplied observations, and rejects incomplete evidence. It does not implement Theorem, manufacture a working interface, launch a replacement app, or turn synthetic fixtures into product passes.

The twelve bounded probes cover parts of `CDF12-A01`–`A06` and `SSX10-A01`–`A06`. The specifications' full acceptance cases are broader. Each manifest entry records its remaining subgates, and every result retains `criterion_status: not-run`. Passing a probe does not discharge its full acceptance criterion, its mapped requirements, inherited CDF/Semantic gates, interface-wide rollout, native parity, or human acceptance.

## Files

| File | Purpose |
|---|---|
| `acceptance_runner.py` | Standard-library Python 3.10+ runner, independent scalar/layout/color oracles, PNG sampling and evidence/binding checks. |
| `manifest.json` | Versioned fixture profile, twelve probe definitions, exact requirement mappings, residual procedures and human gates. |
| `PROTOCOL.md` | Thin adapter input/output and observation contracts. An adapter still needs connecting to actual product boundaries. |
| `candidate.example.json` | Deliberately unconfigured candidate/build/adapter/environment record. It cannot pass preflight. |
| `font-pins.example.json` | Deliberately unconfigured exact font-face/version/file pins. Nominal typography blocks until these are supplied. |
| `checker_selftest.py` | Synthetic positive/fault receipts that exercise checker sensitivity only. This is not an adapter. |
| `reports/manifest-validation.json` | Authored manifest/wiring validation, with actual spec and checker digests. |
| `reports/checker-selftest.json` | Checker-only results; zero product scenarios and zero product mutations. |
| `reports/product-blocked.json` | Actual no-adapter invocation: all twelve probes blocked, zero product cases observed. |

## Commands available now

From this directory:

```sh
python acceptance_runner.py --validate --output reports/manifest-validation.json
python checker_selftest.py --output reports/checker-selftest.json
python acceptance_runner.py --output reports/product-blocked.json
```

The first command validates IDs against the two adjacent specification files, checks oracle wiring and binds their exact bytes. It reports probes and full criteria as **not-run**. The second tests the checker with twelve synthetic controls and twelve deliberate synthetic faults, plus protocol/PNG/zero-coverage checks and five targeted identity/positive-control regressions. Its passing result is not a product mutation score. The last command must exit **2** and report twelve probes **blocked** when no real adapter is provided. A zero exit from that last command without live evidence would be a checker defect.

Exit codes are `0` for the selected probes passing or authoring validation succeeding, `1` for an assertion/evidence-contract failure, and `2` for blocked, stale or unexecuted coverage. Read `scope`, aggregate `probe_status`, `full_criteria_status`, per-probe `status`, `criterion_status`, residuals and `feature_acceptance` together. The runner never emits an aggregate product PASS: `full_criteria_status` remains `not-run`. A failed evidence contract is not by itself a demonstrated product behavior defect.

## Connecting a real adapter

Implement the small stdio protocol in the existing application test infrastructure. Do not implement the behavior being tested inside the adapter. The adapter drives actual user/owner operations, waits for their documented completion, collects independent bounds, font runs, screenshots, event traces and owner readbacks, and returns references to those files. It must not return its own `pass`, expected values, thresholds or production-derived expected projections.

Populate a separate candidate file from the builds actually exercised. Record each participating repository's full commit and build ID, adapter revision/content hash, host/browser version, renderer and environment. A browser run does not imply Platinum/native evidence. Put the real executable's argument vector in a JSON file, for example `['python', '/absolute/path/to/your/existing_adapter.py']` expressed with valid JSON double quotes. No shell parsing is used.

After the adapter and actual environment exist:

```sh
python acceptance_runner.py --candidate candidate.json --adapter-argv adapter-argv.json --font-pins font-pins.json --seed 215 --output reports/candidate-probes.json
```

Use `--only CDF12-A01` to select a probe during diagnostics. Unselected probes remain visible in coverage; they do not pass. `--seed` varies only the declared width/yaw fixture domain, alongside fixed boundaries. Preserve the generated request and complete counterexample. No shrinker is supplied. A failing seed/input can be replayed by the same command and candidate pins. Default timeout is sixty seconds per probe; `--timeout` can set an explicit infrastructure budget up to 300 seconds. A timeout is blocked infrastructure, not a killed product mutation or a pass.

`--criteria-sha256 <digest>` can pin the combined specification/manifest bytes recorded by `--validate`. It detects drift and stale evidence. **A hash is not access control, an immutable official assessment, a signature, or proof of independent execution.**

## Reuse the existing test boundaries

The following entry points were source-inspected at Theorem-UI `90b21a3b1df6130f4633ac37f112e15cae9573a2`; none was run for this bundle. Reconcile newer candidates rather than restoring this research revision.

| Existing source | Reuse and limits |
|---|---|
| [`package.json`](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/package.json) | Declares `playwright-core`, `e2e:spatial`, `e2e:glass`, `e2e:composer-live`, `e2e:geometry`, `e2e:workbench`, and the design-oracle commands. Use the repository's installed/pinned environment. |
| [`scripts/e2e/spatial.mjs`](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/scripts/e2e/spatial.mjs) | Uses `harness.mjs`, real App rendering over an in-memory App document, and Playwright. It deliberately launches GPU-less WebGL with SwiftShader. Reuse renderer instrumentation; this fixture does not establish persisted owner behavior, real hardware GPU coverage or native parity. |
| [`scripts/e2e/glass.mjs`](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/scripts/e2e/glass.mjs) | Existing actual browser scene/chrome captures and frame-to-page bounds conversion. Extend collection for raw sRGB captures and calibrated probes; do not reuse its pass flags as this runner's oracle. |
| [`scripts/e2e/composer-live.mjs`](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/scripts/e2e/composer-live.mjs) | Uses the disposable local UI/API/OIDC/scripted-provider stack and real durable thread readback. This is the relevant boundary for draft/delivery/persistence. Retain its disposable-account and environment preconditions; absent services stay blocked. |
| [`scripts/design-oracles/review-reflow.mjs`](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/scripts/design-oracles/review-reflow.mjs) | Uses `chrome.tabs.setZoom` to exercise actual layout viewport/DPR change. Reuse that mechanism; pinch/page-scale emulation or a CSS transform does not establish reflow. |

The native adapter needs real GPUI/renderer instrumentation and owner readbacks. It is not supplied here. A shared Rust math/state core can qualify against Wasm and native fixtures independently of native GPU presentation; a core pass never implies renderer parity. The native-renderer subgate remains separate, especially for shared textures, true glass, accessibility and GPU loss. Its absence does not turn the browser milestone into native acceptance.

## Fixture profile and independent expectations

`cdf12-fixture-v1` is an evaluator specimen, not a new default aesthetic profile. It uses a 4 CSS-pixel unit, a 320-pixel main minimum, inspector `clamp(160, contentWidth/4, 320)`, track gaps 12/16, group gaps 8/12, and section gap twice group gap. The checker independently decides whether columns fit, then verifies actual measured geometry. It never imports the production layout compiler.

The Latin typography specimen uses Inter and JetBrains Mono with complete weight, size, line-height and tracking recipes. Actual shaped-face evidence and separately pinned font bytes are required. Missing required fonts block the nominal case; they do not pass by reporting a CSS stack. Multilingual/fallback/wrapping/variable-axis gates remain explicit residual procedures.

The material probe decodes actual PNG bytes using the standard library, samples resolved sRGB foreground/background/focus pixels, independently computes contrast and alpha composition, and measures a blur edge. Its calibrated specimen explicitly uses straight-alpha composition in encoded sRGB channel values, with a two-8-bit-step tolerance; this is a named fixture convention, not a claim about every renderer/color space. Relative luminance/contrast is independently calculated after sRGB linearization. A full source-anchored optical/refraction claim still needs the specialized procedures and human review. An `app.check` reconstruction is not admissible as an actual screenshot.

Spatial projection is calculated independently using scalar camera math and explicit scene, meter, CSS-pixel and device-pixel units. The adapter reports actual renderer observations normalized to the declared depth convention. Orbit/placement invariance is paired with a successful native edit. Rejection is paired with a successful current selector, and no execution on placement is paired with one explicit execution. Deny-all and no-op implementations therefore cannot satisfy these probes.

## Evidence, authority and acceptance

All outputs are **reported/diagnostic**. The same workspace can edit this runner, adapter, manifest and reports; separate chats or filenames do not establish independent custody. No native Theorem evidence import or official score update is performed.

An official evaluation service would need actual credential/capability separation that protects criteria, evaluator code/configuration, candidate bindings, adapters, grants, official assessments and denominator/waiver changes from implementer writes. It should run the transparent criteria against pinned candidates, retain raw evidence and sign receipts through the existing native evidence owner. Until that is configured and verified, keep this bundle's grade unchanged.

No percentages are calculated. All residual obligations remain visible. Human feature acceptance is always `human-not-assessed` in this runner, and release authorization is always `not-assessed`. An authorized reviewer must separately assess the real experience and resolve broader procedural gates. Product validation was not executed when authoring this bundle.
