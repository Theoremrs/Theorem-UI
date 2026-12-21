# Registration capture

`blocks-registration.json` is a capture of the block registry's own output, not a
hand-written roster. It is `theorem-block-registry`'s `BlockRegistry::registration()`
inside the envelope the native route serves it in (`schema`, `origin`), taken from
**Theorem @ `f2fc6e5c7c`** (X2b, the commit that added the route) and refreshed
for the reference-mark declaration (decision D, `STAGE-4-GRAPH.md`): every prose
kind now declares `reference` as a valued mark with `expand: none`. Refreshed
again (2026-12-16) from **Theorem @ `fde54db68`** (the nteract consolidation
branch) for the three projection kinds the route now serves, `transclusion`,
`collection_view` and `artifact`: 17 kinds, 10 toolbox rows. The 14 earlier
kinds are byte-unchanged.

Regenerate it after the roster changes:

```sh
CARGO_TARGET_DIR="$THEOREM_SLOT" bun scripts/capture-block-registration.ts --theorem <Theorem checkout>
```

The script builds a scratch crate that depends on `packaging/theorem-block-registry`
by path and prints the registration, so the bytes come from the owner's own
projection. The Theorem checkout is read, never written.

## Who reads it

The app takes the registration from the native route
(`client.documents.blocks()` -> `@theoremharness/sdk`). This capture is for the
callers that have no server and no tenant but still have to know the roster: the
composer (`captured.ts`), the Markdown structured editor and the component and
package suites. Marks are a page contract, so a hand-kept list that drifts from
the roster silently disables the marks it forgot. Reading the owner's output is
the alternative to keeping that list.

## Staleness

The capture cannot detect a roster change on its own: a kind or mark added in
Theorem appears here only when someone regenerates it. That is why the derivation
lives in `registry.ts` (one function, no data) and this file holds the data;
regenerating is one command.
