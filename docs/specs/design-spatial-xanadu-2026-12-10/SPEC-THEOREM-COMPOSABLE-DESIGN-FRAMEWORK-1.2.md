# Theorem Composable Design Framework 1.2

**Subtitle:** Interface-wide relationships, design profiles, and conformance  
**Specification ID:** `THEOREM-COMPOSABLE-DESIGN-FRAMEWORK`  
**Version:** 1.2  
**Date:** December 10, 2026, America/Detroit  
**Status:** Authored implementation specification for review. No product implementation, migration, native integration, or acceptance execution is established by this document.  
**Primary target:** Theorem-UI, the active web frontend.  
**Related target:** Platinum, through shared semantic contracts and an explicitly evidenced GPUI adapter.  
**New identifiers:** `CDF12-R01`–`CDF12-R40`; `CDF12-A01`–`CDF12-A30`.

## 1. Outcome and relationship to earlier work

Theorem's interface will be constructed from explicit relationships between components, content, and their available space. Proportion, typography, color, geometry, material, density, and interaction state become composable inputs with explainable results. A user can change a design profile without losing their work; a component can move between a page, panel, or canvas placement without acquiring another copy of its underlying resource.

The objective is an interface-wide design framework with real consumers, not merely a larger token catalogue. A relationship must affect construction, and the resulting application must be observed independently. Mathematical consistency does not establish visual quality.

This is an additive amendment and consolidation of [CDF 1.1](references/baselines/SPEC-THEOREM-COMPOSABLE-DESIGN-FRAMEWORK-1.1.md), not a replacement for its framework, extension, document, execution, or portability contracts. It operationalizes the global design relationships already described there and in [Design Lab and Pattern Language 1.0](references/baselines/SPEC-THEOREM-DESIGN-LAB-1.0.md). It retains the [T3 product-scope amendment](references/baselines/AMENDMENT-CDF-1.1-T3-PRODUCT-SCOPE.md) and the specific source-card, sidebar, typography, glass, and occlusion decisions in [Semantic Design 1.1](references/baselines/SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1.md). Retaining those requirements does not establish that they have been implemented or migrated.

The companion [Spatial Surface and Xanadu 1.0](SPEC-THEOREM-SPATIAL-SURFACE-AND-XANADU-1.0.md) owns spatial composition, object-as-node interaction, semantic navigation, and agent-facing surface operations. This document supplies its design roles, profile projections, appearance relationships, and continuity constraints. It does not require every interface to become a 3D scene. The current flat canvas remains a legitimate design context.

### 1.1 Scope

The migration covers the shell and mode rail; navigation; chat and source collections; composer and auxiliary controls; settings and appearance; Notes and notebook presentations; artifact inspectors and viewers; graph controls; Agents and Harnesses pages; terminal hosts; diff/review; search; command menus; dialogs; popovers; notifications; empty/loading/error states; and registered extension surfaces. It includes existing and newly introduced surfaces through the same contracts.

It does not commission a new application shell, graph database, document store, execution runtime, universal aesthetic optimizer, CSS-to-GPUI translator, arbitrary shader compiler, or replacement of currently owned product workflows. CDF 1.1's independent application/Tauri proofs remain distinct from Platinum product acceptance. Design Lab's native specimen-first order remains the prerequisite for broad native adoption; it does not block the web migration.

### 1.2 Authority

**MUST** denotes a product contract unless an applicable standard is explicitly cited. **Target** denotes an authored profile choice requiring calibration; **diagnostic** denotes evidence that cannot close a gate alone. Standard, product contract, design target, and human judgment remain separate. A preference cannot compensate for a failed contract.

**CDF12-R01 — Preserve scope and ownership.** Extend the existing appearance, module/page, artifact, document, settings, and execution owners. Keep wire versions, package versions, profile revisions, and owner revisions distinct. This version neither removes existing CDF obligations nor authorizes reversing an independently approved editor, notebook, or CRDT migration. Reconcile actual current owner contracts before implementation; document any conflict instead of silently choosing an older snapshot.

**CDF12-R02 — Inventory the whole interface.** Maintain a surface ledger containing every in-scope product route, overlay family, registered presentation, semantic role, component owner, appearance consumer, state owner, migration disposition, and applicable acceptance cases. An unvisited surface is pending. A component count, token export, or successful exemplar cannot establish interface-wide completion.

## 2. Construction model

### 2.1 Relationships, not one universal ratio

Retain CDF 1.1's four construction kinds: invariant, proportional, preference, and conditional. A relationship identifies its role/property, units, inputs, applicability, strength, ordered fallback, and verification policy. Components combine them through normal layout primitives and explicitly supported specialized operations.

Proportions can express related gaps, text hierarchy, panel allocation, inset geometry, or bounded emphasis. No golden ratio, modular scale, equal column rule, or geometric progression is compulsory across unrelated tasks. A reading surface, terminal, CAD inspector, and agent directory have different content constraints. Shared mathematics coordinates those differences; it does not erase them.

**CDF12-R03 — Typed constructive relationships.** Use the bounded serializable expression contract from `CDF-GRA-02`. Lengths retain their basis: logical pixel, root-relative, font-relative, or named available-container dimension. Ratios are dimensionless. Reject incompatible arithmetic, nonfinite values, cycles, missing references, invalid bounds, and unsupported operations. Typography, color, material, and geometry recipes are typed values with explicit operators, not strings executed as code.

**CDF12-R04 — Deterministic resolution and failure.** Give each effective property one resolved writer, provenance, and explanation. Preferences use a bounded value or ordered arrangements; conditions declare boundary equality, precedence, and fallback. Runtime constraints may select an accessible fallback, but cannot relabel a violated requirement as satisfied. Reject invalid required construction before activation. Any measurement feedback has finite retries and a stable fallback.

**CDF12-R05 — Real consumption and adapters.** Web construction MUST use the existing appearance owner and browser-native flow, intrinsic sizing, Grid/Flexbox, and supported CSS calculations/queries first. Native adapters consume typed resolved meaning through their actual layout/rendering owners. Demonstrate that changing a relationship changes mounted consumers; token-only resolution is insufficient. Report unsupported features per target.

### 2.2 Shared model, separate authorities

| Record | Authoritative content | Projection or local content |
|---|---|---|
| Design profile | Versioned role recipes, relationships, pins, policy references | Resolved tokens, CSS, native palette |
| Composition/placement | Existing placement identity, bounds policy, resource/view bindings | DOM arrangement, scene draw list |
| Domain resource | Content, revision, operations, references | Editor, card, plot, CAD image, diff view |
| View instance | View identity and supported presentation state | Focus, scroll anchor, camera, expanded details |
| Runtime execution | Existing execution/session owner | Activity indicator, progress view |
| Evidence record | Observed candidate and fixture identities, measurements, status | Summary, review presentation |

The design graph is a derived/owned presentation program within these contracts. It does not become an alternative domain graph or global transaction authority. Native shader output, CSS, and raster images remain derived artifacts.

## 3. Profiles, customization, and migration

**CDF12-R06 — Versioned profiles and explainability.** Preserve `CDF-PRO-01`–`06`: pinned single-parent ancestry; explicit merge/reset semantics; existing precedence from compatibility defaults through profile, workspace, application, instance, personal preference, then environment resolution. Every resolved value exposes requested/effective values, source revision, derivation, and fallback. Portals and non-DOM projections receive the same effective scope.

**CDF12-R07 — Independent controls.** Keep palette, typography family, UI/content/code scale, density, material, corner character, and motion independently addressable. Coupling is allowed only as an explicit named relationship or user-selected preset. A density change cannot silently reduce text; an accent change cannot replace status meaning; material selection cannot implicitly change layout or grants.

**CDF12-R08 — Reversible customization.** Preview, cancel, commit, reset, import, and restore go through the existing appearance/settings owner. Preserve the original exported payload and a migration receipt. Preview is scoped; cancel restores the preceding effective state. A malformed profile, unavailable extension, or failed write leaves a recoverable last-known-good appearance and a usable recovery path. Palette/material updates must not remount editors or restart work.

### 3.1 Authored profile families

These are bounded choices, not evidence of existing implementation:

| Profile | Intended role | Required treatment |
|---|---|---|
| `compat-current` | Migration baseline | Preserve actual current recipes, explicit pins, selected scales, and material intent; capture before changing. |
| `theorem-calm-v12` | Quiet opaque workbench | Continuous ground, restrained grouping/elevation, opaque functional surfaces, clear focus; fewer decorative enclosures. |
| `theorem-expressive-v12` | Floating functional chrome over content | Same semantic roles and content geometry; restrained real-backdrop glass for eligible navigation/composer roles; named opaque fallback. |
| User profile | Intentional customization | Versioned inherited choices and explicit pins; arbitrary aesthetic choices remain possible within applicable behavior/accessibility contracts. |

Light/dark, density, and user scales are dimensions of these profiles, not unrelated collections of hard-coded components. Selecting Calm does not erase Expressive glass; selecting Expressive does not force translucency into every row, menu, code surface, or generated artifact.

The initial calibration values below belong to candidate profiles. They may be revised in a named profile revision before evaluation. They must not silently overwrite `compat-current` or be changed inside an evaluator merely to obtain a passing result.

## 4. Proportion, allocation, and rhythm

**CDF12-R09 — Content-aware proportion.** Define preferred fractions relative to an identified available region, bounded by content minimums/maximums and declared alternatives. Calculate decoration once. A fraction cannot force unusable prose, hidden actions, or negative space. When the preferred arrangement cannot fit, choose its explicit alternative; preserve the same resource and relevant view state.

For an allocated content-box width `W`, use `W = sum(child outer widths) + sum(gaps) + residual`. Parent padding/border already excluded from `W` must not be subtracted again. A named residual can be intentional free space; an unexplained residual beyond measurement tolerance is an error. For a two-pane arrangement:

`inspector = clamp(minInspector, preferredFraction × W, maxInspector)`

`main = W − inspector − gap`

If `main < minMain`, select the declared overlay/tab/stack alternative. Fractions describe the expanded arrangement only. Hidden/overlay inspector width is not deducted from the main flow.

**CDF12-R10 — Shared spatial rhythm.** Derive related insets and gaps from named units and role relationships. Define group, section, paragraph, and control rhythm explicitly; use logical start/end for directionality. Align related content tracks and baselines within their actual coordinate space. Permit named optical corrections with bounded offsets and rationale; do not hide arbitrary per-component exceptions in magic numbers.

**CDF12-R11 — Stable responsive arrangements.** Breakpoints follow allocated pane/container capacity and actual control/text needs. Support nested narrow panes as well as narrow windows. Priority rules define what moves, wraps, collapses, or becomes inspectable; essential content/actions remain reachable. Container decisions must not oscillate around thresholds or steal focus. No global optimization or inference pass is required for ordinary resize.

### 4.1 Candidate values and reference calculation

At a 16 CSS px root, a candidate spacing unit is `0.25rem` (4 CSS px). Comfortable/compact group gaps may start at `3u/2u`; section gaps at twice group gap; track gaps at `4u/3u`. These are authored starting points. They do not make every row height a multiple of four or force text line heights onto the same grid.

The acceptance profile `cdf12-fixture-v1` is deliberately separate from the shipped appearance: unit 4 CSS px; minimum main width 320 CSS px; inspector `clamp(160px, 0.25W, 320px)`; track gap 12/16 CSS px for compact/comfortable; group gap 8/12 CSS px; section gap twice group gap. At `W=1000`, comfortable yields inspector 250, gap 16, main 734. At `W=480`, the proposed main 304 is below 320, so the fixture chooses overlay and main 480. Exact threshold ownership is declared. The fixed fixture proves implementation mechanics, not that these are ideal product proportions.

Independent geometry collection uses rendered bounds and the evaluator-owned inputs. Default tolerance is one logical CSS px for alignment/width-conservation after recorded rounding, not an allowance to violate minimums or clip content. Native tests use declared logical-unit tolerance and record backing scale separately.

### 4.2 One object, several views

**CDF12-R12 — Resource/view/placement continuity.** Preserve separate resource, view, placement, draft, and execution identities. Styling, docking, floating, or changing representation must not clone a resource or create/cancel execution. Two views can share content while keeping independent view state. Moving a placement must retain expensive live state where its adapter supports it; otherwise follow declared handover with owner-backed restoration. Unknown presentations retain recoverable descriptors.

The universal surface may show an artifact directly, in a panel, or through several representations. This framework binds appearance roles to those views; it does not impose a decorative container around the artifact. A selected object's focus/selection indication must remain intelligible even when its visible boundary is its own geometry.

## 5. Typography and component typology

Typography means actual shaping and reading, not just nominal font sizes. Component typology means consistent task roles: navigation item, input, evidence card, inspector, tool activity, document, visualization, or execution control. Different types need different emphasis and disclosure while sharing design relationships.

**CDF12-R13 — Complete type recipes.** Each text role declares family stack, actual face/weight/style policy, size basis and scale owner, line height, tracking, variable axes, optical sizing, language/direction policy, and relevant number/ligature features. Equal roles in equal context resolve equally. Intentional role differences remain declared; do not reinstate the superseded rule that all assistant prose and input text must have identical recipes.

**CDF12-R14 — Actual fonts and fallback.** Record loaded face identity and version/hash for bundled fonts, resolved weight/axes, shaping environment, and fallback runs. A computed family string or `document.fonts.ready` alone is not proof of the rendered face. Test required-font, delayed/unavailable-font, and multilingual paths. Fallback must be readable and fit without hidden clipping. Missing required fixture fonts block that nominal-font case; separately declared fallback cases remain testable.

**CDF12-R15 — Reading hierarchy and measure.** Preserve independent content/UI/code scales, a font-calibrated prose track, shared paragraph/section relationships, and restrained task-appropriate headings. Source collections and tables may use wider tracks without stretching all prose. Code uses a declared monospace recipe, distinguishable glyphs, and accessible local overflow where appropriate. Dense metadata must not become the primary visual identity of a resource.

**CDF12-R16 — Text resilience.** Support text enlargement, browser zoom, applicable text-spacing overrides, long labels, localization, bidirectional text, and empty/loading/error content without losing information or essential actions. Resting heights are minimums, not clipping caps. At the 320 CSS px equivalent reflow boundary, non-excepted content must not require two-dimensional page scrolling. Apply the actual WCAG scope and exceptions; a spatial canvas does not exempt its settings, dialogs, or surrounding prose. [W1]

### 5.1 Initial role recipes

Values are CSS px at root 16 and scale 1, represented in root-relative units in the authored profile. They are source-informed starting values, not measured current rendering. `C`, `U`, and `K` denote independently selected content, UI, and code factors.

| Role | Starting size / line height | Weight and tracking | Scale / behavior |
|---|---|---|---|
| Assistant prose | 17 / 27 | 400, normal | `C`; retain semantic 1.1 baseline |
| Human prose | 16 / 26 | 400, normal | `C`; preserve authored content |
| Composer content | 16 / 24 | 400, normal | Existing input/content owner; grow with content |
| Navigation title / ordinary control | 14 / 20 | 500 / 400, normal | `U`; title wins over secondary metadata |
| Supporting metadata | 12 / 18 | 400, normal | Applicable UI/content role; never indispensable unreadable fine print |
| Source title / description | 14 / 20; 13 / 19 | 500; 400, normal | `C`; calibrate against approved full-card reference |
| Section heading | 20 / 28 | 600, normal | `C`; semantic level remains independent of size |
| Page title | 24 / 32 | 600, normal | `U` or named content context; not forced into every response |
| Code / terminal host | 14 / 21 | 400, normal | `K`; preserve terminal's actual font owner and cell metrics |

For the candidate recipes, style is normal, stretch is 100%, tracking/word spacing are normal, and weight is the table value without synthetic substitution. Use the selected face's default axes except the declared weight and supported automatic optical sizing. Prose uses standard ligatures; code starts with discretionary/contextual coding ligatures disabled, as a configurable code preference. Counters and review line numbers may select tabular numerals without changing prose. Language and direction come from content/document semantics. Size and line height both scale from their stated root basis: assistant prose is `1.0625rem × C` with line height `1.6875rem × C`. User text/spacing accommodations can enlarge this; they must not be counteracted. Record every deviation in the resolved recipe.

Where an existing owner has a newer approved recipe, retain it in `compat-current` and record the difference. No table here authorizes silently changing terminal emulation, notebook cell semantics, or Editor.js block content.

For a newly selected Latin UI font, the candidate stack is `Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", sans-serif`. Candidate monospace is `"JetBrains Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace`. These are real family/fallback names; their presence on a machine is not guaranteed. Pin and license actual shipped files, use available script-appropriate fallback, and test Arabic, CJK, emoji, and mixed-direction runs. Inter and JetBrains Mono are reference choices, not mandatory migration of existing user fonts. [F1, F2]

Optional `size-adjust` and ascent/descent/line-gap overrides require measured metrics for the particular fallback face. Do not assign universal corrections. Preserve font-loading/fallback evidence and layout shift. Optical sizing and variable axes must be supported by the selected face; otherwise report the fallback. [W2]

The fixed typography fixture uses body `16 × textScale`, line-height `1.5`, title `body × 1.25²`, and mono `14 × textScale`, line-height `1.5`. Its nominal faces are evaluator-pinned Inter and JetBrains Mono with exact file identities. Its different arithmetic is intentional test coverage, not a replacement for the product role table.

## 6. Color science and semantic color

**CDF12-R17 — Role-based color ownership.** Extend the existing palette/appearance owner with canvas, surface, foreground, subdued foreground, separator, input, selection, focus, accent, status, and data roles. Preserve explicit user pins with provenance. Light and dark palettes are separately authored. Agent identity, graph type, categorical data, and execution status must not all compete through an undifferentiated accent wheel.

**CDF12-R18 — Typed color projection.** Store authored color space, channel units, alpha, target gamut, mapping policy/version, and requested/effective color. OKLCH may be used for perceptual palette relationships; it is not a linear-light shading space. Gamut-map before target encoding using the declared deterministic algorithm, retaining diagnostics for changed colors. sRGB is the required reference output; Display-P3 is optional and separately evidenced. Do not silently clip out-of-gamut RGB channels and call that equivalent. [W3]

**CDF12-R19 — Resolve actual paint and contrast.** Validate foreground against its actual composited background, including alpha, image/scene backdrop, tint, and state overlays. Declare working/interpolation/compositing spaces and premultiplication. Use linear-light arithmetic where the operation is colorimetric light mixing; do not assume a browser uses that space for every CSS operation. Contrast evidence must use the actual target result, not nominal OKLCH lightness or a canvas-wide average. [W1, W3, W4]

**CDF12-R20 — Meaning survives color changes.** Focus, selection, errors, warnings, execution status, and graph affordances must remain understandable through text, shape, position, icon, or another appropriate cue. Honor forced colors and high-contrast/reduced-transparency settings. A user accent or theme import cannot silently remove a status distinction or hide an essential control.

### 6.1 Required color behavior

An authored OKLCH recipe identifies `L` on 0–1, nonnegative chroma, hue with a defined angular unit, and alpha on 0–1. Reject invalid inputs rather than folding them unpredictably. Hue at neutral chroma has no meaningful visible direction; preserve author intent without fabricating a hue difference.

The initial supported conservative gamut policy may hold lightness/hue and reduce chroma into the declared gamut, with bounded iterations and documented channel tolerance. Identify it as Theorem's named algorithm, not as an implementation of a different CSS gamut-mapping algorithm. Palette interpolation likewise names its space and hue path. Freeze the choice with the profile revision and compare independent reference vectors, including neutrals, saturated colors, alpha zero/one, and gamut boundaries.

For linear-light, premultiplied source-over, the reference relationship is `outPremul = sourcePremul + backdropPremul × (1 − sourceAlpha)`, with an equally explicit output alpha and encode/decode boundary. Straight and premultiplied representations cannot be interchanged implicitly. Browser CSS paths are tested according to their actual supported compositing behavior; the formula does not license claiming that all browser mixing is linear. [W4]

Use WCAG 2.2 contrast requirements where applicable: ordinary text 4.5:1, qualifying large text 3:1, and applicable non-text boundaries/states 3:1. Preserve any stronger existing Theorem prose target. The candidate Calm reading profile targets 7:1 for ordinary prose; it is an authored preference beyond the minimum and cannot substitute for all accessibility checks. Record the actual foreground/background pair and relevant state. For moving/unbounded backdrops, provide a defensible local paint envelope or a named readable fallback. Finite attractive screenshots alone do not prove contrast over every possible frame. [W1]

## 7. Geometry, material, and density

**CDF12-R21 — Related geometry with honest offsets.** Separate size from corner character. Distinguish circular rounded rectangles, localized continuous corners, capsules, and stretched superellipses. Nested borders/masks/fills use a common intended outline and declared inset operation. For a circular concentric uniform inset, `innerRadius = max(0, outerRadius − inset)` is valid; do not generalize that shortcut to arbitrary continuous curves. Bound approximation error and test extreme aspect ratios.

**CDF12-R22 — Optical and interaction geometry.** Keep visible ink, clipping, layout bounds, focus bounds, and hit targets separately declared and mutually consistent. Optical padding may adjust glyph/icon placement without moving the semantic hit area. Essential targets must not overlap ambiguously or become inaccessible because the visible artifact has no frame. Coarse-pointer primary controls target at least 44 × 44 CSS px; retain WCAG 2.5.8's distinct minimum and exceptions. [W1]

**CDF12-R23 — Material is explicit.** Model fill/tint, transmission, blur, refraction/displacement, edge response, border/focus, shadow/elevation, and texture as independently inspectable contributions. Elevation follows functional layering rather than every nested container. A material change cannot silently change geometry, content authority, or input behavior. Opaque, tinted/translucent, frosted, and refractive outputs are distinct capabilities.

**CDF12-R24 — Real glass and declared fallback.** Preserve Semantic 1.1 `T-05` and Design Lab `D7`. Backdrop glass must sample the eligible actual local backdrop in the correct paint order. Refraction additionally requires measurable displacement, not just alpha or blur. Keep foreground text/control paint sharp and separate. Never sample the material's own output or unrelated later overlays. Unsupported/reduced-transparency paths use named readable fallbacks; fallback success does not close a required true-glass gate.

**CDF12-R25 — Optical quality and bounded work.** The default Expressive navigation/composer must remain a restrained translucent sheet, without the reported broad additive white perimeter. Separate effect layers during diagnosis; test uniform and moving high-contrast backdrops. Preserve geometry, clipping, local transmission, and foreground contrast. Bound sampled area, blur/displacement work, texture count/lifetime, and invalidation; no continuous screen readback or unowned animation loop.

**CDF12-R26 — Density changes arrangement, not reading ability.** Comfortable and compact density adjust gaps, insets, metadata disclosure, and control arrangement through role recipes. They do not scale down user text or force fixed row heights. Enlarged text, multiline content, and coarse-pointer interaction may require taller rows or an alternate arrangement. Explain the effective density adaptation rather than reporting an impossible compact layout as satisfied.

### 7.1 Geometry and optics calibration

Candidate ordinary-control corners start at 6–10 logical px and functional floating surfaces at 12–20, with role-specific choices recorded before acceptance. These are bounded starting ranges, not a radius assigned to every object. Existing approved shell geometry is preserved in `compat-current`. Capsule controls remain an available user choice, not the unavoidable default.

Use separate content insets and outline offsets. For text/icons near continuous corners, an authored optical inset may differ from geometric stroke inset; state its basis, bound, and script/size applicability. A mask or border that is mathematically concentric can still look uneven. Actual small-size, normal-size, extreme-aspect, and DPR captures are needed for human assessment.

Glass acceptance has three distinct witnesses: a uniform backdrop to expose unintended halos; a moving calibrated grid/checkerboard to distinguish local sampling, blur, and refraction; and the real artifact/composer/sidebar composition to assess reading and character. Disable intended edge-light/sheen/stroke in the diagnostic variant. Its body should stay uniform away from controls/shadow; displacement must track actual local motion. Optical tolerances and allowed edge envelopes are authored from a pinned reference before candidate scoring. Do not use a new universal brightness threshold as a proxy for good glass.

Native true glass remains owned by the Design Lab compositor work: correct scene-prefix access, synchronization, clipping, and lifecycle are required. This version does not approve arbitrary framebuffer access or infer GPUI backdrop support from a successful custom-pass compile.

## 8. Accessible behavior and the usable surface

**CDF12-R27 — Accessible interaction is a construction constraint.** Preserve names/roles/states, coherent reading/focus order, visible focus, keyboard actions, and simple pointer alternatives to dragging. Essential actions cannot require hover. Focused controls must remain reachable when popovers, sticky elements, or virtual keyboards appear. Apply appropriate DOM/native accessibility APIs and inspect their actual projections, not labels in a design manifest alone. [W1]

**CDF12-R28 — Motion and manipulation continuity.** Motion recipes define duration/easing or bounded spring parameters, interruption behavior, and reduced-motion projection. Maintain grip during drag and stable identity through layout transitions. Appearance changes may not reset cursor, IME composition, scroll anchor, or focused selection. Preserve meaningful progress without requiring decorative animation.

**CDF12-R29 — Full-bleed content, usable controls.** Consume the artifact host's actual stage bounds and overlay/occlusion geometry. Keep ambient scene drawing full bleed while essential controls and authored telemetry use a reachable region or explicit reveal/reposition interaction. Rectangular CSS insets are a convenience, not complete irregular-overlay geometry. Do not shrink domain coordinates or install permanent opaque gutters to solve overlay overlap. The companion surface specification owns the richer geometry/API.

**CDF12-R30 — Scoped portals and embedded views.** Popovers, menus, dialogs, detached placements, embedded artifacts, and native views receive the intended effective role/profile context. A document-root theme or child iframe default cannot accidentally override the selected scope. Unsupported styles/materials remain declared. Appearance adaptation must preserve approved isolation and host/input ownership boundaries.

## 9. Components, reuse, and platform contracts

**CDF12-R31 — Consistent component types, explicit variation.** Bind components to semantic roles and supported slots through existing registrations. Use one complete recipe for each role/context instead of incidental inheritance. Keep purposeful differences between source card, agent row, execution status, inspector, and document. Preserve full Assistant UI source-card identity, T3-inspired sidebar interior hierarchy, and retained Theorem composer/background/terminal decisions; a generic panel restyle is not equivalent.

**CDF12-R32 — Customization through public seams.** Users and extensions can choose allowed profile values, role overrides, and compatible component/placement bindings through versioned contracts. Preserve unknown optional configuration and unresolved required descriptors for recovery. Profile import is not code installation, provider activation, or a grant. Existing custom CSS remains a scoped compatibility path with explicitly limited structured editability.

**CDF12-R33 — Shared semantics, measured platform parity.** Share role vocabulary, units, profile schema, relationship meanings, service contracts, and conformance fixtures across web and Platinum. Map fonts, logical units, material capabilities, focus, accessibility, and OS behavior through actual adapters. Native text metrics and pixel output need not be identical to browser rendering. A native acceptance claim requires actual mounted GPUI evidence at the pinned dependency family; React or webview evidence is insufficient.

**CDF12-R34 — Selective upstream reuse.** Record source commit, exact subtree/file, license/notice, adaptation class, retained behavior, deliberate differences, and target owner for every imported component/pattern. Use upstream code as implementation evidence, not proof of Theorem integration. Respect component-level license boundaries. Do not absorb an unrelated application's stores, platform hooks, credentials, or execution owner merely to obtain a reusable layout.

**CDF12-R35 — Shared operations and current state authority.** Profile editing, composition changes, and semantic view actions use their current validated owners and opaque revision tokens. Group reversible changes through supported history; preserve concurrent unrelated edits. A new design graph is not a second CRDT. Appearance changes do not rewrite notebook outputs, Editor.js blocks, terminal sessions, or domain artifacts. Source reconciliation must explicitly cover current nteract/CRDT integrations where touched.

### 9.1 Selected implementation precedents

These observations justify limited patterns, not dependencies or a blanket import order:

| Source | Useful precedent | Theorem boundary |
|---|---|---|
| CodexHost `ui-dockkit`, pinned `3f4819a362df545fca16f631940707ab569a3480` | Pure layout contract distinguishes tab and content identities; normalized split tree, constrained resize, explicit operations, and host adapter. | Reuse/adapt the bounded layout model where compatible with existing placement owners. It is not a CAD scene model or intrinsically a CRDT. The inspected web subtree/package declares MIT; root licensing differs. [O1] |
| Herdr, pinned `68723d07aba8ce0413e67e716d6a81e73c5e4e39` | Native layouts and first-party/user mods share configuration seams; core work can outlive its window; local presentation and shared work differ. | Use the customization and lifecycle precedent. Its inspected shared-layout overwrite model does not replace Theorem collaboration semantics; its executable mods are not automatically sandboxed. [O2] |
| Hermes desktop, user-pinned `5a1b773be78252e3ca4a4cc826436be572bae6dd` | Live pane bodies can outlive changing layout slots; contribution identity and teardown are explicit. | Preserve expensive view lifetime and focus/visibility semantics. Do not copy Electron/webview transport as a GPUI implementation. [O3] |
| T3 scope amendment and Semantic 1.1 | Adopt coherent workflows and interior hierarchy through Theorem owners. | Keep the adopted settings experience and shared panel contracts; preserve the preferred Theorem outer surfaces. [B2, B3] |

## 10. Performance and evaluation contract

**CDF12-R36 — Bounded costs.** Relationship evaluation and invalidation must scale with affected dependencies. Reuse style/layout machinery; do not walk the full document, conversation, or artifact graph on every token, pointer move, or palette update. Publish finite expression/profile/extension limits and measured scenario budgets before candidate evaluation. Hidden views/materials release or suspend work through their owner. No baseline means the performance claim remains unmeasured.

**CDF12-R37 — Independent observations and controls.** Every criterion has an evaluator-owned fixture, an observation method appropriate to the claim, a representative rejected case, and a valid control. Production-resolved values may assist diagnosis but cannot be their own oracle. Reuse existing product stories, design oracles, accessibility surfaces, and mounted integration seams. Runner self-tests establish runner behavior only.

**CDF12-R38 — Evidence and authority are explicit.** Record candidate commit/build, spec/profile/fixture/reference revisions, adapter/runner versions, environment/font/renderer identities, time, applicability, observation kind, and status. Preserve authored, not-run, blocked, failed, passed, stale, and human-not-assessed states. Independent certification is claimed only where the evaluator/criteria/reference authority is actually protected from implementer writes; otherwise label observations reported/diagnostic.

**CDF12-R39 — Human visual and feature acceptance.** Mathematical and automated checks cannot approve aesthetic character or task suitability. Travis or an explicitly designated reviewer assesses the actual candidate against pinned references, records what works, remaining defects, and permitted deviations. Profile calibration, implementation conformance, human acceptance, and release authorization are separate decisions. No aggregate beauty score closes them.

**CDF12-R40 — Scoped rollout and completion.** Migrate by owner/surface slice with a compatibility route, reversible activation, continuity evidence, and a visible claim ledger. Complete web, complete native, complete CDF 1.1, completed T3 adoption, and completed universal surface remain separate claims. Every ledger row is accepted, explicitly deferred outside the claimed milestone, or unresolved; unknown/untested rows cannot disappear from the denominator.

### 10.1 Measurable viewport and environment matrix

All dimensions below are actual CSS layout-viewport dimensions unless stated. Record inner/visual viewport, browser zoom, device scale, text factors, pointer mode, and font resolution; image pixel dimensions alone do not establish any of them.

| Case | Size / scale | Required purpose |
|---|---|---|
| V01 | 320 × 800, DPR 1 | Reflow boundary for prose/settings/forms; reachable surrounding graph controls |
| V02 | 360 × 800, DPR 2, coarse pointer | Minimum fixture workspace; target size, overlay mode, long labels |
| V03 | 390 × 844, DPR 3, coarse pointer | Mobile composition; virtual-keyboard/visual-viewport overlay behavior |
| V04 | 768 × 1024, DPR 2 | Tablet portrait, navigation and inspector transition |
| V05 | 1024 × 768, DPR 1 | Constrained desktop, paired panes and overlays |
| V06 | 1440 × 900, DPR 1 | Reference desktop; preserved shell, reading rhythm, glass |
| V07 | 1920 × 1080, DPR 2 | Wide desktop; bounded prose width, large artifact and review layout |
| V08 | 320 and 480 px allocated panes inside V06 | Container-based decisions independent of window breakpoint |
| V09 | 1280 px viewport at 400% browser zoom, verify resulting width | Actual zoom reflow; do not infer 320 CSS px from a capture |

Run all route/overlay families at V06 and a narrow applicable context; run representative complex combinations at the other cases. Exercise light/dark and Calm/Expressive; compact/comfortable; content/UI/code scales independently; 200% text enlargement; real browser zoom; forced colors where available; reduced motion/transparency; keyboard-only and touch/pointer paths. Apply text spacing together at the WCAG values: line height 1.5 times font size, paragraph spacing 2 times, letter spacing 0.12 times, word spacing 0.16 times, where the criterion applies. [W1]

Use the actual supported browser matrix, with exact Chromium, Firefox, and Safari/WebKit product/version coverage declared before execution. Missing engines are blocked for that support claim. Native coverage declares OS, GPUI/Kit revisions, renderer backend, window logical size, and backing scales 1/2 where supported. Do not simulate native acceptance by resizing a browser screenshot.

No full Cartesian product is required. The plan must retain all mandatory scenarios and justify the selected cross-factor interactions: narrow+enlarged, glass+moving backdrop, fallback font+long localized label, density+coarse pointer, portal+scoped theme, and profile switch+active input/run.

### 10.2 Acceptance criteria

The first six cases align with the companion executable contract runner. Their checks may be delivered before a live product adapter exists. Such delivery is **authored/not-run** for product behavior. A01–A06 are broader acceptance cases: each executable probe covers only its documented subset. A passing probe cannot close the full criterion; residual procedural, integration, platform, and human subgates require their own evidence. Later cases are required integration, specialized, or human procedures; they are not implicitly covered by the first six.

| ID / requirements | Independent oracle and failure condition | Rejected case / valid control | Required evidence |
|---|---|---|---|
| **CDF12-A01** Constructive proportions/layout — R03–05, R09–11 | Independently measured mounted bounds satisfy declared equations and fallback; unused tokens, double-counted decoration, overflow, or oscillation fails. | Hard-coded inspector ignores changed fraction / valid constrained overlay at 480 px. | Fixture inputs, bounds/rounding, selected arrangement, resize trace. |
| **CDF12-A02** Complete typography/actual face — R13–15 | Actual face/weight/axes, complete recipes, baselines and wrapping match the declared fixture; family-string-only proof fails. | Missing font silently reported as Inter / separately identified fallback specimen remains usable. | Font files/face evidence, shaping environment, resolved metrics and capture. |
| **CDF12-A03** Enlargement/reflow/usable region — R16, R22, R27, R29 | V01/V08/V09 plus text enlargement/spacing retain content and reachable actions; page-wide two-axis overflow or obscured essential target fails. | Fixed-height clipped setting or hidden composer action / accessible local two-dimensional code region. | Actual viewport/zoom, scroll/target bounds, keyboard/pointer trace, capture. |
| **CDF12-A04** Resolved color/material — R17–20, R23–25 | Independent color vectors and actual composited-paint observations agree with declared space/gamut; unreadable supported paint or fabricated backdrop fails. | Contrast computed against nominal canvas only / real local scrim preserves the pair. | Color-space metadata, mapped vectors, paint capture, contrast pairs; optical subgates remain separate. |
| **CDF12-A05** Independent profile/density controls — R06–08, R26 | Change one dimension and inspect all affected/unaffected roles through independent observations; hidden font scaling or content changes fails. | Compact secretly shrinks text / spacing changes while user text factor survives. | Before/after receipts, role projections, content/draft readback, geometry. |
| **CDF12-A06** Semantic coverage/component behavior — R02, R30–31, R33 | Census joins mounted owners and role consumers, including portals; wrong component anatomy, absent binding, or unevidenced native parity fails. | Generic compact box claimed as full source card / approved Card translated to Theorem roles. | Route/component ledger, mounted captures, semantic/accessibility projection. |
| **CDF12-A07** Owner and schema compatibility — R01, R35 | Legacy payloads read through current owners; no new conflicting authority or silent version reinterpretation. | Layout import creates shadow draft store / old payload reads with explicit migration receipt. | Pinned owner map, fixture corpus, owner-level readback and migration diff. |
| **CDF12-A08** Invalid relationships and stable fallback — R03–04 | Invalid units/cycles/depth/required-feature input reject before activation; boundary fallback is deterministic. | Invalid relationship applied partially / missed preference produces an explained valid alternative. | Independent malformed cases, diagnostics, activation/state trace. |
| **CDF12-A09** Profile ancestry/reset/scope — R06–08, R30 | Resolve independent expected origins; test reset, missing parent, scoped portal and failed commit. | Reset inserts null instead of inheritance / remove override restores parent value. | Profile lineage, requested/effective origins, portal captures, failure recovery. |
| **CDF12-A10** State continuity — R08, R12, R28, R35 | Preserve owner identity, draft/IME, selection, reading anchor and active work across theme/density/placement changes. | Style change remounts editor and drops composition / deferred valid handover retains it. | Real input trace, resource/draft IDs and readback, session/execution counts. |
| **CDF12-A11** Same resource in multiple views — R12, R32, R35 | Dock/float/reopen two views; observe one resource/execution owner and independent view state. | Duplicate resource or execution on move / two views update the same resource. | Owner readback, view/placement IDs, lifecycle logs and interaction trace. |
| **CDF12-A12** Source/nav/conversation fidelity — R15, R31, R34 | Preserve Semantic 1.1 full-card, evidence and sidebar behavior, including unknown content and action access. | Missing exact evidence or title hidden for metadata / bounded source collection with truthful View all. | Existing AC suite plus changed rendered/interaction witnesses and provenance ledger. |
| **CDF12-A13** Fallback/localization/direction — R14–16 | Actual fallback and multilingual shaping remain readable; lost glyphs, wrong reading order or concealed meaningful text fails. | Assumed Latin metrics clip Arabic/CJK / declared script fallback and growth. | Delayed/absent-font runs, bidi/long-label fixtures, actual face runs and captures. |
| **CDF12-A14** Measure and rhythm — R10, R13, R15 | Measure rendered line lengths/track widths/gaps and heading association; wide artifact must not widen all prose. | Container-wide prose after table / wider table plus bounded prose track. | Independent bounds, wrapped-line samples, enlarged state, human reading assessment. |
| **CDF12-A15** Gamut/interpolation/alpha — R17–19 | Independent vectors include neutral/saturated/transparent/boundary values; mislabeled space, alpha math or silent clipping fails. | Oklch lightness used as luminance / named mapping preserves declared intent within tolerance. | Algorithm/version, reference-vector origin, mapped output, target color profile. |
| **CDF12-A16** Status/focus/color independence — R20, R27 | Accent/theme changes and forced colors retain status and focus through actual semantics/cues. | Running and blocked differ only by hue / label+icon survives monochrome. | State fixtures, accessibility tree, captures and keyboard sequence. |
| **CDF12-A17** Outline/inset/hit geometry — R21–22 | Compare independent geometry/masks and actual hit regions at DPR/extreme sizes; mismatch or overlapping essential targets fails. | Radius subtraction applied to arbitrary curve / supported outline offset with bounded error. | Geometry reference, rendered outline residual, hit probes, optical review. |
| **CDF12-A18** Density with content/input modality — R07, R22, R26 | Compact/comfortable with long text, coarse pointer and enlarged type remain functional. | Fixed 32 px row clips two lines / role grows while compact gaps remain. | Bounds, actual font factors, accessible target trace and narrow captures. |
| **CDF12-A19** Keyboard and non-drag alternatives — R27, R29 | Same movement/selection outcomes reachable by keyboard and simple pointer alternative; focus remains visible. | Keyboard-only substitute claimed to satisfy pointer alternative / Move to… and Move up/down use same owner. | Keyboard/click traces, focus/occlusion bounds, semantic state. |
| **CDF12-A20** Motion/visibility/resource lifecycle — R12, R28, R36 | Interrupt motion, hide/dispose/reopen views and inspect state/resource behavior; leaked loops or lost grip fails. | Hidden material continues unbounded work / bounded pause and coherent resume. | Frame/task/resource counters, lifecycle observations, reduced-motion capture. |
| **CDF12-A21** True glass optical mechanism — R23–25 | Moving calibrated backdrop distinguishes local blur/refraction from flat tint; self-sampling/wrong-order/clamp artifacts fail. A refractive claim additionally requires displacement. | Static simulated texture claimed as glass / actual local sampling, plus measurable displacement for the refractive variant. | Layer-isolation capture, applicable grid displacement, clip/foreground evidence, renderer-path inspection. |
| **CDF12-A22** Glass character and readable fallback — R19, R24–25, R39 | Uniform/real-artifact scenes match pinned optical envelope and human brief; broad unrequested white rim or unreadable text fails. | Token-zero edge but visible additive halo / restrained glass and separately named accessible opaque fallback. | Calibrated references, actual captures, contrast envelope, attributable human decision. |
| **CDF12-A23** Overlay geometry/full bleed — R29–30 | Actual stage/reserved regions update after resize/reveal/keyboard; ambient content may extend under chrome, controls remain reachable. | Hard-coded gutter or hidden telemetry / full-bleed scene with host-aware control anchors. | Host geometry, resize trace, hit/keyboard proof, scene/state identity. |
| **CDF12-A24** Customization/recovery boundary — R08, R32, R35 | Import/preview/cancel/restart preserve payloads, work and authority; malformed/unknown config stays recoverable. | Theme installs executable provider / scoped profile change with unchanged grants. | Migration receipts, owner readback, failed-import/recovery demonstration. |
| **CDF12-A25** Native semantic parity — R05, R24, R33 | Real GPUI specimen consumes role contract, respects native metrics/accessibility, reports unsupported effects. | Browser screenshot labeled native / actual native opaque fallback with true-glass gate still blocked. | Native build/dependencies/backend, mounted capture/input and capability report. |
| **CDF12-A26** Upstream adoption fidelity — R31, R34 | Exact source/notice and adaptation mapped to actual consumer; unrelated stores/platform assumptions not imported implicitly. | Repo-wide license guessed from root / selected subtree provenance and retained notices. | Source ledger, license files, owner map, changed behavior evidence. |
| **CDF12-A27** Performance/resource bounds — R36 | Measure declared fixed workloads on named hardware before/after; missing baseline, unbounded work or exceeded agreed ceiling fails claim. | Token count offered as frame proof / stable idle, affected-only update and bounded textures. | Workload/seed, hardware, trace, frame/CPU/memory/resource distributions. |
| **CDF12-A28** Oracle/evidence integrity — R37–38 | Missing artifacts, mismatched build, stale fixtures, self-generated expected values or fake adapter success cannot pass. | Fixture-output echo / independent rejection and valid control, missing adapter reported blocked. | Hashed report/artifacts, collection provenance, runner self-test separately labeled. |
| **CDF12-A29** Human product/design review — R39 | Actual task flows and light/dark/narrow/reference views receive attributable review; automated aesthetic assertion fails. | Agent declares visual gate passed / reviewer records candidate, decisions and remaining defects. | Review record linked to captures/build, approved deviations and open issues. |
| **CDF12-A30** Migration and scoped completion — R02, R40 | Full census, rollback/compatibility route and per-platform gates support exact claimed milestone. | Six exemplars declared interface-wide done / every required row current or explicitly outside the claim. | Final claim ledger, rollout receipts, inherited gate register and unresolved items. |

## 11. Traceability and retained obligations

No existing identifier is renumbered or retired by this version. In the following tables, **retain** means the original text and original gate remain binding within their scope; **extend** adds these requirements without replacing original acceptance. Enumerated ranges are inclusive. The original package is retained under `references/cdf-1.1/` with its historical status; it is not evidence that the present candidate passed.

### 11.1 CDF 1.1: all 103 requirement IDs

| Original IDs | Disposition / new relationship |
|---|---|
| CDF-OWN-01–04 | Retain; R01–02, R32–35; A06–07, A24–26. |
| CDF-MOD-01–04 | Retain; R01, R08, R12, R35; A07, A10–11. |
| CDF-GRA-01–08 | Extend constructive design application; R03–05, R09–11; A01, A08. |
| CDF-PRO-01–06 | Extend calibration/coverage; R06–08, R17, R26, R30; A05, A09, A24. |
| CDF-CMP-01–06 | Retain public vocabulary/slots/controller; R12, R31–32, R35; A06, A10–12, A24. |
| CDF-DOC-01–05 | Retain document integration/fidelity/isolation obligations; R01, R35; A07, A10. This spec does not close document gates. |
| CDF-SUR-01–08 | Retain adapter/lifecycle/selection/theme/resource obligations; R05, R12, R29–30, R33, R36; A11, A20, A23, A25, A27. |
| CDF-PRV-01–05 | Retain provider/native-source ownership unchanged; R01, R12, R35; original G09/G10 evidence still required. |
| CDF-APP-01–06 | Retain project/source/export/upgrade contracts; R01, R08, R32, R35; original export/rebuild proof still required. |
| CDF-OPS-01–06 | Retain shared semantics, concurrency, history, tooling, autonomy; R01, R08, R35; A07, A10, A24. |
| CDF-LIF-01–07 | Retain packaging/build/preview/activation/recovery; R08, R32, R40; A24, A30. |
| CDF-TGT-01–06 | Retain independent/connected/Tauri portability; R01, R33, R40. Native product parity is a separate claim. |
| CDF-ISO-01–04 | Retain authority/isolation/recovery; R01, R30, R32; A24. |
| CDF-EVD-01–04 | Extend evidence/coverage; R37–40; A28–30. |
| CDF-PER-01–02 | Extend measured workload/invalidation; R36; A20, A27. |
| CDF-T3-01–03 | Retain owned fork, composition, runtime owner; R01, R31, R34–35; A07, A12, A26. |
| CDF-T3-04–05 | Retain placement/resource/lifecycle independence; R12; A10–11. |
| CDF-T3-06–09 | Retain canonical documents, bounded editor interoperability, draft scope and one submission; R01, R08, R35; A07, A10. |
| CDF-T3-10–13 | Retain streams/reconnect, exact approvals, capabilities and reference identities; R01, R12, R35; original absorption cases remain required. |
| CDF-T3-14–18 | Retain saved compositions, rendering isolation, rich-part fidelity, portable boundary and existing product paths; R12, R31–36; A11–12, A20, A24, A27. |
| CDF-T3-19–22 | Retain open-extension proof, incremental cutover, interaction/appearance continuity and honest evidence; R31–40; A24–30. |

CDF decisions `D01`–`D20`, framework gates `G01`–`G14`, absorption gates `AG01`–`AG06`, and scenarios `CDF-AT-01`–`CDF-AT-22` remain distinct and retained. Original phases `F0`–`F5` remain framework planning references. The T3 amendment's P0–P5 program continues to supersede conflicting A0–A4 adoption order; this version does not restore the older transcript-first sequence.

### 11.2 T3 amendment, Semantic 1.1, and Design Lab

| Original IDs | Disposition / mapping |
|---|---|
| CDF-SHL-01, CDF-SHL-03 | Retain complete adopted settings/workflow priority; R01–02, R31, R40. |
| CDF-SHL-02, CDF-SHL-04, CDF-SHL-06 | Retain preferred surfaces, rich conversation and document/editor decisions; R01, R15, R31, R35. |
| CDF-SHL-05, CDF-SHL-07 | Retain open panel and product-service owners; R12, R32, R35. |
| CDF-SHL-08–10 | Retain distinct web/GPUI/Tauri/theme/evidence scope; R06, R33, R38–40. |
| Semantic C-01–07 | Retain active-product, canonical-owner, meaning, bounded representation and stable streaming policy; R01–05, R31, R35–36. |
| Semantic S-01–07 | Retain full-card, media/fallback, fit, bounded collection, inspection, identity and exact-evidence requirements; R15–16, R31; A06, A12. |
| Semantic M-01–05 | Retain trusted media/acquisition/storage/lifecycle requirements; R01, R36; original media acceptance remains independently required. |
| Semantic N-01–06 | Retain floating shell/separate rail and sidebar interior/behavior/density; R10–12, R22, R26–31; A03, A12, A18–19. |
| Semantic N-07 | Extend host-aware usable-region application; R29; A03, A23; companion surface owns richer contract. |
| Semantic T-01–05 | Extend explicit recipes, scales, rhythm, readable paint and real-backdrop optical quality; R13–25; A02–04, A13–17, A21–22. |
| Semantic P-01–02 | Retain bounded composition and visibility-controlled acquisition; R36; A20, A27. |
| Semantic V-01–04 | Retain provenance, evidence matching, human fidelity and bound evidence; R34, R37–39; A26, A28–29. |
| Semantic AC-01–26 | Retain all original cases; CDF12 cases supplement them. No media or source-fidelity closure is inferred from a global style check. |
| Design Lab D1–D5 | Retain native Lab-first, shared meaning, constructive patterns, common authoring program and explicit inference; R03–08, R33, R39. |
| Design Lab D6–D7 | Retain exact native integration and separately evidenced true glass; R23–25, R33; A21–22, A25. |
| Design Lab D8–D9 | Retain safe customization and expressive freedom within invariants; R07–08, R32, R35, R39. |

Semantic Design's amendments to earlier `ENV-01–03`, `TYP-01–07`, `COL-01–07`, `SPC-01–07`, and `ARC-01–06` remain as recorded in that specification. In particular, the scoped amendment to `TYP-02` remains explicit role consistency, not universal assistant/input equality. No older uninspected requirement is silently revived.

## 12. Rollout and completion

| Slice | Work | Exit evidence |
|---|---|---|
| C12-P0 — Reconcile and measure | Pin current Theorem-UI/engine/Platinum owners; copy current profile corpus; enumerate routes/overlays; record existing behavior and actual fonts; fix candidate fixtures/budgets. | R01/R02 owner map and census; no inferred deployment status; baseline captures and source pins. |
| C12-P1 — Shared relationships and profiles | Extend existing resolver with typed missing relationships and explainability; preserve compatibility; use real settings, row, composer and source consumers. | A01–09 relevant cases; existing settings persistence/adoption gates preserved. |
| C12-P2 — Reading and functional chrome | Migrate typography, rhythm, colors, target geometry and materials across navigation/chat/settings/overlays while preserving active drafts and operations. | A10–19, A21–24 applicable evidence; source/media requirements still separately tracked. |
| C12-P3 — Product-wide consumers | Apply role/profile contracts to Notes/notebooks, Agents, Harnesses, terminal host, diff/review, artifacts and graph controls; reconcile same-object presentations. | Complete route ledger; A06/A11/A20/A23/A26/A27; missing surfaces remain visible. |
| C12-P4 — Native projection | After native Lab prerequisites, project the shared contract into actual Platinum GPUI specimens and progressively adopted product roles. | A25 plus native continuity/accessibility/material gates. Web progress is not native proof. |
| C12-P5 — Calibrate and accept | Review actual tasks and visual character; resolve defects, document bounded deviations, verify recovery and supported environments. | A28–30 and exact scoped completion statement, with all inherited unmet gates retained. |

These slice names are local to CDF 1.2; they do not renumber the T3 product program. Work may proceed across independent owners after C12-P0, but claims follow actual integrated evidence. Avoid a whole-application stylesheet flip before consumers are mapped. Use the existing release/activation process; this authored specification does not itself authorize deployment.

An interface-wide web claim requires every in-scope ledger row to consume the contract and satisfy its applicable automated, procedural, and human criteria on the same candidate. A partially migrated product is a valid milestone when named precisely. Spec review, runner self-tests, product conformance, human acceptance, and release approval must never be collapsed into one green status.

## 13. Sources and evidence boundaries

### Baselines and supplied visual references

- **B1:** [CDF 1.1](references/baselines/SPEC-THEOREM-COMPOSABLE-DESIGN-FRAMEWORK-1.1.md), including original requirement/gate inventory and source-owner map. Historical source observations are not current execution evidence.
- **B2:** [T3 product-scope amendment](references/baselines/AMENDMENT-CDF-1.1-T3-PRODUCT-SCOPE.md).
- **B3:** [Semantic Design 1.1](references/baselines/SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1.md), pinned Theorem-UI source `90b21a3b1df6130f4633ac37f112e15cae9573a2`; current review found the same main pin. No live build was tested for this document.
- **B4:** [Design Lab and Pattern Language 1.0](references/baselines/SPEC-THEOREM-DESIGN-LAB-1.0.md). Its native dependency pins are historical; reconcile the selected current GPUI/Kit family.
- Supplied [current dark canvas](references/current-canvas-dark.webp), [current light canvas](references/current-canvas-light.webp), [CADrs reference](references/cadrs-reference.webp), [TouchDesigner reference](references/touchdesigner-reference.webp), and [earlier Theorem node canvas](references/original-node-canvas.webp). They establish visual intent and comparison context, not CSS viewport, exact font, scene topology, deployed revision, or optical mechanism.

### Primary technical sources

- **W1:** [WCAG 2.2](https://www.w3.org/TR/2024/REC-WCAG22-20241212/), especially 1.4.3/4/10/11/12, 2.1.1, 2.4.7/11, and 2.5.7/8. Apply each criterion's scope/exceptions. This focused suite cannot certify whole-product conformance by itself.
- **W2:** [CSS Fonts Level 4](https://www.w3.org/TR/2026/WD-css-fonts-4-20261203/). Source of font selection/variation/metrics concepts; implementation support must be tested in actual targets.
- **W3:** [CSS Color Level 4](https://www.w3.org/TR/2026/CRD-css-color-4-20261207/). Source of color-space, interpolation, gamut, and conversion distinctions. Theorem's chosen mapping algorithm must be separately named.
- **W4:** [Compositing and Blending Level 1](https://www.w3.org/TR/2024/CRD-compositing-1-20240321/). Source-over and compositing terminology; actual renderer spaces remain explicit.
- **F1:** [Inter](https://rsms.me/inter/), primary font project; pin actual selected release/files and notices at implementation.
- **F2:** [JetBrains Mono](https://www.jetbrains.com/lp/mono/), primary font project; same artifact/notice requirement.
- **O1:** CodexHost [contract types](https://github.com/BytePioneer-AI/codex-host/blob/3f4819a362df545fca16f631940707ab569a3480/apps/web-ui/packages/client/ui-dockkit/src/contract/types.ts), [constraints](https://github.com/BytePioneer-AI/codex-host/blob/3f4819a362df545fca16f631940707ab569a3480/apps/web-ui/packages/client/ui-dockkit/src/engine/constraints.ts), [adapter](https://github.com/BytePioneer-AI/codex-host/blob/3f4819a362df545fca16f631940707ab569a3480/apps/web-ui/packages/client/ui-dockkit/src/contract/adapter.ts), and [web-subtree license](https://github.com/BytePioneer-AI/codex-host/blob/3f4819a362df545fca16f631940707ab569a3480/apps/web-ui/LICENSE).
- **O2:** Herdr [layout](https://github.com/herdrdev/herdr-app/blob/68723d07aba8ce0413e67e716d6a81e73c5e4e39/src/layout.rs), [mod/API contract](https://github.com/herdrdev/herdr-app/blob/68723d07aba8ce0413e67e716d6a81e73c5e4e39/api/herdr.d.ts), and [license](https://github.com/herdrdev/herdr-app/blob/68723d07aba8ce0413e67e716d6a81e73c5e4e39/LICENSE).
- **O3:** Hermes [keep-alive pane implementation](https://github.com/NousResearch/hermes-agent/blob/5a1b773be78252e3ca4a4cc826436be572bae6dd/apps/desktop/src/components/pane-shell/tree/renderer/keep-alive-panes.tsx) and [contribution contract](https://github.com/NousResearch/hermes-agent/blob/5a1b773be78252e3ca4a4cc826436be572bae6dd/apps/desktop/src/contrib/types.ts).

**Current completion statement:** specification and acceptance criteria authored; product cases not run. No frontend refactor, native glass repair, migrated profile, deployed component, or human visual acceptance is claimed. The acceptance support files accompany this contract and must report their own exact validation scope.
