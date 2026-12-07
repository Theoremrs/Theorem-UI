# Claude Code implementation handoff

## Assignment

Implement `theorem-ios-t3-adoption` v1.0 in Theorem-UI's native iOS app, with necessary typed SDK and native owner work in Theorem. The user approved substantial reuse of T3 Code's native mobile app, specifically its Git client nearly wholesale, threads, settings and related interaction machinery. Use the latest attached reference for a native Liquid Glass continuous-corner squircle composer at rest with its controls directly under the editing area. Theorem owns the underlying agents, objects, runs, workspaces, permissions and persistent effects.

This is an implementation assignment, not a request to write another plan and stop. Read the specification and source maps, form a bounded working plan, then implement through the stated completion criteria. The first vertical slice is a checkpoint; continue through the full Git/thread/settings/native scope. Do not stop for routine permission that the user has already granted. Surface a real missing credential or device gate while continuing independent work.

## Read first

1. `theorem-ios-t3-adoption-v1.0.md` — normative product and integration contract, MT3-R01..R18.
2. `T3-SOURCE-MAP.md` — pinned native upstream modules, regression cases, dependencies and actual parity limits.
3. `THEOREM-INTEGRATION-MAP.md` — existing owners/APIs and concrete missing contracts.
4. `acceptance/ADAPTER.md`, `acceptance/scenarios.mjs`, `acceptance/oracles.mjs` — executable acceptance assertions and binding requirements.
5. `acceptance-catalog.json` — requirement mapping, supplemental procedures, old criterion continuity, residual gates.
6. `EVIDENCE-POLICY.md` and `manifest.json` — reproducibility, candidate binding and evidence meaning.
7. Both images in `references/`, viewed as images. The latest squircle image takes precedence over the earlier pill suggestion. The first image informs the bottom navigation relationship.

Then read current repository instructions and relevant existing specs. Preserve old iOS criterion IDs and previous evidence. No test in this package has been run against the delivered app yet; see authoring evidence for what actually ran.

## Repositories and workspace

Primary repository: `https://github.com/Theoremrs/Theorem-UI`, app root `mobile/`.  
Backend/SDK repository: `https://github.com/Theoremrs/Theorem`.  
Donor: `https://github.com/pingdotgg/t3code` at `f07f6bc789a311ef2c6eb441f0f966399f146c82`.

Observed source pins: Theorem-UI `7ee6093b2d66b41da728da6a4a1e2a846e641312`; Theorem `91b05addc5f596603b745113bd2d0d2df05143fa`. Resolve actual bases and changes since those pins before implementation. Record the selected commit set.

The linked T3 environment is Travis's Mac mini. Registered roots are `/Users/travisgilbert/Code/Theorem-UI` and `/Users/travisgilbert/Code/Theorem`. They already contain other work. Theorem-UI was on `feat/record-table-data-model` at `25b19081bb62a4ef18d045483826e61d5639c26d`; Theorem was on `claude/native-first-surface` at `34e848b39b1b057013613918f856e5006f83249a`, with unrelated untracked files. These are observations, not implementation bases. Use the fresh worktrees provided by this T3 thread. If one repository was not materialized, create a separate worktree from its actual remote default branch and record the mapping. Do not reset, clean, move branches, or overwrite those existing roots.

Copy the approved specification and traceability into an appropriate `docs/plans/` location in the primary implementation worktree and the external acceptance suite into a clearly named test location. Preserve the handed-off baseline and its hashes; propose an explicit spec revision for a real correction. Do not weaken tests or change the denominator to make implementation look complete.

## First useful slice

Implement a T3-derived thread list/detail and the requested squircle composer bound to an existing Theorem conversation, then a Git overview/diff and selected-file commit against a temporary real checkout. Prove:

- One canonical thread/run and one send/outbox owner.
- Native draft/selection survive view switches and background/relaunch.
- Send, Queue, explicit Stop and a real approval round trip.
- A selected-file commit succeeds and excludes unrelated staged/unstaged content.
- A stale preview is rejected by the authoritative owner.
- The existing Remux/native phone capabilities remain usable or have documented, tested migrations.

This exposes the adapter and SDK issues before importing every screen. Continue next with the remaining Git/worktree/PR, thread organization and settings flows.

## Mandatory implementation cautions from the actual source

- T3 mobile is React Native/Expo. Do not wrap the desktop website in a WebView or rebuild all controls from screenshots as the default approach.
- Broad reuse includes native modules, patches and dependency provenance. Track exact imports and intentional modifications. Native Assistant UI may be replaced; Theorem's durable behavior may not be discarded.
- Theorem mobile's installed SDK is alpha.10 while the inspected SDK source is alpha.18. Modify the SDK in its owner repository, package it, update the vendored package and verify the package actually installed in mobile.
- SCM exists. Use `theorem-ide-runtime` and its typed product route. Worktrees and PRs require additional native-owner/SDK integration; a generic connection setting is not a PR client.
- The existing SCM header does not prove idempotency. Add durable owner receipts/preconditions where required and reconcile uncertain effects. Never automatically replay commit/push/PR with a fresh key.
- A phone-side queue does not serialize a concurrent desktop/agent mutation. Check target/revision and serialize at the owner.
- `remoteWorkspaces.bindCheckout` is supervisor-only in the product proxy. Use the existing workspace owner to establish a legitimate binding; do not bypass it.
- Keep conversation branches, Git branches and checkout identities distinct. A related repo operation must not overwrite the primary thread's branch.
- Preserve one transport/retry owner; detach is never Stop, and terminal detach is never process kill.
- Keep settings scopes and inheritance explicit. Do not fake an unsupported setting with a local toggle.
- The squircle is a wide two-row continuous-corner surface, including at rest. The default upstream compact capsule is not the requested final geometry.
- Keep canonical object references and non-coding chat; a repository is optional for ordinary conversation.

## Tests and commands

The root package is dependency-free for external acceptance authoring checks:

- `node --test acceptance/harness.test.mjs`
- `node acceptance/run.mjs --list`
- `node acceptance/run.mjs --spec /absolute/path/to/theorem-ios-t3-adoption-v1.0.md --adapter /absolute/path/to/reviewed-native-adapter.mjs --evidence-dir /absolute/path/to/evidence`

The last command needs a real adapter; absent it, all product scenarios are blocked and the runner exits 2. Implement the adapter against actual UI and owner boundaries, not a mock product. Preserve independent Git/owner witnesses and actual request/receipt correlation. A controlled provider fixture can exercise integration; record that limitation and separately test live-provider claims.

In `Theorem-UI/mobile`, use the existing commands: `bun run typecheck`, `bun run test`, `bun run export:ios`; run `bun run doctor` for native dependency changes. For a native build use the actual local toolchain and `bun run ghosttykit`, then `bun run ios` or the project's supported build profile. Generated `ios/` is not maintained source.

For SDK changes in `packages/theorem-sdk`, verify the current scripts and run the relevant `npm run typecheck`, `npm test`, `npm run test:package` and `npm run check:rust-contract`. For SCM owner changes, use focused `theorem-ide-runtime` checks/tests with the existing Cargo slot guidance; do not start an unrelated workspace-wide build matrix. The host has an independent manifest at `apps/theorem-ide-host/Cargo.toml`.

Carry/adapt the upstream regression suites named in the source map, especially selected-file commits, stale status, branch occupancy/pagination, related-repository targeting, partial Git actions, PR draft and diff-page recovery, scoped settings and thread action races. Preserve existing outbox, approval, terminal and typed-output coverage.

Use default property seed `20261206`, 12 cases per property. Keep the four generated properties and the 18 fixed scenarios visible even when a native adapter is blocked. Preserve counterexample inputs. Use a changed hypothesis after two repeated failures on the same premise rather than running the same attempt indefinitely.

Run one native build at a time on the shared Mac. Parallelize independent source/SDK/test work where it helps. Avoid unrelated large compilations. Source-level checks, JS export, simulator build, authenticated simulator interaction and a physical-device session are separate evidence levels.

## Required outputs

Produce reviewable implementation commits/PRs for each changed repository; the source import/parity manifest; installed SDK provenance; the requirement/acceptance result mapping; exact test commands and candidate revisions; native screenshots/recordings for the composer and primary flows; and remaining capability/device/provider/human gates.

Report partial compound Git outcomes accurately. Do not call copied but inert screens finished. A missing environment is blocked; a failing implemented behavior is failed. Keep human visual acceptance and release authorization distinct from conformance checks. Do not deploy or submit an App Store build as part of this handoff.

Begin by reporting the resolved worktree paths and bases, confirming the files and reference images are readable, and naming the first slice you are implementing. Then proceed.
