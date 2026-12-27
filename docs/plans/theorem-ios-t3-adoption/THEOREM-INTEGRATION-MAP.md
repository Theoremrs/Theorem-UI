# Theorem iOS / T3 native integration: source audit

## Purpose and evidence boundary

This document maps the inspected Theorem implementation to the requested broad adoption of T3 Code's native iOS application: its Git client, threads, settings, and other useful native flows, with a Theorem composer using native Liquid Glass and a squircle at rest.

T3 has a native React Native/Expo application. This audit does not recommend limiting adoption to a visual reference or porting the desktop DOM application. The companion upstream audit identifies the actual T3 native code to adopt. Theorem's existing presentation may be replaced; its semantic owners and native capabilities must either remain behind adapters or be migrated with regression evidence.

**Evidence class: source inspection only.** No implementation was changed, no tests were executed, no device or simulator was run, and no live Git operation or external task was initiated for this audit. An exported SDK method, an owner function, a checked-in test, and a deployed working feature are distinct evidence. The SDK itself records that some contracts can be ahead of their deployed backend.

The governing specification and its technical requirements remain the authored requirements. The integration recommendations and test targets below support that specification; this document is not a competing requirement or completion ledger.

## 1. Inspected immutable baselines

| Repository | Default branch commit inspected | Source |
|---|---|---|
| Theoremrs/Theorem-UI | `7ee6093b2d66b41da728da6a4a1e2a846e641312` | [Commit](https://github.com/Theoremrs/Theorem-UI/commit/7ee6093b2d66b41da728da6a4a1e2a846e641312) |
| Theoremrs/Theorem | `91b05addc5f596603b745113bd2d0d2df05143fa` | [Commit](https://github.com/Theoremrs/Theorem/commit/91b05addc5f596603b745113bd2d0d2df05143fa) |

The old `Travis-Gilbert/Theorem` and `Travis-Gilbert/Platinum` repository locations redirected to the `Theoremrs` organization during inspection. Bind implementation reads to the actual checkout revision; do not silently assume a later main has the same contracts.

### Existing local work to preserve

The following is dispatch context supplied by the coordinating agent, not independently inspected by this audit:

- `/Users/travisgilbert/Code/Theorem-UI`: branch `feat/record-table-data-model`, revision beginning `25b19081`, with `.claude/worktrees` untracked.
- `/Users/travisgilbert/Code/Theorem`: branch `claude/native-first-surface`, revision beginning `34e848`, with untracked skill files.

Implementation is intended to use fresh worktrees from fetched `origin/main`, preserving all existing work. Inspect current branches, dirtiness, worktrees, and remote heads before creating the lanes. Do not reset, clean, stash, overwrite, or pull across another lane's edits. Record the implementation lane's actual bases separately from the source-audit baselines above.

## 2. Applicable repository guidance

Read guidance in the implementation checkout before changing it:

- [Theorem AGENTS.md](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/AGENTS.md)
- [Engineering conventions](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/CONVENTIONS.md)
- [Engineering index](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/docs/engineering/README.md)
- [Technical requirements standard](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/docs/engineering/standards/technical-requirements.md)
- [Mobile AGENTS.md](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/AGENTS.md)

No root `AGENTS.md` was present in Theorem-UI at the inspected commit. The mobile rules identify `mobile/README.md`, the governing iOS spec and checklist, and Theorem's design guidance as additional relevant sources.

Theorem's root guidance normally excludes frozen frontend roots unless a task explicitly names them. This task explicitly requests the mobile/iOS work; that exception is within the already authorized scope and is not a reason to seek another permission.

Relevant ownership rules:

- Theorem-owned clients use native typed product APIs and owners. `/mcp` is external interoperability, not the app's domain data plane.
- Missing native operations are added at their owner; the client does not invent state or route its private product calls through MCP.
- Theorem retains its product ownership; do not revive the retired CommonPlace split.
- Source and live evidence are reported separately. Skipped, blocked, and unexecuted checks are not passed.
- SDK changes are made in `Theorem/packages/theorem-sdk` and repacked for mobile; never patch `node_modules`.
- Mobile `ios/` is generated through Expo CNG. Change `app.config.ts`, config plugins or `modules/`, not generated native source.
- Vendored Remux changes require the integration module or a recorded vendor patch.

## 3. Current app and conversation seams

The existing app is under `Theorem-UI/mobile`, using Expo SDK 58, React Native 0.88.1 and React 19.3.0 at the inspected lock/configuration. It already has native tabs, an adaptable iPad sidebar, Theorem SDK conversations, a native Remux module, contextual WKWebView, Keychain authentication and local recovery.

Primary sources:

- [Mobile README](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/README.md)
- [Mobile package.json](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/package.json)
- [Conversation runtime](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/features/chat/runtime.ts)
- [Conversation binding](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/features/chat/binding.ts)
- [Outbox](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/features/chat/outbox.ts)
- [Authenticated client and mutation helper](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/lib/theorem.ts)

| Concern | Existing location / semantic owner | Integration consequence |
|---|---|---|
| Native navigation | `mobile/src/app/(tabs)/_layout.tsx` | Adopt T3 native navigation and destinations while preserving Theorem identity, routing and supported native features. |
| Conversation presentation | `features/chat/conversation-surface.tsx`, `message-view.tsx`, `output-part.tsx` | Presentation can be replaced broadly. Preserve existing typed Theorem content, approvals, app previews and failure rendering where applicable. |
| Conversation lifecycle | `features/chat/binding.ts` | One `HeadlessConversation` per thread. Views lease it; the last release detaches observation, not execution. |
| Runtime projection | `features/chat/runtime.ts` | Current Assistant UI binding projects Theorem state. T3's native state adapter must preserve one command owner rather than create a parallel conversation store. |
| Durable waiting messages | `features/chat/outbox.ts`, `outbox-store.ts`, `queue.ts` | A queued message keeps its ID through dispatch and termination. Stop pauses the queue; another explicit Send releases it. |
| Command recovery | `lib/journal-store.ts` and SDK `HeadlessConversation` | Identity includes authority, tenant and principal; credential-bearing journals are refused. |
| Drafts | Existing runtime and draft store | Preserve local text and attachment identity through screen replacement and migration. |
| Native features | Intake, presence, invocation, phone-actions, Theo, browser and session modules | Rehost useful native features instead of dropping them as a side effect of T3 adoption. |

Assistant UI is an implementation choice, not an immutable architectural requirement. It can be retired from the adopted screens after parity and the semantic tests pass. Keeping two runtimes, two independent outboxes or two send paths is not an acceptable migration shortcut.

### SDK version mismatch to resolve

- Mobile currently uses `vendor/theoremharness-sdk-0.6.0-alpha.10.tgz`.
- The audited Theorem SDK source declares `0.6.0-alpha.18`.
- Source: [SDK package.json](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/package.json).

Select and build a matched package from the implementation revision. Verify installed exports, Metro/native compatibility, generated contracts and actual owner responses. Do not infer mobile availability from a newer SDK source file alone.

## 4. Git owner and available operations

Theorem already has substantial Git functionality. Git executes on the authorized workspace host.

Principal sources:

- [Native SCM owner](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/rustyredcore_THG/crates/theorem-ide-runtime/src/scm.rs)
- [SCM comparisons](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/rustyredcore_THG/crates/theorem-ide-runtime/src/scm_compare.rs)
- [Advertised operation registry](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/rustyredcore_THG/crates/theorem-ide-runtime/src/sdk-operations.json)
- [Runtime ownership record](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/rustyredcore_THG/crates/theorem-ide-runtime/CRATE.md)
- [WorkspaceScm helper](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/src/scm.ts)
- [Generated SCM client](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/resources/ide/resources/scm/client/Client.ts)

Existing route: `POST /api/environment/v1/workspaces/{workspaceId}/operations/{operation}`.

| Git function | Existing native operation | Material behavior / limitation |
|---|---|---|
| Status | `scm.status` | Staged and unstaged porcelain letters remain separate; branch can be null for detached HEAD; upstream/ahead/behind may be absent on older hosts. |
| Diffs | `scm.diff` | Unified diff with hunks; max-line bound returns `too_large` and no partial text. |
| Changed file summary | `scm.changes` | File status, rename source and line counts; binary files have no line counts. |
| Revision/index content | `scm.show` | `index` or Git revision. |
| Branch inventory | `scm.branches` | Includes remote branches and remote default branch where known. |
| File and hunk staging | `scm.stage`, `scm.unstage` | Native owner accepts whole paths or a path plus hunk. The convenience helper exposes whole-path methods only. |
| Discard/recovery | `scm.discard`, `scm.restore` | Discard returns a host `restore_id`; restoring is an explicit operation. |
| Commit/amend | `scm.commit`, `scm.commit.amend` | Commits the index; does not silently stage other paths. Amend refuses an unborn branch. |
| Branch create/switch | `scm.branch` | `name` with optional create. |
| Revision checkout | `scm.checkout` | Can detach HEAD. |
| Merge | `scm.merge` | No implicit commit; conflict result differs from clean merge result. |
| Conflict read/resolve | `scm.conflict`, `scm.resolve` | Base/ours/theirs distinguish absent null from an existing empty string. Invalid UTF-8 marks binary and suppresses text sides. |
| Fetch/push | `scm.fetch`, `scm.push` | Existing push accepts remote/ref and does not implement a force escalation path. |
| History/blame | `scm.log`, `scm.blame` | Log retains full multiline body. |

Adopt T3's native Git client broadly and map its operations to these real owners. Extend the typed SDK at its source for missing named shapes/helpers. Do not reimplement Git in the phone or send arbitrary command strings from UI code.

### Existing coverage is not full T3 Git parity

The advertised SCM registry has no pull, rebase, stash, remote-configuration, worktree-management or PR operation. Underlying code elsewhere may satisfy parts of these features, but the current native SCM registry and mobile SDK adapter do not establish complete product integration. Preserve those requested features in the implementation scope and add their missing owner integration; do not silently omit them or represent a disabled control as finished parity.

## 5. Critical mutation retry and stale-state gaps

Sources:

- [Product environment proxy](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/rustyredcore_THG/crates/rustyred-thg-server/src/theorem_environment.rs)
- [Host HTTP dispatcher](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/apps/theorem-ide-host/src/http.rs)
- [SDK retry documentation](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/README.md)

Observed facts:

1. `WorkspaceScm.call()` generates a new UUID for each invocation.
2. Generated SCM methods require an `Idempotency-Key` header.
3. The inspected product proxy's `forward_admitted` forwards authorization, tenant, actor, content type and SSE cursor, but does not forward this idempotency header.
4. The inspected host `call()` directly invokes `session.call(operation, arguments)`; no deduplication using that HTTP header was established.
5. The SDK README explicitly says implicit retries default to zero and SCM, terminals, workers and extensions retain native effect and retry semantics.

**Consequence:** the presence of an idempotency header does not prove safe mutation replay. Commit, amend, merge, push and PR creation must not be automatically repeated after an unknown outcome. Preserve an honest uncertain state and reconcile through an established operation receipt or authoritative state. If durable retry is part of the delivered client, implement stable operation identity, request digest, receipt persistence and reconciliation at the real owner before enabling it.

The inspected SCM operations also do not establish an enforced `expected_head` or complete index/worktree precondition contract for commit, checkout and push. The mobile UI can become stale while another client or agent changes the repository. Any proposed stale-review guard must be implemented and tested at the owner, bound to the repository/worktree, relevant refs and reviewed index/content state; adding an unused client field is insufficient.

These are explicit integration work items. They are not reasons to replace Theorem's owner with T3's independent authority or to claim existing chat idempotency automatically covers Git.

## 6. Worktrees, pull and PRs: separate authorities

### Managed worktree owner exists

- [theorem-agent-workspace README](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/rustyredcore_THG/crates/theorem-agent-workspace/README.md)
- [Native agent_workspace entry](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/rustyredcore_THG/crates/api/src/agent_workspace_tools.rs)
- [Existing SDK-mod caller](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/mods/claude/src/workspaces.ts)

The owner handles managed worktrees, resolution/provisioning, one writer per checkout, changes, handoff/release and capture. The graph/API layer persists and authorizes the record. This is candidate reuse for T3's worktree flows; it is not evidence of an already-complete native mobile worktree client.

The existing caller uses `client.tools.call({name:"agent_workspace", ...})`. Its route is `/api/environment/v1/tools/{name}/call`, a native product capability route, **not MCP**. Do not confuse the method name with MCP `tools/call`. A typed adapter must still validate and preserve this owner's actual schema and identity.

### PR-open library seam exists

- [rustyred-git implementation](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/apps/rustyred-git/src/lib.rs)
- [rustyred-git README](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/apps/rustyred-git/README.md)

`GitHubClient::create_pull_request`, `PullRequestInput` and `PullRequestReceipt` provide a direct Rust GitHub REST seam. This is a library capability, not proof of a mounted typed mobile API. Token minting/custody remains external to that library.

The SDK's `connections.github` manages connection state/configuration, tracked repositories and webhook deliveries. It does not establish PR list/create/update/merge or review APIs. Do not map a PR screen onto an unrelated connection-management endpoint.

Pull, merge, rebase, worktree deletion, PR creation and PR merge are distinct operations with distinct receipts and safety semantics. The implementation must enumerate exactly which adopted T3 functions require a native owner route or typed SDK addition. Never invent route names in the client before the owner contract exists.

## 7. Canonical workspace binding and terminal integration

Sources:

- [Remote workspace generated client](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/resources/remoteWorkspaces/client/Client.ts)
- [Workspace live stream helper](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/src/live.ts)
- [TerminalChannel](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/src/terminal.ts)
- [Host ownership record](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/apps/theorem-ide-host/CRATE.md)
- [Remux integration module](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/modules/theorem-session/README.md)

`remoteWorkspaces` exposes list/open/describe/close/restart/attach/detach, capabilities and live streams. `WorkspaceLive` handles cursor/resync behavior. `TerminalChannel` handles attach, input, reply, paste, resize, close, kill, binding epochs, reset and typed adoption/loss states.

Important boundaries:

- `terminal.close` detaches; `terminal.kill` ends the process.
- Native PTY and Herdr processes have different host-restart survival behavior.
- Re-adoption can preserve session ID but change binding epoch or program generation. Old input must not reach a replacement screen/process.
- Pending adoption, unavailable backend, ended session and disconnected observation are different states.
- A live socket is observation, not proof that a phone owns the continuing process.
- `remoteWorkspaces.bindCheckout` exists in generated SDK, but the product proxy explicitly refuses checkout binding as supervisor-only. Mobile must not call it as a user-facing root-selection shortcut.

The inspected `Project` and `Thread` types do not expose a canonical repository/worktree binding field. Multi-repository T3 parity needs owner-returned bindings; sanitized project IDs, guessed paths and local-only associations are insufficient.

Remux remains useful for native Ghostty rendering, SSH, Keychain computer credentials, terminal attachments and lifecycle. Its current Theorem integration uses undocumented Claude/Codex JSONL logs and tmux paste for remote agent chat; this is not equivalent to a structured provider run/approval channel. T3's structured native session experience must be integrated without obscuring this difference.

## 8. Threads and organization

Sources:

- [Current mobile thread wrapper](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/features/chat/threads.ts)
- [Generated thread API](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/resources/chat/resources/threads/client/Client.ts)
- [Thread update contract](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/resources/chat/resources/threads/client/requests/UpdateThread.ts)
- [Sidebar API](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/resources/chat/resources/sidebar/client/Client.ts)
- [Canonical Thread](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/types/Thread.ts)

The current mobile wrapper uses list/create only. Existing SDK APIs cover more:

| Adopted behavior | Existing API |
|---|---|
| List/create/get | `chat.threads.list/create/get` |
| Rename/move/archive/generation changes | `chat.threads.update` |
| Delete/restore | `chat.threads.delete/restore` |
| Conversation fork | `chat.threads.fork` |
| Pin/tag/unread | `chat.sidebar.markThread` |
| Placement | `chat.sidebar.placeThread` |
| Mark seen | `chat.sidebar.seeThread` |
| Snooze/wake | `chat.sidebar.setLater/wakeThread` |
| Project state/outputs | `chat.sidebar.setProjectState/projectOutputs` |

Thread update requires `If-Match` and supports `title`, `projectId`, `archived`, `selectedBranchId` and `generation`. Conversation branches are not Git branches. Preserve `threadId`, active run ID/cursor, revision, pending turn, last run and origin through T3's projections. Update calls may assert expected tenant/principal; identity must not silently change under a retained session.

## 9. Settings, authentication and scope

Sources:

- [Existing mobile settings](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/app/settings.tsx)
- [Preference API](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/resources/chat/resources/preferences/client/Client.ts)
- [Preference mutation contract](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/resources/chat/resources/preferences/client/requests/ChatPreferencesUpdate.ts)
- [Generation settings contract](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/types/GenerationSettings.ts)
- [GitHub connections client](https://github.com/Theoremrs/Theorem/blob/91b05addc5f596603b745113bd2d0d2df05143fa/packages/theorem-sdk/generated/api/resources/connections/resources/github/client/Client.ts)

| Setting family | Existing owner / scope |
|---|---|
| System/light/dark appearance | Mobile preferences/theme; local presentation |
| Show terminal | Mobile preference; changes visibility, not the remote process |
| Saved SSH computers and trust | Remux device store and Keychain |
| Authenticated identity | `session.bootstrap()`; bearer supplied by mobile auth |
| Starred/default/decision model | `chat.preferences.get/replace`; account-level revisioned data |
| Effort, output limit, response detail, run budget | Generation settings; inheritance is request > conversation > account > model |
| Thread-specific generation | `chat.threads.update` with revision |
| Organization/sidebar data | Existing organization/sidebar owners |
| IDE/workspace setting | `ide.settings.set` native owner |
| Work-tracker/GitHub sync settings | `work.settings.get/replace`; not general app preferences |
| Connected GitHub/MCP services | Respective `connections` resources; service credentials and capabilities remain with their owners |

Adopt T3's settings UX, but map each control to the actual owner and declared scope. Local selection is not proof a host/provider setting changed. Show confirmed/effective state and handle revision conflicts or capability refusal honestly.

The mobile client sends its bearer to the configured authority. Tokens stay in Keychain and do not enter drafts, journals, logs or the JS bundle. Account replacement must isolate principal, tenant and authority. Repository URLs and host authority supplied by content or arbitrary request fields must not redirect those credentials.

## 10. Approval and durable outbox invariants

Sources:

- [Approval UI/command](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/features/chat/approval-card.tsx)
- [Approval state projection](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/features/chat/approval.ts)
- [Durable outbox](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/features/chat/outbox.ts)

Approval calls use `chat.runs.command` with `command:"approval"`, the real run/approval/tool-call IDs, the selected option/decision and stable mutation key. The current UI distinguishes sending, accepted by Theorem, and confirmed by the run. Approvals are never queued offline or replayed on reconnect.

The outbox persists a chat message before clearing its draft, keeps the message ID through dispatch, and retains dispatched items until the SDK journal owns reconciliation. Stop pauses the queue and reports persistence failures instead of claiming durability. A definite refusal returns the words; an unknown admission retains its identity. These are chat semantics and must not be applied blindly to the non-idempotent Git paths described above.

## 11. Native composer and visual migration

Sources:

- [Conversation/composer surface](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/features/chat/conversation-surface.tsx)
- [Native material implementation](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/ui/control-material.tsx)
- [Material availability policy](https://github.com/Theoremrs/Theorem-UI/blob/7ee6093b2d66b41da728da6a4a1e2a846e641312/mobile/src/ui/material-policy.ts)

Existing `ControlMaterial` uses actual `expo-glass-effect` `GlassView`, with runtime/design-availability checks and a Reduce Transparency fallback. Decoration changes leave the input mounted. The current composer has a multiline input with a separate controls row below it and reserves its measured space above the native tabs.

The current shape is `borderRadius:16`; this does not establish a native continuous squircle. The requested native Liquid Glass squircle at rest is a deliberate geometry change to implement and observe. Preserve text, cursor/selection, attachments, keyboard handling and control meanings while adopting the new T3-based screen composition. Do not satisfy the shape with a desktop webview pill or a screenshot-only approximation.

## 12. Verification targets for the governing acceptance suite

These are coverage recommendations to bind to the specification's canonical requirement IDs.

### Git and repository binding

- Resolve owner-returned repository/worktree IDs; switching thread/project cannot mutate another checkout.
- Show staged and unstaged modifications independently; stage/unstage one hunk without changing other hunks/files.
- Exercise unborn branch, detached HEAD, rename, deletion, binary and Unicode/tab/newline filenames.
- Change HEAD/index/worktree after review and verify authoritative stale-state refusal or revalidation.
- Lose a commit/amend/merge/push response and terminate the app; do not repeat or claim success without reconciliation.
- Refuse non-fast-forward push without force escalation and preserve the reviewed ref.
- Preserve absent versus empty conflict stages and binary limitations; resolve through the real owner and re-read status.
- Discard and restore by real receipt without touching unrelated changes.
- Refuse unsafe worktree deletion: active writer, dirty content, unpushed commits, another agent's checkout.
- Lose PR-create acknowledgement; reconcile at most one intended PR with correct repository/head/base.
- Represent unavailable capability/offline host as unavailable, not an empty clean repository or a successful mutation.

### Threads, settings, lifecycle and authorization

- Native screen navigation, background, termination and relaunch retain one run and the correct draft; only Stop cancels.
- Preserve durable-before-clear, stable chat identity, paused queue after Stop, failed-persistence reporting and refusal/uncertainty behavior.
- Isolate journal/outbox/draft data across account, principal, tenant and authority changes.
- Handle revision conflicts for rename/move/archive/preferences without overwriting another client.
- Verify pin/read/snooze/archive/delete through persistence and another client.
- Settings show scope, requested value and confirmed/effective result; failure retains the last confirmed value.
- Approvals remain bound to real IDs, resolve once across clients and never enter automatic offline replay.
- Terminal close detaches; stale epoch input is refused after restart/adoption; replacement shells are labeled truthfully.

### Native composition and performance evidence

- Observe the requested idle squircle and real native glass in both themes with controls below the composer.
- Focus, multiline growth, keyboard appearance/dismissal and navigation preserve input mount, draft, selection and attachments.
- Keep Queue/Send/Stop meanings distinct during a live run.
- Verify large text, VoiceOver, Reduce Transparency, Reduce Motion and safe areas on supported native targets.
- Exercise long conversations, large diffs and frequent live events on a physical iPhone. Source inspection, a mocked fixture and a successful export do not replace device evidence.

## 13. Existing test locations and focused commands

### Mobile regression sources

Under `mobile/src/features/chat`: `binding.test.ts`, `outbox.test.ts`, `outbox-store.test.ts`, `queue.test.ts`, `approval.test.ts`, `recovery.test.ts`, `thread-model.test.ts`, plus presentation/rich-output tests. Under `mobile/src/lib`: `journal-store.test.ts`.

The existing outbox tests cover durable submit, uncertain send identity, app termination, Stop pause persistence, failed submit storage, failed removal storage and sign-out clearing. Binding tests cover multiple leases and background/detach without stopping. Journal tests cover principal/tenant/authority scoping, credential rejection and lossless large integers.

Run in `Theorem-UI/mobile`:

- `bun run typecheck`
- `bun run test`
- `bun run export:ios`
- `bun run doctor`
- `bun run ghosttykit` before native dependency installation/build when required
- `bun run ios` for local native build/run

These are existing scripts. Add meaningful T3 adoption/Git integration tests to the actual app test runner; avoid implementation-mirroring tests or broad optional reruns after concrete risks are resolved.

### SDK tests

Relevant existing files under `packages/theorem-sdk/tests`: `language.test.ts`, `workbench-contract.test.ts`, `workbench-remaining.test.ts`, `workbench-request-shapes.test.ts`, `terminal-channel.test.ts`, `terminal-control.test.ts`, `headless.test.ts`, `sdk-line-merge.test.ts` and package checks.

Run in `Theorem/packages/theorem-sdk` as applicable:

- `npm run typecheck`
- `npm test`
- `npm run test:package`
- `npm run check:rust-contract`

### Native Git/host tests

The real-Git tests in `theorem-ide-runtime/src/scm.rs` include index/worktree separation, one-hunk staging, untracked hunk staging, `truthful_conflict_*`, amend behavior, multiline log bodies, and discard/restore. Host integration includes `apps/theorem-ide-host/tests/coding_loop.rs` and terminal/Herdr tests.

Follow the owning manifest and focused ladder:

- `cargo check --locked -p theorem-ide-runtime --lib --manifest-path rustyredcore_THG/Cargo.toml`
- `cargo nextest run --locked -p theorem-ide-runtime --lib --manifest-path rustyredcore_THG/Cargo.toml`
- Host checks use the independent `apps/theorem-ide-host/Cargo.toml` manifest.
- Real Herdr tests require `hc`, explicit execution of the appropriate ignored test target and single-threaded core startup.
- Lease a pooled Cargo target through `scripts/cargo-slot.sh`; do not create another private target tree or reuse the user's live checkout target.
- Run `scripts/check-test-attributes.py` after a merge/cherry-pick affecting Rust, as required by current repository conventions.

### Evidence reporting

Record exact commit/package revisions, commands, configurations and outcomes. Separate source implemented, unit/contract tested, native build, simulator interaction, physical device and deployed owner evidence. Preserve the existing checklist fields `oracle_class`, `implementation_mode`, `evidence_class`, `substitution_allowed` and `live_oracle_required`. A skipped or blocked native/device test remains skipped or blocked.

No checks in this section were executed by this source audit.
