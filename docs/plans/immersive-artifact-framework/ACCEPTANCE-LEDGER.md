# Acceptance ledger — Immersive Artifact Framework 1.0

The parent reviewer's oracle for "full spec implemented". Each AC is
passed/failed/unverified with a real receipt (command/output/screenshot), never
asserted from a worker's claim alone. Source spec: AC-01…24 / TR-01…24.

Status key: ✅ passed (receipt) · 🟡 partial (receipt + gap) · ⬜ unverified · ❌ failed.

| AC | Requirement | Status | Receipt / gap |
|---|---|---|---|
| AC-01 | TR-01 first-class artifact (source/build/run/observation refs, package identity, agent discovery) | 🟡 | runtime refs exist; package identity landed (WP2-package manifest.artifact/source); agent discovery effect WP4-backend in flight |
| AC-02 | TR-02 equivalent actions (pointer/keyboard/agent same semantic result; refusal same) | 🟡 | sdk mass test: same {x:1,y:0}+result-ref across entries; out-of-range refused identically. Real-browser pending |
| AC-03 | TR-03 identity survives views/revisions; undo≠seek | 🟡 | sdk ObjectRef durable; undo=new revision; intervention not undoable. View-move test pending |
| AC-04 | TR-04 reuse/fork/extract (definition vs instance; dependency closure) | ✅ | WP3 construction-ops: create/duplicate/delete/extract as declared SemanticOperations through check→invoke→apply; duplicate carries input wires + declares the rest; extract closure w/ cycle refusal + boundary ports; tombstone resolve. Parent verified source + 143/0. Slot rule in instantiate |
| AC-05 | TR-05 full workspace (no card clamp; fills bounds) | ✅ | presentation work + WP1 real-shell 36/36; screenshots |
| AC-06 | TR-06 floating glass composer (live editor, draft preserved, glass shows scene) | ✅ | WP1 real-shell: caret 25→25, byte-identical draft, red-scene pixel transmission; screenshot |
| AC-07 | TR-07 instruments (handles/connectors/probes; semantic not pixel) | 🟡 | gesture attachDrag/attachNudge + spatial HandleSpec exist; semantic drag proven. Dedicated handle/connector/probe instruments + reference constructions WP5 |
| AC-08 | TR-08 prepared revisions + conflict (no silent merge) | ✅ | WP3 prepared.ts: prepare refuses stale/deleted/missing/identity-taken/incompatible/overlapping; conflictOf names every change, resolution none + retry/fork; applyPrepared verdicts all before mutate; fork reuses RunRef.parent; presentation doesn't fork (revision basis). Parent verified + 143/0 |
| AC-09 | TR-09 provider discovery (per-provider records; missing uv still lists remotes) | ✅ | WP4-backend discovery.rs: LocalPython::probe never fails; per-provider ladder records + unavailable{reason,recovery}+alternatives; ready⇔registered&&configured&&authorized; listing never provisions; choose_target untouched. Parent verified source + re-ran --lib discovery 5/0, --test discovery 1/0. CRATE.md adopted |
| AC-10 | TR-10 execution adapters (engine owns sim; renderer projects; checkpoints) | ✅ | WP4-adapters rapier.ts: world bound by durable id; advance steps fixed clock + samples observation; intervene records inputs (no construction revision); capture takeSnapshot + verify-by-reconstruction (digest equality); restore re-checks digest/objects/bodies; commit IS dispatch. Parent verified contract.ts + rapier + 32/0 |
| AC-11 | TR-11 renderer adapters (Rapier/Phaser/Three; scene state retained on resize) | ✅ | WP4-adapters three.ts + phaser.ts: ModelView read-only (key set asserted); resize moves frustum + redraws (fixed blank-canvas defect); anchors via projection reuse annotate; both engines agree ±1.5px; 30/30 browser proof + screenshot. Phaser 4.2.1 pinned, libs confined. Parent verified + 174/0 |
| AC-12 | TR-12 scientific Python (interactive output stage; renderer anchors) | ⬜ | WP5 pending |
| AC-13 | TR-13 typed ports + connections (unit/frame/clock validation; single writer) | 🟡 | sdk PortDescriptor + connectionVerdict/writerConflicts; composition projection WP5 |
| AC-14 | TR-14 composition (cross-artifact; schedule/trigger; zero-delay cycle refusal) | 🟡 | WP5a composition.ts projects to backend Composition wire record (compile-checked); async→Job+DataConnection, event→Subscription trigger+step, scheduled→steps; cycleThrough names loop; single-writer/shape/unfed/trigger rules; gaps declared (mode/schedule/stale_policy/payload). 23 tests. NOT integrated: no UI consumer of projectComposition yet + no backend run (WP6). NOTE: spec-zip TR numbering differs (zip TR-15 composition / TR-14 notebooks) — reconcile ledger in WP6 |
| AC-15 | TR-15 state codecs + migrations (versioned, non-destructive, refuse keeps value) | 🟡 | sdk codec tests (migrate v1→v2; refuse keeps chunks byte-identical) |
| AC-16 | TR-16 durable ack + reopen outside page | 🟡 | sdk save→reopen vs FAKE backend (honest caveat); real-backend pending |
| AC-17 | TR-17 portable package (theorem.artifact-package/1; round-trip; safe import) | ✅ | WP2-package: 52 tests/0 fail (15 measured-red); round-trip byte-identical incl x-/tombstones; pure ordered validation before authored code; non-destructive migration; capability verified both ways; fflate confined to zip.ts, not in SDK export. Parent verified read.ts/open.ts + receipts. Caveat: export vs fake backend (AC-16) |
| AC-18 | TR-18 independent continuation (network-disabled local model+interaction) | 🟡 | runner skeleton inspects/refuses/opens with caller module (CLI proven on dir+zip); --offline refuses non-self-contained. Drawing/editing/re-export + full network-disabled reference WP5 |
| AC-19 | TR-19 notebooks lifecycle (Observable/marimo stage output; controls dispose) | ✅ | WP5a lifecycle.ts stageOutputOf nominates a SUPPORTED output (refuses markdown/not-shown/unreadable); marimo.ts neutralizeRecordedControls + theorem:recording meta (fixed live-looking recorded controls); re-run identity pinned by test (keeps view/revision/first observation, no second frame); disposal stays sandbox/views.ts whenGone (no second owner). 290/0. Caveat: control whose element never reached page not disposed (follow-up) |
| AC-20 | TR-20 reference constructions (gradient descent / pendulum / trust toy) | ⬜ | WP4/WP5 pending |
| AC-21 | TR-21 inspector-hidden construction (build pendulum via conversation+controls+direct) | 🟡 | WP3 direct construction acts + rendered scene + real composer float proven (e2e 9/9 + screenshot). Full pendulum-via-conversation reference journey WP5 |
| AC-22 | TR-22 accessibility projection (derived object model; same ops; keyboard/focus) | 🟡 | WP3 semantics.ts derived from definition+codec+graphs+registry; perform=dispatch keyboard; announcements on changed words; focusAfterLoss; reduced-motion keeps meaningful. Fixture renders roles/aria/live. NO real screen reader run — conformance not claimed |
| AC-23 | TR-23 capability honesty (no claim beyond evidence; static-export limits) | 🟡 | capability records + honest non-claims in SDK-CONTRACT |
| AC-24 | TR-24 migration of presentation work (no parallel system; DR-01) | 🟡 | DR-01 verified in WP2-core review; full migration WP6 |

## Review method (parent)

For each delivery: verify projection claims IN SOURCE (not the report), check the
six ownership boundaries + orthogonal seams + extension points + capability honesty,
run the focused tests + typecheck independently, cross-check UI against
web-design-guidelines, and update this ledger with the actual receipt. A worker's
"pass" is a hypothesis until reproduced here.
