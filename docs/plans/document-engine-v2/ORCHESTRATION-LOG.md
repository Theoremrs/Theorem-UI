# Orchestration log (ub-mode: every action and its reason)

All times 2026-11-30 unless noted. Actor: parent orchestrator agent unless a subagent is named.

| # | Action | Reason |
|---|---|---|
| 1 | Read both spec files from Downloads; confirmed `deepseek/deepseek-v4.1-flash-1017` exists via model list | Ground the program in the authored spec; owner requested that exact subagent model |
| 2 | Inspected git state of both worktrees (clean mains 86b8e905 / b113ee97dd); fetched origin | AGENTS.md orient-before-changing; spec bases match current mains |
| 3 | Read PR #199/#1284 via GitHub connector; confirmed open, bases == mains, heads fetched locally | Spec §3 requires recorded ancestry and an explicit stacked pair when no reviewed-integrated pair exists |
| 4 | Created `feat/document-engine-v2` in both repos from the PR heads | D10/§10: dedicated coordinated branches preserving Notes-port work; no main mutation |
| 5 | Spawned scouts A (UI inventory) and B (Rust inventory) on the requested model | TR-001/002 need bound path registers; delegation keeps the main context small (ub-mode) |
| 6 | Probed harness MCP (two searches, zero tools); recorded harness gap in PLAN.md | AGENTS.md: state the gap, use repository sources, never invent recalls/writes |
| 7 | Copied specs into `docs/plans/document-engine-v2/` with SHA-256; git added | Version-controlled governing authority; Downloads paths are fragile; untracked dirs don't replicate |
| 8 | Read CONVENTIONS.md, engineering README, checklist templates, `check-spec-oracles.py` | Match the repo's validated checklist format and build ladder instead of inventing one |
| 9 | Generated 57-row oracle checklist (Theorem `.harness/checklists/`); first check failed on missing `live_test_command`; read the rule; added declared env-gated live-check contracts; re-check passed | Freeze verification seams early (§10); declared ≠ executed — rows stay open/not_run |
| 10 | Spawned gap scout (UI registries, SDK transaction shape, file-owner wiring, e2e config, W02 corpus) | Fill named UNKNOWNs that Stage 2/3/5 depend on, in parallel with doc writing |
| 11 | Wrote PLAN.md / BASELINE.md / WIRING-REGISTER.md / EVIDENCE.md; recorded D14 + W02 supersessions explicitly | AGENTS.md: spec decisions reflected in plan docs, not left as superseded wording; one task ledger |
| 12 | Committed Stage 0 documents in both repos | Small ordered commits; workers' isolated copies get a committed base |
| 13 | Spawned Stage 1 wave 1: worker R (Rust loro upgrade) ∥ worker J (UI loro-crdt upgrade), isolated worktrees, requested model | D11 sequence; disjoint repos → true parallelism; baselines captured before bumps (TR-L06) |
