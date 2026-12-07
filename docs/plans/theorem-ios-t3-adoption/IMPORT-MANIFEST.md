# T3 Code → Theorem iOS import manifest

Donor: `pingdotgg/t3code` at `f07f6bc789a311ef2c6eb441f0f966399f146c82`, MIT, (c) 2026 T3 Tools Inc. The notice is in `mobile/THIRD_PARTY_NOTICES.md`. Each adapted file starts with an `UPSTREAM-ADAPTED` header that names its upstream paths.

## Why the imports are adapted ports

The donor's mobile modules depend on four things Theorem does not use:

- **Effect 4 atoms**, for state and command scheduling.
- **gt-react-native**, for messages.
- **uniwind**, a second styling and token system. Spec §4 forbids a second token system.
- **`@t3tools/*` contracts and runtime**, i.e. T3's own server.

Importing the files verbatim would bring in a second orchestrator, a second store and a second design system. So each import keeps three things:

- the upstream structure, names and logic;
- the regression cases, ported to `bun:test` with the same inputs and expected outputs;
- the user-visible behaviour.

What changes in every import:

- the runtime calls go to Theorem's owners through `@theoremharness/sdk`;
- strings are English literals;
- styling uses Theorem's `src/theme/tokens.ts`.

Upstream test cases kept with identical expectations include `'In 6 hours Thu 2:00'` (snooze presets), `fix/refine-toolbar-3` (branch names) and the commit-sheet and confirm-copy regressions.

## Files

| Upstream (t3code) | Theorem destination | Kind | Departures |
|---|---|---|---|
| `packages/shared/src/git.ts` (branch fragments, auto feature branch) | `mobile/src/features/git/branch-names.ts` | adapted (logic verbatim) | none in behaviour |
| `packages/client-runtime/src/state/vcs.ts` (buildMenuItems, resolveQuickAction, disabled reasons, default-branch confirmation copy) | `mobile/src/features/git/git-actions.ts` | adapted | No runnable PR step without a provider (`NO_PR_PROVIDER`). Counts the host doesn't report are never shown as 0. Unborn and detached hints. |
| `packages/contracts` VcsStatusResult, `apps/mobile/src/state/thread-git-target.ts` | `mobile/src/features/git/model.ts` | replaced by a projection | Theorem's `scm.status`, `scm.changes` and `scm.branches` are projected into the T3-shaped view, and unknowns stay unknown. A target is canonical: authority, tenant, principal, environment, workspace, repository. |
| `apps/mobile/src/features/threads/git/GitCommitSheet.tsx` (+ test) | `mobile/src/features/git/commit-draft.ts`, `mobile/src/app/git/commit.tsx` | adapted | The request names exact paths plus the expected HEAD, branch and blob ids. The commit is journaled under a stable operation id. An unconfirmed outcome blocks a second commit. |
| `apps/mobile/src/features/threads/git/GitOverviewSheet.tsx` | `mobile/src/app/git/index.tsx` | adapted | Repository chosen explicitly from the owner's workspace list. A "Not confirmed" section offers Check outcome (receipt) and an explicit Send again under the same id. The PR area names the missing owner routes. |
| `apps/mobile/src/features/threads/git/GitBranchesSheet.tsx` (+ occupancy, pagination tests) | `mobile/src/features/git/branch-list.ts`, `mobile/src/app/git/branches.tsx` | adapted | The owner returns the whole list, so paging is a display window. Checkout and create are journaled intents with preconditions. |
| `apps/mobile/src/features/threads/git/GitConfirmSheet.tsx` (+ test) | `git-actions.ts` `resolveDefaultBranchActionDialogCopy`, native `Alert` in `app/git/index.tsx` | adapted | The copy names the branch the owner reports *now*. |
| `packages/client-runtime/src/state/vcsCommandScheduler.ts` | `mobile/src/features/git/scheduler.ts` | adapted | Keyed by canonical target instead of `[environmentId, cwd]`. The owner's per-checkout lock still decides. |
| `apps/mobile/src/features/diffs` (pattern) | `mobile/src/app/git/diff.tsx` | pattern only | Theorem's own monospace renderer, without Shiki or a WebView. An oversized diff is reported, not truncated. |
| `apps/mobile/src/features/threads/thread-title-rename.ts` | `mobile/src/features/chat/thread-organization.ts` | adapted (verbatim logic) | none |
| `packages/client-runtime/src/state/threadSettled.ts` (snooze presets, labels, DST-safe day advance), `packages/contracts/src/settings.ts` DEFAULT_SNOOZE_PRESETS | `thread-organization.ts` | adapted | Theorem has no indefinite snooze; it is replaced by "When this run ends" (`run_ended`). |
| `apps/mobile/src/features/threads/threadListV2.ts` (swipe and menu layout) | `thread-organization.ts` `resolveSwipeActions`, `thread-organize-menu.ts` | adapted | "Settle" does not exist in Theorem, so the primary action is archive. Archive is not offered during an active run, and the owner refuses it (409 `chat_thread_run_active`). |
| `apps/mobile/src/features/archive/ArchivedThreadsScreen.tsx` | `mobile/src/app/(tabs)/chat/archived.tsx` | pattern | Theorem soft delete, restorable within 30 days. |
| `apps/mobile/src/features/settings/settings-search.ts` (+ test) | `mobile/src/features/settings/registry.ts` `filterSettingsSections` | adapted | The 1.7k-line multilingual palette ranker is replaced by a folded word-prefix match. Membership only; list order is kept as upstream keeps it. |
| `apps/mobile/src/features/settings/*RouteScreen.tsx` (hierarchy shape) | `mobile/src/app/settings/{_layout,index,responses}.tsx` | pattern | Every setting names its real owner in the registry. |
| Composer layout (`ThreadComposer.tsx`, resting composer) | `mobile/src/features/composer/squircle.ts`, `features/chat/conversation-surface.tsx` | adapted | A native continuous-corner Liquid Glass squircle with the controls row under the input, per `references/reference-resting-squircle.png`. No mic, because Theorem has no voice owner. |

## Theorem-only modules (no upstream file)

- **`features/git/scm-intents.ts`:** a durable journal of Git intents. It is written before send, keeps one stable operation id, reconciles through the receipt, and resends only explicitly with the same id.
- **`features/git/scm-client.ts`:** decides refused vs uncertain from the SDK's `ScmRefusal` and `ScmOutcomeUncertain` (falling back to `isDefiniteRefusal` for any other error), and reads receipts (`theorem-scm-receipt/1`). Two owner answers are shaped like refusals (a 409 with a code) but stay uncertain: `operation_outcome_unknown`, and `operation_id_reused` (the id already names another request, which may have run).
- **`features/git/scm-wire.ts`:** maps a journaled phone request onto one durable SDK call (`WorkspaceScm.commitSelected`, `branch`, `push`, `pull`). The SDK owns the owner's argument names and sends the operation id as both `operation_id` and the `Idempotency-Key`. The mapping is pure and deterministic, because the owner digests the request exactly as sent and a resend from SQLite must match it. Both fences are always sent (`expectedHead: null` means unborn). It never names a repository, actor, remote, refspec or force.
- **`features/git/scm-host.ts`:** the real GitHost over `WorkspaceScm` with the person's client and CSRF token. It reads status with blob ids, reads every branch page, and covers changes, diff, worktrees and receipt.
- **`features/git/host.ts`, `use-git.ts`:** the GitHost port, the explicit workspace choice, and `runGitIntent`. That function validates the wire call before journaling, so a malformed request can never become an "uncertain" intent.
- **`commit-draft.ts` `commitPlan`:** the donor's single "commit on a new branch" action becomes two owner effects, each with its own intent and receipt: `scm.branch` (create), then `scm.commit` fenced on the new branch. The push runs only after the commit is confirmed, fenced on the commit id the owner reported.
- **`features/git/agent-workspaces.ts`:** a typed adapter over the native `agent_workspace` route (spec §5 permits this). It covers list, inspect, changes and provision. Release and handoff are withheld because the owner doesn't bind the actor to the signed-in principal.
- **`features/chat/thread-actions.ts`:** calls the owner routes for rename, archive, delete, restore, snooze, wake and marks.

## Not imported, and why

- **T3 server, orchestrator, database, cloud login, provider-account flows:** forbidden (spec §2). Theorem owns these.
- **PR list, view, create and merge sheets (`ThreadPullRequestsSheet`, `LinkedPullRequestList`):** blocked. Theorem has no PR product routes (research at Theorem `91b05addc`). Push works; the PR area names the missing owner routes.
- **Voice input, read-aloud, MCP app web views, Android files:** no Theorem owner, or out of scope.
- **Effect atoms, gt, uniwind:** replaced as described above.

## Build configuration

`metro.config.js` resolves `fs` and `stream` to an empty module, but only when the SDK package imports them. From 0.6.0-alpha.18, the SDK's generated file-upload helpers import those Node modules dynamically, which Metro cannot resolve. The helpers are needed only for uploads by filesystem path or Node stream, which the phone never makes, and they already throw "File path uploads are not supported in this environment" when `fs` is missing. Any other import of a Node built-in still fails the bundle. This is reported to the SDK owner.

## Dependencies

No new npm dependencies. Everything uses packages already in `mobile/package.json`: expo-router, expo-glass-effect, expo-sqlite, react-native.

One dependency moved: `@theoremharness/sdk` goes from 0.6.0-alpha.10 to 0.6.0-alpha.19. The tarball is `vendor/theoremharness-sdk-0.6.0-alpha.19.tgz`, sha256 `4e4b6566e4b189381055d8efec53456d057d199d353b5fd11f6c5d0e23b02b1e`, packed from Theorem commit `2ca01ca2f`. It carries the typed SCM safety contract and `WorkspaceScm`'s durable mutations. The only other change the app needed was a test fixture: `FilesSearchHit` now requires `blocks`, `entryId` and `matched`.

## Criteria

The test headers name the criteria each unit test *supports*. These IDs are the catalog's (`acceptance-catalog.json`):

- `scm-intents.test.ts`: MT3-T18 (unknown SCM outcomes), MT3-P02 (one durable command, one effect), MT3-X05 (compound recovery), MT3-X09 (account scoping, sign-out)
- `scm-client.test.ts`: MT3-T18, MT3-T07 (stale HEAD), MT3-T08 (non-fast-forward never forced)
- `scm-wire.test.ts`: MT3-T05 (exactly the reviewed paths), MT3-T07 (HEAD/branch/content fences on the wire), MT3-T18 / MT3-X05 (a resend rebuilds the identical body)
- `commit-draft.test.ts`: MT3-T05 (whole-file commit), MT3-X02 (commit failure and partial branch creation)
- `branch-list.test.ts`, `branch-names.test.ts`: MT3-T15 (occupancy), MT3-X03 (pagination and default naming)
- `agent-workspaces.test.ts`: MT3-T15 (worktree selection)
- `scheduler.test.ts`: MT3-X20, phone side only
- `thread-organization.test.ts`: MT3-T10 (active-run archive), MT3-X08 (organization and retention)
- `registry.test.ts`: MT3-T09 (settings scope and effective state), MT3-X07 (override reset)
- `squircle.test.ts`: MT3-T11 (resting composer squircle), MT3-X14 (squircle state family)
- `git-actions.test.ts`: MT3-T08; MT3-T16 is blocked by the missing PR owner routes

These are unit and logic tests. They are **not** product acceptance evidence. The 22 product criteria stay BLOCKED until a native, owner and Git adapter drives the real app (`mobile/acceptance/t3-adoption-v1/ADAPTER.md`).
