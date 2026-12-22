// SOURCING: happy-dom's selection over small hand-built blocks, read and set
// through ./composer-dom.
//
// What these hold: a `<br>` in the text of a block is the newline it stands for
// (one character), and the browser's placeholder `<br>` at the very end of a
// block is not a character.
import { afterEach, describe, expect, test } from 'bun:test'
import { caretOffsets, setCaretOffset, setSelectionOffsets } from './composer-dom'

afterEach(() => {
  document.body.replaceChildren()
})

function block(...parts: Array<string | 'br'>): HTMLElement {
  const element = document.createElement('div')
  element.contentEditable = 'true'
  for (const part of parts)
    element.append(
      part === 'br' ? document.createElement('br') : document.createTextNode(part),
    )
  document.body.append(element)
  return element
}

describe('a caret in a block', () => {
  test('is counted in characters, a line break as one', () => {
    const element = block('one', 'br', 'two')
    for (const [offset, want] of [
      [0, 0],
      [3, 3],
      [4, 4],
      [7, 7],
    ] as const) {
      setCaretOffset(element, offset)
      expect(caretOffsets(element)).toEqual({ start: want, end: want })
    }
  })

  test('after a line break is the start of the next line, which may be empty', () => {
    const element = block('one', 'br', 'br')
    setCaretOffset(element, 4)
    expect(caretOffsets(element)).toEqual({ start: 4, end: 4 })
    // The caret stands before the placeholder at the end.
    const range = document.getSelection()!.getRangeAt(0)
    expect(range.startContainer).toBe(element)
    expect(range.startOffset).toBe(2)
  })

  test('in an empty block, with only the placeholder, is at 0', () => {
    const element = block('br')
    setCaretOffset(element, 5)
    expect(caretOffsets(element)).toEqual({ start: 0, end: 0 })
  })
})

describe('setSelectionOffsets', () => {
  test('selects the range, forward or backward', () => {
    const element = block('Draft with a file')
    document.body.append(element)
    setSelectionOffsets(element, 6, 10)
    expect(window.getSelection()?.toString()).toBe('with')
    expect(window.getSelection()!.anchorOffset).toBe(6)
    setSelectionOffsets(element, 6, 10, true)
    const selection = window.getSelection()!
    expect(selection.toString()).toBe('with')
    // The caret end is the start: the direction Shift+Left leaves.
    expect(selection.anchorOffset).toBe(10)
    expect(selection.focusOffset).toBe(6)
  })

  test('over a <br> it selects the text on either side', () => {
    const element = block('one', 'br', 'two')
    document.body.append(element)
    setSelectionOffsets(element, 2, 5)
    expect(caretOffsets(element)).toEqual({ start: 2, end: 5 })
  })
})
