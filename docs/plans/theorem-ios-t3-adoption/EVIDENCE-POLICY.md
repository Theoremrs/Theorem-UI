# Evidence policy — Theorem iOS T3 adoption v1

## Meaning of a result

| Status | Meaning |
| --- | --- |
| authored | A criterion/assertion exists and has been reviewed for intended behavior. |
| not-run | The applicable test has not been executed against this candidate. |
| blocked | A required adapter, environment, capability, credential or witness is absent. It is not a product pass or a demonstrated behavior failure. |
| failed | The exercised candidate violated the criterion under a valid setup. |
| passed | The exercised candidate met this criterion in the recorded environment and input. |
| stale | The recorded result is bound to an older/different applicable spec, suite, adapter, candidate or environment. |
| human-not-assessed | The visual/experiential criterion has no attributable human assessment yet. |

Harness syntax and checker self-tests are authoring evidence only. Running without a product adapter must report blocked, with zero product scenarios executed. Never turn a missing adapter into skips that make the suite green. Never implement a fixture application or production test-only endpoint to satisfy the expected outputs.

## Required result binding

Record the exact spec/criteria version and hash; source/donor pin; complete Theorem and Theorem-UI candidate commit set; installed SDK package hash/version; native bundle/build ID; suite and adapter hashes/revisions; device/simulator OS, dimensions and accessibility settings; actual owner/provider versions; run ID, seed and timestamps; fixture resource identities; and evidence references.

If a candidate has a dirty tree, bind the tree/diff content as well as its parent commit and clearly label it. A commit-only identity is insufficient for a dirty build. Clean review commits are preferred.

A test adapter normalizes actual states for assertions, but its aliases are not new product contracts. Review every mapping from UI action to typed owner command and every independent readback. Neither a field named `effectCommitted` nor a screenshot proves the named effect without the corresponding witness.

For Git effects, inspect the actual temporary checkout using an independent Git CLI witness. Keep refs, tree/index/worktree content, receipt/command identities and related repository states. For provider PR effects, use a designated sandbox and real readback. A simulated provider is useful integration evidence and must be labeled as such. For terminal effects, use a disposable real session with input/output and lifecycle evidence.

## Independence and authority

The implementation agent may read criteria, run diagnostics and submit evidence. In this environment it also has write access to implementation files and can author an adapter. Therefore its initial results are reported/diagnostic, not independently certified assessments.

Before an official assessment, a reviewer/evaluator must approve the suite and adapter and run them with an actual principal/capability boundary protecting assessment records, evaluator configuration, test definitions, witness/fault setup and acceptance policy from implementer writes. Different model names, separate chats, filenames and SHA hashes do not create that boundary.

Use Theorem's native spec/plan/evidence owners where available after inspecting their current schemas and permissions. This portable package is not asserted to be a native import schema, and does not authorize self-granting verified evidence or acceptance authority. Missing native evaluator deployment must be stated rather than replaced with a second assessment database.

## Coverage and residual gates

Keep MT3-R01..R18, MT3-T01..T18, MT3-P01..P04 and all applicable supplemental cases visible. Do not remove blocked criteria, change weights, or replace difficult requirements silently. No numerical feature-acceptance percentage is prescribed; show statuses and unresolved obligations.

The user has approved the direction and implementation handoff. That is distinct from acceptance of the completed app and from release authorization. Native squircle/material quality, clarity of navigation and settings, typography and overall usefulness retain a human gate. Physical-device input and actual host/provider behavior retain their appropriate environment gates.

Existing iOS checklist history remains intact. New passing evidence may discharge an older obligation only when the behavior and boundary still match. Preserve prior failed/stale records and explain revisions.

## Test sensitivity

Checker self-tests deliberately feed incorrect observed results to independent assertions: commit-all instead of selected-only, duplicate/no-op effects, destroyed index, clipping, capsule geometry and controls placed above the input. Record these as checker-input mutations.

Product mutation testing, if performed, must use isolated disposable candidates and record the mutation, candidate, command, test and result. A syntax error is invalid; a timeout is not automatically a kill. Prioritize concrete risky mutants such as removing a stale-head guard, replaying an approval, remapping a related repo to the primary checkout, ignoring an If-Match precondition or converting disconnect into Stop. Additional mutation campaigns are optional unless needed to resolve a concrete remaining coverage concern.

## Completion report

Report reused modules and deviations; actual supported native flows; Theorem owners and SDK changes; complete candidate identities; commands and observed results; current native captures; blocked/failed/human-unassessed criteria; and the next actionable step for each remaining gate. A task launch, clean build, copied screen or agent statement is not feature completion.
