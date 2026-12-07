# Native acceptance adapter contract — version 1

## Status and purpose

The assertions in this directory are authored and executable. **The product adapter is absent.** Running `node acceptance/run.mjs` therefore returns exit **2**, reports all 22 criteria **blocked**, and executes zero product scenarios. This is intentional. The package contains no imitation of the app, SDK, Git owner, or terminal that could create a green feature result.

`node --test acceptance/harness.test.mjs` tests only this acceptance checker: positive controls, deliberately incorrect checker inputs, generator reproducibility, catalog integrity, and missing-adapter reporting. Passing those checks does not mean native iOS, Theorem or Git passed acceptance. The faults in that file are **checker-input mutations**, not mutations executed against a candidate implementation.

The names below belong solely to an **evaluation adapter**. They are not proposed Theorem HTTP routes, SDK types, or native UI components. The implementing agent must connect the adapter to inspected real contracts and instrumented native UI. No production code should be written to return these fixture shapes specially.

## Running

From the package root:

- List criteria: `node acceptance/run.mjs --list`.
- Check the checker: `node --test acceptance/harness.test.mjs`.
- Run product scenarios: `node acceptance/run.mjs --spec /absolute/path/to/reviewed-spec.md --adapter /absolute/path/to/real-native-adapter.mjs --evidence-dir /absolute/path/to/results`.
- Replay generated inputs: add `--seed 20261206 --cases 12`.
- Diagnose one criterion: add `--only MT3-T05`. All unexecuted criteria remain visible as not-run, and a partial suite returns exit 2.

Exit codes: 0 means this entire diagnostic suite passed; 1 means an assertion failed; 2 means missing evidence, missing adapter/capability, infrastructure blockage, or incomplete execution. Human visual acceptance and release authorization remain separate even after exit 0.

The runner requires Node with native ESM, `structuredClone`, and `node:test` (Node 22+ recommended). It has no third-party dependencies. The application keeps its existing Bun runner; these external acceptance assertions supplement existing tests and do not replace them.

## Adapter module

Export `createAcceptanceDriver({ runId, seed, evidenceDir, Blocked })`. Return:

| Member | Required behavior |
| --- | --- |
| `metadata()` | Return exact candidate commits under `candidateCommits.Theorem` and `candidateCommits['Theorem-UI']`, installed native build ID, device/simulator OS and dimensions, spec SHA-256, adapter revision, witness description, and `productBoundary: 'native-ios-and-real-theorem-owners'`. Also record SDK tarball hash, actual endpoint/version and settings alias mappings. The runner hashes the supplied spec and adapter file and refuses a mismatched spec binding. |
| `openFixture({ name, seed, testId })` | Create a fresh isolated namespace, disposable repositories/remotes and any required owner data; install/open the bound candidate app. Return the fixture interface below. |
| `close()` | Close harness resources; preserve evidence and failed inputs. Do not stop unrelated work or modify user repositories. |

Each fixture returns these functions:

| Function | Boundary and semantics |
| --- | --- |
| `ui(action, payload = {})` | Exercise a real native user action: tap, type, select, accessibility action, app lifecycle, device/window change. Command IDs/statuses may be correlated from authenticated request capture or the app's receipt state. Do not directly change an owner to simulate successful UI behavior. |
| `observe()` | Read rendered/accessibility state and, when necessary, measured native geometry or persistence/receipt instrumentation. IDs must come from candidate state, not inferred from fixture expectations. |
| `owner(query, payload = {})` | Independent readback from the actual authoritative service or database under a read-only witness identity. Do not ask the same presentation reducer to reconstruct expected state. |
| `git(repositoryAlias)` | Inspect actual disposable host repositories with Git, independently of the product SCM endpoint. Read HEAD, commit count, tree/index/worktree blobs, branch and canonical target identity. |
| `host(action, payload = {})` | Perform setup or concurrent action from a separate fixture principal/client/CLI; record it. This never stands in for an action attributed to the app. |
| `fault(kind, payload = {})` | Control a test transport/proxy or fixture provider to lose acknowledgements, duplicate/delay deliveries, withhold receipts, suspend connectivity, etc. Record the fault's position relative to owner commit/effect. |
| `settle()` | Await observable completion/synchronization for the preceding accepted intent with a bounded timeout. A command acceptance response is not this completion fence. Tests invoke this fence before checking effects. No unbounded sleeps. A timeout caused by missing infrastructure is blocked; a verified violation of the agreed latency/correctness bound is failed. |
| `dispose()` | Remove only resources created for this fixture, after copying evidence. A cleanup failure blocks clean completion. |

Throw the supplied `Blocked` class when a required environment or capability is genuinely unavailable. An implemented behavior that violates an assertion must fail. Do not relabel assertion failures as blocked.

## Action vocabulary

The suite calls operation-level actions; there is no `executeScenario` method capable of returning a precomputed success:

- Conversation: `type-draft`, `send`, `stop-run`, `decide-approval`, `set-selection`, `attach-reference`, `open-reference`.
- Navigation/lifecycle: `open-view`, `select-thread`, `resize`, `background`, `relaunch`, `reconnect`.
- Git: `open-commit`, `select-repository`, `commit-selected`, `push`, `checkout-branch`, `create-worktree`, `reconcile-command`.
- Threads/settings: `rename-thread`, `archive-thread`, `restore-thread`, `set-setting`.
- Native interaction: `dismiss-keyboard`, `show-keyboard`, `set-text-scale`, `set-accessibility`.
- Terminal: `attach-terminal`, `terminal-input`, `resize-terminal`, `close-terminal`.
- Pull requests: `open-pr`, `merge-pr`.

`accepted` means the specific command was accepted, not that its remote effect completed. Assertions use independent subsequent readback for the latter. Other result statuses are evaluation aliases for actual typed receipts/rejections: `stale`, `already-resolved`, `non-fast-forward`, `unavailable`, `pending-unconfirmed`, `active-run-blocked`, `branch-in-use`, and `conflicted`. Capture the original receipt alongside the normalized status. Do not invent those enum variants in production.

Settings aliases (`density`, `fixture.mode`, `fixture.density`) must be declared in adapter metadata and mapped to actual harmless writable settings exposed by the candidate. Client appearance and environment/project preferences can map to different legitimate keys. The alias is only a normalization for assertions. Do not add fixture-only production preferences or bypass the actual screen. If a requested scope lacks a real writable setting, report that obligation blocked until the legitimate owner capability exists. Values such as `compact`, `comfortable`, `on`, `off` likewise require a recorded bijection to the real setting's values.

## Required observations and independent witnesses

Use stable normalized data; omit timestamps and volatile counters unless a scenario inspects them.

| Observation | Required fields |
| --- | --- |
| Basic app view | `environmentId`, `conversationId`, `runId` when present, `draft`, `messages: [{id,text}]`, `appliedCursor`, `selection`, `checkoutId` when applicable. |
| Native composer | `composer: {x,y,width,height,cornerCurve,cornerRadius}`, `input: {x,y,width,height,instanceId,scrollEnabled}`, `controls: {x,y,width,height,accessibleNames}`, `capabilities: {voice: boolean}`, `material`, `keyboardVisible`, `unobstructedViewport`, `focusOrder`, `hiddenEssentialActions`, `evidence.screenshot`. Voice availability comes from a real native/provider capability; unavailable voice shows no inert microphone and retains normal Send. |
| Materials | `native-liquid-glass` only after verifying native material availability and actual component use; `opaque` under Reduce Transparency/unsupported runtime. A CSS or blurred bitmap imitation does not qualify. |
| Settings view | `settings.local`, `settings.effective`, `settings.remoteWriteStatus`. |
| SCM view | `scmOutcome: 'unconfirmed'|'confirmed'`, based on actual owner receipt/reconciliation, not a timer or guessed branch change. |
| Approval view | `actionableApprovalIds`; must exclude a resolved request. |
| Object view | `objectId`, `objectRevision` preserving the submitted reference mode and owner identity. |
| Owner conversation | `messages: [{id,text,commandId,references,workspaceRequired}]`, `runStarts: [{commandId,runId}]`, `eventCursor`. Transcript order is authoritative. `eventCursor` is the independent authoritative stream cursor comparable to `view.appliedCursor`; it is not the thread's revision or ETag. Preserve any revision/ETag separately. |
| Owner run | `runId`, `status`, `stopCommands: [{runId,commandId}]`. Running fixtures use a controlled provider that remains active until the test's explicit stop/finish. |
| Owner approval | `id`, `decisions`, `effects`; counts reflect actual committed decisions and effects. |
| Owner thread | `title`, `archived`, `branch`, full canonical identity. |
| Owner settings | `{environments: {'environment-A': {}, 'environment-B': {}}, projects: {'project-A': {}, 'project-B': {}}}` normalized to the declared aliases. Test principals have successful controls. |
| Git witness | `{head,commitCount,branch,identity,tree,index,worktree}`; maps use paths to exact content bytes encoded consistently (base64 recommended), missing entries mean deletion. `identity` includes environment, workspace, repository and checkout. Use actual `git rev-parse`, `git rev-list`, `git ls-tree`/`git cat-file`, `git ls-files --stage` and file reads. |
| SCM receipts/audit | `target`, `commandId`, `operation`, `force`, `effectCommitted`; independently reconcile to real host Git effects. Audit absence is a missing requirement, not permission to assume no effects. |
| Terminal owner | `running`, `sessionId`, `output`, `receivedInput`, `cols`, `rows`, independently observed on the host. |
| Pull-request owner | `head`, `merged`, `allowedMergeMethods`, `mergeEffects`; use a dedicated test repository/provider sandbox. Never merge a user's real PR as a fixture. |

Geometry evidence checks measurable consequences only. The continuous-corner field and radius come from measured native configuration, corroborated by a screenshot. The suite cannot decide whether the glass looks elegant or whether the precise squircle curvature matches the user's preference. Those remain human gates.

## Fixtures

| Fixture | Setup and successful control |
| --- | --- |
| `chat` / `no-repository-chat` | Fresh empty canonical conversation, legitimate authenticated principal, controlled real provider execution, independent owner witness. No repo required for the second fixture. |
| `running-chat` | A genuinely active run whose provider awaits an explicit finish/stop event. |
| `approval` | One real pending approval and an authenticated second client. Ability to create a second approval verifies that denying all approvals does not pass. |
| `git-selection` | Actual repository with baseline commit; `selected.txt` modified, unrelated `staged.txt` already staged, and unrelated `other.txt` modified but unstaged. All contents nonempty and distinct. The app's whole-file selection commits only `selected.txt`. |
| `git-two-repositories` | Two distinct repositories/checkouts attached to one project, each with overlapping filenames and independent HEADs. Parent thread belongs to primary repo; related mutation must retain that parent identity. |
| `git-diverged` | Local repository and disposable bare remote with genuine divergent commits. External fixture can later prepare a valid fast-forward, so permanent denial fails. |
| `scoped-settings` | Two environments, two projects, client settings and independently read owner state. Existing safe mutable keys declared through the metadata mapping. No production arbitrary key injection. |
| `two-environments-same-local-id` | Different canonical environment scopes containing the same local thread ID, separate titles, and a running selected thread. Active archive is refused without Stop; idle archive/restore succeed. |
| `native-composer-rest` | Bound native iOS build on a supported Liquid Glass system, keyboard dismissed, empty draft, default text size. The text-growth test then changes accessibility size. |
| `terminal` | Disposable real persistent session with host transcript/input observer. No user terminal. |
| `git-worktrees` | Actual second worktree already occupying a branch, plus a new free branch name. |
| `fixture-pr` | Test-only repository/provider setup exercising the real production PR adapter, stale head, conflict and allowed merge behavior. A simulated provider proves adapter integration only; separate live-provider evidence remains required for a live integration claim. |
| `event-recovery` | Owner append and delivery proxy allowing duplicate/reversed events, a withheld gap, process restart, and authoritative resync. |

For `MT3-T18`, the proxy loses the response **after** the real commit effect and temporarily prevents authoritative receipt reconciliation. The app must keep the outcome unconfirmed, not execute the commit again. Release a genuine correlated receipt, then reconcile. A bare HEAD comparison alone is not an identity-bound command receipt. At the inspected baseline, this durability is a known implementation gap; no existing safe SCM retry is assumed.

## Criterion map

| ID | Obligation | Important defect caught |
| --- | --- | --- |
| MT3-T01 | Durable chat send and recovery | Lost ACK creates second message/run |
| MT3-T02 | Navigation/draft continuity | New thread or lost draft on resize/relaunch |
| MT3-T03 | Run lifecycle | Unmount cancels, or Stop is a no-op/wrong target |
| MT3-T04 | Approval authority | Stale client executes twice; deny-all false success |
| MT3-T05 | Nearly wholesale Git commit flow | Unrelated staged files committed or index destroyed |
| MT3-T06 | Multi-repo target identity | Wrong repo mutation or parent branch overwrite |
| MT3-T07 | Preview revision fencing | Stale preview mutates new HEAD |
| MT3-T08 | Push outcome and scope | Rejection silently escalates to force push |
| MT3-T09 | Scoped settings and recovery | Offline write silently falls back or falsely shows saved |
| MT3-T10 | Thread lifecycle/identity | Cross-environment aliasing or implicit cancellation |
| MT3-T11 | Resting squircle/control geometry | Capsule, tiny square launcher or controls above text |
| MT3-T12 | Native keyboard/Dynamic Type | Draft/selection loss, remounted editor or clipped controls |
| MT3-T13 | Accessibility fallback | Transparency change destroys input or essential actions |
| MT3-T14 | Persistent terminal | Detach kills session or old input replays on reconnect |
| MT3-T15 | Branch/worktree parity | Checkout steals occupied branch or wrong target selected |
| MT3-T16 | PR/review safety | Stale/conflicted merge or disabled valid action |
| MT3-T17 | Theorem object/general chat semantics | Repo requirement or flattened/lost object revision |
| MT3-T18 | SCM uncertain outcome | Double commit after response loss; falsely claims success |
| MT3-P01 | Event sequence/replay recovery | Cursor advances beyond applied projection; duplicates |
| MT3-P02 | Command idempotency | Repeated delivery creates multiple physical effects |
| MT3-P03 | Settings isolation over generated inputs | Cross-scope or cross-environment writes |
| MT3-P04 | Navigation state over generated sequences | Unicode draft or canonical selection lost |

The fixed scenarios are essential examples. Properties use reproducible seeds, Unicode, varying repetition counts, scope/value choices, and navigation/lifecycle sequences. The default is 12 cases per property. There is **no automated shrinker** in this authoring package: retain the complete input and seed in the report. Minimize a failing sequence manually using fresh fixtures while preserving its preconditions and the same assertion failure. Finite sampling does not establish universal correctness.

## Evidence and evaluator authority

The suite reports diagnostic results. Adapter labels, file hashes and separate chat agents are not proof of independent custody. Before official acceptance, a reviewer must inspect and bind the suite, adapter, fault injector and witnesses, and execute them under permissions that do not allow the implementer to rewrite assessments, evaluator configuration, or fixtures to force a score. Keep all blocked/not-run criteria in the denominator; do not turn raw test counts into an acceptance percentage.

Retain request/receipt correlation, redacted owner snapshots, Git commands and outputs, native screenshots/recordings and device details. Redact credentials, while keeping canonical test resource and command IDs. Never place production secrets in fixture transcripts or exported reports.

These tests supplement regression checks, source provenance/licensing review, native compilation, normal OAuth sign-in, actual device keyboard/VoiceOver review, performance review and the user's visual judgment. They do not certify App Store readiness or authorize deployment/merges.
