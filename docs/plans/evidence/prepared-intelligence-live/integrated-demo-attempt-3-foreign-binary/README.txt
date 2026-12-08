Gate B integrated demo (SPEC-THEOREM-IDE-0.1 rev 0.4: IDE-070, IDE-071, IDE-073, and IDE-072/IDE-074 where
reachable). Live mounted run. Result: BLOCKED. Nothing past writing the watch could be run.

Driver: scripts/e2e/terminal-ide-adapter/prepared-intelligence-integrated-demo.mjs, which extends
prepared-intelligence-journey.mjs and drives adapter.mjs.

Blocker, read back from the owner and kept as evidence:
  - gb-*-0002-watch-*.json: the served server answers dependencyWatch(topicId) with
    'Unknown field "dependencyWatch" on type "QueryRoot"'.
  - gb-*-0003-topic-read-*.json: the topic owner stored the topic without its dependency_watch. Its
    extra.subscription has no dependency_watch key; the field was dropped on upsert.
  The stack serves /Volumes/SSD Samsung/theorem-e2e/candidate-bin/rustyred-thg-server, which was copied from
  theorem-slots/slot-1/debug at 23:29-23:30.
  - Its REV file says it was built from theorem 3141bbb360 (code = 84bf38a447).
  - But the binary holds none of the dependency-watch strings: dependencyWatch, runDependencyWatch,
    dependency_watch_not_in_scope, watch_grant_revoked, semantic_worker_unavailable.
  - At 84bf38a447 the source does have the owner: rustyredcore_THG/crates/api/src/graphql/topic.rs
    TopicQuery::dependency_watch, and TopicMutation::run_dependency_watch beside it.
  - So the binary was not built from the revision its REV names. slot-1 is shared, and the last build there
    came from another checkout.
  - An earlier server binary (scratchpad bin/rustyred-thg-server, 2026-12-06) does contain dependencyWatch.
    It is not the bound candidate and was not used.
  To run this demo:
    1. Rebuild rustyred-thg-server from the terminal-ide-0.3 backend checkout.
    2. Verify the result with strings, then replace candidate-bin and REV.
    3. Restart scripts/e2e/stack.mjs with stack-env and THEOREM_WATCH_WORKER_SLOTS=2.
    4. Rerun the driver with THEOREM_SOURCE_PAGES_DIR and PAGES_ORIGIN set.

Earlier attempts against the same server (kept beside this directory):
  - ../integrated-demo-attempt-1-review-empty: Review showed no prepared-evidence section, and Run now never
    appeared. Same cause: the stored topic carries no watch.
  - ../integrated-demo-attempt-2-unknown-field: /code?watch=<topic>. Review shows "Prepared evidence could not
    be read: Unknown field dependencyWatch on type QueryRoot".
Each topic was paused at release, so the scheduler does not fetch its pages.

Not verified, whatever the binary (from the code, not from a run): the watched workspace file is never read.
  - object_ref is only checked for its shape and hashed into spec_hash (api/src/dependency_watch.rs). Editing
    the file changes no basis.
  - So the "controlled external source change" in this demo is the loopback page, rewritten as a publisher
    would rewrite it (release-notes-pages.mjs).
