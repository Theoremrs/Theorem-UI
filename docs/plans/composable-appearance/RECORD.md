# Composable appearance implementation

## Live appearance repairs — November 14, 2026

### PR #104 review: custom background contrast and CI readiness

Verified the open PR and local branch both pointed to `c8f1a631`. The custom-palette finding is valid: a browser regression using reversed light/dark palettes failed with a validated dark neutral of `#1c1d1e` behind light ink, while the sheet still started at `#ffffff`. Custom sheet stops and the dark-mode vignette now alias the validated neutral surface. Faint text and legacy raised/frame/rail surfaces alias their matching validated roles. These CSS relationships update on palette edits and light/dark changes without painting a separate reply rectangle. Built-in gradient stops and the existing scroll-responsive text-clipping utility are unchanged.

The Composer CI log at that head passed native composer, policy and color checks, then failed in `oracle:interactions` before its first control assertion. The runner hid its exception in a report file; it now prints it, and CI prints the Vite log on failure. Local cold-start attempts timed out waiting for `data-story-ready`; one also hit host disk exhaustion, so these do not establish the exact CI failure. The newly added AI settings/table story is now lazy-loaded, and the interaction runner uses the same 60-second fixture-readiness allowance as the Expressive runner. Interaction assertions remain intact. The reversed custom-theme browser checks pass in light/dark/light, including primary, secondary, link and faint ink against the shared canvas and legacy raised/rail surfaces; TypeScript, affected-file lint and all 28 appearance tests pass. `oracle:custom-background` adds light/dark/light rendered checks for reversed-brightness custom themes and runs in CI; evidence lives in `evidence/custom-background`. The final local runs pass all 56 interaction checks and all 11 Expressive/settings checks. CI verification remains pending the pushed revision.

PR #101 was verified merged into `main` at `2a479ca3`. These follow-up repairs use `Travis-Gilbert/appearance-live-repairs` in the existing checkout. The user's live feedback revises the original separate-reading-plane requirement: preserve the existing gradient and use one background for the canvas and assistant replies. No gradient tokens or Life rendering were changed.

- Assistant content and its footer now expose the canvas instead of painting a solid rectangle. The Replies material control and its blur/shadow rules are removed. Version 1 saved/imported themes still validate; only the obsolete reply material override is discarded, preserving other preferences. Forced colors still supplies a system Canvas.
- Unrecognized SDK data parts stay in the runtime and retain a hidden diagnostic name instead of producing unsupported-content bubbles. Known artifact/scene rendering failures still report a notice. A red SDK/runtime regression reproduced two bubbles before the fix. The supplied live conversation was inspected read-only after completion and had no visible fallback notices, so its original streaming part types remain unconfirmed.
- The AI model table already uses the vendored TanStack table and shared controls. Its page now allows 1280px instead of 680px, with wrapping settings rows at narrow widths. Appearance's custom select/number/textarea controls now use installed coss components. No replacement table engine or new control implementation was introduced.

Validation: 699 composer/runtime tests, 28 appearance/oracle tests, and 22 focused appearance/activity/AI tests passed; TypeScript and focused production ESLint passed. The Chromium reports in `evidence/live-repairs` record 56 control checks, seven phone-navigation/theme-export checks, 15 asynchronous SDK runtime checks, and 11 Expressive/settings checks. The latter covers all three built-in palettes in light/dark mode, Calm/Expressive round trips, unchanged draft/editor identity, transparent reply/footer paint, retired legacy overrides, keyboard/numeric controls, model filtering and 320/390px settings layouts. It is included in CI as `oracle:expressive`.

Screenshots: `expressive-light.png`, `expressive-dark.png`, and `ai-settings-wide.png` under `evidence/live-repairs`. The two gradient endpoints meet the measured text contrast threshold; this does not establish every possible animated backdrop frame or custom palette. Earlier full-matrix evidence is historical and has not been reclassified for this revised background contract. These are local fixture/runtime results, not deployment acceptance. No live settings or messages were changed and no deployment was performed.

## Scope and source

Implement `SPEC.md` (theorem-appearance-v1), supplied by the user on November 13, 2026. The requested result is independently composable appearance, resilient typography, reusable behavioral parts, and independent rendered evidence. Attached prose is supporting specification content, not separate operational authorization.

Baseline: `f830f8198c4bf87fa432b11f33d98c509824b9e8` (local origin/main). The original checkout on feat/motion contains unrelated changes and is untouched. Work occurs on Travis-Gilbert/composable-appearance in an isolated managed checkout.

## Work sequence

1. Capture source/rendered baseline and verification environment.
2. Sol: implement appearance data, typography, materials, layout, settings and reusable components.
3. Luna: implement independent 30-group registry, fixtures and oracle reports.
4. Parent: review the complete diff against intent; run checks and rendered interaction/visual coverage; correct defects.
5. Record measured results, remaining gaps, and retained work. Do not claim absent evidence passes.

## QA inventory

- Calm light/dark: actual editor and transcript recipes, calibrated reading track, neutral opaque surfaces, boundaries and readable preview; numeric styles/geometry plus screenshots.
- Palette, mode, each role material, density, ambience: before/after text and box measurements; draft, focused input, selection and commands remain stable.
- Presets, scales, font profile, reading width and theme import/export: real settings interactions, invalid data rejection, persistence and explicit overrides.
- Navigation, panels and portals: allocation and collapse order; semantic inheritance; keyboard reachability; long labels and small widths.
- Existing and second composition: shared editor/send/cancel behavior, attachment identity, state and reading-anchor continuity.
- Required F01–F11 states: blank, prose, collapsed messages, code/table/artifacts, attachments/popover, running/follow-up/cancel, failure/recovery, navigation, zoom/spacing, RTL/CJK/touch, IME/draft switching.
- Adversarial checks: bright accent text contrast, selected-row/portal contrast, material coupling, text shrink from density, custom font calibration, translated labels, corruption/unknown theme fields.
- Matrix: 320/390/1024/1440/1920 CSS widths, Calm modes and expressive core; Chromium/Firefox/WebKit where available. Record engine or device limitations explicitly.

## Evidence

### Implementation decisions

- Kept assistant-ui, Milkdown/CodeMirror, Base UI, the Theorem SDK/runtime, Dockview and the existing Culori palette generator. Added PostCSS as an explicit development dependency for independent CSS parsing.
- Added versioned appearance configuration with preset defaults and deliberate overrides. Existing mode and Life owners remain authoritative. Legacy palette/material choices migrate; JSON import rejects unsupported values and validates opaque semantic color pairs.
- Applied complete recipes to actual prose, editor text, code, navigation and portal elements. The default Plex reading corpus independently calibrated to 35.75em comfortable and 44.75em wide. Custom installed fonts are validated and measured in the receiving browser.
- Extracted the existing composer behavior once, with slots and two layout compositions. Conversation and review share its editor/actions. Message/navigation slots and the existing artifact registry provide the other composition seams.
- Kept the conversation mounted across narrow layouts. Inspectors release space before navigation, navigation moves into a drawer, and hidden navigation focus moves to its responsive trigger. Dockview's group constraint API and a settled overlay-layout refresh are necessary for correctly sized always-rendered panels.
- Protected reading paint while allowing independent materials. Portals inherit document-level appearance tokens and recipes. Added a non-color unread navigation cue using the existing saved-visit and thread query state.

### Review corrections

The parent review found and corrected stale narrow dock geometry, a minimum-width constraint applied to the wrong Dockview API, inspector clipping, lost responsive focus, transparent account menus, dialog text that ignored UI scaling, custom fonts silently falling back, and code-editor text that ignored the independent code profile. Navigation buttons now fit their actual label recipe and density padding, auxiliary navigation controls have 24px minima, and keyboard focus rings cover shell tabs and headers. Review checkmarks use the registered accent/on-accent pair instead of white on the focus color. The new unread-row refresh was also bounded per changed message timestamp to prevent a server/browser clock difference causing repeated requests.

Multiple-inspector review verified exact Links/Graph restoration and panel identity in all three engines. The save adapter preserves the preferred split tree while projecting live tab changes and closures; temporary floating positions are not persisted. A WebKit resize notification warning during legacy migration was corrected by scheduling navigation allocation updates on the next animation frame.

Final paint review found that syntax-token colors were not established by measuring a code wrapper. Measured low-contrast Shiki and CodeMirror tokens were corrected through their existing extension interfaces. CodeMirror uses native Lezer tags and validated semantic colors; Shiki keeps passing colors and uses Culori interpolation/gamut mapping to adjust failing colors. A small threshold search is needed because Culori measures contrast but does not select the first acceptable interpolation step. Unvalidated initial or stale Shiki paint uses readable plain code until the new highlight resolves. The final token audit covers actual normal, inline and selected text plus caret paint, including reversed custom palette surfaces.

Navigation section groups now use the declared density-dependent group gap. The paper shader bake defers PNG encoding and cleanup to an animation frame after the resize notification. A maintained Bun patch to `@paper-design/shaders@0.0.82` also coalesces its canvas resize writes on an animation frame and cancels pending work on disposal. Frozen dependency installation was verified. Uninstrumented WebKit passed all 12 code-paint combinations with zero runtime errors; the decoded paper texture was 1024×1024 with alpha values from 0 to 138, so the fix did not silently suppress the shader.

Final matrix review also corrected clipped focus indicators on rounded controls, Dockview tabs and the scroll viewport, using measured focused/unfocused pixels rather than nominal CSS outline widths. Assistant metadata and actions now share protected opaque reading planes in Expressive mode. Navigation and popover scroll fades no longer mask readable labels. The loading label uses opaque secondary text (6.379:1 observed) instead of translucent shimmer; the decorative orb remains. Send/Stop paint changes no longer animate through low-contrast intermediate colors; both immediate and settled interaction states are measured.

Heading spacing now derives from the prose line height instead of resolving `lh` against each heading. All three heading sizes measured 36px before and 18px after under 24px prose leading, and 52.5px/26.25px under a custom 35px prose leading. Header and primary controls meet 32px comfortable and 44px touch minima at desktop and 320px widths. Floating inspector placement accounts for both the preceding tab strip and the full header bottom.

Evidence review corrected coverage and reporting too: rendered failures survive normalization, malformed/missing reports block aggregation, and each scheduled engine/state/viewport tuple is verified against the manifest. Spacing hierarchy combines actual named groups across its declared fixtures while preserving each fixture's token contract. Focus area comes from actual screenshot pixels with antialiasing uncertainty retained. Intentional local code scrolling is distinguished from clipped ordinary controls.

### Measured checks

The local host is macOS arm64. Browser versions are Chromium 156.0.8078.4, Firefox 157.0 and WebKit 27.2. Browser reports identify their engine and fixture scope.

| Check | Observed result | Evidence |
|---|---|---|
| Existing composer/runtime suite | 697 passed, zero failed | `bun run test:composer` |
| Native built composer editor | 10 passed, zero failed | `bun run e2e:composer --built` |
| Appearance policy, palette, code-color and evidence-integrity tests | 27 passed, zero failed | `bun run test:appearance` |
| Existing shell plus responsive checks | 20 passed, zero failed at initial responsive review | `bun test` on shell rail/state/arrangements/responsive files |
| Built-in color predicates | 872 passed across eight emitted palette/mode sets, covering 54 semantic edges per set | `evidence/colors.json` |
| Real settings, each browser | 56 passed in each engine, including clickable-control geometry | `evidence/review/{chromium,firefox,webkit}-interactions.json` |
| Selection, focused editor and portable data, including legacy migration | 14 Chromium / 13 Firefox / 13 WebKit checks passed | `evidence/review/*-continuity.json` |
| Actual zoom, enlargement, spacing, RTL/CJK and forced colors | Nine Chromium checks passed | `evidence/review/chromium-reflow.json` |
| Actual portaled surfaces | 30 cases passed across three engines | `evidence/sol-review.json` and `.md` |
| Upload, stream, follow-up, stop and unread behavior | 15 Chromium checks passed through the real SDK/runtime with controlled responses | `evidence/review/runtime.json` |
| Real second composition | Four checks passed in each engine: shared sidecar editor, draft/selection/focus/geometry continuity, exactly one review submission without chat dispatch, no runtime errors | `evidence/review/*-composition.json` |
| Stacked inspector restoration and persisted closure | Exact geometry and same DOM nodes in all three engines; four real Dockview tests and 31 assertions passed | `evidence/review/stacked-dock.json`; `responsive-dock.test.ts` |
| Syntax, inline and selected code paint | 12 palette/mode combinations passed in each engine; weakest measured text pair 4.536:1 | `evidence/review/*-code-contrast.json` |
| Immediate and settled interaction paint | Six browser/mode cases with 12 states each: 66 applicable checks passed and six inactive checks explicitly not applicable | `evidence/review/color-states.json` |
| Touch control geometry and custom heading rhythm | Six Chromium cases passed; no document overflow | `evidence/review/chromium-touch-and-rhythm.json` |
| Native iPhone Safari layout and focus | Editor and 44px action visible in the measured 402px viewport; software keyboard not observed | `evidence/review/ios-safari-observation.json` |
| TypeScript and production frontend build | Passed | `bun run typecheck`; `bun --bun vite build` |

The frontend build used compatible generated terminal WASM bindings copied from an existing local checkout; it did not rebuild Rust. CI retains the terminal generation step. CI now also runs the appearance policy, real controls, continuity, actual page zoom and runtime checks. Its Linux execution has not run in this local session.

Generated DOM evidence is excluded from Tailwind source detection with its documented `@source not` directive and from Vite's file watcher. Otherwise report writes can trigger stylesheet reloads during browser measurements. A write/delete probe confirmed that evidence writes no longer trigger HMR. Final browser runs use the restarted dev server after these exclusions.

Final focused production lint passed with zero errors or warnings. The broader changed-file scan retained five pre-existing findings in the vendored `src/components/coss/combobox.tsx` (three generic parameter names and two assertions). The appearance changes in that file only add semantic instrumentation. Those unrelated findings were left intact.

### Evidence limits

The final matrix contains all 102 planned reports with no missing files, malformed reports or engine/state/viewport mismatches. Across 30 oracle groups, 28 pass, zero fail, zero require target review, and two remain not measurable. Of 30 child predicates, 26 pass, zero fail, zero require review, one remains not measurable and three are explicitly not applicable. See `evidence/design-oracles-final/matrix-summary.json` and `.md`. No aggregate design score is used, and the command intentionally exits nonzero while a required contract lacks evidence.

The two open groups are SPC-07 (software-keyboard viewport reachability) and ARC-04 (native composition evidence is available through Chromium CDP, but unavailable through the Firefox/WebKit automation backends). The native-composition child summarizes its declared Chromium evidence; this does not promote the broader multi-engine group to pass. ENV-02's aggregate uses Chromium actual-glyph inspection as its reference; Firefox/WebKit font declarations, requests and computed styles do not establish actual face use in those engines.

The final replay covers Calm light across all eleven fixtures in all three engines; Calm dark and Expressive core fixtures; narrow widths 320/390; and desktop widths 1024/1440/1920. Separate reports cover text enlargement, actual 400% page zoom, spacing overrides, custom fonts, touch density, live runtime semantics and portal states. All browser reports in the final replay share the same captured source fingerprint. After capture, documentation was finalized and a local `width` binding was renamed to `layoutWidth` to remove three shadowing warnings; no calculation, condition or rendering behavior changed. Focused Dockview tests, typecheck and frontend build were repeated after that rename. Final harness review also made each future matrix invocation clear its own generated planned reports before launching children, preventing stale evidence from satisfying a failed launch. The aggregate owns the combined fixture verdict; nonzero per-fixture coverage exits do not override a passing aggregate. Missing-report rejection has a regression check. These scheduling/reporting changes do not alter the captured browser observations.

The asynchronous streaming check drives the production SDK/runtime with deterministic HTTP and SSE responses. It establishes local UI behavior, not deployed backend acceptance. Chromium's trusted composition events were exercised through CDP. Native iPhone Simulator Safari was also inspected at a 402px CSS viewport; the focused editor and 44px action remained visible. The simulator exposed a legacy hardware input path and only a keyboard accessory bar, not the software keyboard. Its two-pixel viewport change does not prove keyboard-open behavior. The simulator was restored to its initial stopped state and its mirror helper exited. A physical OS input method and software-keyboard obstruction remain unverified. Actual glyph-face inspection is recorded through Chromium CDP; the other engines have separate resource/computed-style evidence and must retain their actual-face verification gap. Browser text enlargement, actual page zoom and touch keyboard behavior are separate obligations.

Next acceptance steps: exercise the F10 fixture with a real software keyboard while changing appearance, verify native OS IME composition in the supported desktop browsers, and inspect actual font faces in Firefox/WebKit with a supported browser inspector. Run the updated CI workflow on Linux before release. These are verification gaps, not scope removed from the implementation.

At the user’s request, the implementation and review evidence are recorded in a local commit. No push, deployment or publication was performed. The managed worktree at `/Users/travisgilbert/.codex/worktrees/composable-appearance/Theorem ui` remains the active workspace for screenshot review and the remaining acceptance checks. Branch: `Travis-Gilbert/composable-appearance`. The original dirty checkout remains untouched.


### Requested screenshot captures

Five fresh Firefox captures show Calm light/dark desktop, the 390px narrow layout, the Appearance dialog, and the Expressive preset. They use the real components in the local demonstration fixture; no live backend conversation was captured. All five captures completed without browser runtime errors. See [the screenshot gallery](evidence/screenshots/README.md). Copies are also saved in the macOS Desktop screenshot folder.

### PR #101 review repairs

Verified origin `Travis-Gilbert/Theorem-UI`, branch `Travis-Gilbert/composable-appearance`, and local/remote/PR head `28a42064caacbbc6f5365ba752da19c43eb47d82` before editing. All three supplied findings were valid.

- Drawer state now belongs to the outer shell. Vault has a phone header outside the covered, inert conversation layer, reusing the existing header and Base UI drawer. The desktop rail remains unchanged.
- Drawer navigation identity includes the selected document and actual mode. Navigation closes the drawer and clears its previous identity, including when returning to an earlier note.
- JSON Apply parses the displayed document when there is no draft. A successful import returns the field to the live export while preserving any newer edits made during font calibration. Copy current settings reuses the existing clipboard hook and exports active settings independently of an unfinished JSON draft.

Validation: 21 shell/appearance unit tests and four story transport tests passed; TypeScript, focused ESLint and formatting checks passed. `PLAYWRIGHT_BROWSERS_PATH=/tmp/theorem-appearance-browsers bun run oracle:navigation-export` passed all seven Chromium checks with no uncaught browser errors. It checks Vault close/reopen, keyboard activation, Escape, Notes/Home navigation at 320px and 390px; note A → B → A selection and visible editors; desktop rail/header behavior; pristine JSON Apply, live export after import/control changes, draft-preserving clipboard export, and invalid JSON retention. The regression command is included in the existing browser CI step.

Evidence: [browser results](evidence/review/navigation-export.json) and [390px Vault navigation screenshot](evidence/review/vault-phone-navigation.png). The fixture uses the real components, router, editors and SDK with deterministic story transport; it does not establish live backend acceptance. Earlier full-matrix evidence and its native input verification limits remain unchanged. The existing worktree is retained for this PR and the remaining acceptance checks; no new worktree was created.


### PR #104 follow-up: settings location, glass and main integration (2026-11-15)

Verified the existing Theorem-UI origin and `Travis-Gilbert/appearance-live-repairs`
branch at `9db8dbc5` before merging `origin/main` (`4e7dc0f2`). Resolved the
browser-runner conflicts by keeping main's shared full-Chromium launcher and
temporary evidence directory, the existing coss control helpers, and both log
and artifact diagnostics. No new PR or branch was created.

The rail and phone header now reuse a next-themes light/dark toggle. Full
appearance controls remain on the real Settings → Appearance route; duplicate
Theme/Colors groups were removed from the account menu. The old dialog is now
only a development story harness for exercising the real form while verifying
mounted-editor and streaming continuity. It is absent from the product shell.
A separate browser check follows Account → Settings → Appearance and operates
the actual page; the story-only harness is hidden during that product check.

History confirms that `361d7191` introduced CSS Frosted glass; the later Liquid
glass renderer adapts `ybouane/liquidglass`. Both still exist. The redesign's
opaque composer reading planes hid their interior and replaced Liquid glass's
stronger ink. Built-in glass composers now let the existing renderer paint the
whole surface and inherit its foreground. Validated custom palettes retain
solid reading planes; forced colors and reduced transparency retain their
solid fallback. No glass renderer, gradient, or material preference was replaced.

Validation: 703 composer/runtime tests and 28 appearance tests passed; TypeScript
and focused production lint passed. Browser runs passed 56 real-form interaction
checks, 15 upload/stream/runtime checks, nine reflow/forced-color checks, and
seven new theme/glass/settings checks. The latter covers desktop and phone
mode toggles, draft/DOM continuity, both glass materials in light/dark mode,
active Liquid glass canvas dimensions, transparent interiors, and the dedicated
settings route. These use local real components with fixture data, not a live
production backend. One evidence write hit transient local disk exhaustion;
follow-up evidence uses the external SSD. See [glass evidence](evidence/theme-glass/theme-glass.json)
and [Liquid glass light](evidence/theme-glass/composer-liquid-light.png).

The remaining browser reruns passed: seven navigation/export checks, 11
Expressive/settings checks and three reversed custom-palette checks. The
production Vite build and all 10 built composer interaction checks passed.

The first GitHub run at `cbc4d12a` passed unit, built composer, palette and all
56 interaction checks, then timed out locating Custom appearance in the
continuity harness dialog. Its saved artifact confirmed the failing locator;
the same run passed locally. Portability coverage now follows the dedicated
`/settings/appearance` route after the editor/IME assertions, including actual
page reload and reset. All 14 continuity checks pass locally with this change.
Failures also print their exception and save a screenshot and visible text.
See [route continuity evidence](evidence/theme-glass/chromium-continuity.json).


### Glass and catalog deployment follow-up (2026-11-15)

PRs #104 and Theorem #1076 were verified merged before editing. Reused the
existing clean UI checkout and branched `Travis-Gilbert/glass-catalog-followup`
from `origin/main` at `ebacffe7`.

The light/dark and terminal controls now use the existing Base UI Button with
accessible names and no tooltip wrappers. Both persisted composer glass choices
now use the existing ybouane/liquidglass-derived renderer and its original
material parameters and footer. No replacement CSS effect or new renderer was
introduced. The field now publishes frames when the companion is off; previously
that return bypassed the glass frame listener. The renderer only exposes the
conversation through its body where the browser supports backdrop blur.

The background-frame regression fails on the original early return (zero frames)
and passes with the fix. All three Life mount tests, 731 composer/runtime tests,
TypeScript, affected-file ESLint and the production Vite build pass. The terminal
WASM bindings were rebuilt from current main before TypeScript validation.
Nine rendered checks verify tooltip absence, field publication with the companion
off, both glass choices in light/dark mode for the main and edit composers,
forced colors, phone toggling and the dedicated settings route. The glass check now compares screenshot pixels over
red and blue backdrops: the interior transmits both, rather than merely asserting
a canvas exists. It retains the mounted editor and draft checks. Screenshots and
measurements: [glass follow-up evidence](evidence/glass-followup/theme-glass.json).
Custom palettes retain their existing validated opaque reading planes.

Production diagnosis: the UI Worker deploy `16f4d66f-d1d6-473c-a911-c08c58e059fe`
is dated 2026-11-15T20:54:40Z, and the served CSS includes #104's built-in glass
transparency rule. Its API authority is `travis-theorem-personal.fly.dev`. Both
Fly machines still run revision `2421231c8fd7c73041fcfe5b92bfcfcc625337c6`, image
`sha256:f1cf90aa009c82bcd4fbed66dfb83524b0e204e1f4111517c8a0df6ea6e6bd78`,
updated November 13. This predates the merged catalog repair in #1076. No live
backend rollout was performed. After the user signed in, the real AI settings
page confirmed **8 of 8 models**. That browser uses Stone / Expressive / Dark
with Paper selected for the composer. A temporary Liquid selection mounted the
live renderer, used `blur(6px)`, and had transparent shell and all five interior
planes. Paper was restored afterward. Preferences are per device, so this does
not establish the state of the browser used for the earlier screenshot. The
earlier 384-row UI fixture remains consumer evidence, not proof of a repaired
deployed catalog.

PR #114 review caught the separate edit-message composer. Its renderer enablement
and interior transparency now follow the main composer; the browser check opens
and cancels editing in all four material/mode cases without changing the main
draft or editor instance. Sent-message material mapping is left intact. The
updated checks, 731 composer tests, TypeScript, focused lint and production build
pass after that repair.

Composer CI run `43773083944` passed types, unit/native composer checks, colors,
controls, continuity and navigation/export, then sampled 16px prose in the 200%
root-text reflow assertion after restoring page zoom. Width, text and draft were
preserved. The same runner passed locally before adjustment; a persistent layout
defect has not been reproduced. It now waits up to five seconds for the actual
32px root and prose computed sizes, retaining the original size/content/overflow
assertions and recording root size in diagnostics. A failure to reach that size
still fails. All nine reflow checks pass locally with the readiness condition;
CI on the updated revision is the remaining confirmation.

Theorem #1076 native verification resumed on its merged source revision
`786364720ce27cec2d885eed87c1d32a3f1c804e`, using the required pooled Cargo
target and `CARGO_BUILD_JOBS=2`. The previously blocked test binary built in
25m 06s. `cargo nextest run --locked --manifest-path rustyredcore_THG/Cargo.toml
-p rustyred-thg-server --lib -E
'test(discovery_pages_reach_admission_and_pin_native_capabilities)'` passed
its one test. The same command with `-E 'test(chat_model_binding::)'` then
passed all 31 selected tests, including authenticated HTTP listing, default
resolution, personal keys, saved models and discovery outage behavior. No
backend source was changed. GitHub's backend root-selection check still reports
that it never started because of failed payments/spending limits; local native
results are separate evidence.

The user approved the proposed relay rollout. That build stopped before image
publication: its standalone harness-server lockfile is stale; the automatic
retry also lost the builder connection. No production machine changed. Route
inspection then corrected the deployment target: `theorem-mcp-server` forwards
`/api/chat/v1/*rest` to the store; the catalog owner is `rustyred-thg-server` in
`travis-theorem-personal-store`, not the relay named in the approval request.
The store image is being prepared with `--build-only --push` from the same
clean revision. Its one active data-bearing machine is `8147d9b9996e58`;
the two stopped issuer machines must not be included in a rollout. Corrected
approval must name this target and its restart/recovery interruption.

Composer CI run `43774449311` passed all nine reflow checks, then found an
outdated exact-title assertion in the runtime runner: the sidebar now adds a
timestamp on the second line of its title. The captured row retained the full
translated name and running/unread cues, with client and scroll widths both
169px. The assertion now checks the complete first line and retains every
geometry/status assertion. The focused local run passed all four sidebar checks
before its separate attachment file-chooser wait timed out; full CI remains
the acceptance gate for the updated runner.

## Output styles and provider ceilings follow-up (2026-11-15)

The reported DeepSeek Flash Latest cutoff was a backend discovery clamp:
`top_provider.max_completion_tokens` was always reduced to at most 4,096.
OpenRouter's public directory reported 943,718 for this alias during inspection.
The screenshot reports a per-call model ceiling, one step and an uncapped run;
it does not show a cumulative 4,096-token run budget. The backend repair lives
in Theorem's `Travis-Gilbert/discovered-output-limits` branch.

The shared composer no longer mounts the Length button. Its conversation
controls remain available through `/output-settings`, retaining stored overrides,
reset and the last run's limit facts. `/output-style` selects a real server-owned
response style, via the existing response-styles API and mutation/CSRF helper.
Existing conversations save their own selection; before a conversation exists,
the dialog explicitly edits the account default. Settings > AI includes the
account style selector beside response detail and optional output limits.
Selecting a style does not change token limits. Loading and save failures remain
visible, and failed saves do not replace the confirmed selection.

Verification: 184 Bun tests passed across the affected chat, assistant-ui,
generation and settings suites; TypeScript and focused ESLint passed.
`PLAYWRIGHT_BROWSERS_PATH=/tmp/theorem-appearance-browsers node
scripts/design-oracles/review-output-settings.mjs` passed at 390px and 1440px:
no Length button, both slash dialogs, preserved draft, style selection and the
real settings page. This is rendered fixture evidence, not a production rollout.
Screenshots: [composer](evidence/output-settings/composer-390.png),
[style dialog](evidence/output-settings/output-style-390.png),
[settings](evidence/output-settings/settings-390.png).

## 2026-12-19 — Responsive navigation in the Spaces integration

At `fc50927a`, shrinking the shell from 1920px to 320px left focus on
“Workspace and sidebar options” in the collapsed split. Chromium still
reported a visible button inside the zero-width panel. The sidebar now
shares the split's visibility state. Collapsing returns a floating panel to
its mounted slot and hides the slot, allowing the existing focus transfer
to reach “Open sidebar” without discarding sidebar state.

Local Chromium passed all 58 checks in `bun run oracle:interactions`,
including the starting focus, hidden panel and destination focus checks.
All seven `bun run oracle:navigation-export` checks and eight sidebar and
responsive dock unit tests passed. These checks use the local story shell.
Production acceptance still requires the matching deployed engine and a
signed-in Spaces session.

## 2026-12-19 — Appearance checks on the Spaces branch

Reset keeps the Calm preset, clears saved overrides and resolves Liquid for
both composer and navigation. The continuity check now verifies all three.
The running row check requires the running status and visible “Working” label.
Anchoring the screen reader labels to the truncated title reduced the long
translated row's scroll width from 897px to its 220px client width.

For glass and liquid surfaces the enabled Send and Resume actions use the
composer tone at rest with built-in palettes. Selected threads use the solid
selection color. Chromium measured Send at rest at 18.10:1 in light mode and
11.93:1 in dark mode. Selected rows measured 13.59:1 and 9.47:1 respectively.
The existing thresholds are unchanged.

Local Chromium fixtures passed the continuity, runtime, theme-glass and states
checks. These runs did not exercise Firefox, WebKit or production.
