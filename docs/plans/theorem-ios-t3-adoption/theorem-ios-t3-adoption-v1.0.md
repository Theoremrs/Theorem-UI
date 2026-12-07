# Theorem iOS: T3 mobile adoption and Liquid Glass composer

Version: 1.0.0  
Date: 2026-12-06, America/Detroit  
Change identity: `theorem-ios-t3-adoption`  
Status: implementation contract authored from the user's approved direction; implementation and product acceptance remain unassessed.

## 1. Outcome and authorization

Build Theorem's iPhone and iPad app substantially from T3 Code's native mobile interaction layer. Reuse its Git client nearly wholesale, together with threads, settings, review, navigation, rich conversation controls, and relevant native components. Apply Theorem's identity and a compact Liquid Glass composer with a continuous-corner squircle silhouette at rest. Theorem remains the owner of conversations, agents, runs, objects, workspaces, permissions, and persistent effects.

The user has approved the architectural direction and requested this specification, tests, and dispatch to Claude Code through T3. Implementation within this scope is authorized. The broad source reuse is a product requirement: a cosmetic imitation of a few T3 controls does not satisfy it. Native Assistant UI and the existing mobile presentation may be replaced when their behavior is preserved through Theorem's contracts. Existing session and phone capabilities must be retained or migrated with evidence.

The useful experience is continuous work: start or continue a Theorem conversation on the phone; inspect its Git changes; choose the correct repository; commit and publish work through its real owner; answer an approval; change an appropriately scoped setting; attach to a computer session; leave and return without creating a duplicate run or losing context. Ordinary chat must also work without a repository or personal computer.

Implementation, evidence collection, and reviewable commits/PR preparation are in scope. Production deployment, App Store submission, merging unrelated work, and publishing changes in the user's actual project repositories as test data are separate release actions. Git/PR acceptance uses disposable repositories and a designated test remote.

## 2. Source baselines and existing work

| Source | Inspected revision | Role |
| --- | --- | --- |
| `pingdotgg/t3code` | `f07f6bc789a311ef2c6eb441f0f966399f146c82` | Native mobile donor and parity baseline |
| `Theoremrs/Theorem-UI` | `7ee6093b2d66b41da728da6a4a1e2a846e641312` | Existing `mobile/` app and native integrations |
| `Theoremrs/Theorem` | `91b05addc5f596603b745113bd2d0d2df05143fa` | SDK, conversation and workspace owners, SCM execution |

These are source-inspection pins, not a claim about deployed availability. Resolve branch heads when starting, record actual candidate commits, and inspect changes since these pins. Use fresh worktrees from the relevant remote default branches unless an identified dependency requires a different base. Do not disturb the existing local worktrees or uncommitted files.

Read `mobile/AGENTS.md`, `mobile/README.md`, `DESIGN.md`, `docs/plans/theorem-ios.md`, its checklist, `docs/plans/mobile-chat-first-implementation.md`, and `docs/plans/theo-iphone.md`. Read Theorem's root instructions and owner-specific guidance before backend/SDK edits. The user's explicit mobile scope permits this iOS work where an older general instruction freezes frontend roots. It does not authorize unrelated frontend changes.

This extends the existing iOS effort. Preserve its criterion identities and history. Do not reset old checklist rows to pending or claim their old evidence covers new code. The current implementation record is newer than parts of the original checklist; reconcile that discrepancy using candidate-bound evidence.

Current source facts:

- Both donor and recipient are native React Native/Expo applications. Theorem mobile uses Expo 58 / React Native 0.88.1.
- Theorem mobile pins SDK `0.6.0-alpha.10`; inspected SDK source is `0.6.0-alpha.18`. Updating and packing a matched SDK is an explicit integration task.
- Theorem already has leased `HeadlessConversation` bindings, a journal, durable outbox, contextual WebKit browser, phone intake/presence integrations, and a Remux-derived Swift session module.
- The current composer has a multiline input and action row, but its existing radius does not establish the requested continuous-corner squircle design.
- Theorem has substantial native SCM operations, but not every T3 mobile workflow has a mounted typed route.

The two source maps in this package record exact paths, existing APIs, known gaps, upstream tests, and provenance. Treat them as inspected evidence rather than new product APIs.

## 3. Scope and reuse contract

### 3.1 Required adoption

| Area | Required feature coverage |
| --- | --- |
| Git overview | Correct repository/worktree, branch/ref, dirty/staged/unstaged state, ahead/behind, linked PRs, related repository selection, real unavailable/offline/error states |
| Commit and branches | Whole-file selection/exclusion, commit draft, commit on current or new branch, branch inventory/pagination, checkout, branch occupancy, worktree creation and target updates |
| Review | Branch changes, uncommitted changes, latest-turn/checkpoint changes when the owner provides them, changed-file navigation, native diff/highlighting, line selection, accurate large/binary/renamed/deleted-file handling |
| Publication and PRs | Pull, push, create/list/open PR, files/timeline, comments/reviews/inline drafts, labels/reviewers/editing, merge methods and auto-merge where authorized and supported; stale head and conflict guards |
| Threads | List/search/filter, selection, rename, pin/order/unread, snooze/wake, archive/restore, supported undo, deletion under Theorem retention rules, thread settings, queues, agents, questions and approvals |
| Settings | Searchable native hierarchy, appearance and input controls, account/model/generation settings, project/source-control settings, environments/workspaces, provider/connection settings where real contracts exist; correct local/account/environment/project/thread scope |
| Shared mobile machinery | Adaptive native navigation, editor/keyboard, attachment/media handling, rich outputs, connection state, review surfaces, and useful native components/dependencies |

Maintain an import/parity manifest: upstream revision and paths; destination paths; reused/adapted/replaced modules; reason for each material departure; dependencies and notices; and criterion/evidence references. Do not use a percentage of copied lines as the success metric. The criterion is coverage of the observed native flows with Theorem semantics, and accountable reuse rather than a new implementation of every screen.

Adopt complete feature slices and their supporting native build pieces where practical. Keep any compatibility projection bounded to the selected flows. Do not build a permanent emulation of every T3 API or a universal UI framework as a prerequisite.

T3's inspected mobile commit flow selects whole files. A general Git history graph, arbitrary commit-history browser, hunk-staging UI, stash/rebase UI, and three-way conflict editor were not verified as donor mobile features. Preserve existing Theorem owner support for these operations, but do not mislabel new UI work as inherited parity. Conflict visibility and safe refusal remain required. PR stack controls are conditional on the chosen provider's real capabilities and must report partial outcomes accurately when exposed.

Missing owner support is a tracked integration obligation. It may block a surface during an intermediate slice; an unavailable placeholder alone does not complete an in-scope parity requirement. Explicit provider limitations may remain with clear applicability and a recorded reason.

### 3.2 Existing capability preservation

Retain or rehost native authentication and Keychain behavior; drafts and the durable outbox; share/intake flows; contextual WebKit navigation; existing typed outputs, approval and calendar cards; native App previews; Theo presence; Live Activities/App Intents; and the Remux session capability. These do not all need redesign. A broad donor import must not quietly remove them or replace functioning typed outputs with generic JSON.

Use Theorem branding and semantic design tokens. Preserve all upstream copyright and third-party notices. Carry native patches, tarballs, configuration plugins, fonts, build inputs, and provenance for reused features. Review native dependency compatibility with the actual Expo major and the repository's package-age policy. Never edit `node_modules` or generated `ios/` as the maintained implementation.

Preserve Theorem's actual application identity: bundle identifier, URL schemes/universal links, Keychain and App Group identities, share/widget extensions, push registration, and authenticated destination routing. A notification or deep link must resolve the correct Theorem account/environment/thread; no T3 login/cloud fallback may receive it. Changing a native identity requires an explicit migration record and regression evidence for the affected existing integration.

## 4. Composer and native interaction contract

### 4.1 Authoritative visual references

`references/reference-resting-squircle.png` is the latest shape/material/control reference and overrides the earlier compact-pill suggestion. `references/reference-composer-navigation.png` establishes the composer-plus-navigation hierarchy. The references are user-provided screenshots, not implementation evidence.

"At rest" means an empty, unfocused composer with the software keyboard dismissed. The latest reference happens to show an open keyboard; the requested continuous-corner shape must also hold in the resting state. "Squircle" means a broad continuous-corner rounded rectangle with visible vertical side segments and long horizontal edges, not a square icon, floating circular button, or capsule whose ends are semicircles.

The initial normal-text design target is approximately 88–108 native points high for the two-row composer, with width determined by safe-area margins. This is a starting design target, not a fixed height at enlarged text sizes. Prefer the platform's continuous-corner geometry. A plain large circular radius applied to a one-row capsule does not satisfy the shape. Confirm the silhouette visually at actual device scale; pixel comparisons alone do not establish material quality.

### 4.2 Structure and behavior

1. One outer native material surface groups an upper editing area and a lower action row. Controls appear directly below the text area inside that coherent surface, as in the latest screenshot.
2. The lower row presents attachment entry, concise recipient/model/context controls, and applicable microphone/send actions. Voice controls exist only when the capability is actually wired. Active-run Queue/follow-up and Stop remain distinguishable actions with accurate labels.
3. Stable app destinations sit immediately below the composer group in the ordinary resting layout. They are navigation, not changing run actions. Git must be readily reachable from the relevant workspace/thread and have an explicit repository selector; settings and thread management must be discoverable. Do not add a duplicate permanent toolbar or desktop side-panel stack on a phone.
4. Focusing, growing a draft, changing material preferences, receiving events, or resizing must preserve the native input instance, selection, draft, attachments, and destination. A status update must not remount the editor or move the controls unpredictably.
5. The composer follows the keyboard, respects safe areas/home indicator, and reserves measured space in the transcript. With keyboard dismissal or navigation, the latest content remains reachable and the draft remains intact. Native tab visibility during keyboard transitions must be handled coherently by the chosen navigation mechanism.
6. Controls reflow for larger text and narrow widths. Essential labels and actions must not be hidden to preserve a screenshot. Provide VoiceOver names, roles, state and reading order; support hardware keyboard and standard text-entry behavior.
7. Use actual native Liquid Glass on supported builds/systems. Reduce Transparency and unsupported environments use an intentional solid semantic surface. Reduce Motion changes transitions without losing state. Keep glass concentrated in the control/navigation layer and preserve readable contrast over changing content.
8. Theorem's color/type identity remains coherent across chat, Git, settings and sheets. Do not import T3's branding or a second conflicting token system into visible product flows.

Human visual acceptance covers shape, material, hierarchy, typography and interaction quality. Automated checks cover clipping, element bounds, hit regions, focus/selection continuity, state preservation and supported fallback behavior. Both are required for final native acceptance.

## 5. Authority, state, and adapter contract

### 5.1 One owner per domain

Theorem owns canonical conversation, agent, run, project, object and workspace identities; permission and approval authority; durable command outcomes; and persistent remote sessions. Reused T3 components may own render models, local preferences, caches and presentation state. They must not create a second conversation database, scheduler, outbox, or source of run truth.

A presentation adapter may map Theorem snapshots/events into a T3-shaped view model and route actions back to the real owner. Preserve unknown/typed content, opaque identity and revision fields. Use explicit reference types for conversation branches, Git branches, workspace bindings and object revisions; they are different concepts.

Scope identity by principal, tenant, authority, environment and canonical resource as applicable. Two hosts using the same local thread label or filesystem path must remain distinct. Never derive a canonical workspace binding by sanitizing a project ID, interpreting an arbitrary folder string, or falling back to whichever host is connected.

Keep projections bounded: paged histories and diffs, lazy object payloads, cache eviction and subscription cancellation when appropriate. Do not load the entire object graph into a T3-shaped thread projection. Switching accounts with an open draft or Git sheet must isolate all caches, attachments, journal entries and queued intents from the next account.

The phone uses the typed SDK/native product API. It does not route app domain operations through an MCP transport. A native SDK method named `tools.call` is not automatically MCP: inspect its actual route and owner. The existing native `agent_workspace` seam may be wrapped by a typed mobile adapter; do not invent a new endpoint in the client or bypass the supervisor-only checkout-binding boundary.

### 5.2 Conversations, queues, and thread organization

Preserve one leased headless conversation owner per canonical thread. Detach, tab switch, background, terminal close, thread reorganization, or app termination must not issue Stop. Explicit Stop affects the selected run and preserves the established outbox-pause semantics. Durable-before-clear, stable command identity, and uncertain-outcome recovery remain mandatory.

Approvals are never queued or replayed. Distinguish the user's chosen decision, owner acceptance, and run confirmation. A resolved/stale approval cannot be decided again. Thread rename, move/archive, preferences and other revisioned updates use real preconditions and reconcile conflicts.

T3 thread UI must be mapped to existing Theorem thread/sidebar APIs. Active-run archive is refused without stopping the run. Idle archive/restore must succeed when authorized. Delete copy and effects follow Theorem retention/shared-reference semantics; do not inherit donor behavior that permanently removes unrelated terminal history. Offline organization is allowed only for operations with a durable intent/receipt and conflict policy; otherwise retain the user's intent as unsent, explain its status, and await explicit recovery.

### 5.3 Git execution and publication

Keep Git execution on the environment that owns the checkout. The typed action context must identify the actual environment, canonical workspace/repository/checkout, expected branch/ref and relevant revision. A related-repository action must not overwrite the primary thread's branch/workspace metadata.

Use the existing `theorem-ide-runtime` SCM owner and SDK. The current route is `POST /api/environment/v1/workspaces/{workspaceId}/operations/{operation}`. Existing operations cover status, diffs, content, branches, staging, commit/amend, checkout, merge/conflict resolution, fetch/push, history and blame. Exact current methods and gaps are in the integration map.

Add missing typed SDK/owner integration for required pull, worktree and PR flows. Reuse the existing agent-workspace and GitHub capability owners where appropriate. Do not issue arbitrary shell commands from the phone to simulate a missing product operation. Do not treat connection-management endpoints as a complete PR client.

Required effect semantics:

- Serialize conflicting mutations per canonical checkout. Independent checkouts may proceed independently. The owner must revalidate the relevant branch/head/index/content preconditions at the effect boundary; a client-only check is insufficient.
- The selected-file commit includes exactly the intended reviewed files/content and excludes unrelated changes. Preserve unrelated staged index entries and unselected worktree content. A failed commit keeps the message and selections. A branch-created/commit-failed partial outcome preserves the actual branch and does not create repeated branches on retry.
- Stale branch/head/index/diff state causes explicit refresh/review or a truthful conflict. Never silently commit, discard or merge content different from the user's reviewed target.
- Inspect the current retry gap before implementation: `WorkspaceScm` allocates fresh keys, and the inspected proxy/host path does not establish durable deduplication. Passing an idempotency header is not proof of idempotency.
- An uncertain commit/amend/merge/push/PR operation must reconcile a durable operation receipt and authoritative state before any replay. If durable replay is added, the owner must bind a stable operation ID to actor, target and request digest, persist progress/outcome, reject ID reuse with different payload, and retain enough state to resolve a lost response. A receipt must distinguish committed intent from completed external effect.
- Without a proven outcome, show uncertainty and an explicit recovery path. Do not silently retry under a fresh key, report success, or infer "nothing happened" from an absent response. A durable receipt cannot promise atomicity with a remote Git provider; uncertain external effects still require reconciliation.
- Non-fast-forward push never becomes force push automatically. Preserve exact source/destination ref and expected remote head where supported. New destructive/force actions require an explicit product interaction under the existing authority; none are needed for initial parity.
- Compound actions such as commit → push → create PR record each completed phase and its receipts. A failure or phone suspension resumes from the reconciled unfinished phase; it does not recommit completed content or duplicate an already-created PR. Partial completion must remain visible.
- Branch pagination must reach refs beyond page one; occupied-worktree branches are handled correctly. Worktree creation/release follows the existing writer/ownership rules, retains thread identity, and protects dirty or other agents' work.
- PR actions bind provider/repository/head/base and the review head. Stale-head merge and stale inline-comment placement are refused/revalidated. A failed comment preserves its draft; a retry cannot create duplicates. Conflict/permission/partial-stack outcomes reflect authoritative state.

Read-only success controls must accompany refusal tests so an always-disabled Git client cannot pass. Native repository status must distinguish empty/unborn, detached, unknown, unavailable and clean states. Unusual filenames, renames/deletions and binary content must remain correctly identified.

### 5.4 Settings

Reuse T3's settings hierarchy, search, forms, scope selectors and useful interaction states. Create a setting-to-owner registry with scope, read/write method, schema, effective-value rule, reset behavior, capabilities and error behavior for every exposed setting.

Keep client preferences, account defaults, thread/request overrides, project settings and environment/workspace settings distinct. Preserve Theorem's actual model/generation inheritance (request > conversation > account > model). Reuse `chat.preferences` and other established owners. Work-tracker settings are not a generic app-preferences store.

Show configured and effective values where inheritance matters. Clearing a project override reveals the parent value; it must not overwrite that parent. A missing/offline environment never redirects a write elsewhere. An explicit multi-environment action targets a fixed list and reports each result. Managed/read-only values remain explained and enforced at the owner. Failed persistence leaves the last confirmed value distinguishable from an unsaved edit.

### 5.5 Terminal, objects, and native capabilities

Retain the current Remux-derived session feature during the initial adoption slice. T3's Ghostty-based terminal may replace its renderer after equivalent native/session evidence. Keep one chosen renderer per mounted terminal and one transport owner per session. `terminal.close`/detach and `terminal.kill` are different actions. Use binding epochs/program generations where the actual owner supplies them; old input must not reach a replacement process after re-adoption.

Existing terminal/log-based agent access remains identified as such. Structured managed-agent interaction belongs to Theorem's provider/run contracts. Do not treat terminal output parsing or tmux paste as proof of structured approval semantics.

Rich replies and context chips preserve canonical object references and selected revisions, source attribution, attachments and typed outputs. Navigating between chat, changes, browser, library and computer views preserves the relevant working context. No-repository chat remains successful. Mobile co-browse does not require a new desktop browser-engine port in this change.

## 6. Requirements and traceability

| ID | Obligation | Primary acceptance evidence |
| --- | --- | --- |
| MT3-R01 | Broad, attributable native T3 reuse and flow parity | Import/parity manifest, source diff and review; every required flow assigned evidence or an explicit unresolved gate |
| MT3-R02 | Adaptive native shell with stable context and discoverable Git/threads/settings | MT3-T02, T10, T12; MT3-P04; native navigation recording |
| MT3-R03 | Resting Liquid Glass continuous-corner squircle and lower control row | MT3-T11, T12, T13; human shape/material assessment |
| MT3-R04 | Stable native editing, accessibility and fallback behavior | MT3-T02, T11–T13; MT3-P04; device keyboard/VoiceOver checks |
| MT3-R05 | Canonical conversation, durable send/queue, explicit Stop and approval authority | MT3-T01, T03, T04; MT3-P01, P02; existing outbox/approval regressions |
| MT3-R06 | Full thread organization mapped to existing owners with revision/retention rules | MT3-T10; upstream thread regressions and owner readback |
| MT3-R07 | Canonical multi-repository/workspace targeting | MT3-T06, T15; owner binding and independent Git readback |
| MT3-R08 | Git overview/review/selected-file commit parity and draft preservation | MT3-T05, T07; upstream commit/diff regressions and real repository state |
| MT3-R09 | Branch/worktree/pull flows with ownership and pagination | MT3-T15; branch pagination, pull/divergence and worktree owner integration cases |
| MT3-R10 | Git mutation preconditions, serialization and honest uncertain outcomes | MT3-T07, T08, T18; owner fault injection and real effect readback |
| MT3-R11 | PR workflows with real provider outcomes, head guards and draft recovery | MT3-T16; disposable remote/provider integration and adapted upstream PR regressions |
| MT3-R12 | Correct settings scopes, inheritance, reset, policy and conflict behavior | MT3-T09; MT3-P03; scoped settings and second-client readback |
| MT3-R13 | Accurate capabilities, offline/version/auth states and tenant isolation | MT3-T06, T09, T10, T17, T18; negative and successful controls |
| MT3-R14 | Persistent terminal attach/detach, correct target and epoch-safe input | MT3-T14; real session/native view lifecycle recording |
| MT3-R15 | Existing typed outputs, canonical references and phone integrations preserved | MT3-T17; existing output/intake/browser/presence regression suites |
| MT3-R16 | Matched SDK/native dependency integration without generated-source edits | Installed SDK package tests, typecheck, native build, provenance manifest |
| MT3-R17 | Evidence bound to current candidates, transparent residual gates | Evidence manifest/checks; no implementation narrative promoted to acceptance |
| MT3-R18 | Completion covers all required feature families, not only first slice | Full parity ledger, acceptance mapping and separate human review |

Existing criterion continuity: A05 → R02/R04/R05; A07/A24 → R05; A09/A10/A25 → R15; A11 → R15 without overriding canonical object work; A14/A16 → R14; A17/A26 → R02–R04; A18/A22 → R13/R16; A19 → R12; A20/A21 → R10/R13. A01/A02/A03/A04/A06/A08/A12/A13/A15/A23 retain their existing scope/status unless an adopted feature explicitly touches them. This change does not silently declare those earlier obligations complete or require unrelated unfinished features before useful Git/thread/settings delivery.

## 7. Acceptance suite and evidence

The `acceptance/` package supplies executable assertions for 18 fixed scenarios and four seeded property families through a thin evaluation adapter. That adapter is an evaluation boundary, not an invented product API. Its implementation must drive the real candidate app/SDK and obtain independent owner/Git witnesses. It must not return fixtures calculated to match expected output. Missing binding is `blocked`, not a skipped pass.

Fixed scenarios cover positive behavior and failure paths: durable send; navigation/relaunch; Stop; approval race; exact commit contents and index preservation; multiple repositories; stale HEAD; rejected push; scoped settings; thread actions; squircle/material; keyboard/type; accessibility; terminal epochs; branch/worktree occupancy; PR head/conflict behavior; no-repository chat/references; and uncertain Git outcome recovery. Upstream regression tests in the source maps expand these scenarios rather than being discarded.

Generated sequences vary event ordering/duplicates/gaps, command identity/retry boundaries, settings scopes, and navigation/draft state. Retain seed and full failing input. A small finite run is evidence for those inputs, not universal proof. If shrinking is unavailable, retain the complete reproducer instead of claiming a minimal counterexample.

Required native fixtures include normal and enlarged text; light/dark and material fallbacks; a narrow phone; narrow and wide iPad windows; keyboard open/closed and hardware keyboard; long messages/attachments; at least 500 conversation messages, 100 changed files/10,000 diff lines and more than 200 branch refs for the relevant stress paths. The app must remain operable without clipping essential actions or losing state. Record device/OS/build, timings and memory for the measured flows; do not substitute web screenshots for native behavior.

Run owner/Git integration cases against temporary local repositories and a designated test remote/provider. Independently inspect refs, trees, index, worktree content and provider outcomes. Test a successful authorized action alongside each refusal family. Preserve every unselected file and unrelated checkout. No real user repo is a disposable fixture.

The evidence policy distinguishes authored, not-run, blocked, failed, passed, stale and human-not-assessed. Harness checks and checker mutations validate the test machinery only. They do not establish that a native product scenario passed. Implementer-run results are diagnostic/reported until an evaluator with a separate authority boundary verifies them. Hashes establish reproducibility, not access control. No autonomous feature-acceptance score is authorized.

## 8. Delivery order and completion

1. **Baseline and contract reconciliation.** Read actual instructions; pin donors/candidates; preserve old criterion IDs; capture existing native behavior; build the reuse and capability maps. Confirm installed SDK shapes and existing owner availability. Keep this bounded to the selected feature slices.
2. **First working slice.** T3-derived native thread list/detail and squircle composer over one existing Theorem conversation, plus Git overview/diff and a selected-file commit against a disposable real checkout. Demonstrate send/queue/Stop, a successful commit, a rejected stale action and background/recovery. Preserve Remux and phone capabilities.
3. **Git expansion.** Branches/worktrees/pull/push, review, related repositories and PR flows. Add missing typed owner integration, concurrency preconditions and receipt/reconciliation semantics before exposing unsafe retries.
4. **Threads and settings parity.** Port organization/actions, agents/questions/queues and settings navigation/forms; map each operation to actual scope/retention/version policy. Carry upstream regressions.
5. **Native completion.** Complete adaptive presentation, rich outputs, terminal comparison/migration if justified, native dependency integration, accessibility, stress cases and physical-device evidence. Review import/parity deviations and residual gates.

The first slice is an integration checkpoint, not the task's completion. Continue through all in-scope obligations. Isolate independently actionable work with subagents where useful, but use one owner for shared contracts and avoid concurrent native builds on the same build directory. Failed attempts should retain evidence; after two attempts with the same failure, state a changed hypothesis before retrying.

Complete when required native flows operate through Theorem, existing meaningful mobile behavior remains covered, SDK and owner changes are tested together, all obligatory acceptance cases have current evidence, and the remaining human/device/release decisions are explicitly recorded. A green typecheck, a mock-only screen, an imported directory, or a successful simulator launch is insufficient by itself.

Deliver reviewable commits/PRs per repository; a migration/reuse manifest; criterion-to-test results; exact commands and candidate revisions; native captures; unresolved capabilities; and a short explanation of what was reused, changed and proven. Do not represent absent credentials/device access as a product pass or as a reason to stop all other authorized work.

## 9. Primary references

- [T3 pinned mobile architecture](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/docs/internals/11_mobile-layout.md)
- [T3 pinned connection runtime](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/docs/internals/09_connection-runtime.md)
- [T3 pinned composer surface](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/components/ComposerSurface.tsx)
- [Theorem mobile instructions](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/AGENTS.md)
- [Existing iOS specification](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/docs/plans/theorem-ios.md)
- [Existing chat evidence](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/docs/plans/mobile-chat-first-implementation.md)
- [Theorem session capability](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/modules/theorem-session/README.md)
- [Apple materials](https://developer.apple.com/design/human-interface-guidelines/materials)
- [Apple tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars)

See `T3-SOURCE-MAP.md` and `THEOREM-INTEGRATION-MAP.md` for the detailed source/test map. See `HANDOFF.md`, `EVIDENCE-POLICY.md` and the acceptance runner README for execution and review instructions.
