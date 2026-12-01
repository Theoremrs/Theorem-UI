# TR-L06 · JS performance before and after the loro-crdt upgrade

Measured 2026-12-01 by the Stage 1 J unit (UI half) in `Theorem-UI` on branch
`feat/document-engine-v2`. Rust, SDK and cross-runtime numbers are Stage 1's
other units; the consolidated report is unit C's.

|             |                                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| Before      | `loro-crdt@1.16.4` (exact pin; `bun.lock` single resolution)                                                           |
| After       | `loro-crdt@1.19.1` (exact pin; `bun.lock` single resolution)                                                           |
| Command     | `bun scripts/perf/loro-bench.ts --json docs/plans/document-engine-v2/perf/js-<version>-run<N>.json`                    |
| Runner      | bun 1.4.3 (the repo's `packageManager`), run from `Theorem-UI/`                                                        |
| Hardware    | Apple M1 Max, 32 GiB, macOS 27.0.1, `darwin arm64`                                                                     |
| Runs        | 10 per version: 5, then 5 more alternating with the other version (3 + 2), so machine drift is not one version's alone |
| Raw records | `js-1.16.4-run1..10.json`, `js-1.19.1-run1..10.json` in this folder                                                    |

The workload is generated, seeded and identical for both versions: a canonical
Theorem document — `blocks` `LoroTree` with fractional index (jitter 0), one
`LoroText` `text:{TreeID}` and one `LoroMap` `attrs:{TreeID}` per block, kinds
from the block registry's authored roster, Peritext marks from
`src/lib/documents/text-style.ts` (the registry's nine inline tools) — at 100,
1,000 and 10,000 blocks. Each run measures the same eight operations in the same
order. Snapshot and update **sizes are byte-identical across versions**, which is
the check that both runs did the same work.

Times are milliseconds: median across the ten runs, with the min..max of the ten
per-run medians beside it. `ratio` is after/before on those medians (< 1 is
faster).

## 100 blocks

| phase                            | 1.16.4             | 1.19.1              | ratio     |
| -------------------------------- | ------------------ | ------------------- | --------- |
| build document (100 commits)     | 9.68 (5.61..13.27) | 10.18 (7.36..13.68) | 1.05×     |
| snapshot export                  | 0.22 (0.16..0.29)  | 0.05 (0.02..0.12)   | **0.23×** |
| snapshot import (`fromSnapshot`) | 0.32 (0.16..0.43)  | 0.26 (0.13..0.53)   | 0.81×     |
| read whole outline               | 1.80 (1.67..3.57)  | 3.40 (2.04..28.31)  | 1.89×     |
| apply one text edit + commit     | 0.07 (0.05..0.08)  | 0.07 (0.06..0.09)   | 1.00×     |
| encode that edit as an update    | 0.10 (0.08..0.11)  | 0.08 (0.05..0.11)   | 0.80×     |
| merge that update into a replica | 0.82 (0.61..0.84)  | 0.77 (0.56..2.16)   | 0.94×     |
| concurrent merge (two peers)     | 1.35 (1.03..2.05)  | 3.43 (1.20..4.97)   | 2.54×     |
| snapshot size (KiB)              | 31.7               | 31.7                | same      |
| incremental update (bytes)       | 109                | 109                 | same      |
| process RSS after build (MiB)    | 79.6               | 88.0                | 1.11×     |

## 1,000 blocks

| phase                            | 1.16.4               | 1.19.1                | ratio     |
| -------------------------------- | -------------------- | --------------------- | --------- |
| build document (1,000 commits)   | 59.41 (46.69..76.74) | 77.65 (49.22..112.78) | 1.31×     |
| snapshot export                  | 0.56 (0.49..0.66)    | 0.14 (0.13..0.23)     | **0.25×** |
| snapshot import                  | 0.33 (0.30..0.43)    | 0.21 (0.19..0.27)     | 0.64×     |
| read whole outline               | 18.51 (12.26..29.12) | 19.40 (16.30..32.46)  | 1.05×     |
| apply one text edit + commit     | 0.06 (0.04..0.09)    | 0.06 (0.03..0.09)     | 1.00×     |
| encode that edit as an update    | 0.07 (0.05..0.09)    | 0.04 (0.03..0.08)     | 0.57×     |
| merge that update into a replica | 0.86 (0.73..1.48)    | 0.14 (0.10..0.30)     | **0.16×** |
| concurrent merge (two peers)     | 3.84 (2.78..5.35)    | 5.56 (1.91..7.55)     | 1.45×     |
| snapshot size (KiB)              | 303.8                | 303.8                 | same      |
| incremental update (bytes)       | 110                  | 110                   | same      |
| process RSS after build (MiB)    | 145.1                | 146.6                 | 1.01×     |

## 10,000 blocks

| phase                            | 1.16.4                  | 1.19.1                   | ratio     |
| -------------------------------- | ----------------------- | ------------------------ | --------- |
| build document (10,000 commits)  | 625.07 (483.59..710.94) | 719.22 (470.82..1207.55) | 1.15×     |
| snapshot export                  | 7.59 (5.47..9.14)       | 1.77 (1.65..4.34)        | **0.23×** |
| snapshot import                  | 1.94 (1.61..5.52)       | 1.63 (1.56..3.42)        | 0.84×     |
| read whole outline               | 103.60 (96.77..122.80)  | 129.44 (114.20..148.95)  | 1.25×     |
| apply one text edit + commit     | 0.06 (0.06..0.08)       | 0.06 (0.05..0.07)        | 1.00×     |
| encode that edit as an update    | 0.08 (0.06..0.10)       | 0.05 (0.05..0.06)        | 0.63×     |
| merge that update into a replica | 5.86 (5.37..8.72)       | 0.18 (0.14..0.20)        | **0.03×** |
| concurrent merge (two peers)     | 12.31 (11.46..17.94)    | 18.67 (13.14..26.03)     | 1.52×     |
| snapshot size (KiB)              | 3032.6                  | 3032.6                   | same      |
| incremental update (bytes)       | 111                     | 111                      | same      |
| process RSS after build (MiB)    | 544.6                   | 533.4                    | 0.98×     |

First `new LoroDoc()` in a fresh process (wasm instantiation, module load
excluded): 0.30–1.00 ms before, 0.44–1.32 ms after. Within noise of a sub-2 ms
operation; no startup claim is made either way.

## What the numbers say

**Improved, materially.** Snapshot export is ~4× faster at every size, and
snapshot import is 16–36 % faster. Merging one incremental update into a replica
is the largest win: **33× faster on a 10,000-block document** (5.86 → 0.18 ms)
and 6× faster at 1,000 blocks, which is the operation sync runs per exchange.
Encoding that update is 20–43 % faster. This is what upstream 1.19's notes
describe — cheaper single-operation encoding, quieter causal imports, less
transaction bookkeeping.

**Regressed, and why it is acceptable here.** Building a document is 5–31 %
slower, and the whole-document read (`attrs` + `text` for every block,
`toDelta` included) is 25 % slower at 10,000 blocks. Both are the cost of what
1.18/1.19 added per operation — inverses recorded at commit for undo/redo, memory
budget accounting, and the delta merge that joins adjacent equal runs. Neither is
on a hot path as the product is specified: TR-B02/TR-P01 forbid whole-document
reads and full serialization per keystroke, and a per-keystroke edit plus commit
is unchanged to the hundredth of a millisecond (0.06 ms at every size). The
absolute cost is 45 ms of one-off construction and 26 ms of a forbidden read on
a 10,000-block document.

**Concurrent merge is 45–154 % slower**, which does not fit the update-merge win
and is not explained by the changelog. Its timed region covers more than one
operation — two `fromSnapshot` calls, two commits, two exports and two imports —
and the two phases it is built from (snapshot import, update merge) both got
faster, so the regression is likely in the per-commit or per-export path that
`build` also reports. At 12 → 19 ms on a 10,000-block document it is not a
user-visible cost, and the session's real merge path
(`StateReplica`/`AppDocument`) moves one or two updates, not two full peer
histories. **Recorded as a regression with analysis, not resolved:** splitting it
into per-operation samples is a follow-up for the consolidated TR-L06 report (unit
C) if the numbers there disagree.

## Limits of this measurement

- Wasm, in bun, on one machine. Browsers, workers and the `loro-crdt/bundler`
  build (which the server bundle uses) are not measured here; neither is memory
  under a budget, which 1.19.0 added and nothing in Theorem configures yet.
- The machine ran other work during the runs (this is a shared development
  machine). That is why each version has ten runs and why the min..max column is
  published alongside the median; ratios under ~1.3× should be treated as
  directional, not as proven constants.
- `RSS` is the whole process, not Loro's wasm heap, and includes the retained
  warmup document; it is a rough guard against a memory blow-up, not a memory
  measurement.
- `build` includes the `commit()` per block, which is how Theorem writes (one
  commit per edit batch), so it measures commit cost at document scale, not a
  batch-insert ceiling.

Regenerate (the workload is seeded, so the same version reproduces the same
bytes):

```sh
bun run perf:loro                       # bun scripts/perf/loro-bench.ts
bun scripts/perf/loro-bench.ts --json /tmp/loro-bench.json
```
