// The AP-11 exemplar's own contract, read off the fixture rather than a render:
// one cell nominates the stage, one input is a named control, and every cell
// compiles into the page the frame runs.
import { afterEach, expect, test } from 'bun:test'
import * as esbuild from 'esbuild-wasm'
import { bundleNotebookRuntime } from '@/lib/blocks/export'
import { stageOutputOf } from '@/lib/notebooks/lifecycle'
import { notebookCellsScript } from '@/lib/notebooks/observable-document'
import { waitFor } from '../../../test/blocks/render'
import { NOTEBOOK_DOCUMENTS } from './notebook-parts'
import {
  ZIGZAG_DOCUMENT,
  ZIGZAG_TITLE,
  zigzagNotebook,
} from './notebook-zigzag'

afterEach(() => {
  // A run leaves its views' stylesheet in the page head, and a copy of a page
  // carries every style it holds (display.test.ts reads one): take it out with
  // the cells, as views.test.ts does.
  document.body.innerHTML = ''
  document.querySelector('style[data-theorem-views]')?.remove()
  delete document.documentElement.dataset.zigStageRuns
  delete (window as { theorem?: unknown }).theorem
})

test('the exemplar nominates one stage cell, and it is the one that draws', () => {
  expect(stageOutputOf(zigzagNotebook)).toMatchObject({
    cell: 'stage',
    supported: true,
  })
  const cells = zigzagNotebook.cells
  expect(cells.filter((cell) => cell.id === 'stage')).toHaveLength(1)
  // The nominated cell is a picture: an SVG with axes, the path and its points.
  const source = cells.find((cell) => cell.id === 'stage')!.source
  expect(source).toContain('d3.create("svg")')
  expect(source).toContain('axisBottom')
  expect(source).toContain('marker-end')
})

test('the exemplar names one control, through views.param', () => {
  const param = zigzagNotebook.cells.find((cell) => cell.id === 'eta')!
  expect(param.source).toContain('views.param(')
  expect(param.source).toContain('"eta"')
  // A control the person moves has to be the cell's value, or nothing re-runs.
  expect(param.source).toContain('view(')
})

test('every cell compiles into the page, and the rest of the notebook stays', () => {
  const script = notebookCellsScript(zigzagNotebook)
  expect(script).toContain('stage: "stage"')
  expect(script).toContain('Inputs.table')
  for (const cell of zigzagNotebook.cells)
    expect(script).toContain(`"id":${JSON.stringify(cell.id)}`)
})

test('the exemplar is a notebook document a story and the host can name', () => {
  const held = NOTEBOOK_DOCUMENTS[ZIGZAG_DOCUMENT]
  expect(held?.notebook.title).toBe(ZIGZAG_TITLE)
  expect(held!.notebook.form).toBe('observable')
  // No recording: this notebook runs its own cells, so nothing is a picture.
  expect(held!.runs).toHaveLength(0)
})

test('the exemplar runs: the stage draws, one control is named, and moving it redraws one picture', async () => {
  // The page's App bridge, as a hosted frame has it: what the agent reads
  // (app-bridge.ts) is what the notebook's own bundle registers into.
  const named = new Map<string, unknown>()
  ;(window as { theorem?: unknown }).theorem = {
    controls: {
      register: (spec: { name: string }) => {
        named.set(spec.name, spec)
        return () => named.delete(spec.name)
      },
    },
  }
  const runtime = await bundleNotebookRuntime(esbuild)
  ;(0, eval)(runtime)
  document.body.innerHTML = '<main></main>'
  const started = (0, eval)(notebookCellsScript(zigzagNotebook)) as {
    runtime: { dispose: () => void }
  }
  try {
    const stage = await waitFor(
      () => document.querySelector<SVGSVGElement>('[data-cell-id="stage"] svg'),
      20_000,
    )
    expect(stage).not.toBeNull()
    expect(stage.getAttribute('role')).toBe('img')
    // The nominated cell is the stage the page marks, and nothing else is.
    expect(document.querySelectorAll('.cell[data-stage]')).toHaveLength(1)
    expect(
      document.querySelector<HTMLElement>('.cell[data-stage]')!.dataset.cellId,
    ).toBe('stage')
    // One named control, through the setter a pointer calls.
    expect([...named.keys()]).toEqual(['eta'])
    const runs = Number(document.documentElement.dataset.zigStageRuns)
    const range = document.querySelector<HTMLInputElement>(
      '[data-cell-id="eta"] input[type="range"]',
    )!
    range.value = '0.4'
    range.dispatchEvent(new Event('input', { bubbles: true }))
    await waitFor(
      () => Number(document.documentElement.dataset.zigStageRuns) > runs,
      20_000,
    )
    // The cell ran again and replaced its output: one picture, not two.
    expect(
      document.querySelectorAll('[data-cell-id="stage"] svg'),
    ).toHaveLength(1)
    expect([...named.keys()]).toEqual(['eta'])
  } finally {
    started.runtime.dispose()
  }
}, 60_000)
