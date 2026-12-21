# Theorem-UI: Semantic Composition, Source Previews, and Navigation

**Specification ID:** THEOREM-UI-SEMANTIC-DESIGN
**Version:** 1.1 (proposed targeted amendment)
**Date:** December 9, 2026, America/Detroit
**Status:** Proposed implementation baseline; v1.1 adds artifact-aware optical materials and overlay reachability. New requirements and acceptance criteria are authored, not implemented or assessed.
**Product:** [Theorem-UI](https://github.com/Theoremrs/Theorem-UI), the active TypeScript interface
**Source baseline:** `90b21a3b1df6130f4633ac37f112e15cae9573a2`
**New view policy:** `theorem-semantic-composition-v1`
**Relationship:** Addendum to the existing Interactive Responses and Composable Appearance specifications, with explicit amendments below. Version 1.1 preserves all v1.0 requirements and adds N-07, T-05, F-GLASS, AC-25 and AC-26 following the December 9 Pass 6 coastal kelp-reef capture. The semantic-composition view policy identifier remains unchanged; this amendment does not alter its template-selection semantics.

## 1. Intended experience

Theorem should make a response easy to read, understand, inspect, and continue working with. Its presentation should reflect what each part of the response means. A comparison, an explanation, a source collection, and an ongoing operation have different reading tasks and should receive suitable presentations within the same conversation.

The immediate visible outcome has three parts:

1. **Web sources use the actual image-led Assistant UI Link Preview card.** The substantial image, site identity, title, description, and restrained treatment are central to the request. Placing the existing compact metadata boxes in a grid does not satisfy it.
2. **The sidebar gains the interior clarity of the referenced T3 sidebar.** Search, thread entries, project headers, status, typography, and spacing should form a coherent hierarchy. Theorem retains its floating glass navigation, distinct mode rail, and full-bleed artifact underlay.
3. **Composition follows semantic rules as well as geometric rules.** The system preserves meaning, provenance, required actions, and visual intent before optimizing arrangement. It uses reviewed representations, measurable relationships, and human evaluation of the actual result.

The first reference is the user's December 8 image of the Assistant UI **Card** preview for Open Canvas. The T3 references establish interior navigation hierarchy and the ability to mix prose, code, lists, and artifacts; they do not establish Theorem's outer shell or require T3's engineering-oriented heading frequency. \[U1–U7, R1–R4]

### 1.1 User tasks that determine success

| Task | Successful experience |
| --- | --- |
| Read an answer that used web research | The narrative remains readable; a small collection of recognizable, image-led sources supports it. |
| Decide whether to open a source | Title, publisher/site, relevant description, and available media provide enough context without opening an inspector. |
| Check a claim | A discoverable evidence control opens the correct source, retained version, and passage when those exist. |
| Find or organize a conversation | Search and thread rows are easy to scan; existing project membership, pins, forks, and movement work. |
| Work on an artifact | The artifact occupies the underlying full canvas; the navigation floats above it and modes remain accessible. |
| Read a mixed response | Prose, comparisons, procedures, code, sources, and progress each receive an appropriate treatment without losing their relationship. |
| Enlarge text or narrow a pane | Content reflows, controls remain reachable, and the reading position and draft survive. |

### 1.2 Scope

This specification covers the conversation reading surface, source collection and inspection, preview-media delivery contract, sidebar interiors, shell invariants, semantic composition policy, component provenance, and focused acceptance evidence.

The active implementation target is **Theorem-UI**. Theorem Web and AGPUI are retired projects and are not implementation targets. The existing Assistant UI runtime, Base UI primitives, Theorem SDK, appearance system, and relevant domain owners remain the foundation. This specification does not commission a replacement chat runtime or a cross-platform renderer.

The separate bounded-storage and Neon/S3 reliability effort remains a dependency at the media-storage boundary. This document neither changes that effort's acceptance criteria nor claims to fix the reported OOM. A UI or media change must honor its memory and storage contracts.

## 2. Evidence baseline and limits

The repository's local `origin/main` and remote `main` both resolved to the pinned source baseline during this preparation. Inspection was read-only. That establishes source behavior, not the revision currently deployed at theorem.rs. No live computed-style, browser performance, or new product acceptance measurement is claimed here.

| Observed evidence | Design implication | Source |
| --- | --- | --- |
| `CitationSources` uses a vertical flex collection; `SourceSlot` forces `layout="compact"`, omits image/favicon props, and appends evidence/action stacks. | Component fidelity, collection composition, and disclosure must all change at this owner. | \[E1] |
| The local LinkPreview is an installed, adapted Assistant UI component and already supports a full Card variant. | Reconcile the adaptation and consumer instead of inventing another generic card. | \[E2, E9] |
| The completion record documents deliberate suppression of publisher-controlled browser media requests. | Preserve the privacy property while adding a successful trusted-media path. This is not evidence of an actual privacy incident. | \[E8] |
| The user's source screenshot visibly includes literal entity/markup syntax in preview passages and repeated persistent secondary actions. | Normalize display snippets separately from exact evidence and move detail into accessible inspection. | \[U1] |
| Current appearance source declares assistant prose at 17/27, human prose at 16/26, and composer text at 16/24 in its default reference environment. | Verify actual rendered recipes; do not diagnose a font regression from screenshot scale or blindly restore an older size. | \[E10] |
| Canonical response blocks and response-style preferences already exist. | Extend those seams and preserve their identity and revision provenance. | \[E5, E6] |
| Sidebar organization owns dnd-kit integration alongside Assistant UI thread primitives. | Keep Theorem's movement semantics and state; adapt T3's presentation. | \[E3, E4] |
| Existing design oracles cover typography, color, spacing, continuity, and a second composer composition. | Add semantic and collection criteria to the same verification system. Existing composer-composition checks do not prove source-layout quality. | \[E7, E11] |

The earlier source stack and compact variant should be described as the inspected implementation. The available evidence does not establish that a previously shipped grid or full-media design later regressed. Similarly, a visual complaint about typography is valid without proving that every typography token reverted.

## 3. Decisions and reconciliation with previous specifications

The user's latest design decisions take precedence over earlier conflicting presentation choices. Existing requirement identifiers remain traceable; they are not silently renumbered or erased.

| Existing owner or obligation | Disposition in this addendum |
| --- | --- |
| Interactive Responses N3/N5: response framing and link preview | Amend the compact default: the full image-led Card is the preferred research-source presentation. Token translation must preserve the approved reference's character. |
| N4 and O3/O4: citation inspection, exact passages, source identity, keyboard access, Add to context | Retain. Change disclosure and composition while preserving these outcomes. |
| November 19 follow-up: full previews, no source chips, one preview per distinct source | Retain full-source access and preview availability. Amend initial display to a bounded subset with a truthful total and View all. Every distinct source remains reachable; overflow is not deletion. |
| O5/O6 and N7: browser evidence, human fidelity review, stories and ledger | Retain and extend. Historical CI results do not close the new visual gate. |
| N6: evidence chart/table | Preserve the later owner-approved original Theorem chart design. This spec does not restore an already superseded library renderer. |
| ENV-01–03 | Retain reproducibility, font evidence, and independent observation. |
| TYP-01, TYP-03–07 | Retain actual recipe application, independent scales, reading measure, readable previews, rhythm, and text resilience. Adapt the numerical role mapping as specified in section 10. |
| TYP-02: exact assistant-prose/editor equivalence | Explicitly amend for this policy to **consistency within declared semantic text roles**. Assistant prose and human input may have intentionally different recipes. This is a proposed product-policy change, not a claim that the old equality check passed. |
| COL-01–07 | Retain applicable contrast, paint resolution, focus, and color relationships. Calm's required opaque materials apply to Calm; they do not replace expressive glass globally. |
| SPC-01–07 | Retain fit, alignment, spacing, width conservation, target geometry, and reflow. Add pane-aware source composition. |
| ARC-01–06 | Retain appearance isolation, behavior reuse, portal scope, settings, draft/focus/IME/selection/reading-anchor continuity. |

### 3.1 Requirement language and authority

“Must” describes a mandatory product contract or an explicitly cited applicable standard. “Target” describes a versioned design choice requiring calibration. “Diagnostic” describes a measurement that helps review and cannot independently establish acceptance.

Standards, product contracts, targets, and diagnostics remain distinct. Evidence also remains distinct: source inspection, tokens, fixtures, rendered browser observations, interaction traces, and human judgment answer different questions. An attractive screenshot cannot prove persistence; passing token arithmetic cannot prove rendered readability.

There is no overall beauty score that can offset missing evidence, unreadable text, the wrong component, or a lost draft.

## 4. Semantic composition architecture

### 4.1 Preserve the existing owners

**C-01 — Active product and scope.** Implementation must target the active TypeScript Theorem-UI and honor the scope and shell decisions in this document.

**C-02 — One owner for each kind of state.** The design must reuse the existing canonical owners. A new presentation may not introduce a competing thread store, response-block identity, citation database, response-style preference hierarchy, or editor submission path.

| Concern | Existing integration seam | Required treatment |
| --- | --- | --- |
| Message/source composition | `thread.aui.tsx`, `citation-sources.tsx` | Preserve message-level source ownership; do not duplicate the same collection in individual citation parts. |
| Source and retained-passage identity | `src/lib/theorem/citations.ts` and SDK evidence operations | Use owner identity, versions, spans, and ambiguity handling. |
| Response blocks | `response-blocks.tsx` and `theorem-response_blocks` | Preserve owner-issued block/message/part IDs, immutable revision and content identity, order, canonical Markdown, and Xanadu selection/trace/drag. |
| Rhetorical style | `response-styles.ts` and `theorem-response_style` | Reuse conversation > project > account > builtin selection and actual revision provenance. |
| Existing structured views | `ui.present` / `ui.view` and the existing generative component registry | Reuse reviewed typed components and their validation; do not create an unrestricted second generative renderer. |
| Navigation | `ContextPanel`, `OrganizedPanel`, `ThreadRow` | Adapt presentation around the existing Theorem state, Assistant UI primitives, and dnd-kit operations. |
| Appearance and verification | Existing appearance recipes, settings, oracle registry, stories | Extend semantic roles and criteria; do not fork a second theme system. |

The current block `kind` is chiefly a syntactic Markdown category, not a rich semantic-intent API. Current source also does not establish a complete partial-block coverage validator. Unknown or partially invalid block sets require explicit handling before new composition can claim complete semantic preservation. Optional future representation metadata must be added through a versioned owner contract; this document does not assert that such fields already exist. \[E5, E6, E12]

### 4.2 Separate authoring, representation, arrangement, and appearance

**C-03 — Semantic preservation.** A view change must preserve facts, qualifiers, units, meaningful order, citation associations, canonical text, identity, and required actions. It may change arrangement and disclosure. It may not silently rewrite authored meaning or manufacture evidence.

The conceptual sequence is: the author supplies content and explicit structure; the view identifies supported typed sections; a policy chooses a reviewed representation; layout fits it into the available pane; appearance resolves typography, color, spacing, and materials. This is a separation of responsibility, not a requirement for a new database or universal intermediate language.

For current canonical blocks, retain their IDs and revision identity. For provisional streaming text or legacy messages without block identity, retain the existing honest Markdown fallback. Do not create durable IDs from array positions, display text, or guessed hashes. If a malformed or incomplete structured block set would omit canonical content, render a complete canonical fallback or use an owner-defined recovery; never quietly display only the surviving fragments as a complete response. Fallback text must not receive invented trace identities.

**C-04 — Section-specific representation.** Select presentation from explicit typed data, existing validated component contracts, or unambiguous authored structure. A message can combine several representations. Ambiguous prose remains prose.

| Content or task | Initial representation | Meaning that must survive |
| --- | --- | --- |
| Explanation, discussion, qualification | Prose with coherent paragraphs | Wording, order, emphasis, uncertainty, and inline citations |
| Explicit comparison with common attributes | Existing table or reviewed comparison view | Subject/attribute associations, units, unknown values, and source support |
| Ordered procedure | Ordered steps | Sequence and dependencies; no aesthetic reordering |
| Unordered alternatives or enumerations | Appropriate ordinary list; cards only when items have real card-worthy structure | Membership and any stated grouping; no fabricated summaries |
| Web sources | Full LinkPreview cards in the collection defined below | Destination, identity, evidence relationships, and order |
| Exact quotation or retained passage | Quote/evidence presentation | Exact source version and retrievable bytes; normalization is display-only |
| Code or diff | Existing code/diff renderer | Literal text, language, copy behavior, and reachable overflow |
| Chart or record data | Existing validated chart/table components | Values, units, series/column identity, provenance, and data alternative |
| Operation progress | Existing compact activity/status component | Actual lifecycle, chronology, failures, and completion state |
| Artifact | Existing artifact surface or reference | Canonical artifact identity, selected version, and current user work |

A numeric list is not automatically a comparison. A card layout is not automatically suitable for prose. A missing value remains unknown; the renderer must not infer it to fill a cell. Existing canonical Markdown remains available for copy/export, with the established handling of actual structured parts. Rich presentation must not make an answer uncopiable.

### 4.3 A bounded mathematical policy

**C-05 — Deterministic, bounded selection.** The initial implementation must select from a finite, reviewed, versioned template set. It must not call a model or run a general layout optimizer on every render or token update.

Let x be typed content, p the effective user/task policy, w the usable pane width, and s interaction state. For the applicable template set R, define:

$$
A(x,p,w,s)={r\in R:\text{all applicable semantic, access, fidelity, and continuity invariants hold}}.
$$

Only members of A are candidates. The full-card requirement is an invariant for the relevant source collection; a compact text card does not become eligible merely because it fits more items.

Choose deterministically in this order: honor an explicit supported user/author choice; apply the content-type policy; choose a fitting reviewed arrangement; preserve the current stable arrangement when alternatives are equivalent. Compare diagnostic tradeoffs only within the admissible set. If no rich template is admissible, use the complete established fallback and record the unmet rich-presentation obligation in engineering evidence. Do not hide content to claim success.

The following relationships make mathematics useful beyond geometry:

| Relationship | Measurement or invariant | Authority |
| --- | --- | --- |
| Semantic completeness | An independently authored fixture inventory of facts, qualifiers, units, steps, citations, and actions remains correctly accessible. | Contract within the declared typed fixture domain; not a universal language-equivalence proof. |
| Provenance integrity | Every evidence affordance resolves to the expected source/capture/passage identity and status. | Contract, checked against fixture manifest and owner readback. |
| Representation compatibility | Input satisfies the selected template's preconditions, including common attributes for a comparison and explicit order for a procedure. | Contract. |
| Information scent | Title, site, and primary action are available before inspection; task review tests whether the user can choose the intended source. | Field availability is a contract; discoverability is human review. |
| Inspection effort | A visible source's evidence opens in one explicit activation; overflow adds at most the View all step. | Product contract for the entry path; subsequent passage selection may be necessary. |
| Redundancy and hierarchy | Record repeated labels, persistent secondary controls, and competing emphasis in a fixed fixture. | Diagnostic; reducing counts cannot remove useful meaning. |
| Attention continuity | Focus, selection, inspector identity, draft, and logical reading anchor survive updates. | Interaction contract. |
| Rhetorical density | Heading density, paragraphs per section, and repeated lead-ins on a declared writing corpus. | Diagnostic plus human judgment; no universal ideal ratio. |
| Spatial fit | Required card width, column count, pane budget, overflow, and text wrapping. | Contract and calibrated targets, with user enlargement taking precedence. |

For typed fixtures, semantic coverage can be reported as the fraction of independently specified obligations satisfied. Each obligation must include the correct association and accessible path, not just a token's presence in a hidden node. All mandatory obligations must pass; a high average cannot compensate for one altered unit or misattributed quotation. Free-form prose fidelity primarily relies on preserving the canonical content and reviewing authored transformation rules, not pretending that set overlap proves equivalent meaning.

Any later learned selection may propose candidates or profile changes inside these boundaries. It cannot redefine mandatory criteria, acceptance references, or its own evaluation denominator. Introducing such a learner is future work, not a dependency for this specification.

### 4.4 Rhetoric and streaming

**C-06 — Rhetorical policy belongs to authoring.** Normal chat should use headings when they help navigate a meaningful change of subject, not at a fixed paragraph interval. Research and engineering responses can use stronger structure when the task benefits. Implement this guidance through the existing response-style/framework system and preserve its precedence and revision provenance. The renderer must preserve existing authored headings and not conceal them with CSS to satisfy a density metric.

**C-07 — Stable progressive rendering.** Once a user can read or interact with a block, late metadata, images, status, or additional sources must not arbitrarily reorder it, replace focused controls, close inspection, steal scroll, or remount the editor. A provisional Markdown section must not repeatedly jump between prose, cards, and tables as tokens arrive. Settle representation at a supported stable boundary. User-requested resize, expansion, sorting, or view change may reflow content while preserving logical identity and focus.

## 5. Source card and collection design

### 5.1 Component fidelity

**S-01 — Full-card identity.** Research-source previews must use the Assistant UI LinkPreview Card as the reference component. The substantial lead image sits above the text when approved media is available. Site identity is secondary to a readable title; the description provides concise context. One restrained surface encloses the composition. The exact character of the user's supplied reference must survive Theorem token translation. \[U3, R1, R2]

Adopt or reconcile the existing installed component with the pinned upstream source rather than introduce a look-alike component with unrelated behavior. Maintain a short adaptation record: upstream revision, local owner, changed tokens, behavior differences, and reasons. Use complete scalable Theorem text recipes; fixed upstream pixel sizes are reference implementation details, not permission to defeat user scaling.

The default research-source presentation must not become Compact solely because more compact cards fit. Compact remains a possible explicitly specified dense secondary context; its use there cannot substitute for acceptance of the primary collection.

**S-02 — Honest media and fallback states.** Approved available images and favicons must actually appear through the production path. Missing, denied, or failed media receives a deliberate text-only/initial fallback. Do not synthesize publisher imagery, marks, descriptions, or retained-capture status. A single sample image hard-coded into a story is not a successful integration.

Use a 16:9 lead-image region as the initial full-card contract. Crop as the reference does, without changing the canonical media or hiding information required to understand a meaningful image. Decorative thumbnails may have empty alt text; meaningful imagery requires actual useful alternative text, not an invented description. Images that carry essential content must remain available through an appropriate existing full-media path where one exists; otherwise provide a supported accessible full-media path as part of the implementation. Do not claim that this path already exists for every preview source.

Resolve metadata and media state as early as the bounded acquisition contract permits. Reserve the expected image region while that media is pending. A terminal missing-image state may collapse that region once; compensate the logical reading anchor. If the affected control is focused or its evidence is open, defer a disruptive collapse until that interaction ends. A spinner or blank image skeleton may not persist indefinitely. This is an explicit stability adaptation to upstream failure behavior.

### 5.2 Collection policy

**S-03 — Fit the pane.** Source composition must use the source region's actual available content width, including split-pane and inspector effects. Viewport width alone is insufficient. Keep logical order in DOM and visual order. Use an ordinary semantic list of source articles/links; a CSS grid does not require the ARIA grid interaction model.

Initial policy parameters are targets to validate with the pinned fixture and actual fonts:

| Parameter | Initial policy | Interpretation |
| --- | --- | --- |
| Preferred minimum card width m | 16rem at default content scale | Scale the constraint with effective card-text size; allow a single narrower card when the pane requires it. |
| Preferred maximum card width | 24rem at default content scale | Preserve a readable card rather than stretching one source across an entire wide pane. |
| Gap g | Existing spacing token corresponding to 12 CSS px at default root | One shared collection gap, not ad hoc margins on each card. |
| Columns | 1–3 | Fit content first; use at most three columns in this reading context. |
| Alignment | Logical inline-start of the reading region | Expanded source collections may use a declared wider track without widening ordinary prose. |
| Packing | Regular row grid | No masonry or image-driven order changes. |

For n > 0 sources, the initial column calculation is:

$$
c=\min\left(n,3,\max\left(1,\left\lfloor\frac{W+g}{m+g}\right\rfloor\right)\right).
$$

W is the collection's usable width after its own padding. Measure the final rendered result, not merely the formula. If typography, enlargement, or a translated title needs more width, choose fewer columns or increase height. Do not shrink text to force the formula's nominal count. With no sources, render no empty collection. Use explicit local width constraints so a short final row does not inflate each card.

**S-04 — Bound the initial collection; preserve the full set.** Initially show at most two rows: min(n, 2c) cards, hence two, four, or six depending on the pane. Show the true available source count and a clearly named View all sources action when anything is folded. If a backend total exceeds the loaded set, distinguish loaded from total; do not pretend a partial fetch is complete.

View all opens an inline expanded collection or the existing source inspector, selected consistently for the applicable pane. It preserves order and makes every distinct source and evidence association reachable. Use bounded paging/virtualization for large sets; first expansion must not eagerly fetch or decode all media. A keyboard user can reach later sources and return to the originating control. An inline narrow view may use one column; the defect to prevent is an unbounded default stack, not the existence of one-column reflow.

The source list's membership and visible order stabilize when first disclosed. On resize, recompute columns without removing the currently focused or inspected item; temporarily retain that item beyond the ordinary visible cap if needed. Newly streamed sources append in the declared owner order. If an owner explicitly revises ranking, preserve the current interaction and apply the new ordering at a safe boundary with the owner revision recorded.

### 5.3 Evidence and identity

**S-05 — Separate opening from inspection.** The title/card opening affordance navigates to the source. A distinct Evidence action opens the matching inspection surface. Give it a source-specific accessible name. It must be discoverable at rest and by keyboard or touch, not available only on hover. Keep it in a restrained sibling action region outside the full-card link's hit area; no nested buttons inside a link and no click-swallowing overlay.

The default card must not repeat the entire provenance, every passage, Copy, Add to context, and byte-range stack beneath itself. The inspector owns those details. Preserve available Copy passage, Add to context, Open retained capture, version, source status, and distinct passage choices. Preserve current authentication and serialization limits. An unavailable or ambiguous capture remains honestly unavailable/ambiguous while source navigation and other permitted operations continue to work.

Preserve the current lazy retained-body boundary: rendering a card, hovering, resolving metadata/media, and opening the ordinary metadata inspector must not fetch retained page bodies. Exact retained bytes load only after the explicit Open retained action, through the SDK with durable thread/message/part identity. Do not construct object-store URLs or eagerly hydrate captures to populate the inspector. Copying an already supplied passage uses its existing exact bytes without fetching an entire retained body. \[E1]

**S-06 — Preserve source order and evidence identity.** The presentation must not silently rank image-rich publishers above more relevant sources. Initial membership follows the owner-provided order. Presentation grouping may merge repeated appearances of the same owner-identified source, but URL equality alone does not authorize merging distinct captures, versions, or passages. Inspector details must preserve every association and distinguish versions. A same-URL/two-version fixture is mandatory.

**S-07 — Separate display text from exact evidence.** Preview titles/descriptions/snippets must be human-readable and must not leak provider transport markup such as literal escaped emphasis tags or entity syntax when those represent formatting. Use format-aware decoding/parsing and safe text rendering; do not execute publisher HTML. Preserve intentional literal code as literal code. Exact retained bytes, capture identity, and source offsets must remain unchanged, with tests that compare them independently. Display cleanup must not rewrite the evidence store or the exact copy operation.

## 6. Preview media: preserve the look and the privacy boundary

The privacy issue is a browser contacting a publisher-controlled image/favicon endpoint merely because a conversation is viewed. That endpoint can observe the request, including IP and timing; referrer suppression alone does not remove that disclosure. Current upstream Assistant UI exposes an `imageOrigins` allowlist, enabling a trusted owned-media origin without allowing arbitrary publishers. \[R1, R2]

**M-01 — Trusted delivery.** Passive preview rendering must fetch media only from explicitly configured owned delivery origins or bounded application-created resources with equivalent policy. Resolve owner-validated media references to the approved delivery route; an arbitrary model-supplied same-origin URL is not an approved media reference. Do not use the wildcard origin option. The browser must not contact arbitrary publisher endpoints through image, favicon, CSS background, preload, or redirect behavior. The final delivery endpoint must not redirect the browser to the publisher. Intentional source navigation is a separate user action.

**M-02 — Bounded acquisition.** Resolve and acquire media server-side through an existing qualified fetch/media owner or a small bounded extension to it. Preserve public-network-only resolution, per-hop redirect checks, deadlines, response size limits, content-type validation, and cancellation. Do not forward user session cookies, credentials, or conversation identifiers to publishers. Do not turn the service into a general authenticated-URL fetcher or public open proxy. The existing HTML-preview bounds remain in force; image bounds are additional. \[E13]

The lifecycle separates metadata discovery from new payload work. Bounded research/metadata processing may record candidate media descriptors and perform cache lookups for the result set. New thumbnail downloads, transforms, and browser decodes require the visible/lookahead demand window defined by P-02; a 200-source result must not trigger 200 server-side image downloads. An already available asset from a separately bounded research capture may be reused. Cache reuse should avoid repeated publisher acquisition on ordinary reopening, subject to expiry and access rules.

A cold or expired demanded asset may require server acquisition under the same policy. State this limitation accurately: a publisher can still observe acquisition timing and a unique resource URL can be correlatable. The requirement removes direct passive viewer requests; it does not promise perfect anonymity.

**M-03 — Explicit resource ceilings.** Media work must have finite admission, wire-byte, decoded-pixel, execution-time, output-size, and cache budgets. A Content-Length check alone is insufficient. Streaming byte limits and decode isolation must enforce the ceilings even when metadata lies. Admission precedes download; queued work contains bounded descriptors, not previously downloaded payloads. Download buffers, decoder scratch, outputs, retries, queue records, and resident cache entries must all be charged to a declared aggregate media budget that itself participates in the wider service/process budget.

Initial implementation defaults below are proposed scoped operating limits, not measured capacity claims:

| Resource | Initial ceiling or rule |
| --- | --- |
| Downloaded image input | 4 MiB per acquisition, enforced during transfer |
| Decoded raster dimensions | At most 8 million pixels; validate before full allocation where supported |
| Decode/transform job | 64 MiB admitted memory reservation including codec scratch; isolated worker must fail safely at its enforced bound |
| Concurrent active acquisition/transform jobs | At most two, and only while the aggregate admitted budget permits; no separate unbounded download pool |
| Aggregate charged media memory | At most 128 MiB, including active jobs and all other media buffers/cache entries; included in the wider process/service budget. Other resident charges can reduce the number of admissible jobs. |
| Pending work queue | At most 16 bounded descriptors; overload produces a recoverable unavailable/pending result, not unbounded tasks |
| End-to-end acquisition deadline | 10 seconds including redirects and transform; request timeout initiates cancellation. Release a reservation only when underlying work settles or is successfully terminated. |
| Card derivative | At most 768 by 432 pixels and 256 KiB encoded; validate both dimensions and output pixels before delivery. Full-media access is separate. |
| Favicon derivative | At most 64 by 64 pixels and 16 KiB encoded |
| Delivery format | Validated supported raster input/output with no decoder-initiated network or file resolution; no active SVG/HTML pass-through or arbitrary remote animation |

If the deployment runtime cannot enforce a bound, use a bounded dedicated service or report that requirement blocked; do not claim that a semaphore alone limits decoder allocations. Hold admission while a canceled native lookup, network operation, or decoder is still consuming resources. Kill or isolate uncooperative work rather than reusing its reservation prematurely.

Before activation, the actual media owner must also record finite resident-cache byte/item limits, object-cache byte/item quotas and eviction policy, success/negative-cache retention, retry-attempt/backoff ceilings, and retry memory accounting. No decoded raster persists in a cross-request cache by default. Cache contents cannot bypass current source authorization. These deployment-specific values are required configuration evidence, not a new global storage quota invented by the UI. AC-09 and AC-10 remain blocked until the configuration and its enforcement are verified.

Different values require a recorded policy revision and measured rationale before production activation. Their purpose is to constrain the new feature inside available capacity, not to prescribe an 8 GiB server allocation or substitute for the separate reliability work.

**M-04 — Store references in metadata; authorize delivery.** Large encoded media and decoded pixels must not be embedded in response blocks, source records, canonical Markdown, or long-lived resident RustyRed objects. Use the qualified blob/object-storage interface for payloads and small metadata/references for identity, status, dimensions, and bounded derivative descriptors. This aligns with Neon/S3 direction without requiring the UI to own migration logic or issue raw bucket URLs.

Media associated with protected content must honor the source owner's access and deletion semantics on acquisition and delivery. Cross-tenant reuse of a cached public derivative is permitted only under an explicit public-content policy; private references must not become publicly readable through a shared cache key. Avoid leaking sensitive URL query strings through routine logs. No base64 media inflation in chat state simply because upstream permits data URLs.

**M-05 — Complete and recoverable lifecycle.** Define pending, ready, absent, denied, failed, overloaded, and expired states, with bounded retries and cancellation. Reuse the existing metadata query lifecycle and overload recovery where applicable. Link opening and evidence remain useful when media fails. Acceptance must demonstrate both an approved image/favicon that successfully appears and an untrusted request that is blocked. An implementation that suppresses all media fails this feature.

## 7. Sidebar and shell

### 7.1 Keep the artifact/navigation relationship

**N-01 — Preserve the floating shell.** The sidebar remains an intentional surface above the artifact plane. A full-bleed artifact can extend beneath the liquid glass without forcing navigation to move. The separate rail remains the entry point for Theorem's modes. A T3-style flush outer shell is not the default change authorized by this design.

Navigation must remain legible over bright, dark, moving, and detailed artifact backgrounds. Increase the appropriate local tint/scrim or select an accessible material when required; do not erase the floating architecture to solve a local contrast issue. The user may choose an existing flat/Calm treatment. Material changes preserve geometry and current work.

Pointer events on navigation must not activate the artifact below it. Artifact controls underneath navigation must remain reachable through an appropriate pan, reveal, collapse, or reposition mechanism. Reuse an existing accessible mechanism where available; otherwise implement the missing access path rather than assume it exists. Full-bleed rendering does not authorize permanently hidden controls. At narrow widths, the sidebar/rail may disclose through the existing responsive navigation pattern while retaining access to every mode and restoring state when space returns.

**N-07 — Full-bleed scene, unobscured authored controls.** The artifact host owns the usable interaction region and occlusion geometry. Expose the actual stage bounds and current reserved regions for navigation, mode rail, composer, conversation reveal controls and other host overlays through a bounded, versioned, read-only presentation contract. Provide CSS safe-area insets as a convenience for rectangular layouts; do not treat a fixed left/bottom padding pair as the complete geometry of a floating or irregular overlay. For Scenery, PlayCanvas, raw HTML/Canvas and other supported authoring paths, expose equivalent geometry through their existing SDK or stage adapters, not independent hard-coded layout rules. Keep the scene/ambient drawing plane full bleed. Anchor essential authored telemetry, labels, controls and semantic hit targets in the usable region by default, or provide a real reveal/reposition/pan mechanism. Scene geometry may deliberately extend under the glass. Do not reserve permanent opaque gutters, shrink the whole simulation, or mutate its durable world coordinates solely to avoid chrome.

Update the geometry when panels expand/collapse, the composer grows, modes switch, the viewport or text scale changes, or a touch keyboard changes the visual viewport. Keep input ownership and camera, selected subject, draft, timeline and simulation state intact. An authored bottom control pill belongs to the artifact, not a new global toolbar: keep it reachable without colliding with the retained bottom composer. A visual-check result must distinguish stage content that is intentionally under the shell from required interaction or text that is obscured by it. Use actual host geometry and observed hit testing; do not infer occlusion from canvas coverage alone. Where the usable interaction region is insufficient, choose an existing responsive reveal or relocation path with an accessible equivalent.

### 7.2 Borrow the interior grammar

**N-02 — Search and creation.** Use a compact integrated search field, clear search icon, purposeful focus state, and adjacent New thread action. Reuse the actual Theorem search scope and results. Avoid duplicate oversized controls. Clear search returns focus to the field. If combobox semantics are used, active-descendant references must remain valid as results change. Keyboard shortcuts shown in the UI must be real Theorem shortcuts. \[R3]

**N-03 — Thread rows.** The title is the primary identity and cannot be hidden to fit metadata. Use shared insets, a predictable title baseline, and a restrained trailing status/action region. Secondary metadata gives up width before the title. Ordinary conversations should not receive rows of absent engineering fields.

Use one main line plus an optional useful supporting line as the initial Theorem pattern, allowing controlled wrapping and height growth. Project or workspace context need not repeat when a parent header already makes it unambiguous; flat search results may need that context. Only render actual state. Running, unread, selected/current, error, draft, keyboard focus, and drag-over must be distinguishable without color alone. An icon, when meaningful and available, should not be removed merely for visual minimalism.

Secondary controls may become visually prominent on hover/focus, but remain reachable by keyboard and touch. Their hit area must not cover title text or shift underneath a pointer. Rename must preserve editor selection and IME; drag release must not accidentally navigate. Multiple occurrences of one thread in different projects retain occurrence context and shared logical identity. \[E4]

**N-04 — Project and group headers.** Adapt T3's quiet project header: coherent inset, small icon, legible label, disclosure, and an optional real aggregate state/count. A collapsed count must represent its actual domain, not a decorative number. Preserve project order, open branches, pin grouping, fork hierarchy, and existing organization semantics. Avoid nesting every entry inside its own visually heavy panel.

**N-05 — Behavior parity and accessible movement.** Preserve thread creation, selection, search, rename, pinning, archive/delete, fork/continue, project membership, thread-to-project drops, project reorder, persistence, and existing permissions. Theorem's dnd-kit integration owns these operations; Assistant UI primitives alone do not supply them. Provide keyboard operation and a simple click/tap alternative for drag actions, such as Move to project and Move up/down commands using the same owner operations. Keyboard support alone does not satisfy the pointer alternative. \[E3, E4, W5]

**N-06 — Density and narrow states.** Interior density must remain coherent across pointer and touch contexts, long titles, localization, text enlargement, and narrower sidebars. Initial calibration starts with 32–36 CSS px desktop search/group rows, roughly 36 CSS px one-line thread rows, and roughly 52–56 CSS px rows with useful supporting text. These are targets at default scale, not fixed-height caps. Use at least 44 by 44 CSS px non-overlapping targets for primary coarse-pointer navigation as a Theorem product target. Retain the applicable WCAG minimum and exceptions independently. \[W4]

### 7.3 What is and is not imported from T3

Adapt the referenced search, row, header, alignment, and status grammar into existing Theorem components. The pinned T3 implementation has several row variants and runtime-specific traits; copying its entire sidebar would import unrelated state and product assumptions. Its semantic row resolver provides a useful precedent: it assigns named fields to slots and will not hide the title. Apply the same principle to Theorem's required identities and actions. \[R3, R4]

Do not import branch, provider, terminal, PR, or environment metadata into ordinary chat rows unless Theorem already has that meaningful state for the applicable mode. Retain required licenses for substantial copied code. Record extracted source revisions and explicit adaptations in the component ledger.

## 8. Concrete examples of the semantic policy

These examples describe expected behavior; they do not assert facts about the model comparisons visible in the user's screenshots.

### 8.1 Research answer with eight sources

The opening explanation stays prose. A genuinely structured comparison may use a table with its units and caveats intact. In a pane that fits two cards, the source region initially displays four full cards and a truthful total of eight. It does not display eight permanently expanded stacks of passages and action buttons. View all exposes the remaining sources in owner order. Evidence opens the correct retained passage where available. A source without an image keeps its position and receives the designed fallback.

### 8.2 Normal conversational answer

A few explanatory paragraphs remain a few paragraphs. The authoring style avoids a heading before every small thought. If the author supplied a meaningful heading, the renderer preserves it. The composition policy does not manufacture a dashboard, set of cards, or table to make the answer appear more designed.

### 8.3 Engineering investigation

The response can combine an outcome paragraph, a small evidence table, exact code, ordered reproduction steps, and compact live status. Each uses its existing suitable renderer. A long trace is inspectable without dominating every paragraph. Canonical blocks retain identity when quoted, selected, dragged, or copied into another Theorem surface.

### 8.4 Artifact work with navigation

The artifact remains full bleed behind the floating glass sidebar. Search and thread entries become clearer inside the sidebar; the artifact does not acquire a permanent opaque gutter solely to imitate T3. Changing mode and returning preserves search text, navigation scroll, expanded projects, current thread, draft, and artifact state according to the existing owner contracts.

## 9. State and failure behavior

| State | Required user-visible result |
| --- | --- |
| Source URL arrives before metadata | A bounded pending/fallback representation retains source identity and a safe destination when known; no invented title or retained status. |
| Metadata is ready; media pending | Readable title/site/description and evidence access work; reserved media space settles under S-02. |
| Image absent or rejected | Designed text fallback, no persistent broken-image icon or false publisher image. |
| Metadata overload | Recoverable state with bounded retry; existing link/evidence remains useful. |
| Evidence unavailable/revoked | Honest unavailable state; no substitution of another version or newly fetched page as the original capture. |
| Two captures share a URL | Version/passage distinctions survive display grouping and inspection. |
| New source arrives during reading | Stable existing identities, focus, and order; append or safely apply an explicit owner revision. |
| Large source set | Truthful count, bounded initial media, accessible expansion/paging. |
| Source or title contains unsafe markup | Safe display, safe navigation policy, exact evidence independently preserved. |
| Unknown/invalid structured section | Complete canonical fallback without invented trace identity; engineering evidence records unsupported composition. |
| Search result disappears | No dangling active descendant, incorrect activation, or lost query. |
| Drop rejected or persistence fails | Existing owner-defined error/recovery; do not display a successful permanent move that was not accepted. |
| Material or scale changes while editing | Draft, attachments, IME, focus, selection, active runs, and logical reading position survive. |

## 10. Typography, materials, and accessibility

**T-01 — Explicit role recipes.** Retain and calibrate the current role distinction: assistant prose, human prose, composer content, navigation title, supporting metadata, source title, source description, headings, and code. Each has a complete font/size/line-height/weight/tracking recipe and a scaling owner. New source titles/descriptions must consume these recipes, not bypass the system with incidental inherited or hard-coded sizes.

Use the current assistant 17/27, human 16/26, composer 16/24, and metadata 12/18 declarations as the source baseline at default root/scale, not as measured live values or permanent aesthetic truths. A source-title starting target of 14/20 with medium weight and description 13/19 may be calibrated against the reference card; record the final chosen recipe and actual face evidence. Preserve hierarchy and readability rather than copying an upstream fixed size mechanically. \[E10]

This explicitly amends old TYP-02 for this policy: equality is required between instances of the same resolved role under the same conditions. Intentional role differences must be declared. Any change to these starting recipes updates the policy and the relevant oracle expectations together; it cannot be concealed as a measurement tolerance change.

**T-02 — Independent scaling and resilience.** Density controls spacing and arrangement, not the user's chosen text size. Content, navigation UI, and code scaling remain independent as already defined. Source title and description follow the content scale; their small site/action chrome follows the applicable UI role while remaining legible. Derive constraints from resolved recipes and browser root preferences; do not counteract zoom by shrinking CSS text.

Honor 200% text enlargement and simultaneous applicable text-spacing overrides. At 320 CSS px equivalent width, non-excepted content must reflow without two-dimensional page scrolling or lost functionality. Local overflow for genuinely two-dimensional code/data content needs an accessible, documented treatment; it cannot justify a horizontally scrolling whole transcript. \[W1, W2, W3]

**T-03 — Reading rhythm and alignment.** Preserve the established reading/editor track contracts and font-calibrated measure. Wider source/table regions must not stretch all prose. Paragraph, section, and heading gaps must come from a shared rhythm; headings stay visually associated with the following content. Verify actual wrapped lines, resolved styles, and font loading. A screenshot's image-pixel scale is not a CSS measurement.

**T-04 — Readable material and interaction states.** Apply the existing contrast and resolved-paint contracts to real foreground/background pairs, including glass over artifact content. Maintain the project's readable-text minimum and stronger prose target as applicable; do not average contrast over an image. Unbounded or unsupported backdrop evidence remains unresolved until the surface provides a defensible readable envelope. Retain visible focus, non-color status, reduced-motion behavior, portal appearance, accessible names, and non-overlapping hit targets. \[E7, W6]

The card collection uses normal list/link semantics and reading order. Keyboard and touch users can open sources, inspect evidence, reveal all sources, change passages, copy, and add context. Essential controls are not hover-only. Truncated titles remain available through focus/activation or the inspector without requiring navigation to an unrelated page. Disable default line-clamp/height assumptions when enlargement or spacing overrides would otherwise lose meaningful content.

### 10.1 Artifact-aware glass optics (v1.1)

**T-05 — A coherent, restrained optical material over real content.** The normal Expressive glass/liquid treatment of the floating navigation and composer must transmit the actual local backdrop with coherent blur and tint across the surface. A broad, nearly white bevel or continuously illuminated perimeter is not the default material. The surface should read as a quiet translucent sheet, not an emissive frame. A thin, restrained separation edge, elevation shadow, deliberate refraction and non-decorative keyboard focus indicator remain allowed. Explicit experimental glass variants may use intentional edge lighting; their behavior must not leak into the default material. Preserve independent navigation/composer role geometry and contrast needs while keeping the material family coherent. Calm remains opaque as specified; do not solve this defect by globally disabling glass.

The supplied December 9 Pass 6 coastal-reef screenshot is the failure reference: both the sidebar and composer have a broad pale rim against the blue-green scene; the large interior is muted blue-gray and some text is difficult to read. On the uploaded 1440 × 900 image, an unobstructed vertical sample at x=900 gives RGB (231, 248, 255) at y=753, (117, 138, 149) at y=795 and (215, 222, 222) at y=870. These are diagnostic screenshot-image coordinates and encoded pixel values, not CSS dimensions, live renderer measurements or proof of the responsible layer. The existing pinned `src/styles.css` records the November 22 decision to set the default contour/light/sheen to zero and retain matte blur/transparency. The exact active renderer, effective parameters, compositing and source of the bright rim on the Pass 6 candidate remain to be traced; a token-only change or assumption about the shader is not a repair.

Keep body transmission, blur, tint/scrim, refraction, directional edge lighting, border/focus and shadow as separately inspectable material contributions within the existing appearance owner. Resolve light and dark roles deliberately. Trace effective parameters from settings and appearance resolution through the actual web material renderer and fallback. In particular, check whether the renderer samples the actual scene or a synthetic sheet, whether the sample margin crosses the wrong layer or clamps at the pane boundary, whether multiple backdrop/tint/edge contributions are composited, and whether a role-specific override bypasses the zero-light intent. These are diagnostic hypotheses, not established causes. Avoid self-sampling and sampling unrelated overlays; clip the effect to its assigned geometry. A background transition or moving object should travel through the material rather than produce an unrelated static white halo. A uniform background should have a uniform resolved body away from the deliberately bounded contour, shadow and controls; with light/sheen/stroke disabled there must be no broad additive white rim. Intentional opacity variation (such as a clearer lower sidebar) must remain smoothly resolved, be documented, and not substitute for a uniform-background edge-light test.

Use the established readable-paint contract T-04 across the actual supported backdrop envelope. Adjust the local role tint/scrim or choose the named accessible fallback when the material cannot preserve readable foregrounds; keep the foreground, interaction and fallback semantics explicit. Avoid global backdrop averages or a separate opaque blanket that defeats the approved floating relationship. Maintain reduced transparency, forced colors, visible focus, and material changes without remounting the editor or scene. Keep optical work within the existing bounded rendering and memory budgets; do not introduce continuous screen readbacks or an unbounded extra rendering loop to recover the backdrop.

## 11. Performance and bounded work

**P-01 — Composition has bounded cost.** Template selection and initial collection work must scale with the relevant typed parts and visible sources, without searching or copying the entire conversation graph. No model call or whole-message semantic reanalysis occurs per token. Reuse stable keys, bounded memoization, and the existing runtime's update boundaries. Changing a sidebar status must not remount the transcript or editor.

**P-02 — Visibility controls acquisition.** Initially request/decode only visible preview media plus at most one additional row of lookahead. Hidden overflow must not cause eager media acquisition merely because its records exist. Cancellation, navigation, collapse, and cache eviction must release work and references. Decoded images need not remain resident for every source ever viewed. No unbounded array of retry promises or component-level independent metadata caches.

For the first implementation, record initial render, metadata/media request counts, decode/transform peak usage, interaction delay, and retained memory after repeated expand/collapse/navigation. Compare baseline and candidate under the same workload. Numerical latency targets must be set from a named target device/browser and fixed workload before candidate evaluation; this spec does not fabricate measurements. The explicit resource ceilings in M-03 and bounded visible-work rules are mandatory regardless of a good average latency.

## 12. Component provenance and fidelity audit

**V-01 — Know what was adopted and what was changed.** Extend the existing evidence/component ledger for the touched chat and navigation surfaces. Record expected source or owner decision, actual implementation, pinned upstream revision when relevant, adaptation class, deliberate differences, and visual/interaction evidence. Classify components as adopted substantially unchanged, translated to Theorem recipes, or intentionally original. \[E9]

The initial audit inventory includes link preview, source collection, citation inspector, quotation, code/math, chart/table, tool trace/activity, response styles, composer, sidebar search, thread row, project header, and the artifact/navigation boundary. It is not permission to replace every original component with a library equivalent. An original Theorem component can be the correct implementation when it follows an owner-approved design.

A required reference component cannot be swapped for an approximation without a visible decision and renewed fidelity review. Upstream upgrades must retain the pinned reference and adaptation history so the next reviewer can distinguish deliberate evolution from regression.

## 13. Acceptance design

All scenarios below are **authored, not run** for this specification. Existing historical tests remain historical evidence. These scenarios are to be implemented in the actual repository runners; no substitute renderer or fixture-returning adapter may stand in for the product.

### 13.1 Fixture inventory

| Fixture | Content and purpose |
| --- | --- |
| F-SOURCE | Source counts 0, 1, 2, 4, 8, 30, and 200; mixed trusted/missing/failed images; long Latin titles, CJK, RTL, multiple publishers; known order and identities. |
| F-EVIDENCE | Same URL with two retained versions, multiple passages, exact UTF-8 byte ranges, snippet-only result, ambiguous reference, revoked and unavailable captures, permitted successful Add to context. |
| F-MIXED | Canonical prose with qualifications, explicit typed comparison including unknown value and units, ordered procedure, exact code, quotation, source collection, and truthful live status. |
| F-LEGACY | Provisional streaming text, legacy Markdown, unknown kind, missing required block fields, partial-invalid block set, and canonical fallback with an independently known complete text. |
| F-NAV | Long titles, multiple project occurrences, pins, collapsed groups, fork hierarchy, running/unread/error/draft states, search changes, successful and rejected movement. |
| F-SHELL | Full-bleed artifact with bright/dark/checkerboard/moving background regions and controls near navigation; active draft, selection, attachments, and an ongoing operation. Extend with host overlay bounds, an upper-left telemetry label, bottom control pill, semantic drag target, growing composer, narrow/collapsed navigation and touch visual viewport. |
| F-GLASS | Actual sidebar and composer over uniform dark, neutral and light grounds; saturated blue/green and red/blue boundaries crossing each surface and its rim; moving stripe/scene targets and the coastal-reef failure reference. Include an unlit default, an explicitly lit experimental positive control, and opaque/reduced-transparency fallback. Freeze material settings and sample masks independently of the renderer. |
| F-MEDIA | Controlled public-origin image/favicon, forbidden address and redirect cases, spoofed content type/length, oversized wire body, input decode bomb, highly compressible tall output, decoder resource-reference attempt, slow response, overload, cancellation, expired/revoked cache reference. |
| F-RHETORIC | Paired normal-chat, research, and engineering prompts with attributable response-style selection; retained authored examples for deterministic renderer checks. |

Freeze expected identity/content manifests independently of the renderer. Retain exact source fixture bytes and revisions. Generate variations within the declared domains for counts, width boundaries, text lengths, arrival order, and cancellation; retain the seed and minimized failing sequence when possible. A generated case is not independent if the production mapper generates its expected answer.

### 13.2 Required environments and coverage

Retain existing F01–F12 appearance fixtures and add the new fixtures to their relevant paths. Record browser and version, source/build revision, CSS viewport, actual pane width, device scale, zoom, font assets, locale/direction, density, material, and content/UI scales.

The fixed initial matrix includes desktop full and split panes; the same viewport with a 360 CSS px and 720 CSS px source region where feasible; widths immediately below/at/above each computed column boundary; 320 CSS px equivalent reflow; light and dark; expressive glass and Calm; fine/coarse pointer; default and enlarged text; reduced motion; and keyboard operation. Exercise critical card/evidence, navigation, and reflow paths in Chromium, WebKit, and Firefox using the existing supported runners. Include one real touch/visual-viewport check for composer and navigation reachability.

Use a declared risk-based combination matrix instead of multiplying every dimension indiscriminately. The required baseline inventory and any applicability exclusions must be fixed before candidate scoring. Visual reference captures use equivalent content, CSS sizing, and rendering conditions; screenshot image dimensions alone are insufficient.

### 13.3 Requirement-to-scenario matrix

Each scenario identifies the exercised boundary, an observable oracle, a successful control, and a realistic failure it must catch. Existing appearance obligations remain applicable as reconciled in section 3.

| ID | Requirements | Procedure and independent acceptance evidence | Failure this must detect |
| --- | --- | --- | --- |
| AC-01 Full-card fidelity | S-01, S-02, V-01, V-03 | Run F-SOURCE through the real message renderer with approved media; inspect full-card anatomy, actual image request and screenshot against pinned reference; human reviews character and hierarchy. | Perfect grid of compact text cards; tiny image added merely to satisfy an image count; story-only hard-coded media. |
| AC-02 Pane-aware collection | S-03, T-02 | At one viewport vary actual pane widths and column boundaries; measure fit, text, DOM order, and local/page overflow. | Viewport-only breakpoint overflows split panes; text shrinks to keep columns. |
| AC-03 Bounded complete set | S-04, P-02 | Exercise all source counts; compare visible subset/order/total with frozen manifest; reveal and navigate to the last source; observe media requests. | Unbounded default stack; dropped sources; false total; eager decode of all 200. |
| AC-04 Correct evidence | S-05, S-06 | Open named source's evidence, choose exact version/passage, copy, add context, and explicitly open retained capture; compare owner readback and bytes. Assert zero retained-body requests before Open retained. Repeat ambiguous/revoked cases. | Every card opens the first source; wrong version; eager retained-body hydration; deny-all passes because nothing leaks. |
| AC-05 Action separation | S-05, T-04 | Keyboard, pointer and touch activate card and Evidence separately; verify destinations and inspector focus/return. | Full-card link overlay swallows evidence click; nested interactive controls; hover-only action. |
| AC-06 Display and raw text | S-07, C-03 | Use independently specified expected readable snippets and exact raw evidence; compare Unicode, markup/entity cases, intentional literal code, copied bytes and ranges. | Escaped markup remains in preview; raw evidence changed by decoding; unsafe HTML executes. |
| AC-07 Stable arrival | C-07, S-02, S-04, S-06 | Delay/reorder metadata and media, append sources, fail an image, resize with a focused later item, and keep an inspector open; record identity, focus and logical anchor. | Resort by image availability; focused item hidden by new cap; repeated remount/collapse. |
| AC-08 Media privacy and success | M-01, M-02, M-05 | Observe browser network and controlled origin logs during passive render and reopen; approved owned image/favicon must display while publisher requests and unsafe redirect paths do not. | Block all images; direct publisher favicon; owned endpoint redirects browser off-origin. |
| AC-09 Media resource limits | M-02, M-03, P-02 | Fault-test F-MEDIA against actual service and isolated decoder; observe input/output dimensions, wire bytes, all allocations/cache charges, descriptor queue, timeout, underlying termination and reservation release; normal media succeeds afterward. Verify finite cache/retry configuration before activation. | Content-Length-only limit; input or tall-output decode bomb; decoder fetch escapes; uncharged buffers/cache; leaked or prematurely reused cancellation reservations. |
| AC-10 Storage/access boundary | M-04, M-05 | Inspect actual stored source/response records and payload references; authorize/deny/cancel/revoke according to owner policy and independently fetch permitted/forbidden references. | Base64 payload in graph state; guessed private cache reference readable; blanket denial removes feature. |
| AC-11 Mixed representations | C-02–05 | Render F-MIXED through actual typed parts; check canonical text/IDs and independently listed units, qualifiers, relationships, action targets and order across view changes/copy. | Everything becomes cards; fabricated comparison value; new duplicate block store. |
| AC-12 Complete fallback | C-03, C-04 | Run F-LEGACY cases; compare complete canonical output and ensure no invented identity/trace. | Partial-invalid block set silently drops content; unsupported kind disappears. |
| AC-13 Rhetorical ownership | C-06 | Verify style precedence and revision readback; retain authored heading semantics; separately review paired generated output for useful conversational restraint. | CSS hides headings; a second conflicting preference store; generation snapshot treated as deterministic guarantee. |
| AC-14 Floating shell | C-01, N-01, T-04 | Render and operate F-SHELL in actual artifact mode; verify underlay, rail access, contrast scope, pointer isolation, reachable underlying controls and narrow disclosure. | Flush replacement gutter; missing modes; clicks pass through glass; controls permanently obscured. |
| AC-15 Sidebar visual hierarchy | N-02–04, N-06, V-03 | Compare actual Theorem search/header/rows with adapted T3 reference using F-NAV; measure alignment/fit and review selected/unread/running/error/draft states. | Literal T3 field soup; tiny unreadable title; all rows presented as heavy cards. |
| AC-16 Search and lifecycle | N-02, N-03, N-05 | Search, change results, clear, create/select/rename/archive/fork as permitted; verify canonical thread and occurrence identity and state. | Dangling active descendant; wrong occurrence; rename loses IME; decorative actions do nothing. |
| AC-17 Movement and persistence | N-04, N-05 | Move thread to project, reorder project, use equivalent keyboard and click/tap actions, reload and read owner state; include rejection and retry. | No-op drop; accidental navigation on release; visual-only reorder; keyboard-only alternative for touch. |
| AC-18 Cross-view continuity | C-02, C-07, N-01, T-02 | Switch mode/material/palette/density/scale with F-SHELL work active; check draft, attachments, selection, focus, logical anchor, navigation state, operations and single-submit behavior. | Pretty transition remounts editor or resets state. |
| AC-19 Type and reflow | T-01–03, N-06 | Measure actual font faces/recipes, tracks and wrapped lines; apply enlargement, spacing overrides, long multilingual text and narrow width; follow all controls. | Token-only proof; fixed card font bypasses scaling; clipped title/composer; page-level horizontal scroll. |
| AC-20 Material and access | T-04, N-01, N-05 | Evaluate resolved paints against declared backdrop envelope; keyboard/screen-reader review and hit testing of real focus/status/action states. | Average background contrast used as proof; color-only status; overlapping touch targets. |
| AC-21 Bounded update cost | P-01, P-02, M-03 | Profile the fixed repeated stream/expand/collapse/navigation workload; record selection work, request/decode counts, retained allocations and applicable limits. | Per-token model call; whole-conversation cloning; ever-growing media caches/retry queues. |
| AC-22 Provenance census | V-01 | Reconcile the touched component inventory against ledger, pinned upstream sources and owner decisions; enumerate adaptations. | Call all custom components unauthorized; silently substitute a referenced component. |
| AC-23 Evidence integrity | V-02, V-04 | Review candidate/spec/suite/reference/environment binding and full scenario inventory; mark missing/unsupported evidence explicitly. | Old screenshots for new build; fixture relabeled rendered; remove failing scenario from denominator. |
| AC-24 Human feature acceptance | V-03 | Travis reviews the actual candidate for source-card character, sidebar interior, chat rhythm, readability and artifact-shell behavior against the brief and reference tasks. | Conformance report overrides dissatisfaction; agent awards itself visual approval. |
| AC-25 Artifact-aware optics | T-04, T-05, N-01, V-02–04 | Mount the actual sidebar and composer on F-GLASS in both appearances, normal and focused states. Capture effective material/renderer parameters and comparable frames with fixed color management, viewport, scale and geometry. Sample unoccupied body, inset contour, edge band and outside regions on each side. Verify uniform-body behavior (accounting for declared smooth tint variation), local color/blur response to a moving boundary, clipped effects, contrast and fallback. With light/sheen/stroke off the broad bright-rim failure must be absent; turn on an explicitly lit test variant to prove the oracle detects a genuine bright contour. Preserve visible focus, draft and scene continuity. Calibrate the allowed edge width/luminance envelope and sampling tolerance on the approved matte reference *before* candidate scoring and record a human side-by-side decision; include a real artifact, not just the ordinary Life background. Reuse `oracle:theme-glass`, rendered/contrast and continuity runners, extending their observations as needed. | All-around white halo; perimeter light added despite disabled contributions; stale/wrong backdrop; double tint or self-sampling; blanket opacity or blur-off passing by eliminating the feature; invisible focus or illegible controls; effect outside the assigned surface. |
| AC-26 Safe authored overlays | N-01, N-07, C-07, T-02, V-02 | Mount representative Scenery, PlayCanvas and HTML/Canvas authoring paths in the actual shell using F-SHELL. Compare actual host occlusion geometry with the SDK/DOM presentation data. Confirm the scene still paints under the sidebar and composer; use actual hit tests, keyboard operation and rendered bounds for upper-left telemetry, bottom controls and a semantic drag target. Change sidebar width/visibility, composer height, mode and visual viewport; operate each control and verify the expected semantic state change, not just a pointer event. Reopen/return and inspect camera, draft, selection and timeline through the existing owners. A deliberately hard-coded `left: 0` overlay and a drag aimed at an obscured target must fail the applicable oracle; an intentionally full-bleed visual element must not be rejected just because it lies under chrome. | Telemetry under sidebar; controls behind composer; global opaque gutter; incorrect fixed insets; stale occlusion after resize; clicks reaching the wrong target; visual-only interaction success; loss of world/agent state. |

### 13.4 Independent evaluation and human acceptance

**V-02 — Match evidence to the claim.** Use unit/component checks for local pure transformations, owner/integration checks for identity and persistence, browser interaction for actual UI behavior, network/process observations for external effects, and attributable human review for visual suitability. The expected fixture manifest must not be produced by the production transformation being tested.

**V-03 — Human fidelity remains a gate.** Travis's acceptance of the source-card aesthetic, sidebar interior, reading rhythm, and artifact behavior is a distinct feature-acceptance decision. A reviewer records the candidate and references assessed, what met the brief, what remains wrong, and any approved deviation. No implementation agent may close this gate merely by declaring that the page looks good.

**V-04 — Bind and preserve evidence.** Each result records spec/policy version, candidate commit/build, fixture/reference revisions, runner/adapter version, environment, time, evidence kind, applicability, and status. Preserve authored, not-run, blocked, failed, passed, stale, and human-not-assessed distinctions. Where independent authority is claimed, acceptance criteria, official runner/adapters and references must be protected from implementer writes. Separate chat sessions alone do not establish that boundary. Without it, label the evidence reported/diagnostic.

Keep the required scenario inventory visible. Never silently change a target, remove a case, replace a reference screenshot, or relabel a missing result to improve completion. Spec-baseline review, implementation conformance, human feature acceptance, and release authorization are separate decisions.

## 14. Implementation sequence and handoff

### Slice 0 — Pin and reconcile

Start from a fresh isolated branch/worktree of current Theorem-UI. Recheck intervening changes against the source baseline; do not reset another task's checkout. Import this document into the existing design-spec owner and repository documentation rather than creating a competing project tracker. Record the section 3 amendments, source pins, fixture inventory, component ledger, and reference captures. Measure the current real typography and card/sidebar behavior before choosing final calibration values.

### Slice 1 — Complete source-preview path

Deliver full Card fidelity, the approved media path, pane-aware bounded collection, discoverable inspection, preserved exact evidence, and complete loading/error states as one coherent feature. Use real source data through the actual message owner. If the media backend needs a separate change, define its actual adapter and complete the positive production path before claiming the feature done. A temporary text fallback is not final acceptance of the requested card.

The first useful review should show the original troublesome source case, the same content in the new design, narrow and split panes, successful trusted media, and an evidence operation. This slice resolves the user's original complaint without requiring a universal composition framework first.

### Slice 2 — Sidebar interior

Adapt search, project headers, thread rows, status and action placement within the existing floating shell. Preserve dnd-kit behavior, multiple membership occurrences, mode access, and state continuity. Validate the interior in both the real chat surface and artifact-under-glass surface. In this slice repair T-05 through the existing appearance/material owner and demonstrate AC-25 in the actual shell; coordinate N-07 and AC-26 with the existing artifact host/SDK owner. Do not duplicate the authoring pipeline or change its simulation semantics. The glass repair can be reviewed separately from the new sidebar interior while preserving both shell geometry and the intended material family.

### Slice 3 — Semantic composition and rhetorical policy

Generalize the reviewed source policy to already typed tables, steps, code, quotes, operations and artifacts using the existing block and generative-view owners. Add conservative compatibility validation and complete canonical fallback. Update normal-chat/research/engineering authoring guidance through existing response styles. Do not silently change stored messages or invent unsupported wire fields.

### Slice 4 — Audit, calibrate, and close

Complete the component-provenance census, affected rendered/interaction checks, performance/resource evidence, and human review. Record failures and unresolved gates as such. Release only through the existing repository and deployment workflow after the required review. This authored specification is not a deployment or migration instruction.

### 14.1 Existing commands to reuse

These commands and runners were found in the pinned repository; **they were not executed for this document**. Reconfirm them at the candidate revision. Run only affected suites plus the invariants needed to address concrete risk. \[E14]

| Purpose | Existing command or entry point |
| --- | --- |
| Types | `bun run typecheck` |
| Citation/metadata/block boundaries | `bun test src/components/chat/citation-parts.test.tsx src/lib/theorem/citations.test.ts src/lib/theorem/link-preview.test.tsx src/server/link-preview.test.ts src/components/chat/response-blocks.test.tsx` |
| Composer and appearance | `bun run test:composer`; `bun run test:appearance` |
| Evidence interactions | `node scripts/story-oracle.mjs interact response-evidence` with `STORY_ORIGIN` set to the isolated running UI and the supported `ORACLE_BROWSER` selection |
| Rendered relationships | `bun run oracle:rendered` with `ORACLE_BASE` set to the isolated UI |
| Affected interaction invariants | `oracle:interactions`, `oracle:continuity`, `oracle:reflow`, `oracle:theme-glass`, `oracle:touch`, and existing `oracle:composition` through `bun run` |
| Sidebar persistence/drag | `bun run e2e:stack`, then `bun run e2e:sidebar` in an isolated authorized test stack |

Extend existing stories/tests for the new criteria. Existing tests that prohibit publisher media must retain that refusal while adding a successful approved-media control. The existing composition runner primarily tests composer reuse and exactly-once submission; it cannot be cited as proof of semantic source composition without the new assertions.

No new executable product tests are delivered with this design document: the new media adapter and view policy have not been implemented. The matrix defines the observable contracts and real runner seams; pretending a stub adapter passed them would be misleading. Implementation handoff must add the executable assertions against those actual contracts.

## 15. Calibration and completion

The product decisions are fixed enough to implement: full image-led cards, bounded pane-aware collections, reachable evidence, owned media delivery, sidebar interior adaptation, preserved shell/rail, existing canonical owners, deterministic typed composition, and independent human fidelity review.

The following values require recorded calibration during Slice 0/1, without reopening those decisions:

| Calibration | Starting point | Required evidence |
| --- | --- | --- |
| Source/card type and radius/spacing mapping | Section 5 and section 10 targets with the pinned reference | Rendered comparison at normal/enlarged sizes; actual font and fit evidence |
| Source grid minimum/maximum width | 16rem / 24rem, one to three columns | Real pane-boundary fixtures and readable titles |
| Sidebar row rhythm | Section 7 starting sizes and Theorem text roles | The actual sidebar in both material profiles, long titles, keyboard and touch |
| Media operating limits | M-03 proposed finite defaults | Actual acquisition/decoder limits, aggregate service budget, success and fault controls |
| Performance targets | Named target device/browser and fixed workload | Baseline before candidate evaluation; candidate comparison and retained-memory observations |
| Conversational heading restraint | Existing response-style owner with task-appropriate guidance | Attributable generated corpus review plus preserved authored hierarchy |
| Artifact-aware matte glass | Existing role recipes and November 22 zero-light/sheen/stroke intent; December 9 capture as failure reference | Independently reviewed edge/body profile, controlled local backdrop response and worst-case contrast; record final allowed optical envelope and fallback prior to acceptance |

Completion requires all applicable mandatory criteria to have current appropriate evidence, each unresolved target to have an explicit decision, and the human visual/feature gate to be assessed on the real candidate. A merged PR, a successful test count, a clean token report, or a pleasing mockup alone is insufficient.

**Current status:** specification authored and source-informed; proposed requirements and acceptance scenarios remain unexecuted. Version 1.1 records the supplied Pass 6 capture and a source-informed optical diagnosis plan, not an established shader defect or a passing repair. No Theorem-UI implementation, production deployment, or modification of the separate reliability/migration task is asserted by this document.

## 16. Sources and provenance

### User-provided reference material

The screenshot timestamps identify the supplied files; they do not establish their CSS viewport, zoom, deployed revision, or measured color/typography values. The screenshots are visual references, not empirical benchmark results for any model named inside them.

| ID | Supplied reference | Role |
| --- | --- | --- |
| U1 | [December 8, 2026, 9:42:28 PM screenshot](https://chatgpt.com/library?file_id=libfile_fde3_f-41c28c613b8481918442c1f2ff47a00b_6878dc7caa4481919060e74e27ae75e5&amp;account_id=personal) | Current long source/action stack and escaped display snippets |
| U2 | [December 8, 2026, 9:45:48 PM screenshot](https://chatgpt.com/library?file_id=libfile_fde3_f-f0a899de35748191bf7c37ee295f7032_6878dc7caa4481919060e74e27ae75e5&amp;account_id=personal) | Current conversation reading/composer surface |
| U3 | [December 8, 2026, 9:55:36 PM screenshot](https://chatgpt.com/library?file_id=libfile_fde3_f-f55d478ab04c8191affd78612d718cef_6878dc7caa4481919060e74e27ae75e5&amp;account_id=personal) | Desired image-led Open Canvas link card |
| U4 | [December 8, 2026, 9:59:55 PM screenshot](https://chatgpt.com/library?file_id=libfile_fde3_f-353945099cec819182010fc055876047_6878dc7caa4481919060e74e27ae75e5&amp;account_id=personal) | T3 dark sidebar interior and composition reference |
| U5 | [December 8, 2026, 10:00:32 PM screenshot](https://chatgpt.com/library?file_id=libfile_fde3_f-b3c5502b5fc48191902ad9f092c651b9_6878dc7caa4481919060e74e27ae75e5&amp;account_id=personal) | T3 light sidebar interior reference |
| U6 | [December 8, 2026, 10:10:39 PM screenshot](https://chatgpt.com/library?file_id=libfile_fde3_f-c6c3c6c521788191a4cf7e51cbd9892d_6878dc7caa4481919060e74e27ae75e5&amp;account_id=personal) | T3 light response/sidebar/artifact composition |
| U7 | [December 8, 2026, 10:13:59 PM screenshot](https://chatgpt.com/library?file_id=libfile_fde3_f-956ec9cb4d9c8191a5f2831500488826_6878dc7caa4481919060e74e27ae75e5&amp;account_id=personal) | T3 dark mixed prose and artifact composition |

The user's accompanying decisions specify the floating glass/full-bleed artifact relationship, separate rail, T3 interior emphasis, actual Card aesthetic, restrained normal-chat headings, and active TypeScript product. These are the product authority for the corresponding requirements.

**U8 (v1.1):** User-supplied `image(20261209-180014).webp` (1440 × 900) and `Pasted text(20261209-175911).txt`, Pass 6 coastal-reef report. The user explicitly identified the uneven glass light distribution/perimeter highlight in the composer and sidebar. The report identifies the obscured upper-left telemetry and safe-area boundary. The screenshot is visual failure evidence, not a verified build or CSS viewport record. The report identifies local candidate heads `9846ca1249` (backend) and `cc45ca63` (frontend); neither was independently built for this amendment. Pinned stylesheet precedent: [styles.css at the v1.0 baseline](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/styles.css#L1698-L1727).

### Primary design references

- **R1:** [Assistant UI Link Preview documentation](https://www.assistant-ui.com/elements/link-preview), inspected December 9, 2026. Card/Compact anatomy and trusted media origin API.
- **R2:** [Assistant UI component at d3378677fdbb88b735a4f837a16ad204d07b6155](https://github.com/assistant-ui/assistant-ui/blob/d3378677fdbb88b735a4f837a16ad204d07b6155/packages/ui/src/components/react/assistant-ui/elements/link-preview.tsx), with [URL/media policy](https://github.com/assistant-ui/assistant-ui/blob/d3378677fdbb88b735a4f837a16ad204d07b6155/packages/ui/src/components/react/assistant-ui/utils/href.ts) and [license](https://github.com/assistant-ui/assistant-ui/blob/d3378677fdbb88b735a4f837a16ad204d07b6155/LICENSE).
- **R3:** User-pinned T3 revision `54fcbccf7896c3703b42e2f12405c5c75c2ce3d7`: [sidebar directory](https://github.com/pingdotgg/t3code/tree/54fcbccf7896c3703b42e2f12405c5c75c2ce3d7/apps/web/src/components/sidebar), [search/header](https://github.com/pingdotgg/t3code/blob/54fcbccf7896c3703b42e2f12405c5c75c2ce3d7/apps/web/src/components/sidebar/SidebarThreadHeader.tsx), [project header](https://github.com/pingdotgg/t3code/blob/54fcbccf7896c3703b42e2f12405c5c75c2ce3d7/apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx), [thread row](https://github.com/pingdotgg/t3code/blob/54fcbccf7896c3703b42e2f12405c5c75c2ce3d7/apps/web/src/components/sidebar/SidebarThreadRow.tsx), and [license](https://github.com/pingdotgg/t3code/blob/54fcbccf7896c3703b42e2f12405c5c75c2ce3d7/LICENSE).
- **R4:** [T3 semantic thread-row layout resolver](https://github.com/pingdotgg/t3code/blob/54fcbccf7896c3703b42e2f12405c5c75c2ce3d7/packages/client-runtime/src/threadRowLayout.ts) and [flex allocation](https://github.com/pingdotgg/t3code/blob/54fcbccf7896c3703b42e2f12405c5c75c2ce3d7/apps/web/src/components/sidebar/sidebarRowLayout.ts), at the same pinned revision.

### Theorem-UI source and existing specifications

All links below are pinned to `90b21a3b1df6130f4633ac37f112e15cae9573a2` and were inspected for this specification.

- **E1:** [Source collection and inspection](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/components/chat/citation-sources.tsx) and [citation identity](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/lib/theorem/citations.ts).
- **E2:** [Local LinkPreview](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/components/assistant-ui/elements/link-preview.tsx).
- **E3:** [Sidebar/context panel](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/components/shell/sidebar.tsx) and [OrganizedPanel](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/components/organize/organized-panel.tsx).
- **E4:** [ThreadRow](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/components/organize/thread-row.tsx).
- **E5:** [Response blocks](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/components/chat/response-blocks.tsx) and [message composition](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/components/assistant-ui/elements/thread.aui.tsx).
- **E6:** [Response styles](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/lib/theorem/response-styles.ts).
- **E7:** [Composable Appearance specification](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/docs/plans/composable-appearance/SPEC.md). Earlier saved design brief: [Theorem UI Design Oracles Specification, version 1.0, November 13](https://chatgpt.com/library?file_id=libfile_fde3_f-3ae93c1252b08191a5e88dba977216ae_6878dc7caa4481919060e74e27ae75e5&amp;account_id=personal).
- **E8:** [Interactive Responses specification and owner follow-up](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/docs/plans/interactive-responses.md) and [completion/review record](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/docs/plans/interactive-responses-completion.md).
- **E9:** [Component/evidence ledger](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/docs/plans/evidence/ledger.md).
- **E10:** [Appearance recipes](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/appearance.css).
- **E11:** [Oracle registry](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/scripts/design-oracles/registry.mjs) and [existing composition check](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/scripts/design-oracles/review-composition.mjs).
- **E12:** [Generative operations](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/lib/generative/operations.ts). Reuse the existing registered component library and actual validated contracts when selecting richer views.
- **E13:** [Metadata client](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/lib/theorem/link-preview.ts) and [bounded metadata server](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/src/server/link-preview.ts).
- **E14:** [Package scripts](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/package.json) and [sidebar end-to-end runner](https://github.com/Theoremrs/Theorem-UI/blob/90b21a3b1df6130f4633ac37f112e15cae9573a2/scripts/e2e/sidebar.mjs).

### Accessibility standards and explanations

Use the normative [WCAG 2.2 recommendation](https://www.w3.org/TR/WCAG22/) with each criterion's scope and exceptions. The following W3C explanations support the procedures; passing this focused matrix does not establish whole-application WCAG conformance.

- **W1:** [1.4.10 Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html).
- **W2:** [1.4.4 Resize Text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html).
- **W3:** [1.4.12 Text Spacing](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html).
- **W4:** [2.5.8 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).
- **W5:** [2.5.7 Dragging Movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html).
- **W6:** [1.4.3 Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).

### Authoring method

The Design Oracles and Design Acceptance guidance informed authority/evidence separation, measurable relationships, successful controls, preserved requirement IDs, bounded template selection, and independent human review. These are authoring methods, not claims that this file has been encoded or published as a native Theorem SkillPack or accepted as an immutable native spec revision.
