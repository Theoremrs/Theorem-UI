# Cross-runtime corpus (Loro 1.19.1 on both sides)

Documents one runtime wrote and the other must read back as the same document
(DE2 TR-L02's cross-runtime leg and TR-L03). Each corpus is stored beside the
runtime that wrote it, and each consumer's test verifies every file against the
sha256 in that corpus's `manifest.json` before replaying it.

| Directory   | Writer                                                                                                                                    | Replayed by                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `rust/`     | Rust `loro` 1.19.1 through `theorem-doc-session` (nine incremental updates)                                                               | `Theorem-UI/src/lib/documents/xruntime-conformance.test.ts`                  |
| `js/`       | JavaScript `loro-crdt` 1.19.1 through the canonical block schema (nine incremental updates)                                               | `Theorem:rustyredcore_THG/crates/theorem-doc-session/tests/cross_runtime.rs` |
| `exchange/` | both, in two processes at once: a base, the update each peer exported after editing it concurrently, and the converged state both reached | both of the above                                                            |

The normalized state each writer recorded (`expected-state.json`) is the
conformance contract: document-order blocks with their attributes, text and mark
runs in Unicode scalars, every tree node with its parent and parking marker, and
the state frontiers. Serialized bytes are compared only where a manifest lists a
digest of a stored artifact, never as a claim that two runtimes encode alike
(D-DE2-03).

## Where each file comes from

`rust/` is captured inside the Theorem repository, under a gate that refuses to
run by accident, and copied here verbatim:

```sh
# Theorem checkout at the pinned branch
THEOREM_CAPTURE_XRUNTIME=1 cargo nextest run --locked -p theorem-doc-session \
  --test cross_runtime -E 'test(captures_and_replays)' --manifest-path rustyredcore_THG/Cargo.toml
cp -R rustyredcore_THG/crates/theorem-doc-session/fixtures/xruntime-1.19.1/rust \
  <Theorem-UI>/docs/plans/document-engine-v2/fixtures/xruntime-1.19.1/
```

`js/` is captured here and copied the other way; `exchange/` likewise, and its
base is the Rust corpus's own base snapshot:

```sh
# Theorem-UI
THEOREM_CAPTURE_XRUNTIME=1 bun scripts/xruntime/capture-js-corpus.ts
THEOREM_CAPTURE_XRUNTIME=1 bun scripts/xruntime/two-peer-exchange.ts --theorem <Theorem checkout>
cp -R docs/plans/document-engine-v2/fixtures/xruntime-1.19.1/{js,exchange} \
  <Theorem>/rustyredcore_THG/crates/theorem-doc-session/fixtures/xruntime-1.19.1/
```

Both builders refuse to overwrite an existing corpus unless
`THEOREM_CAPTURE_XRUNTIME=overwrite` is given: a re-capture replaces the bytes the
other runtime's test compares against, which is exactly the break the corpus
exists to find. Both captures pin their peer ids, so a regeneration that is
genuinely re-run writes the same normalized states.

`../compat-1.13.9/` (old Rust corpus, read here by the JavaScript 1.19.1 test)
and `Theorem:…/fixtures/js-1.16.4/` (old JavaScript corpus, read there by the
Rust 1.19.1 test) are verbatim copies of each repository's own fixtures, made the
same way for the same reason.
