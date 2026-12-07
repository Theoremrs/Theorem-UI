# T3 Code mobile source map for Theorem iOS

Status: read-only upstream audit, prepared as implementation handoff evidence. This file records what was inspected and what remains an integration requirement; it is not a claim that Theorem implements the listed behavior.

## Provenance and baseline

- Upstream: [pingdotgg/t3code](https://github.com/pingdotgg/t3code).
- Pinned commit: [f07f6bc789a311ef2c6eb441f0f966399f146c82](https://github.com/pingdotgg/t3code/commit/f07f6bc789a311ef2c6eb441f0f966399f146c82).
- Branch observed: `main`.
- Mobile subtree SHA: `4821323580f0d1b35b6d5e8a22d4c8ebf9ff8751`.
- Audit date: December 6, 2026.
- The complete mobile subtree listing contained 2,253 entries and was not truncated.
- Source links below are immutable and refer to the pinned commit.
- The audit inspected relevant source and upstream tests. It did not build the mobile app, execute its tests, or validate runtime behavior on a device.

## Product direction supported by this audit

Use the substantial native React Native/Expo application as the implementation source for mobile Git, threads, settings, conversation rendering, native input, and appropriate platform infrastructure. Preserve working interaction state machines, native modules, and relevant upstream regression tests. Theorem remains the authority for identity, objects, references, permissions, runs, workspaces, storage, and execution.

Implement the requested composer and control arrangement as a presentation change over the reused native machinery. The resting composer must use the requested Liquid Glass squircle geometry; inheriting upstream's compact pill does not satisfy that visual requirement. Stable app navigation and contextual composer actions should retain distinct semantic roles even when placed together.

“Near-wholesale reuse” means preserving the audited native feature implementations wherever they fit, then adapting their service boundary. It does not mean running two authoritative orchestrators for the same thread or assuming the upstream API can be replaced by changing a URL.

## Architecture references

- [docs/internals/01_architecture.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/docs/internals/01_architecture.md): server, client runtime, contracts, and provider ownership.
- [docs/internals/09_connection-runtime.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/docs/internals/09_connection-runtime.md): connection retry ownership, cached projections, resume behavior, replay, and operation retries.
- [docs/internals/11_mobile-layout.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/docs/internals/11_mobile-layout.md): router, workspace shell, feature screens, design system, and native layout.
- [docs/internals/12_mobile-navigation.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/docs/internals/12_mobile-navigation.md): selection versus navigation, native stack behavior, and dependency constraints.
- [apps/mobile/README.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/README.md): native development client and build workflow.
- [apps/mobile/package.json](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/package.json): native dependencies and shared workspace packages.

## Git and review parity inventory

| Capability | Inspected source | Verified behavior and boundary |
| --- | --- | --- |
| Repository overview | [apps/mobile/src/features/threads/git/GitOverviewSheet.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/GitOverviewSheet.tsx); [apps/mobile/src/features/threads/ThreadGitControls.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/ThreadGitControls.tsx) | Ref/branch and dirty state, ahead/behind counts, commit/push/PR actions, pull, linked PRs, and worktree context. |
| Related repositories | [apps/mobile/src/features/threads/git/ThreadRepositoryRows.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/ThreadRepositoryRows.tsx); [apps/mobile/src/state/thread-git-target.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/state/thread-git-target.ts) | Repository-specific targets beside the thread's primary folder. |
| Commit selection | [apps/mobile/src/features/threads/git/GitCommitSheet.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/GitCommitSheet.tsx) | Whole-file selection/exclusion, commit message, current-branch commit, or feature-branch creation followed by commit. Carries an expected branch. |
| Branch selection | [apps/mobile/src/features/threads/git/GitBranchesSheet.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/GitBranchesSheet.tsx) | Paginated local branches, create-and-checkout, checkout existing branch, worktree occupancy handling. |
| Worktree creation | [apps/mobile/src/state/use-selected-thread-git-actions.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/state/use-selected-thread-git-actions.ts); [apps/mobile/src/features/threads/git/GitBranchesSheet.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/GitBranchesSheet.tsx) | Base and new-branch inputs, new worktree, and thread workspace metadata updates. Related-repository actions do not silently move the primary thread. |
| Publication confirmation | [apps/mobile/src/features/threads/git/GitConfirmSheet.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/GitConfirmSheet.tsx); [packages/client-runtime/src/state/gitActions.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/packages/client-runtime/src/state/gitActions.ts) | Default-branch confirmation and feature-branch alternative. Action labels and disabled reasons depend on actual status. |
| Git status and commands | [packages/client-runtime/src/state/vcs.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/packages/client-runtime/src/state/vcs.ts); [packages/client-runtime/src/state/vcsAction.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/packages/client-runtime/src/state/vcsAction.ts); [packages/client-runtime/src/state/vcsCommandScheduler.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/packages/client-runtime/src/state/vcsCommandScheduler.ts) | Status subscriptions, typed commands, checkout-scoped serialization, progress, and terminal success/failure. |
| Local review | [apps/mobile/src/features/review/ReviewSheet.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/review/ReviewSheet.tsx); [apps/mobile/src/features/review/useReviewSections.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/review/useReviewSections.ts); [apps/mobile/src/features/review/useReviewDiffData.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/review/useReviewDiffData.ts); [apps/mobile/src/features/review/reviewModel.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/review/reviewModel.ts) | Branch changes, uncommitted edits, latest-turn/checkpoint diffs, file navigation, selected-line comment flow. |
| Native diff bridge | [apps/mobile/src/features/review/nativeReviewDiffAdapter.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/review/nativeReviewDiffAdapter.ts); [apps/mobile/src/features/diffs/nativeReviewDiffSurface.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/diffs/nativeReviewDiffSurface.ts); [apps/mobile/src/features/diffs/nativeReviewDiffHighlighter.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/diffs/nativeReviewDiffHighlighter.ts) | Bridge to the native review surface, highlighting, visibility, and render-state coordination. |
| PR list/detail | [apps/mobile/src/features/pull-requests/PullRequestsScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestsScreen.tsx); [apps/mobile/src/features/pull-requests/PullRequestRouteScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestRouteScreen.tsx); [apps/mobile/src/features/pull-requests/PullRequestFiles.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestFiles.tsx); [apps/mobile/src/features/pull-requests/PullRequestTimeline.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestTimeline.tsx) | Native mobile list, detail, files, activity, filters, paginated diff flow, and provider-aware terminology. |
| PR comments and reviews | [apps/mobile/src/features/pull-requests/PullRequestReviewSheet.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestReviewSheet.tsx); [apps/mobile/src/features/pull-requests/PullRequestInlineCommentScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestInlineCommentScreen.tsx); [apps/mobile/src/features/pull-requests/PullRequestDiscussionScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestDiscussionScreen.tsx) | Review/comment submission, inline drafts, stale-line handling, and discussion. |
| PR lifecycle | [apps/mobile/src/features/pull-requests/PullRequestMergeControls.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestMergeControls.tsx); [apps/mobile/src/features/pull-requests/pullRequestActions.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/pullRequestActions.ts); [apps/mobile/src/features/pull-requests/usePullRequestAction.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/usePullRequestAction.ts) | Capability- and permission-dependent actions; merge methods; auto-merge; stack guards; expected-head protection; conflicting/draft/closed/merged states. |
| PR metadata | [apps/mobile/src/features/pull-requests/PullRequestEditScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestEditScreen.tsx); [apps/mobile/src/features/pull-requests/PullRequestLabelsScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestLabelsScreen.tsx); [apps/mobile/src/features/pull-requests/PullRequestReviewersScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestReviewersScreen.tsx) | Dedicated edit, label, and reviewer screens. Availability depends on provider capabilities and permissions. |

### Features not established by this audit

- Whole-file commit selection is verified. Hunk staging and a separate staged/unstaged index editor are not verified.
- Thread history and turn/checkpoint diffs are verified. A general Git history graph, blame viewer, and arbitrary commit-history browser are not verified.
- PR conflict detection and merge blocking are verified. A native three-way conflict-resolution editor is not verified.
- The complete mobile subtree had no dedicated Git history/graph/conflict-editor path. This supports the limitation above, but a filename search alone is not proof that no ancillary implementation exists.
- Do not turn generic desktop/web T3 feature claims into mobile acceptance claims. Inventory the actual native route and reachable action.

Additional desired features can be specified as new Theorem work. They should not be silently counted as inherited upstream parity.

## Git adaptation boundary

Start with the native feature directories and preserve their meaningful regression tests. Adapt the app state/services they call:

- [apps/mobile/src/state/use-selected-thread-git-actions.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/state/use-selected-thread-git-actions.ts)
- [apps/mobile/src/state/use-selected-thread-git-state.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/state/use-selected-thread-git-state.ts)
- [apps/mobile/src/state/use-selected-thread-worktree.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/state/use-selected-thread-worktree.ts)
- [apps/mobile/src/state/vcs.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/state/vcs.ts)
- [packages/client-runtime/src/state/vcs.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/packages/client-runtime/src/state/vcs.ts)
- [packages/client-runtime/src/state/vcsAction.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/packages/client-runtime/src/state/vcsAction.ts)
- [packages/client-runtime/src/state/vcsCommandScheduler.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/packages/client-runtime/src/state/vcsCommandScheduler.ts)
- [packages/client-runtime/src/state/gitActions.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/packages/client-runtime/src/state/gitActions.ts)

Upstream Git operations are scoped by environment and checkout directory. The thread can own the work without its branch being the branch of every related repository. Ordinary commit/push authority is separate from permission to change a thread's branch/worktree. Theorem must preserve the distinction using its own authorization model.

Keep expected-branch and reviewed-head guards. Keep action progress and partial-failure semantics: a branch may have been created before commit failure, or some PR stack layers may have merged before another operation failed. Refresh the real server state after such outcomes.

The upstream client scheduler serializes operations within the client. Theorem must additionally arbitrate simultaneous desktop, phone, and agent operations at the authoritative workspace owner. A client-local queue is not a server concurrency guarantee.

## Threads parity inventory

| Area | Source entry points | Verified behavior |
| --- | --- | --- |
| Lists and organization | [apps/mobile/src/features/home/HomeScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/home/HomeScreen.tsx); [apps/mobile/src/features/home/ThreadListFilters.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/home/ThreadListFilters.tsx); [apps/mobile/src/features/home/useThreadListActions.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/home/useThreadListActions.ts); [apps/mobile/src/features/home/thread-swipe-actions.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/home/thread-swipe-actions.tsx) | Rename/regenerate title, pin/unpin, ordering, snooze/unsnooze, settle/unsettle, archive, delete, and supported undo flows. |
| Conversation | [apps/mobile/src/features/threads/ThreadRouteScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/ThreadRouteScreen.tsx); [apps/mobile/src/features/threads/ThreadDetailScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/ThreadDetailScreen.tsx); [apps/mobile/src/features/threads/ThreadFeed.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/ThreadFeed.tsx) | Thread route, feed, keyboard/input placement, and conversation state presentation. |
| Per-thread options | [apps/mobile/src/features/threads/ThreadSettingsSheet.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/ThreadSettingsSheet.tsx) | Model/provider/runtime settings and filters. Adapt capability and permission decisions to Theorem. |
| Queue | [apps/mobile/src/features/threads/ThreadQueueControl.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/ThreadQueueControl.tsx) | Queued-message view, edit, remove, send-now, and resume behavior. No queue-reordering claim is made by this audit. |
| Pending interactions | [apps/mobile/src/features/threads/PendingApprovalCard.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/PendingApprovalCard.tsx); [apps/mobile/src/features/threads/PendingUserInputCard.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/PendingUserInputCard.tsx); [apps/mobile/src/features/threads/ThreadAgentsSheet.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/ThreadAgentsSheet.tsx) | Approval/question/subagent surfaces driven by runtime state and capabilities. |
| Archive | [apps/mobile/src/features/archive/ArchivedThreadsScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/archive/ArchivedThreadsScreen.tsx) | Dedicated archived-thread list and restoration paths. |

Preserve Theorem's canonical identities and retention semantics. Upstream deletion presents permanent removal including terminal history; that behavior must not erase shared Theorem objects, references, or separately owned terminal sessions by accident. An organizational state change is not automatically a resource deletion.

Upstream queues some organizational actions while offline. Preserve this only where Theorem supplies an explicit durable-operation contract. Unsupported offline mutations must remain drafts or surface a clear unavailable state.

## Settings parity inventory

Reuse the native settings hierarchy, search, navigation, environment selection, and controls. Map each setting to a real Theorem setting and owner.

- [apps/mobile/src/features/settings/SettingsRouteScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/settings/SettingsRouteScreen.tsx)
- [apps/mobile/src/features/settings/settings-navigation.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/settings/settings-navigation.ts)
- [apps/mobile/src/features/settings/settings-search.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/settings/settings-search.ts)
- [apps/mobile/src/features/settings/settings-environment-filter.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/settings/settings-environment-filter.tsx)
- [apps/mobile/src/features/settings/settings-scoped-server.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/settings/settings-scoped-server.ts)
- [apps/mobile/src/features/settings/useSettingsWriter.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/settings/useSettingsWriter.ts)
- [apps/mobile/src/features/settings/ThreadSettingsSections.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/settings/ThreadSettingsSections.tsx)
- [apps/mobile/src/features/settings/SettingsSourceControlDetailRouteScreens.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/settings/SettingsSourceControlDetailRouteScreens.tsx)

Verified settings areas include general, appearance, thread rows, chat/follow-up, navigation tabs, keyboard, voice, providers, thread defaults, scheduled tasks, projects, source control/issues, worktrees, maintenance, labs, about, archive, environment management, and local client storage.

Preserve the distinction between client preferences, environment defaults, and project overrides. Project-scope writes accept only project-eligible keys. Resetting an override is different from replacing the environment default. Bulk environment changes operate on explicit targets and report partial failures by target. An offline target must not silently fall back to another environment.

Provider-, account-, and T3-service-specific settings require deliberate mapping or removal. A visible settings row must perform a supported Theorem operation; a copied screen that writes unused T3 configuration does not meet parity.

## Composer, dock, and native input map

| Module | Responsibility to retain or adapt |
| --- | --- |
| [apps/mobile/src/components/ComposerSurface.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/components/ComposerSurface.tsx) | Surface material, compact/expanded geometry, safe areas, scaled text sizing, motion. Replace resting geometry with the requested squircle. |
| [apps/mobile/src/components/ComposerToolbar.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/components/ComposerToolbar.tsx) | Contextual actions, buttons, toolbar row, overflow. |
| [apps/mobile/src/native/T3ComposerEditor.ios.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/native/T3ComposerEditor.ios.tsx) | Native editor, selection, revision acknowledgement, paste, and structured tokens. |
| [apps/mobile/src/features/threads/ThreadComposer.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/ThreadComposer.tsx) | Draft, attachments, model/options, dictation, and send/stop/resume composition. |
| [apps/mobile/src/features/threads/ThreadDetailScreen.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/ThreadDetailScreen.tsx) | KeyboardStickyView, conversation/feed and input coordination. |
| [apps/mobile/src/features/layout/workspace/WorkspaceTabDock.ios.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/layout/workspace/WorkspaceTabDock.ios.tsx) | Stable workspace navigation dock and native tab-bar bridge. |

Moving controls beneath the composer should retain keyboard, focus, native editor, paste, and draft state. Validate the resting squircle, multiline state, keyboard state, pending approval, running/stop state, and disconnected state separately.

## Native dependencies and attribution

Bring the relevant native build infrastructure with the app. Copying only TSX will not reproduce the implementation.

- [apps/mobile/package.json](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/package.json) and associated root lockfile/catalog, Expo configuration, config plugins, patches, and build settings.
- [apps/mobile/deps/README.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/deps/README.md) describes the pinned react-native-screens and enriched-markdown tarballs. Preserve their provenance and versions initially. Changes require a native rebuild.
- `apps/mobile/modules/t3-review-diff/`: native diff module and platform tests.
- `apps/mobile/modules/t3-highlights/`: native highlighting bridge and source.
- `apps/mobile/modules/t3-native-controls/`: native controls needed by the shell and platform behavior.
- [apps/mobile/modules/t3-source-text/UPSTREAM.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/modules/t3-source-text/UPSTREAM.md) and [apps/mobile/modules/t3-source-text/LICENSE](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/modules/t3-source-text/LICENSE): source-text module provenance and license.
- [apps/mobile/modules/t3-terminal/README.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/modules/t3-terminal/README.md) and [apps/mobile/modules/t3-terminal/THIRD_PARTY_NOTICES.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/modules/t3-terminal/THIRD_PARTY_NOTICES.md): terminal bridge and attribution.
- [apps/mobile/assets/fonts/THIRD_PARTY_NOTICES.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/assets/fonts/THIRD_PARTY_NOTICES.md): font notices.

Terminal notice facts: libghostty-vt 1.0.2 iOS XCFramework; vendored Ghostty revision `573c4a21e02311ae87844af26b6a7a179f82858e`; MIT license. Keep the notice and native artifacts synchronized.

Upstream source is MIT licensed; see [LICENSE](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/LICENSE). Preserve applicable notices and use Theorem's identity and branding. The separate branding policy is [TRADEMARK.md](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/TRADEMARK.md).

Maintain an import manifest recording repository URL, pinned commit, imported paths, license/notices, native dependency provenance, and local modifications. Preserve enough structure to apply upstream reliability fixes without reconstructing the origin of copied code.

## Upstream regression tests to retain and adapt

| Test source | Behavior that matters |
| --- | --- |
| [apps/mobile/src/features/threads/git/GitCommitSheet.test.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/GitCommitSheet.test.tsx) | Keep message/file exclusions after failure; clear after success; reject stale full status after branch changes; bind expected branch; preserve partial feature-branch progress. |
| [apps/mobile/src/features/threads/git/GitBranchesSheet.occupancy.test.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/GitBranchesSheet.occupancy.test.tsx) | Recognize the thread's own checkout and reject a branch occupied elsewhere. |
| [apps/mobile/src/features/threads/git/GitBranchesSheet.pagination.test.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/GitBranchesSheet.pagination.test.tsx) | Reach branches beyond the first page. |
| [apps/mobile/src/features/threads/git/GitConfirmSheet.test.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/threads/git/GitConfirmSheet.test.tsx) | Confirmation describes the actual checked-out branch and action. |
| [apps/mobile/src/state/use-selected-thread-git-actions.test.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/state/use-selected-thread-git-actions.test.ts) | Separate Git/thread permissions; related-repository target isolation; read all local-ref pages before auto-naming. |
| [apps/mobile/src/features/pull-requests/PullRequestInlineCommentScreen.test.tsx](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/PullRequestInlineCommentScreen.test.tsx) | Failed save retains the inline draft; retry saves once. |
| [apps/mobile/src/features/pull-requests/pullRequestDiffPages.test.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/pull-requests/pullRequestDiffPages.test.ts) | Diff pagination and invalidation when refreshed pages change. |
| [apps/mobile/src/features/settings/settings-scoped-server.test.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/settings/settings-scoped-server.test.ts) | Project override isolation/reset, scope restriction, and managed-setting locks. |
| [apps/mobile/src/features/home/useThreadListActions.test.ts](https://github.com/pingdotgg/t3code/blob/f07f6bc789a311ef2c6eb441f0f966399f146c82/apps/mobile/src/features/home/useThreadListActions.test.ts) | Permission recheck after confirmation; no duplicate concurrent archive; active-run archive guard; ordering without writing unauthorized/offline neighbors; correct undo. |

## Theorem integration acceptance requirements

These are proposed requirements, not claims that upstream already proves Theorem behavior.

1. Execute representative flows against Theorem's real API and a disposable repository: status, selected-file commit, create/switch branch, worktree, push to an isolated test remote, and PR adapter behavior. UI fixtures alone are insufficient.
2. Assert canonical thread, run, workspace, repository, and object identities across phone, desktop, and server. UI projection identifiers must not create a second authoritative object graph.
3. Bind writes to the intended repository owner and revision/branch/head. A target change while a sheet is open must not redirect the mutation silently.
4. Validate server-side arbitration for a phone action concurrent with an agent or desktop Git action. Client-local serialization cannot provide this guarantee.
5. Distinguish acceptance, progress, completion, partial failure, and unknown result. Lost acknowledgement must reconcile via operation identity rather than duplicate a commit/push/comment/merge.
6. Reconnect after locking/backgrounding the phone and changing networks. Resume subscriptions and retain drafts; never interpret cached state as live authorization.
7. Keep credentials, Git execution, filesystem authority, and provider mutations on the appropriate host/owner. The phone renders and issues authorized commands.
8. Validate stale PR heads/inline positions, partial stack results, unsupported provider capabilities, source-control permission revocation, and multi-repository target isolation.
9. Validate settings scope, mixed bulk-target results, override reset, unavailable targets, and unsupported-setting presentation.
10. Validate phone widths, multiline input, enlarged text, VoiceOver reading/focus order, reduced transparency/motion, keyboard appearance, narrow iPad layout, and rotation.
11. Use device/simulator evidence for the actual Liquid Glass squircle at rest and the requested below-composer controls. Source inspection or a static mock alone cannot pass visual acceptance.
12. Preserve Theorem retention semantics when archiving/deleting threads, removing views, or disconnecting hosts; related objects and independently owned terminal sessions require their own lifecycle rules.

## Remaining implementation questions

- Which Theorem owner/API will satisfy each enabled Git, thread, settings, and approval operation?
- Which shared client-runtime pieces can be retained directly, and which need an explicit compatibility projection or service adapter?
- Which Remux capabilities remain valuable after comparing transport, persistence, terminal input, and rendering against T3's native terminal?
- Which provider-specific source-control operations are available through Theorem today?
- What retention and offline-mutation rules are canonical for Theorem?
- What native build and simulator/device evidence is available to the implementation agent?

Resolve these against the actual Theorem repositories before declaring imported screens functional. Missing backend work should be implemented or recorded explicitly against the acceptance matrix.

