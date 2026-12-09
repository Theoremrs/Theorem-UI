# Immersive publication: host-side contracts

Pure modules for the immersive publication foundation
(`docs/plans/immersive-publication-foundation/CONTRACTS.md`, sections C3 and C5).
No DOM, no network, no timers. Each module parses what crosses into it with a
strict zod schema and answers with a typed result instead of throwing.

| Contract                  | Version                                       | Module                            |
| ------------------------- | --------------------------------------------- | --------------------------------- |
| Composable surfaces (C3)  | `theorem.immersive-surfaces/1` (`version: 1`) | `surfaces.ts`                     |
| Scene events (C5)         | `theorem.immersive-events/1` (`v: 1`)         | `events.ts`, `work-projection.ts` |
| Narrative (C5)            | `theorem.immersive-scene/1` (`v: 1`)          | `narrative.ts`                    |
| Personal scene state (C5) | `v: 1`, migrates from `v: 0`                  | `scene-state.ts`                  |
| Ending table (C5)         | `v: 1`                                        | `ending.ts`                       |

## What each module owns

- `surfaces.ts`: the host-side broker for `surfaces.declare/update/release`. One
  broker per mounted frame (no global registry). It decides what mounts against
  the publication's grants, mints opaque 128-bit handles per epoch, and alone
  resolves a handle to a slot record. Strict schemas refuse any key the contract
  does not list, so a frame cannot send a thread, branch, workspace, tenant or
  principal ID. Refusal codes are exactly C3's five.
- `events.ts`: the envelope schema and `createEventProjector`: per-workspace,
  per-epoch, in-`seq`-order application; duplicates ignored; gaps held in a
  bounded buffer; snapshots `{ epoch, cursor, state }` resume; older epochs
  dropped. Reducers return a state and nothing else. Intents come only from an
  optional binding, only for live events as they are applied, never for `replay`.
- `work-projection.ts`: `VisitorWorkProjection`, a reducer over envelopes:
  branches, messages admitted/settled, latest run status, artifact changes and
  last revision, selected object. Opaque refs and counts only.
- `ending.ts`: authored ending tables. Rules are tried in authored order; the
  first whose every clause holds wins; otherwise the table's `default`.
- `narrative.ts`: timelines of chapters and beats over normalized progress.
  `beatAt`, `layerStateAt` and `cameraAt` are pure functions of progress;
  `stepFrom` gives explicit steps; reduced motion gives a beat's end camera.
  Visitor pin/unpin/expand/collapse are overlay values with exact inverses.
- `scene-state.ts`: `{ v, beat, choices, overlay }` codec, at most 32 KiB, with
  a migration table keyed by the version each migration reads. Anything it
  cannot read is reset with a named reason, never dropped silently.
- `bounds.ts`: JSON byte measurement and deep freezing shared by the above.
- `testing/prng.ts`: mulberry32 for the seeded property tests.

## What they deliberately do not own

- **No network or transport.** The host adapter subscribes to run SSE, receipts
  and readback, builds envelopes, and fetches snapshots; these modules only fold.
- **No authority.** Grants come from the server-normalized manifest; tenant,
  principal, identity, budgets and adoption stay with their owners. A handle
  resolves to a slot record; mapping it to a real thread or branch is the host's.
- **No operations.** Nothing here calls one. An intent is a request the host
  checks against grants. Scroll, seeks, steps and frame ticks are local reads.
- **No inference.** Endings and projections are deterministic folds: no model,
  clock or randomness (handles excepted, which are random by design).
- **Not a source of truth.** A projection is a view; a snapshot from the owners
  replaces it.

Run `bun test src/lib/immersive`.
