import { describe, expect, test } from 'bun:test'
import { isEditableFocusTarget, styleForCanvasEdge } from './shared-canvas-host'

describe('SharedCanvasHost edge grammar and editor focus handoff (C-02, C-07)', () => {
  test('proposed edges are dotted, committed edges are solid, and user-authored colors win', () => {
    const proposed = styleForCanvasEdge({
      proposed: true,
      userColor: '#e11d48',
      defaultColor: '#64748b',
    })
    expect(proposed.strokeDasharray).toBe('6 4')
    expect(proposed.stroke).toBe('#e11d48')

    const committed = styleForCanvasEdge({
      proposed: false,
      userColor: '#0f766e',
      defaultColor: '#64748b',
    })
    expect(committed.strokeDasharray).toBeUndefined()
    expect(committed.stroke).toBe('#0f766e')
  })

  test('detects Editor.js, CodeMirror, and input targets so canvas shortcuts yield to editors', () => {
    const editorWrapper = document.createElement('div')
    editorWrapper.className = 'ce-block'
    const inner = document.createElement('div')
    editorWrapper.appendChild(inner)
    expect(isEditableFocusTarget(inner)).toBe(true)

    const textarea = document.createElement('textarea')
    expect(isEditableFocusTarget(textarea)).toBe(true)

    const plainButton = document.createElement('button')
    expect(isEditableFocusTarget(plainButton)).toBe(false)
  })
})
