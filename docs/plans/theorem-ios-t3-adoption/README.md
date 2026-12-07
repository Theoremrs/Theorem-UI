# Theorem iOS T3 adoption — implementation package v1.0

Start with `HANDOFF.md`, then the specification. This package was prepared for Claude Code through the connected T3 environment at the user's request.

## Contents

- `theorem-ios-t3-adoption-v1.0.md`: approved product direction translated into 18 stable implementation obligations.
- `acceptance-catalog.json`: requirement mapping, 18 executable fixed scenarios, four generated-property families, and 25 supplemental native/owner/upstream-regression procedures.
- `acceptance/`: dependency-free Node acceptance assertions, adapter contract and checker self-tests.
- `T3-SOURCE-MAP.md`: pinned native donor modules, real Git/thread/settings scope and regression sources.
- `THEOREM-INTEGRATION-MAP.md`: existing Theorem owners/APIs, concrete gaps, SDK/version and lifecycle requirements.
- `EVIDENCE-POLICY.md`: candidate binding, reported versus independently verified evidence, residual human/device gates.
- `references/`: both user-provided design images; the squircle reference is the latest shape decision.
- `manifest.json`: source pins and SHA-256 file inventory.

## Current verification status

The acceptance checker is tested. The app integration is not implemented by this package. There is no product adapter, so the product runner reports 22 blocked criteria and zero executed product scenarios. Do not treat checker passes or generated scenario definitions as native feature passes.

The implementer must connect the evaluation adapter to the real native candidate and independent Theorem/Git witnesses, preserve existing regression suites, and collect native/provider evidence. The first working slice does not exhaust the approved scope. Human assessment of the squircle, control hierarchy and overall experience remains distinct from conformance and release.

## Commands

- `node --test acceptance/harness.test.mjs`
- `node acceptance/run.mjs --list`
- `node acceptance/run.mjs --spec /absolute/path/to/theorem-ios-t3-adoption-v1.0.md --adapter /absolute/path/to/reviewed-native-adapter.mjs --evidence-dir /absolute/path/to/results`

Default property seed is `20261206`, with 12 cases for each of four families. The app keeps its existing Bun test runner; this external suite supplements it. See the handoff and source maps for focused mobile, SDK, SCM and host commands.
