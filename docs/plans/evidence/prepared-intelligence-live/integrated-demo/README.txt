Gate B integrated demo (SPEC-THEOREM-IDE-0.1 rev 0.4: IDE-070, IDE-071, IDE-072, IDE-073, IDE-074), live mounted run.
Result: HELD. 17 of 17 checks held; nothing was not run and nothing was blocked (journey-summary.json; stdout in run.ndjson).

Driver: scripts/e2e/terminal-ide-adapter/prepared-intelligence-integrated-demo.mjs, which drives adapter.mjs.
The server is the rebuilt candidate-bin/rustyred-thg-server (REV: theorem 3141bbb360, code 84bf38a447,
copied 2026-12-08 00:42). The stack was restarted with stack-env (RUSTY_RED_DEPLOYMENT_ID, the LOTUS worker,
loopback sources, THEOREM_WATCH_WORKER_SLOTS=2) and was used after RUSTYRED_THG_RECOVERY_READY at 05:51:26Z.
Topic: deps-2a779dbb. Pages: 2a779dbb-a, 2a779dbb-b, 2a779dbb-d.

Receipt of the automatic commit (generation 2, explicit=false; captured in journey-summary.json):
  - usage: 2 calls, 269 prompt tokens, 8 completion tokens, 2 provider calls dispatched, none replayed.
  - Per call (openrouter/deepseek/deepseek-v4-flash-0731):
    - 135 prompt + 4 completion tokens, latency 458 ms.
    - 134 prompt + 4 completion tokens, latency 687 ms.
    - gpu_seconds 0 and cpu_ms 0. estimated_dollars is null: the owner states no dollar figure.
  - The background slot was held for 32,368 ms (resource.observed_duration_ms).
  - From the page change to the commit: 110,972 ms. This includes the wait for the 60 s scheduler tick.

The duplicate events got the same event receipt id, because they arrived in the same millisecond.

Earlier attempts are kept beside this directory: attempt-1-review-empty, attempt-2-unknown-field and
attempt-3-foreign-binary. All three ran against a server binary that held no dependency-watch owner.

Not exercised: an edit to the watched workspace file. object_ref is never read, so that edit would change
nothing; the external change in this demo is the loopback page.
