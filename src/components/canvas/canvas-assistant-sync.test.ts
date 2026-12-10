import { describe, expect, test } from 'bun:test'
import { finishedSteps, shouldRefresh } from './canvas-assistant-sync'
import { finishedLine, workingLine } from './spaces-assistant-panel'

describe('bringing the canvas up to date with the assistant', () => {
  test('a step counts once it has come back', () => {
    expect(
      finishedSteps([
        { type: 'text', text: 'On it.' },
        { type: 'tool-call', toolName: 'edit_canvas', result: { revision: 2 } },
        { type: 'tool-call', toolName: 'run_canvas_node' },
      ]),
    ).toBe(1)
    expect(finishedSteps('plain text')).toBe(0)
  })

  test('the canvas is read again when a step finishes and when the turn ends', () => {
    const idle = { running: false, steps: 0 }
    // Opening a thread that already has finished steps reads nothing.
    expect(shouldRefresh(idle, { running: false, steps: 3 })).toBe(false)
    expect(shouldRefresh(idle, { running: true, steps: 0 })).toBe(false)
    expect(shouldRefresh({ running: true, steps: 0 }, { running: true, steps: 1 })).toBe(true)
    // Text streaming in between steps reads nothing.
    expect(shouldRefresh({ running: true, steps: 1 }, { running: true, steps: 1 })).toBe(false)
    expect(shouldRefresh({ running: true, steps: 1 }, { running: false, steps: 1 })).toBe(true)
  })

  test('what the assistant is doing is said in the canvas words', () => {
    expect(workingLine([])).toBe('Working on your request…')
    expect(workingLine(['find_canvas_nodes', 'edit_canvas'])).toBe('Changing the canvas…')
    expect(workingLine(['web_search'])).toBe('Using web_search…')
    expect(finishedLine(['find_canvas_nodes', 'edit_canvas', 'edit_canvas', 'run_canvas_node'])).toBe(
      'Looked up nodes, changed the canvas, ran a transformer.',
    )
    // A step with no plain name keeps the list as it was.
    expect(finishedLine(['edit_canvas', 'web_search'])).toBe('Completed via edit_canvas, web_search.')
    // A program the turn wrote is the usual way it reaches the canvas.
    expect(workingLine(['search_tools', 'codemode'])).toBe('Working on it…')
    expect(finishedLine(['search_tools', 'codemode'])).toBe('Checked what it can use, worked on it.')
  })
})
