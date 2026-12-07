// SOURCING: bun:test over the notebook's lifecycle as the framework states it
// (SPEC 8.4, TR-14 of the spec zip — the plan's AC-19): the stage a notebook
// nominates is a cell whose OUTPUT the stage can hold, not whatever carries the
// mark, and a mark the stage cannot honour is said out loud rather than silently
// ignored.
import { describe, expect, test } from 'bun:test'
import { stageOutputOf } from './lifecycle'

const notebook = (
  cells: ReadonlyArray<{ id: string; kind: 'js' | 'md'; source: string }>,
) => ({ form: 'observable' as const, title: 'Fit', cells })

describe('a notebook nominates the output that takes the stage (TR-14)', () => {
  test('a marked cell whose output is drawn is the stage', () => {
    const stage = stageOutputOf(
      notebook([
        { id: 'prose', kind: 'md', source: '# Fit\n\nThe curve.' },
        { id: 'chart', kind: 'js', source: '// theorem.stage\n`the curve`' },
      ]),
    )
    expect(stage).toEqual({ cell: 'chart', supported: true })
  })

  test('a marked view is a drawn output too, as its input shows', () => {
    const stage = stageOutputOf(
      notebook([
        {
          id: 'slider',
          kind: 'js',
          source:
            '// theorem.stage\nconst rate = view(Inputs.range([0, 1], {label: "rate"}))',
        },
      ]),
    )
    expect(stage.supported).toBe(true)
    expect(stage.cell).toBe('slider')
  })

  test('a notebook that marks nothing stays a document, and nominates nothing', () => {
    expect(
      stageOutputOf(
        notebook([{ id: 'only', kind: 'md', source: 'Just a note.' }]),
      ),
    ).toEqual({ cell: undefined, supported: false })
  })

  test('a Markdown cell that carries the mark is refused, by name and reason', () => {
    const stage = stageOutputOf(
      notebook([
        { id: 'prose', kind: 'md', source: '<!-- theorem.stage -->\n# Fit' },
      ]),
    )
    // Nothing takes the stage: the notebook stays a document, honestly.
    expect(stage.cell).toBeUndefined()
    expect(stage.supported).toBe(false)
    expect(stage.refusal?.code).toBe('stage-markdown')
    expect(stage.refusal?.reason).toContain('Markdown')
  })

  test('a marked cell that shows nothing is refused: a name is not an output', () => {
    const stage = stageOutputOf(
      notebook([
        { id: 'value', kind: 'js', source: '// theorem.stage\nconst x = 3' },
        { id: 'chart', kind: 'js', source: 'Plot.line([1, 2, 3])' },
      ]),
    )
    expect(stage.cell).toBeUndefined()
    expect(stage.refusal?.code).toBe('stage-not-shown')
  })

  test('a marked cell that does not compile is refused, as the page would show it', () => {
    const stage = stageOutputOf(
      notebook([
        { id: 'broken', kind: 'js', source: '// theorem.stage\n(() =>' },
      ]),
    )
    expect(stage.cell).toBeUndefined()
    expect(stage.refusal?.code).toBe('stage-unreadable')
  })

  test('the first mark wins, and a later one is not a second stage', () => {
    const stage = stageOutputOf(
      notebook([
        { id: 'first', kind: 'js', source: '// theorem.stage\n`one`' },
        { id: 'second', kind: 'js', source: '// theorem.stage\n`two`' },
      ]),
    )
    expect(stage.cell).toBe('first')
  })

  test('the reason a stage was refused is a sentence a person reads', () => {
    const stage = stageOutputOf(
      notebook([
        { id: 'prose', kind: 'md', source: '<!-- theorem.stage -->\n# Fit' },
      ]),
    )
    // One sentence, ending once, naming the mark it could not honour.
    expect(stage.refusal?.reason).toContain('theorem.stage')
    expect(stage.refusal?.reason.split('. ').length).toBeLessThan(3)
  })
})
