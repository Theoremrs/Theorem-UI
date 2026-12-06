# TR-L06 · consolidated performance record (before → after the Loro upgrade)

Measured by the Stage 1 J unit (JavaScript), R unit (Rust, scattered edits) and C
unit (Rust bulk edits, family attribution, startup and size). This file is the
consolidation those three owe the gate; the unit-local reports stay where they
are (`js-*.json` and `README.md` beside this file, and `theorem-doc-session`'s
`CRATE.md` for the Rust scattered workload).

|               |                                                                                                                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before (JS)   | `loro-crdt@1.16.4`, exact pin, single resolution                                                                                                                                                               |
| After (JS)    | `loro-crdt@1.19.1`, exact pin, single resolution                                                                                                                                                               |
| Before (Rust) | `loro = "=1.13.9"` (`Cargo.lock` of `ddd3969f76`)                                                                                                                                                              |
| After (Rust)  | `loro = "=1.19.1"` → `loro-internal 1.19.2` (D-DE2-01)                                                                                                                                                         |
| Hardware      | Apple M1 Max, 32 GiB, macOS 27.0.1, `darwin arm64`                                                                                                                                                             |
| Rust profile  | `release`, pooled target slot `slot-1`, `--locked`                                                                                                                                                             |
| JS runtime    | bun 1.4.3 (bundler build) and node v22.23.1 (nodejs build)                                                                                                                                                     |
| Machine state | **shared development machine.** Load average 14–27 during these runs (other threads building); every number is a median of 3 independent runs × 5 repetitions, with the per-run spread kept in the raw records |

Every workload below is deterministic (seeded text, fixed peer ids, fixed
strides), so the two pins measure the same work; the encoded byte counts are
recorded per row as the check that they did.

## 1 · Rust, bulk edit (this unit) — the carried regression, decomposed

Workload: a 10,000-block canonical document (one heading in ten owning the next
blocks, one code block in seven, paragraphs carrying bold, italic and link runs,
CJK/emoji/accented text), then a fixed **10 % stride** bulk edit — 786 blocks get
two marks (and an unmark on every third), an attribute update, a sibling move
every seventh, a registry kind conversion every eleventh, and 16 blocks are
parked. Source: `theorem-doc-session/examples/loro_bulk_perf.rs`, one file
compiled against both pins.

Raw: `bulk-{1.13.9,1.19.1}-run{1,2,3}.jsonl`.

| metric (10,000 blocks, 786 edits)                            | 1.13.9 (ms) | 1.19.1 (ms) | ratio     | bytes  |
| ------------------------------------------------------------ | ----------- | ----------- | --------- | ------ |
| `edit_only` — apply the bulk edit and commit, export nothing | 67.54       | 154.09      | **2.28×** | —      |
| `update_encode` — export that update, edit untimed           | 0.951       | 0.927       | 0.97×     | 69,434 |
| `edit_and_encode` — both in one region                       | 68.94       | 155.30      | **2.25×** | 69,434 |
| `merge` — import it into a copy                              | 29.76       | 28.44       | 0.96×     | 69,434 |

At 1,000 blocks the same workload is flat (`bulk-1000.jsonl`): `edit_only` 3.16 →
3.33 ms (1.05×), `update_encode` 0.110 → 0.128 ms, `merge` 2.59 → 2.47 ms, bytes
6,836 both sides.

**Verdict on the carried finding: the regression is real, its recorded
attribution is not.** The unmerged superseded R unit reported `update_encode`
3.64× and `edit_only` 3.75× slower and read `edit_only ≈ update_encode` as "the
local write path (1.19 memory-budget / soft-backoff accounting), not export". The
direction and the size order reproduce here (2.28×/2.25× on this workload
shape), and export is indeed innocent — but nothing about Loro's _general_ write
path regressed. One operation family did.

### 1a · Which family

`--family` restricts the same bulk edit to one operation family; `--only-edit`
reports the write path alone. Raw: `family-10000.jsonl` (per family: 1.19.1 then
1.13.9), `parks-10000.jsonl`, `park-scan-10000.jsonl`, `root-scan-10000.jsonl`.

| family (10,000 blocks, `edit_only`)         | 1.13.9 (ms) | 1.19.1 (ms) | ratio     |
| ------------------------------------------- | ----------- | ----------- | --------- |
| marks (2 set + 1 unmark per target)         | 7.74        | 7.44        | 0.96×     |
| attributes (2 map writes per target)        | 1.76        | 1.60        | 0.91×     |
| moves (112 `move_block_after`)              | 14.61       | 15.32       | 1.05×     |
| conversions (72 registry conversions)       | 1.88        | 1.87        | 0.99×     |
| **parks (16 `trash_block`)**                | **56.60**   | **149.58**  | **2.64×** |
| park-scan (`trash_root`'s lookup only, 16×) | 57.51       | 155.90      | 2.71×     |
| root-scan (`LoroTree::roots()` only, 16×)   | 14.79       | 15.54       | 1.05×     |

The whole regression is parking, and inside parking it is the _lookup_, not the
move: `park-scan` — `for root in tree.roots() { attrs(root).get("theorem.trash") }`,
the exact loop `DocSession::trash_root()` runs on every park
(`theorem-doc-session/src/lib.rs:220-235`) — costs the same as the park itself,
while `roots()` alone is flat. Subtracting the two: ~140 ms (1.19.1) versus
~43 ms (1.13.9) for ≈8,700 sequential `LoroMap::get` calls over 16 scans, i.e.
**~1.0 µs versus ~0.31 µs per root-attribute read, ~3.3× slower.** Export, mark,
map-write and move costs are unchanged.

So a _single_ park on a 10,000-block document costs ~9.4 ms at 1.19.1 against
~3.5 ms at 1.13.9. That is a user-visible interaction (Trash a block), not a
bulk-only path, and it is Theorem's own scan pattern — `trash_root()` is this
crate's code, not Loro's — meeting a slower Loro map read. **Recorded as a
regression with analysis and a named owner, not hidden and not resolved here:**
the fix belongs to Stage 2/3 (cache the parking node per session, or record it
somewhere addressable without walking every root, and re-measure this file's
`parks` row). It is outside the pin-move's scope and does not block G1, because
nothing in the gate's compatibility or conformance obligations depends on park
latency; TR-L06 requires the regression be recorded, bounded and owned, which it
now is.

### 1b · Which workload shape is representative

Both, for different operations, and the merged R unit's shape is the right one
for the keystroke path: its scattered edit (one insert and one mark on up to 200
blocks plus 50 moves) is what typing does, and it stays flat
(`theorem-doc-session/CRATE.md`: encode 0.156 → 0.139 ms, merge 16.98 → 16.97 ms
at 10,000 blocks). It could not surface §1a because it never parks a block and
its document has fewer roots. The bulk shape is the right one for
paste/import/multi-block operations, and it is what exposed the park cost. The
carried finding is therefore **settled as: a real per-park regression at 10,000
blocks, mis-attributed to the general write path, and invisible to a workload
that does not trash blocks.**

## 2 · JavaScript before → after (J unit)

Full tables in `README.md`, raw records `js-1.16.4-run1..10.json` and
`js-1.19.1-run1..10.json`; medians across ten runs, both versions alternating to
spread machine drift. Headline (10,000 blocks unless noted):

| phase                           | 1.16.4              | 1.19.1    | ratio                              |
| ------------------------------- | ------------------- | --------- | ---------------------------------- |
| snapshot export                 | 7.59 ms             | 1.77 ms   | **0.23×**                          |
| snapshot import                 | 1.94 ms             | 1.63 ms   | 0.84×                              |
| update merge into a replica     | 5.86 ms             | 0.18 ms   | **0.03×**                          |
| update encode                   | 0.08 ms             | 0.05 ms   | 0.63×                              |
| apply one text edit + commit    | 0.06 ms             | 0.06 ms   | 1.00×                              |
| build document (10,000 commits) | 625.07 ms           | 719.22 ms | 1.15× (1.31× at 1,000)             |
| read whole outline              | 103.60 ms           | 129.44 ms | 1.25× (forbidden path, TR-B02/P01) |
| concurrent merge (two peers)    | 12.31 ms            | 18.67 ms  | 1.52× (unresolved, see below)      |
| snapshot / update bytes         | 3,032.6 KiB / 111 B | same      | —                                  |

Two regressions there remain open in the sense that no split of their timed
region has been published: `concurrent merge` (1.20–2.54× across sizes) bundles
two `fromSnapshot` calls, two commits, two exports and two imports, and the two
phases that were measured separately both got faster, so the extra time is in the
per-commit or per-export path (where §1a's map-read cost would also appear); and
building a document is 5–31 % slower. Neither is on a hot path as specified:
per-keystroke edit+commit is unchanged at 0.06 ms at every size.

## 3 · Startup and size

### 3a · wasm size

Measured from the installed packages and from `npm pack` tarballs (no
compression guessing):

| artifact                              | 1.16.4 (B) | 1.19.1 (B)    | delta                  |
| ------------------------------------- | ---------- | ------------- | ---------------------- |
| `loro-crdt/bundler/loro_wasm_bg.wasm` | 3,398,779  | **4,202,950** | +804,171 (**+23.7 %**) |
| `loro-crdt/nodejs/loro_wasm_bg.wasm`  | 3,399,604  | 4,203,810     | +804,206 (+23.7 %)     |
| `npm pack` tarball                    | 6,502,749  | 8,113,935     | +1,611,186 (+24.8 %)   |

The bundler figure is the one the server bundle and the browser worker load; the
+23.7 % matches the figure the superseded worker claimed and the orchestrator
re-verified, now with the 1.16.4 side measured rather than quoted. This is a real
budget change for `vite.config.ts`'s Cloudflare reasoning
(`vite.config.ts:59-66`); a deploy-path size check belongs to Stage 5/6.

### 3b · cold start

`bun scripts/perf/loro-cold-start.ts --old <loro-crdt@1.16.4> --new <loro-crdt@1.19.1> --reps 20`
— each repetition is a fresh process, so this is module load plus the first
transaction (document, one block, commit, snapshot export), not a warm cache.
Raw: `js-cold-start-1.16.4-vs-1.19.1.jsonl`.

| process / build       | phase             | 1.16.4 median (p95) | 1.19.1 median (p95) | ratio |
| --------------------- | ----------------- | ------------------- | ------------------- | ----- |
| bun 1.4.3 / bundler   | module load       | 28.97 (32.26) ms    | 32.32 (38.91) ms    | 1.12× |
| bun 1.4.3 / bundler   | first transaction | 4.81 (5.02) ms      | 5.96 (11.35) ms     | 1.24× |
| bun 1.4.3 / bundler   | total             | 33.88 (37.14) ms    | 38.44 (45.43) ms    | 1.13× |
| node 22.23.1 / nodejs | module load       | 24.63 (27.26) ms    | 25.77 (28.88) ms    | 1.05× |
| node 22.23.1 / nodejs | first transaction | 12.51 (13.74) ms    | 11.43 (12.83) ms    | 0.91× |
| node 22.23.1 / nodejs | total             | 37.44 (39.82) ms    | 37.14 (41.38) ms    | 0.99× |

Both runs export a 454-byte snapshot, so both versions did the same work. The
bundler build's cold start is ~13 % slower (both phases, p95 worst case +8 ms);
the nodejs build is unchanged within noise. Absolute numbers are tens of
milliseconds — startup is not a product risk at this scale, and the wasm growth
in §3a matters more as a transfer budget than as a cell-instantiation cost.

## 4 · What the numbers say, and what they do not

**Improved, materially.** Snapshot export (~4× faster in JS, 2.3× in Rust),
snapshot import (16–36 % faster), merging one incremental update into a replica
(33× at 10,000 blocks in JS; flat-to-faster in Rust), update encoding 20–43 %
faster in JS and flat in Rust, with **identical encoded bytes** in every workload
measured on both sides — the encoding did not change, only its cost.

**Regressed, attributed.** (1) Parking a block in a 10,000-block Rust document:
3.5 → 9.4 ms, entirely `trash_root()`'s per-root `theorem.trash` lookup, whose
per-read cost rose ~3.3× (§1a). (2) Building a document (commits) 5–31 % in JS
and ~1.15× in Rust; (3) whole-document read 25 % in JS — a path TR-B02/P01
forbids on the interaction path; (4) JS concurrent-merge bundle 45–154 %,
unresolved; (5) bundler cold start ~13 %; (6) wasm +23.7 %.

**Not measured here, and so not claimed:** browser and worker targets (bun/node
only), memory under a budget (1.19 added a memory limiter and nothing in Theorem
configures it — the JS `RSS` column is a whole-process guard, not Loro's heap),
the 100-block rung for the bulk shape (the ladder's small end is covered by the
scattered Rust and JS workloads), and any deployed build.

## 5 · Reproducing

```sh
# Rust bulk edit, pinned checkout (1.19.1)
slot=$(sh scripts/cargo-slot.sh lease "$(git rev-parse --show-toplevel)") &&
  [ -n "$slot" ] && export CARGO_TARGET_DIR="$slot"
cargo run --release --locked -p theorem-doc-session --example loro_bulk_perf \
  --manifest-path rustyredcore_THG/Cargo.toml -- --blocks 10000 --reps 5 --stride 10
# … --family parks --only-edit, --family park-scan --only-edit, --family root-scan --only-edit

# Rust bulk edit, pre-bump pin (1.13.9), same source file
mkdir -p /tmp/de2-perf/loro-1.13.9 &&
  git archive ddd3969f76 | tar -x -C /tmp/de2-perf/loro-1.13.9 &&
  mkdir -p /tmp/de2-perf/loro-1.13.9/rustyredcore_THG/crates/theorem-doc-session/examples &&
  cp rustyredcore_THG/crates/theorem-doc-session/examples/loro_bulk_perf.rs \
     /tmp/de2-perf/loro-1.13.9/rustyredcore_THG/crates/theorem-doc-session/examples/
cd /tmp/de2-perf/loro-1.13.9 && cargo run --release --locked -p theorem-doc-session \
  --example loro_bulk_perf --manifest-path rustyredcore_THG/Cargo.toml -- --blocks 10000

# JavaScript: workload before/after
bun scripts/perf/loro-bench.ts --json /tmp/loro-bench.json
# cold start and size
npm install --prefix /tmp/de2-perf/js-1.16.4 loro-crdt@1.16.4
bun scripts/perf/loro-cold-start.ts --old /tmp/de2-perf/js-1.16.4/node_modules/loro-crdt \
  --new node_modules/loro-crdt --reps 20
ls -l node_modules/loro-crdt/bundler/loro_wasm_bg.wasm
```

`ddd3969f76` is the pinned pre-bump commit in this repository; the archive plus
the copied example is byte-for-byte the crate at the 1.13.9 pin (the example did
not exist at that commit). Building both trees against one pooled slot forces a
rebuild when they alternate, which is why the runs are grouped per pin rather
than interleaved per repetition.
