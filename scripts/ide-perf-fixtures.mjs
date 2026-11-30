#!/usr/bin/env node
// SOURCING: none — runs terminal/tests/ide_perf.rs (cargo, release) and writes docs/plans/evidence/ide-performance.json (IDE-032).
//
// Usage: node scripts/ide-perf-fixtures.mjs [--out <file>] [--reuse <measurements.json>]
//
// What is measured is the Rust core between an input and the cells a backend would paint:
// `update` (the key or the owner's answer), `view` (the whole workbench frame into a ratatui
// Buffer) and `semantics`. No browser, DOM, GPU, host or language service takes part, so the
// spec's input-to-paint target cannot be answered here; those entries are recorded `unavailable`
// with a reason. A budget is only ever `within_budget` or `over_budget` for the thing measured.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const outFile =
  flag('--out') ?? path.join(root, 'docs/plans/evidence/ide-performance.json')
const reuse = flag('--reuse')

const run = (cmd, argv, opts = {}) =>
  execFileSync(cmd, argv, { encoding: 'utf8', cwd: root, ...opts }).trim()

const command =
  'cargo test --offline --release --test ide_perf -- --ignored --nocapture'
let measurements
if (reuse) {
  measurements = JSON.parse(readFileSync(reuse, 'utf8'))
} else {
  const tmp = path.join(
    mkdtempSync(path.join(os.tmpdir(), 'ide-perf-')),
    'measurements.json',
  )
  execFileSync('cargo', command.split(' ').slice(1), {
    cwd: path.join(root, 'terminal'),
    env: { ...process.env, IDE_PERF_OUT: tmp },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  measurements = JSON.parse(readFileSync(tmp, 'utf8'))
}

const cpus = os.cpus()
const machine = {
  os: `${os.type()} ${os.release()} ${os.arch()}`,
  cpuModel: cpus[0]?.model ?? 'unknown',
  logicalCores: cpus.length,
  memoryGiB: Math.round((os.totalmem() / 2 ** 30) * 10) / 10,
  rustc: run('rustc', ['--version']),
  cargo: run('cargo', ['--version']),
  profile:
    'release (cargo test --release), one thread per test, no other load deliberately applied',
  note: 'a shared VM; timings are indicative of this machine only',
}

const revision = run('git', ['rev-parse', '--short=12', 'HEAD'])
const dirty =
  run('git', ['status', '--porcelain', '--', 'terminal', 'scripts', 'src']) !==
  ''

const BUDGET_MS = 50
const get = (p) => p.split('.').reduce((o, k) => o?.[k], measurements)

/** A p95 against the 50 ms input-to-paint budget, for the model-level slice only. */
const assess = (id, p, what) => {
  const s = get(p)
  const p95 = s?.p95Ms
  return {
    id,
    measures: what,
    budget: `p95 < ${BUDGET_MS} ms (SPEC-THEOREM-IDE-0.1.md 12.1, local input to paint)`,
    scope:
      'model level: update + full-frame view into a Buffer; not browser input-to-paint',
    measured: s,
    status:
      p95 === undefined
        ? 'unavailable'
        : p95 < BUDGET_MS
          ? 'within_budget'
          : 'over_budget',
    ...(s?.stoppedAtTimeCap
      ? {
          caveat: `sampling stopped at the per-phase time cap with ${s.samples} of ${s.plannedSamples} samples`,
        }
      : {}),
  }
}

const assessments = [
  assess(
    'editor-type-char-mid-file',
    'editor.typeCharMidFileToFrame',
    'typing one character in the middle of the large document',
  ),
  assess(
    'editor-move-down',
    'editor.moveDownToFrame',
    'cursor down one line in the large document',
  ),
  assess(
    'editor-page-down',
    'editor.pageDownToFrame',
    'page down in the large document',
  ),
  assess(
    'editor-jump-ends',
    'editor.jumpDocumentEndAndStartToFrame',
    'jump to document end and start',
  ),
  assess('editor-undo', 'editor.undoToFrame', 'undo in the large document'),
  assess(
    'search-move-down',
    'search.moveDownToFrame',
    'cursor down in a search result list after all pages arrived',
  ),
  assess(
    'files-type-to-filter',
    'files.typeToFilterKeyToFrame',
    'a filter key over the file listing',
  ),
  assess(
    'diagnostics-move-down',
    'diagnostics.moveDownToFrame',
    'cursor down over the diagnostics',
  ),
  assess(
    'changes-move-down',
    'changes.moveDownToFrame',
    'cursor down over the changed paths',
  ),
  assess(
    'picker-filter-key',
    'pickerAndLayout.pickerFilterKeyToFrame',
    'a filter key in the command picker',
  ),
  assess(
    'layout-resize-solve',
    'pickerAndLayout.layout.resizeSolveUpdate',
    'the dock solving a resize with panels mounted (update only)',
  ),
]

const noBudget = [
  {
    id: 'editor-open-first-frame',
    value: get('editor.openAndFirstFrameMs'),
    unit: 'ms',
    note: 'opening the large document and drawing one frame; the spec states no budget for open',
  },
  {
    id: 'search-page-ingest',
    value: get('search.pageIngestAndFrame'),
    note: 'one host page of rows applied and one frame drawn; no budget stated for ingest',
  },
  {
    id: 'search-status-after-all-pages',
    value: get('search.statusAfterAllPages'),
    note: 'the panel status text after all pages, which says whether results were cut',
  },
  {
    id: 'files-listing-ingest',
    value: get('files.listingIngestAndFrameMs'),
    unit: 'ms',
    note: 'one listing applied and one frame drawn',
  },
  {
    id: 'diagnostics-set-ingest',
    value: get('diagnostics.setIngestAndFrameMs'),
    unit: 'ms',
    note: 'all findings applied and one frame drawn',
  },
  {
    id: 'changes-status-ingest',
    value: get('changes.statusIngestAndFrameMs'),
    unit: 'ms',
    note: 'status applied and one frame drawn',
  },
  {
    id: 'semantic-tree',
    value: {
      editorAfterEdit: get('editor.semanticTreeAfterEdit'),
      searchScrolling: get('search.semanticTreeWhileScrolling'),
      filesFiltering: get('files.semanticTreeWhileFiltering'),
    },
    note: 'building the semantic tree; the browser overlay then renders it as DOM, which is not measured here',
  },
  {
    id: 'full-frame-draw',
    value: get('pickerAndLayout.layout.fullFrameDraw'),
    note: 'layout fixture, draw only',
  },
]

const unavailable = [
  {
    target: 'Browser input-to-paint p95 below 50 ms',
    reason:
      'No DOM write, browser layout, paint or compositing is measured. The runner times the Rust core only; a browser run needs the page mounted against a host, which this environment lacks (the /ide route answers 503, THEOREM_API_URL unset).',
  },
  {
    target: 'First local indexed search results within 150 ms',
    reason:
      "There is no local index in this repository to query: results arrive as host pages (SearchPage). Only the panel's ingestion of rows is timed, which is not the target.",
  },
  {
    target: 'Responsive scroll during background updates',
    reason:
      'No concurrent background update source exists in the fixture, and frame pacing needs a browser event loop.',
  },
  {
    target: 'Input latency while analysis runs',
    reason:
      'No language service or analysis runs in the fixture, so "while analysis runs" is not exercised.',
  },
  {
    target: 'Live host latency (documents, search, scm, run)',
    reason:
      'No Theorem host or backend is reachable; every owner answer in the fixture is synthetic and instantaneous.',
  },
  {
    target: 'Three adjacent active agent terminals',
    reason:
      'Needs a PTY host and the terminal owner running; the fixture does not start terminals.',
  },
  {
    target: 'Bounded-feature mode for large files',
    reason:
      'The editor shows no bounded-feature mode to measure; whether one exists was not established. The 10,000-line fixture was run as an ordinary document.',
  },
]

const notes = [
  'SearchPanel keeps at most 5,000 rows (crates/workbench-ide/src/search.rs MAX_ROWS); the fixture delivers 100,000 rows and the panel status text after all pages is recorded under search-status-after-all-pages. The spec fixture of a 100,000-file catalog with virtualized results is therefore exercised as streamed pages into a capped panel, not as 100,000 retained rows.',
  'Each phase stops sampling after 30 s (and the move to mid-file after 60 s); a phase that stopped early says so in stoppedAtTimeCap and shows its sample count against plannedSamples.',
  `The editor fixture reached line ${get('editor.linesMovedBeforeSampling.reached')} of the planned ${get('editor.linesMovedBeforeSampling.planned')} before sampling began (the move itself hit its time cap), so "mid file" means that line of ${get('editor.fixture.lines')}. The document is ${get('editor.fixture.bytes')} bytes.`,
  'Editor figures are all over the 50 ms budget at the declared 10,000-line size on this machine; whether the cost is the view, the update or the semantic tree is split out in the raw measurements (UpdateOnly versus ToFrame versus the semantic tree rows). This runner measures and does not change the editor.',
  'The files fixture filters a 100,000-entry directory listing; its 11 samples are the 11 characters of the target name, so its p95 is the maximum.',
  'The picker holds the registry rows only (6 at the time of measurement), so it is not a scaled fixture.',
  'Timings include the key or answer, then a full 300x50 frame; they exclude the coherence checks the keyboard tests run.',
  'Nothing here is marked passed: an entry is within_budget or over_budget for the model-level quantity named in its scope, or unavailable.',
]

const result = {
  case: 'IDE-032',
  generatedAt: new Date().toISOString(),
  implementationRevision: revision + (dirty ? '+worktree' : ''),
  command,
  runner: 'node scripts/ide-perf-fixtures.mjs',
  machine,
  declaredFixtures: {
    source: 'SPEC-THEOREM-IDE-0.1.md 12.1',
    editorLines: 10000,
    searchRows: 100000,
    searchPageRows: 1000,
    fileListingEntries: 100000,
    diagnostics: 1000,
    changedPaths: 500,
    repetitionsPerInput: 200,
  },
  budgets: {
    inputToPaintP95Ms: BUDGET_MS,
    firstIndexedSearchResultsMs: 150,
    scroll: 'continuously responsive during background updates',
    source: 'SPEC-THEOREM-IDE-0.1.md 12.1',
  },
  assessments,
  noBudgetMeasurements: noBudget,
  unavailable,
  notes,
  rawMeasurements: measurements,
}

writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`)
console.log(`wrote ${path.relative(root, outFile)}`)
for (const a of assessments)
  console.log(`${a.status.padEnd(13)} ${a.id} p95=${a.measured?.p95Ms}ms`)
