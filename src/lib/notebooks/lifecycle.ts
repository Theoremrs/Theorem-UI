// SOURCING: @observablehq/notebook-kit's transpile, through `cells.ts` (a cell
// as Notebook Kit compiles it: what it defines, reads, and whether it draws),
// and the App document and bridge the frame runs in — the same owners a view of
// a notebook already uses. No library says which output of a notebook is a
// stage.
//
// The framework's part of a notebook's lifecycle (SPEC 8.4, TR-14 of the spec
// zip — the plan's AC-19): which output a notebook nominates for the stage, and
// whether that output is one the stage can hold. A notebook is a document whose
// cells react: re-running a cell replaces its output, and a stage is a
// presentation of ONE output, not of everything the notebook holds. So the mark
// is read as a nomination of the output the stage will hold, and a cell whose
// output is prose is not silently claimed as a stage: it stays in the document,
// and the person who wrote the mark is told why.
//
// It does not run a second notebook: the cells, the runtime, the frame and the
// host are the existing ones (`observable-document.ts`, `sandbox/notebook.ts`).
// This module answers a question about a notebook before any page is built.
import { transpileCell } from './cells'

/**
 * The mark a cell's own source carries to nominate its output for the stage. In
 * either dialect and in a Markdown cell: a comment naming `theorem.stage`. The
 * cell runs as written; the mark is only read.
 */
const STAGE_MARK = /^[ \t]*(?:\/\/|<!--)[ \t]*theorem\.stage\b/m

/** Why a cell that carries the mark does not take the stage. */
export interface StageRefusal {
  /** A code a caller branches on. */
  code: 'stage-markdown' | 'stage-not-shown' | 'stage-unreadable'
  /** The sentence a person reads, naming the mark and what it cannot do. */
  reason: string
}

/**
 * The output a notebook nominates for the stage. `cell` is the page's own id for
 * it, or undefined when nothing takes the stage: `supported` is then false, and
 * `refusal` says why a mark was not honoured (absent when the notebook marked
 * none, which is a document at every size and not a fault).
 */
export interface StageOutput {
  cell?: string
  supported: boolean
  refusal?: StageRefusal
}

/** The cells a notebook's stage may be nominated from. */
export interface NominatingCells {
  cells: ReadonlyArray<{ id: string; kind: 'js' | 'md'; source: string }>
}

const NOTHING_MARKED: StageOutput = { supported: false }

/** The names a compiled cell defines, as the sentence below names them. */
const named = (outputs?: ReadonlyArray<string>) =>
  outputs?.length
    ? outputs.map((name) => `\`${name}\``).join(', ')
    : 'its value'

/**
 * The cell a notebook nominates for its stage, and whether the stage can hold
 * its output. The first cell carrying the mark nominates; one mark is one stage,
 * so a second is not a second stage.
 */
export function stageOutputOf(notebook: NominatingCells): StageOutput {
  const at = notebook.cells.findIndex((cell) => STAGE_MARK.test(cell.source))
  if (at < 0) return { ...NOTHING_MARKED }
  const cell = notebook.cells[at]!
  const refused = (refusal: StageRefusal): StageOutput => ({
    supported: false,
    refusal,
  })
  if (cell.kind === 'md')
    return refused({
      code: 'stage-markdown',
      reason:
        'The cell marked `theorem.stage` is a Markdown cell, so it stays in the document: the stage holds a drawn output, not prose.',
    })
  let compiled: ReturnType<typeof transpileCell>
  try {
    compiled = transpileCell(cell.source, at, cell.kind)
  } catch {
    return refused({
      code: 'stage-unreadable',
      reason:
        'The cell marked `theorem.stage` does not compile, so there is no output to take the stage.',
    })
  }
  // `view(Inputs...)` shows its input even though the cell only names it, as
  // the runtime's own display does; every other cell shows what it computes.
  if (!compiled.autodisplay && !/\bview\s*\(/.test(cell.source))
    return refused({
      code: 'stage-not-shown',
      reason: `The cell marked \`theorem.stage\` shows nothing: ${named(compiled.outputs)} ${compiled.outputs?.length === 1 ? 'is a name' : 'are names'} other cells read, so there is no output to draw.`,
    })
  return { cell: cell.id, supported: true }
}
