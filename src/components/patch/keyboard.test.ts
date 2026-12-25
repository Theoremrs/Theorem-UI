import { describe, expect, test } from 'bun:test'
import { keyAction } from './keyboard'

const plain = document.createElement('div')

describe('canvas keys', () => {
  test('Delete and Backspace remove the selection on the canvas', () => {
    expect(keyAction({ key: 'Delete', target: plain })).toBe('delete')
    expect(keyAction({ key: 'Backspace', target: plain })).toBe('delete')
  })

  test('deleting never fires while typing in a field', () => {
    const fields = [
      document.createElement('input'),
      document.createElement('textarea'),
      document.createElement('select'),
    ]
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    for (const target of [...fields, editable]) {
      expect(keyAction({ key: 'Backspace', target })).toBeNull()
      expect(keyAction({ key: 'Delete', target })).toBeNull()
      expect(keyAction({ key: 'z', metaKey: true, target })).toBeNull()
      expect(keyAction({ key: 'd', ctrlKey: true, target })).toBeNull()
      expect(keyAction({ key: 'b', target })).toBeNull()
    }
  })

  test('the modifier commands', () => {
    expect(keyAction({ key: 'Enter', metaKey: true, target: plain })).toBe(
      'run',
    )
    expect(
      keyAction({
        key: 'Enter',
        ctrlKey: true,
        target: document.createElement('textarea'),
      }),
    ).toBe('run')
    expect(keyAction({ key: 'z', metaKey: true, target: plain })).toBe('undo')
    expect(
      keyAction({ key: 'Z', metaKey: true, shiftKey: true, target: plain }),
    ).toBe('redo')
    expect(
      keyAction({ key: 'z', ctrlKey: true, shiftKey: true, target: plain }),
    ).toBe('redo')
    expect(keyAction({ key: 'd', metaKey: true, target: plain })).toBe(
      'duplicate',
    )
    expect(keyAction({ key: 'c', metaKey: true, target: plain })).toBe('copy')
    expect(keyAction({ key: '/', target: plain })).toBe('palette')
    expect(keyAction({ key: 'b', target: plain })).toBe('bypass')
    expect(keyAction({ key: 'B', target: plain })).toBe('bypass')
    expect(keyAction({ key: 'Enter', target: plain })).toBeNull()
  })
})
