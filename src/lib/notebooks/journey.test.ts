// SOURCING: the two notebook adapters' own paths, run as a host runs them, not
// re-implemented here. For Observable: the page's own cells script
// (`observable-document.ts`'s `notebookCellsScript`) evaluated against the real
// runtime (`export.ts`'s `bundleNotebookRuntime` — `sandbox/notebook.ts`'s
// `start` over Notebook Kit's `NotebookRuntime`, its builtins and `views.ts`),
// the views a cell draws with, the selection the page reports (`theorem.select`),
// what the frame tells the page about each cell (`CELL_STATUS_EVENT`), the
// revisions an observation is bound to (`generative/view-instances.ts`), and the
// operations an agent asks the page for (`blocks/app-operations.ts`). For
// marimo: `marimo.ts`'s own splitter, view of a recorded output, neutraliser,
// recording page and browser-run page, over a recorded run as the wire carries
// one (`forms.ts`).
//
// It adds the receipt AC-14 did not have: a complete lifecycle journey through
// BOTH adapters — mount the stage's output, operate it, re-execute repeatedly
// with one control set and one runtime, ask about the output and revise the cell
// while the observation keeps the revision it rendered, close the kernel with
// the output still inspectable, and a live-only operation that answers with its
// limitation instead of pretending. The ledger recorded the projection
// (`lifecycle.ts`, `neutralizeRecordedControls`, the pinned re-run identity);
// nothing recorded a host walking through it.
//
// Neither journey is a second implementation: every step calls the adapter. The
// test supplies only what a host supplies — the DOM the page runs in (happy-dom,
// as `observable-document.test.ts` and `marimo.test.ts` do) and the recorded run
// the wire carries — and it says at the end what that leaves to a real browser
// and a real kernel.
import { afterEach, expect, test } from 'bun:test'
import * as esbuild from 'esbuild-wasm'
import { Window } from 'happy-dom'
import {
  APP_CHECK,
  APP_CONTROL,
  answerAppRequest,
} from '@/lib/blocks/app-operations'
import { bundleNotebookRuntime } from '@/lib/blocks/export'
import { CELL_STATUS_EVENT } from '@/lib/blocks/sandbox/protocol'
import type { AppSelection, CellStatus } from '@/lib/blocks/sandbox/protocol'
import {
  documentViewKey,
  notebookRevision,
  useViewInstances,
  viewReceipt,
} from '@/lib/generative/view-instances'
import type { MarimoNotebook, RetainedOutputs } from './forms'
import {
  islandsDocument,
  marimoCells,
  neutralizeRecordedControls,
  outputHtml,
  retainedOutputsDocument,
} from './marimo'
import { notebookCellsScript, observableSource } from './observable-document'
import type { ObservableRun } from './observable-document'

const LIGHT = {
  mode: 'light' as const,
  tokens: { '--ink': 'rgb(1, 2, 3)', '--redwood': 'rgb(10, 20, 30)' },
}

/** The page a frame is, emptied between a test's lives and the next. */
const page = () => {
  document.body.innerHTML = '<main></main>'
  return document.querySelector('main')!
}

/** Polls until `found` holds: both runtimes settle on their own schedule. */
async function until<T>(
  found: () => T | null | undefined | false,
  timeout = 5000,
): Promise<T> {
  const start = Date.now()
  for (;;) {
    const value = found()
    if (value) return value
    if (Date.now() - start > timeout) throw new Error('nothing found in time')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** Every `CellStatus` the frame told the page, in order. */
function statuses() {
  const told: Array<CellStatus> = []
  const listen = (event: Event) =>
    told.push((event as CustomEvent<CellStatus>).detail)
  window.addEventListener(CELL_STATUS_EVENT, listen)
  return {
    told,
    stop: () => window.removeEventListener(CELL_STATUS_EVENT, listen),
  }
}

type Selected = {
  label: string
  ids?: Array<string>
  state?: Record<string, unknown>
} | null

/** What the page heard as a selection (`theorem.select`), newest last. */
function selections() {
  const heard: Array<Selected> = []
  ;(window as { theorem?: unknown }).theorem = {
    select: async (selection: Selected) => void heard.push(selection),
  }
  return heard
}

/**
 * What a view's own selection becomes when the page hears it: the frame reports
 * the view's label as the element's label, with the records it named and the
 * state it set, inside the cell it was drawn in (`sandbox/app-bridge.ts`).
 */
const reported = (
  selection: NonNullable<Selected>,
  cellId: string,
): AppSelection => ({
  text: '',
  entityLabel: selection.label,
  cellId,
  ...(selection.ids && { ids: selection.ids }),
  ...(selection.state && { state: selection.state }),
})

const tick = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------- Observable

// Typed as the form the wire carries, so the notebook is also what a saved
// notebook is (a file a host reopens) and what a page's cells script runs.
const PENDULUM: ObservableRun & {
  form: 'observable'
  data: Record<string, unknown>
} = {
  form: 'observable',
  title: 'Pendulum swing',
  cells: [
    {
      id: 'prose',
      kind: 'md',
      source: '# Swing\n\nThe swing against the drag.',
    },
    {
      id: 'drag',
      kind: 'js',
      source:
        'const drag = view(views.param(Inputs.range([0, 10], {value: 2, step: 1}), "drag"))',
    },
    {
      id: 'swing',
      kind: 'js',
      source: '// theorem.stage\nviews.graph(data, {height: 180 + drag * 10})',
    },
    {
      id: 'tally',
      kind: 'js',
      source:
        'const tally = view(views.param(Inputs.range([0, 10], {value: 3, step: 1}), "tally")); `drag ${drag}`',
    },
  ],
  data: {
    nodes: [
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
      { id: 'c', label: 'Gamma' },
    ],
    links: [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
    ],
  },
}

/** The same notebook, its stage cell rewritten: a revision, not a re-run. */
const REVISED: ObservableRun = {
  ...PENDULUM,
  cells: PENDULUM.cells.map((cell) =>
    cell.id === 'swing'
      ? {
          ...cell,
          source:
            '// theorem.stage\nviews.graph({...data, nodes: [...data.nodes, {id: "d", label: "Delta"}]}, {height: 180 + drag * 10})',
        }
      : cell,
  ),
}

let frame: Promise<string> | undefined

/**
 * One render of an Observable notebook: the runtime the frame carries (bundled
 * once), started by the page's own cells script, in this window.
 */
async function observableLife(notebook: ObservableRun = PENDULUM) {
  frame ??= bundleNotebookRuntime(esbuild)
  ;(0, eval)(await frame)
  const main = page()
  const script = notebookCellsScript(notebook)
  const started = (0, eval)(script) as {
    runtime: { dispose: () => void }
    main: { value: (name: string) => unknown }
  }
  return { main, script, started }
}

const startedOnce = (script: string) =>
  script.split('__theoremNotebook.start(').length - 1

afterEach(() => {
  // Each life installs its own page bridge (`selections()`), and the views'
  // stylesheet goes with the frames it was put there for: a copy of a page
  // carries every style the document holds (`views.test.ts`).
  document.body.innerHTML = ''
  document.querySelector('style[data-theorem-views]')?.remove()
  useViewInstances.getState().forget(documentViewKey('pendulum'))
})

test('1. an Observable notebook mounts the output it nominates for the stage, and the rest below it', async () => {
  const life = await observableLife()
  const stage = await until(() =>
    life.main.querySelector('.cell[data-cell-id="swing"] .tv-node')
      ? life.main.querySelector('.cell[data-cell-id="swing"]')!
      : undefined,
  )
  await until(() =>
    life.main
      .querySelector('[data-cell-id="prose"]')
      ?.textContent.includes('against the drag'),
  )
  // One cell fills the surface a host gives it: the one the notebook marked
  // (lifecycle.ts nominates it, observable-document.ts sends it, notebook.ts
  // marks the cell it names).
  expect(
    [...life.main.querySelectorAll('[data-stage]')].map((cell) =>
      cell.getAttribute('data-cell-id'),
    ),
  ).toEqual(['swing'])
  // It holds a drawn output, not an empty room: the graph's own marks.
  expect(stage.querySelectorAll('.tv-node')).toHaveLength(3)
  expect(stage.querySelectorAll('.tv-link')).toHaveLength(2)
  // And the notebook is still a document around it, in its own order.
  expect(
    [...life.main.querySelectorAll('.cell')].map((cell) =>
      cell.getAttribute('data-cell-id'),
    ),
  ).toEqual(['prose', 'drag', 'swing', 'tally'])
}, 120_000)

test('2. the stage answers a real interaction in its own output, and what was chosen reaches the page', async () => {
  const heard = selections()
  const life = await observableLife()
  const alpha = await until(() =>
    [
      ...life.main.querySelectorAll<SVGGElement>(
        '.cell[data-cell-id="swing"] .tv-node',
      ),
    ].find((node) => node.getAttribute('aria-label') === 'Alpha'),
  )
  // The person picks a node in the stage's own drawing: no test hook, the
  // view's own pointer handler.
  alpha.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await until(() => heard.length > 0)
  expect(heard.at(-1)!.label).toBe('Alpha and 1 neighbours')
  expect(new Set(heard.at(-1)!.ids)).toEqual(new Set(['a', 'b']))
  expect(heard.at(-1)!.state).toEqual({ graph1: 'a' })
  expect(alpha.getAttribute('aria-pressed')).toBe('true')
}, 120_000)

test('3. three re-executions leave one control set, one page of cells and one runtime', async () => {
  const life = await observableLife()
  const stage = await until(() =>
    life.main.querySelector('.cell[data-cell-id="swing"] .tv-node')
      ? life.main.querySelector('.cell[data-cell-id="swing"]')!
      : undefined,
  )
  const drag = await until(() =>
    life.main.querySelector<HTMLInputElement>(
      '[data-cell-id="drag"] input[type="range"]',
    ),
  )
  expect(life.main.querySelectorAll('.cell')).toHaveLength(4)
  expect(life.main.querySelectorAll('input[type="range"]')).toHaveLength(2)

  let drawn = stage.querySelector('.tv-graph')
  for (const value of ['4', '6', '9']) {
    // The person moves the slider, with the event `views.param` listens for.
    drag.value = value
    drag.dispatchEvent(new Event('input', { bubbles: true }))
    // The stage ran again: the runtime cleared its output and drew a new view.
    const redrawn = await until(() => {
      const next = life.main.querySelector(
        '.cell[data-cell-id="swing"] .tv-graph',
      )
      return next && next !== drawn ? next : undefined
    })
    drawn = redrawn
    // A run adds no second control. The cell that holds one re-runs too (it
    // reads drag), so the widget it replaced left the page and its
    // registration went with it (`sandbox/views.ts`'s `whenGone`).
    expect(
      life.main.querySelectorAll('[data-cell-id="tally"] input[type="range"]'),
    ).toHaveLength(1)
    expect(life.main.querySelectorAll('input[type="range"]')).toHaveLength(2)
    expect(life.main.querySelectorAll('.tv-moved')).toHaveLength(2)
    // Nor a second page of cells: the same four cells, in the same element.
    expect(life.main.querySelectorAll('.cell')).toHaveLength(4)
    expect(life.main.querySelector('.cell[data-cell-id="swing"]')).toBe(stage)
  }
  // One runtime identity: the page's script asks for one run, and the input the
  // person moved landed in the runtime that run started — the value it holds is
  // the last one set here. A second run of the same notebook into one page would
  // append a second cell per cell (the runtime does not refuse it), which is why
  // the page asks once.
  expect(startedOnce(life.script)).toBe(1)
  expect(await (life.started.main.value('drag') as Promise<unknown>)).toBe(9)
}, 120_000)

test('4. asking about the output and revising the cell keeps the observation on the revision it rendered', async () => {
  const heard = selections()
  const told = statuses()
  try {
    const life = await observableLife()
    const key = documentViewKey('pendulum')
    const first = notebookRevision(PENDULUM)
    // The host records the frame's first settle as the observation of the
    // revision it is running, under the document's one view key.
    useViewInstances.getState().mount(
      key,
      first,
      PENDULUM.cells.map((cell) => cell.id),
      PENDULUM.cells.map((cell) => cell.source),
    )
    await until(() => told.told.length === PENDULUM.cells.length)
    for (const status of told.told)
      useViewInstances.getState().settle(key, first, status)

    // The person asks about the stage's output, and chooses a node in it.
    const alpha = await until(() =>
      [
        ...life.main.querySelectorAll<SVGGElement>(
          '.cell[data-cell-id="swing"] .tv-node',
        ),
      ].find((node) => node.getAttribute('aria-label') === 'Alpha'),
    )
    alpha.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await until(() => heard.length > 0)
    useViewInstances
      .getState()
      .select(key, first, reported(heard.at(-1)!, 'swing'))
    const asked = viewReceipt(key, useViewInstances.getState().byKey[key]!)
    expect(asked.revision).toBe(first)
    expect(asked.stage).toBe('ready')
    expect(asked.shows!.swing).toContain('Alpha')
    expect(asked.selection).toMatchObject({
      label: 'Alpha and 1 neighbours',
      ids: ['a', 'b'],
      state: { graph1: 'a' },
    })

    // The cell is revised: the notebook's source changed, so the revision the
    // person was reading is a different one from the revision now on screen.
    const revised = notebookRevision(REVISED)
    expect(revised).not.toBe(first)
    const next = await observableLife(REVISED)
    useViewInstances.getState().mount(
      key,
      revised,
      REVISED.cells.map((cell) => cell.id),
      REVISED.cells.map((cell) => cell.source),
    )
    await until(() => told.told.length === PENDULUM.cells.length * 2)
    for (const status of told.told.slice(PENDULUM.cells.length))
      useViewInstances.getState().settle(key, revised, status)
    await until(
      () =>
        next.main.querySelectorAll('.cell[data-cell-id="swing"] .tv-node')
          .length,
    )

    // The revision now showing says what it shows, under its own revision.
    const showing = viewReceipt(key, useViewInstances.getState().byKey[key]!)
    expect(showing.revision).toBe(revised)
    expect(showing.shows!.swing).toContain('Delta')
    // And what was observed keeps the revision it was observed on, with what it
    // showed: an answer about the output is about the render the person saw, not
    // about whatever the notebook became.
    expect(asked.revision).toBe(first)
    expect(asked.shows!.swing).toContain('Alpha')
    expect(asked.shows!.swing).not.toContain('Delta')
    // The render it was about is still the one on its own page.
    expect(
      life.main.querySelectorAll('.cell[data-cell-id="swing"] .tv-node'),
    ).toHaveLength(3)
    expect(
      next.main.querySelectorAll('.cell[data-cell-id="swing"] .tv-node'),
    ).toHaveLength(4)
  } finally {
    told.stop()
  }
}, 120_000)

test('5. closing the runtime leaves the output the person was reading inspectable', async () => {
  const life = await observableLife()
  const stage = await until(() =>
    life.main.querySelector('.cell[data-cell-id="swing"] .tv-node')
      ? life.main.querySelector('.cell[data-cell-id="swing"]')!
      : undefined,
  )
  const reading = stage.textContent
  // The kernel closes: the runtime that ran the cells is disposed.
  life.started.runtime.dispose()
  await tick()
  // What it last drew is still on the page, in full — the marks, and the names
  // a person reads.
  expect(stage.isConnected).toBe(true)
  expect(stage.querySelectorAll('.tv-node')).toHaveLength(3)
  expect(stage.querySelectorAll('.tv-link')).toHaveLength(2)
  expect(stage.textContent).toBe(reading)
  // And the notebook is still a file: every cell's source is readable with no
  // runtime at all.
  const file = observableSource(PENDULUM, LIGHT)
  for (const cell of PENDULUM.cells)
    expect(file).toContain(cell.source.split('\n').at(-1)!)
}, 120_000)

test('6. an operation that needs a live notebook answers with its limitation once it has closed', async () => {
  const life = await observableLife()
  const stage = await until(() =>
    life.main.querySelector('.cell[data-cell-id="swing"] .tv-node')
      ? life.main.querySelector('.cell[data-cell-id="swing"]')!
      : undefined,
  )
  const drag = await until(() =>
    life.main.querySelector<HTMLInputElement>(
      '[data-cell-id="drag"] input[type="range"]',
    ),
  )
  life.started.runtime.dispose()
  await tick()
  const drawn = stage.querySelector('.tv-graph')
  // A closed notebook does not re-execute: the slider still takes input and
  // nothing recomputes, so the output says what it said.
  drag.value = '9'
  drag.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
  expect(stage.querySelector('.tv-graph')).toBe(drawn)
  expect(stage.querySelectorAll('.tv-node')).toHaveLength(3)

  // The operation that needs the running notebook is `app.control`; the page's
  // real registry (`blocks/running-apps.ts`) holds no frame for it, which is the
  // state a closed notebook leaves, and the answer says so instead of acting.
  const control = await answerAppRequest({
    runId: 'run',
    requestRef: 'ref',
    operation: APP_CONTROL,
    args: { action: 'list', documentId: 'pendulum' },
    expectedRevision: 1,
  })
  expect(control).toEqual({
    outcome: 'rejected',
    reason: 'App pendulum is not running on the page.',
  })
}, 120_000)

// --------------------------------------------------------------------- marimo

const MARIMO_SOURCE = `import marimo

__generated_with = "0.23.16"
app = marimo.App(width="medium")


@app.cell
def _():
    import marimo as mo
    return (mo,)


@app.cell(hide_code=True)
def _(mo):
    mo.md("""
    # Swing
    """)
    return


@app.cell
def _(mo):
    drag = mo.ui.slider(0, 10, value=2)
    drag
    return (drag,)


@app.cell
def _(drag):
    f"drag {drag.value}"
    return
`

/** The notebook with its last cell rewritten: a revision, not a re-run. */
const REVISED_SOURCE = MARIMO_SOURCE.replace(
  'f"drag {drag.value}"',
  'f"drag {drag.value * 2}"',
)

/** `marimoCells` reads the same four cells from either source. */
const CELLS = marimoCells(MARIMO_SOURCE)
const CELL_IDS = ['Hbol', 'MJUe', 'vblA', 'bkHC']

/** A run of the notebook, as the wire carries one (`forms.ts`). */
const recorded = (run: {
  revision: string
  drag: string
  radius: string
}): RetainedOutputs => ({
  revision: run.revision,
  inputs: { drag: 2 },
  cells: [
    { id: 'Hbol', outputs: [] },
    {
      id: 'MJUe',
      outputs: [{ mime: 'text/markdown', data: '<h1>Swing</h1>' }],
    },
    {
      id: 'vblA',
      outputs: [
        {
          mime: 'text/html',
          data: `<div><input type="range" min="0" max="10" value="2"><button>Recompute</button><p>drag ${run.drag}</p></div>`,
        },
      ],
    },
    {
      id: 'bkHC',
      outputs: [
        {
          mime: 'image/svg+xml',
          data: `<svg id="plot"><circle r="${run.radius}"></circle></svg>`,
        },
      ],
    },
  ],
  execution: {
    host: 'Apple M1 Max (macOS)',
    device: 'CPU',
    startedAtMs: 0,
    finishedAtMs: 1000,
  },
})

const SWING: MarimoNotebook = {
  form: 'marimo',
  title: 'Swing',
  source: MARIMO_SOURCE,
  runtime: 'pyodide',
  outputs: recorded({ revision: 'sha256:1111', drag: '2', radius: '3' }),
}

const SWING_REVISED: MarimoNotebook = {
  ...SWING,
  source: REVISED_SOURCE,
  outputs: recorded({ revision: 'sha256:2222', drag: '4', radius: '6' }),
}

/** The same notebook, run again: another recording of the same cells. */
const rerun = (n: number): MarimoNotebook => ({
  ...SWING,
  outputs: recorded({
    revision: `sha256:run-${n}`,
    drag: String(2 + n),
    radius: String(3 + n),
  }),
})

const documents = new Map<string, Promise<string>>()

/** A page built once per run, as a host reads one recording and runs it once. */
function once(key: string, build: () => Promise<string>) {
  let built = documents.get(key)
  if (!built) {
    built = build()
    documents.set(key, built)
  }
  return built
}

/** What a closed kernel leaves: the run's outputs, drawn, with no runtime. */
const recording = (notebook: MarimoNotebook) =>
  once(`recording:${notebook.outputs!.revision}`, () =>
    retainedOutputsDocument(notebook, LIGHT, esbuild),
  )

/** What the person starts: the same outputs, and marimo's own runtime beside. */
const browserRun = (notebook: MarimoNotebook) =>
  once(`run:${notebook.outputs!.revision}`, () =>
    islandsDocument(notebook, LIGHT, esbuild),
  )

/**
 * A page as a document with nothing run: its head and body parsed, its scripts
 * inert. A second window's document, read with the DOM's own types.
 */
function parsePage(html: string) {
  const doc = new Window().document as unknown as Document
  doc.head.innerHTML = /<head>([\s\S]*?)<\/head>/.exec(html)![1]!
  doc.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1]!
  return doc
}

/** The islands payload a browser run carries: its app and its cells. */
function payloadOf(html: string) {
  const raw =
    /<script type="application\/vnd\.marimo\.islands\+json">([\s\S]*?)<\/script>/.exec(
      html,
    )![1]!
  return JSON.parse(raw.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as {
    appId: string
    cells: Array<{ cellId: string; outputHtml: string }>
  }
}

const cellIds = (doc: Document) =>
  [...doc.querySelectorAll('section.cell')].map((section) =>
    section.getAttribute('data-cell-id'),
  )

test('1. a marimo notebook mounts the run’s outputs where the host shows them, and starts no kernel', async () => {
  const html = await recording(SWING)
  const doc = parsePage(html)
  // One section per cell that produced an output, in the run's own order and
  // under its own cell ids: the notebook is a document, and the run's outputs
  // are what a page holds.
  expect(cellIds(doc)).toEqual(['MJUe', 'vblA', 'bkHC'])
  // The output is drawn by its media type: the recorded svg, the recorded
  // control and the sentence beside it.
  expect(
    doc.querySelector('section.cell[data-cell-id="bkHC"] svg#plot circle'),
  ).not.toBeNull()
  expect(
    doc.querySelector('section.cell[data-cell-id="vblA"] p')!.textContent,
  ).toBe('drag 2')
  // Mounting it starts nothing, and the page says so where a machine reads it.
  expect(doc.querySelector('meta[name="theorem:recording"]')).not.toBeNull()
  expect(html).not.toContain('marimo-team/islands')
  // A browser run mounts the same output inside its island, so it is on screen
  // before any kernel exists.
  expect(await browserRun(SWING)).toMatch(
    /<marimo-island [^>]*data-cell-id="bkHC"><marimo-cell-output>[\s\S]*?<circle r="3">/,
  )
}, 120_000)

test('2. the recorded output is reached and read, and its control cannot move it: a recording has no kernel', async () => {
  const html = await recording(SWING)
  const doc = parsePage(html)
  // The page runs the neutraliser's own source as it parses
  // (`marimo.ts`'s `recordingScript`); run it here as the page runs it.
  expect(neutralizeRecordedControls(doc)).toBe(2)
  const input = doc.querySelector<HTMLInputElement>(
    'section.cell[data-cell-id="vblA"] input[type="range"]',
  )!
  const reading = doc.querySelector(
    'section.cell[data-cell-id="vblA"] p',
  )!.textContent
  // A person reaches the control inside the output and moves it. Nothing
  // recomputes, and the control does not promise that it could.
  input.value = '9'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  expect(
    doc.querySelector('section.cell[data-cell-id="vblA"] p')!.textContent,
  ).toBe(reading)
  expect(input.disabled).toBe(true)
  expect(input.getAttribute('aria-disabled')).toBe('true')
  expect(input.getAttribute('tabindex')).toBe('-1')
  // What is not a control is untouched: reading the recording is the point.
  expect(
    doc.querySelector('section.cell[data-cell-id="bkHC"] svg#plot'),
  ).not.toBeNull()
  // And the page mounts no notebook runtime at all, so no cell names a control
  // for an operation to act on: the frame's bridge is there, and empty.
  expect(html).not.toContain('__theoremNotebook')
  expect(html).not.toContain('marimo-team/islands')
}, 120_000)

test('3. three runs of the notebook leave one output per cell and one runtime per page', async () => {
  const runs = [rerun(1), rerun(2), rerun(3)]
  expect(CELLS).toHaveLength(CELL_IDS.length)
  const pages = await Promise.all(runs.map(recording))
  runs.forEach((_, index) => {
    const doc = parsePage(pages[index]!)
    // The page is that run's projection: one section per cell, one widget per
    // control, never a stack of the runs before it.
    expect(cellIds(doc)).toEqual(['MJUe', 'vblA', 'bkHC'])
    expect(doc.querySelectorAll('input[type="range"]')).toHaveLength(1)
    expect(
      doc.querySelectorAll('section.cell[data-cell-id="vblA"]'),
    ).toHaveLength(1)
    // And it is that run's output.
    expect(
      doc.querySelector('section.cell[data-cell-id="vblA"] p')!.textContent,
    ).toBe(`drag ${2 + index + 1}`)
  })
  // A page starts one runtime: one islands module, one payload, one app
  // identity — the same one after every run, so a re-run reloads the app rather
  // than becoming a second.
  const live = await Promise.all(runs.map(browserRun))
  const payloads = live.map(payloadOf)
  for (const html of live) {
    expect(html.match(/dist\/main\.js/g)).toHaveLength(1)
    expect(html.match(/application\/vnd\.marimo\.islands\+json/g)).toHaveLength(
      1,
    )
  }
  expect(new Set(payloads.map((payload) => payload.appId)).size).toBe(1)
  for (const payload of payloads) {
    // One island per cell and one control per cell: nothing is mounted twice.
    const ids = payload.cells.map((cell) => cell.cellId)
    expect(ids).toEqual(['theorem-theme', ...CELL_IDS])
    expect(new Set(ids).size).toBe(ids.length)
  }
}, 120_000)

test('4. reading the recording and revising the cell: a page carries the run it names, never an earlier one', async () => {
  const first = parsePage(await recording(SWING))
  const revised = parsePage(await recording(SWING_REVISED))
  // The reading is the adapter's own: `outputHtml` is the view the page is built
  // with, so what a person asks about is exactly what the page holds.
  const chart = SWING.outputs!.cells[3]!.outputs[0]!
  const before = JSON.stringify(SWING.outputs)
  expect(
    first.querySelector('section.cell[data-cell-id="bkHC"]')!.innerHTML,
  ).toContain(outputHtml(chart))
  expect(outputHtml(chart)).toBe(outputHtml(chart))
  expect(JSON.stringify(SWING.outputs)).toBe(before)
  // The cell is revised and the notebook runs again. The page carries the new
  // run's output, and no cell of it still shows the run before.
  expect(
    revised.querySelector('section.cell[data-cell-id="vblA"] p')!.textContent,
  ).toBe('drag 4')
  expect(
    revised
      .querySelector('section.cell[data-cell-id="bkHC"] circle')!
      .getAttribute('r'),
  ).toBe('6')
  expect(revised.body.textContent).not.toContain('drag 2')
  // What was read before is still what its own page shows: the observation
  // keeps the run it was made on, and the run keeps the revision it names.
  expect(
    first.querySelector('section.cell[data-cell-id="vblA"] p')!.textContent,
  ).toBe('drag 2')
  expect(
    first
      .querySelector('section.cell[data-cell-id="bkHC"] circle')!
      .getAttribute('r'),
  ).toBe('3')
  expect(SWING.outputs!.revision).toBe('sha256:1111')
  expect(SWING_REVISED.outputs!.revision).toBe('sha256:2222')
}, 120_000)

test('5. closing the kernel leaves the recorded output inspectable, and nothing in it promises a kernel', async () => {
  const html = await recording(SWING)
  // A recording is what a closed kernel leaves: no islands runtime, no worker
  // shim, no island to start.
  expect(html).not.toContain('marimo-team/islands')
  expect(html).not.toContain('held.push')
  expect(html).not.toContain('<marimo-island')
  const doc = parsePage(html)
  // And the output is still there, in full, and readable.
  expect(doc.querySelectorAll('section.cell')).toHaveLength(3)
  expect(
    doc.querySelector('section.cell[data-cell-id="bkHC"] svg#plot'),
  ).not.toBeNull()
  expect(doc.body.textContent).toContain('drag 2')
  // The browser-run page for the same run does start one, which is exactly what
  // the recording does not claim.
  expect(await browserRun(SWING)).toContain('marimo-team/islands')
}, 120_000)

test('6. an operation that needs a live kernel answers for a recording instead of pretending', async () => {
  // The operation surface the agent reaches (`blocks/app-operations.ts`): a
  // check would have to run the notebook, and this page runs none before the
  // person starts it.
  const answer = await answerAppRequest({
    runId: 'run',
    requestRef: 'ref',
    operation: APP_CHECK,
    args: { artifact: SWING },
    expectedRevision: 1,
  })
  expect(answer.outcome).toBe('rejected')
  expect(answer.reason).toMatch(
    /does not run a marimo notebook before the person starts it/,
  )
  expect(answer.reason).toMatch(/outputs are recorded when it runs/)
  // And the page says the same thing where a person reads it, in the states a
  // recording leaves: no kernel to move a control, no runtime to start.
  const html = await recording(SWING)
  expect(html).toContain('name="theorem:recording"')
  expect(html).toContain('aria-disabled')
}, 120_000)

// What neither journey establishes, so the next author does not read more into
// it than it holds:
// - No real browser. The Observable frame runs on happy-dom, which has no
//   layout, no frames and no real pointer: the views draw from computed widths
//   the test's DOM reports, and the re-executions are driven by the same
//   `input` event the person's pointer sends. A real run of this journey in
//   Chromium is what `scripts/e2e` would carry, and none is added here.
// - No real kernel. marimo's cells never run: the recorded outputs are a run as
//   the wire carries one, and islands' own Pyodide run, its worker and its
//   shadow-root controls are marimo's, not exercised here.
// - The agent cannot reach this notebook's `views.param` control today. The
//   frame loads two bundles — the App bridge (`export.ts`'s `bundleAppBridge`,
//   which serves `controls.list`/`controls.act` from `sandbox/controls.ts`) and
//   the notebook runtime (`bundleNotebookRuntime`, whose `views.ts` registers
//   into its own copy of that module) — so the control a cell names is in a
//   registry the page's operation never reads. Seen by loading both real bundles
//   in one window and reading `window.theorem.controls.list()` after a notebook
//   mounted its parametrised cell: it was empty. That probe is not kept here
//   (the assertion needs the frame's RPC, not a string); what this file proves is
//   the person's path, one widget per control per run. The fix belongs to the
//   owners of `views.ts`/`controls.ts` (one registry across the frame, e.g. the
//   cell registering through `window.theorem.controls`, as `@theorem/ui` does).
// - Neither notebook form nominates a stage for a marimo cell: `stageOutputOf`
//   reads `{id, kind: 'js' | 'md', source}` cells (`lifecycle.ts`), which a
//   marimo `.py` cell is not, so `marimo.ts` mounts every recorded output and
//   `notebook-frame.css`'s `.cell[data-stage]` rule is Observable's alone.
//   Reading a Python cell's `theorem.stage` mark is a new rule for a second
//   dialect, not a test's call to make.
