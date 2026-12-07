# Theorem iOS T3 adoption: implementation evidence (v1.0)

This record covers what was built, what ran, and what remains unproven. It follows `EVIDENCE-POLICY.md`. Unit-level support is not acceptance. Every product criterion in `acceptance-catalog.json` stays **blocked** until a real native, owner and Git adapter executes it.

## Candidates

| Repository | Base | Candidate |
| --- | --- | --- |
| Theorem-UI | `7ee6093b2d66b41da728da6a4a1e2a846e641312` | branch `claude/theorem-ios-t3-adoption-v1` (see the pull request for the exact head) |
| Theorem | `91b05addc5f596603b745113bd2d0d2df05143fa` | branch for this adoption (see the pull request for the exact head) |

The T3 donor is `pingdotgg/t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82` (MIT). Every adapted file and departure is listed in `IMPORT-MANIFEST.md`.

## Acceptance package

| Check | Result |
| --- | --- |
| `node --test acceptance/t3-adoption-v1/harness.test.mjs` (checker self-tests) | 7 of 7 pass. These test the checker, not the product. |
| `node acceptance/t3-adoption-v1/run.mjs` (product scenarios) | Exit 2. **22 of 22 criteria blocked, 0 executed.** No adapter is connected. |

No adapter was written to turn these green. The `ui()` boundary needs an instrumented native build. On this Mac, `xcrun simctl list` hung for more than 120 seconds (Xcode 27.2, 27B52), so no simulator was available to drive.

## What the regression suite shows (unit level)

`bun test src` in `mobile/`: **344 pass, 6 fail, 350 tests across 38 files**, on SDK 0.6.0-alpha.19. The 6 failures are the pre-existing tmux script tests, which need a `tmux` binary that this Mac does not have. The base candidate failed the same 6.

`bun run typecheck` (app and tests) is clean. `bun run export:ios` bundles the iOS JavaScript with exit 0. That proves the bundle builds, not that the app runs.

Criterion support by test file. Each line is unit-level evidence toward the criterion named, not a pass:

| Test file | Supports |
| --- | --- |
| `features/git/scm-intents.test.ts` | MT3-T18, MT3-P02, MT3-X05, MT3-X09 |
| `features/git/scm-client.test.ts` | MT3-T18, MT3-T07, MT3-T08 |
| `features/git/scm-wire.test.ts` (the real SDK `WorkspaceScm` over a client that records the request it sends) | MT3-T05, MT3-T07, MT3-T18, MT3-X05 |
| `features/git/commit-draft.test.ts` | MT3-T05, MT3-T07, MT3-X02 |
| `features/git/branch-list.test.ts`, `branch-names.test.ts` | MT3-T15, MT3-X03 |
| `features/git/agent-workspaces.test.ts` | MT3-T15 |
| `features/git/scheduler.test.ts` | MT3-X20 (phone side only) |
| `features/git/git-actions.test.ts` | MT3-T08. MT3-T16 stays blocked (no PR owner). |
| `features/chat/thread-organization.test.ts` | MT3-T10, MT3-X08 |
| `features/settings/registry.test.ts` | MT3-T09, MT3-X07, MT3-X22 (generation inheritance, phone side only) |
| `features/composer/squircle.test.ts` | MT3-T11, MT3-X14 |

Retained regression suites. These were kept passing through the adoption and support criteria the T3 UI must not break:

| Test file | Supports | What it does not cover |
| --- | --- | --- |
| `features/chat/outbox.test.ts`, `queue.test.ts`, `outbox-store.test.ts` | MT3-T01, MT3-P02 (phone side): a send keeps its id, an uncertain send retries only under that id, and a refusal is never resent | The owner's dedupe of a lost acknowledgement |
| `features/chat/binding.test.ts` | MT3-T03: releasing a view or backgrounding detaches and never stops; Stop is explicit | A live run on the owner |
| `features/chat/approval.test.ts` | MT3-T04 (presentation only) | The approval race and the no-replay rule, which belong to the owner and SDK |
| `lib/journal-store.test.ts` | MT3-T01, MT3-X09: another principal, tenant or authority never loads a journal, and a journal carrying a credential is refused | |
| `ui/material-policy.test.ts` | MT3-T13: Reduce Transparency and a missing native API fall back to a solid usable surface | On-device rendering |
| `features/library/related.test.ts`, `library/model.test.ts` | MT3-T17: object references and links | |
| `features/agents/agents.test.ts` | MT3-T14 (tmux scripts) | Its 6 tmux tests fail here because this Mac has no `tmux` |
| `features/intake`, `phone-actions`, `presence`, `screen-share`, `theo` tests | MT3-X19: the existing phone flows | Device runs of App Intents, Live Activities and capture |

## Owner-side evidence (Theorem)

- **SCM safety** (`theorem-ide-runtime`): a per-checkout lock, `expected_head` / `expected_branch` / `expected_content` checked under the lock, a selected-file commit by compare-and-swap, durable operation receipts with replay and reconciliation, never-forced push, fast-forward-only pull, branch paging with worktree occupancy, and `scm.worktrees` and `scm.receipt` reads. Its 16 real-Git tests run in disposable repositories. The crate's library tests passed 233 of 233 when the owner child reported. The `ide-host` router test proves that a refusal crosses HTTP as a 409 with its code, that a commit replays under its `operation_id`, and that `scm.receipt` reports the host's actor rather than a forged one.
- **The phone's request against the real owner:** `theorem-ide-runtime` test `the_phone_commit_request_commits_the_reviewed_file_once_and_its_resend_replays` (commit `eb9ede803`) sends the iOS app's exact commit body against the `git-selection` fixture: the reviewed path, both fences, the blob id `status({oids})` reported, and an operation id. Git shows that only `selected.txt` was committed and that the staged and unstaged neighbours are untouched. The JSON-round-tripped resend replays the same commit, so the history holds two commits, and content edited after review is refused as `stale_content`. The crate passed 235 of 235 with this test.
- **Archive during a run** (`theorem-harness-runtime`, `rustyred-thg-server`, commit `d5d066d5d`): archive is refused with 409 `chat_thread_run_active` while the linked run is in progress, judged by the run's own record rather than the link. Nothing is written, no revision is spent, the receipt stays pending, and the run keeps running. Idle archive and restore still succeed, and a link left behind by a run that ended does not block archiving.
  - `theorem_chat::archive_tests`: 7 of 7 pass.
  - `rustyred-thg-server` `theorem_chat::tests`: 9 of 9 pass, including the HTTP test that a replayed key is refused again rather than replayed as a success.
  - `theorem_chat_reliability`: 4 of 4 pass with `RUSTY_RED_CHAT_RULE_LANE=true`. Without that variable, its first rule-model send is refused with 422 `chat_model_rule_lane_refused`. That refusal comes from the base candidate's rule-lane admission, not from this change.
  - Limits: a pending turn whose run is not linked yet does not block archiving. A crashed run counts as in progress until the server's link sweep clears it, and Stop is the way out.

## Human, device and provider gates (not done here)

- Visual acceptance of the resting squircle and its Liquid Glass material against `references/reference-resting-squircle.png`: the user's judgment.
- A native build on a simulator or device, normal OAuth sign-in, keyboard and Dynamic Type behavior, and VoiceOver review.
- Reduce Transparency fallback on a device.
- The tmux-backed terminal tests, on a machine with `tmux`.
- Pull requests: no owner routes exist yet (see below), and any live-provider claim needs a dedicated sandbox repository.
- An independent reviewer to bind the suite, adapter and witnesses before any official acceptance.

## Owner gaps reported, not papered over

- **Pull requests:** there are no product routes to list, read, create or merge pull requests, or to post inline comments, with provider tokens held on the server. The phone shows an Unavailable card that names what is missing.
- **agent_workspace actor:** `actor` comes from the arguments, defaults to `"anonymous"`, and is forbidden by the schema. Release and handoff are withheld on the phone until the owner binds the acting person.
- **Thread to workspace binding:** no owner binding exists, so Git uses an explicit workspace selector and never derives one.
- **Sidebar marks** are per tenant and thread, not per person.
- **`ide.settings`** has no typed get and is held in memory only.
- **Security:** `with_live_host` lets a client-supplied `repository` win over the bound checkout. The phone never sends `repository`. The owner should not widen this, and should bind it.
