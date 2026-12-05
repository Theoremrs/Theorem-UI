// SOURCING: the selection helpers native tool views read their caret through
// (`./tools/selection`), over a real DOM (happy-dom): the positions a browser
// states, including the ones an element container names.
//
// What these hold: a caret inside text is its offset in the view's own text, a
// position named by an element container (a selection over a whole line, a
// `selectNodeContents` on the block) is where that child begins rather than the
// end of the text, and a selection outside the view is not read at all.
import { describe, expect, test } from 'bun:test'
import { caretOffsets, textOffsetWithin } from '../src/tools/selection.ts'

/** A view's content: two spans of text, as the projection draws marks. */
function view(): { root: HTMLElement; first: Text; second: Text } {
  const root = document.createElement('div')
  const one = document.createElement('span')
  const two = document.createElement('span')
  one.dataset.mark = 'bold'
  const first = document.createTextNode('Select ')
  const second = document.createTextNode('this text')
  one.append(first)
  two.append(second)
  root.append(one, two)
  document.body.append(root)
  return { root, first, second }
}

const select = (range: Range) => {
  const selection = document.getSelection()
  if (selection === null) throw new Error('no selection')
  selection.removeAllRanges()
  selection.addRange(range)
}

describe('a position inside a view', () => {
  test('in a text node is its offset in the view text', () => {
    const { root, second } = view()
    expect(textOffsetWithin(root, second, 0)).toBe(7)
    expect(textOffsetWithin(root, second, 4)).toBe(11)
  })

  test('named by an element is where its child begins', () => {
    const { root, second } = view()
    // Before the second span: the text the first one holds.
    expect(textOffsetWithin(root, root, 1)).toBe(7)
    // Before the first: the start.
    expect(textOffsetWithin(root, root, 0)).toBe(0)
    // A position among a span's own children reads through it.
    expect(textOffsetWithin(root, second.parentElement!, 0)).toBe(7)
    // Past the last child: the end of the view's text.
    expect(textOffsetWithin(root, root, 2)).toBe(16)
  })

  test('outside the view is not a position in it', () => {
    const { root } = view()
    const other = document.createElement('div')
    other.textContent = 'elsewhere'
    document.body.append(other)
    expect(textOffsetWithin(root, other.firstChild, 0)).toBeNull()
  })
})

describe('a selection over a view', () => {
  test('a range over the whole block is the whole text', () => {
    const { root } = view()
    const range = document.createRange()
    range.selectNodeContents(root)
    select(range)
    expect(caretOffsets(root)).toEqual({ start: 0, end: 16 })
  })

  test('a range inside one word is that word', () => {
    const { root, second } = view()
    const range = document.createRange()
    range.setStart(second, 0)
    range.setEnd(second, 4)
    select(range)
    expect(caretOffsets(root)).toEqual({ start: 7, end: 11 })
  })

  test('a selection elsewhere is not the view’s', () => {
    const { root } = view()
    const other = document.createElement('p')
    other.textContent = 'elsewhere'
    document.body.append(other)
    const range = document.createRange()
    range.selectNodeContents(other)
    select(range)
    expect(caretOffsets(root)).toBeNull()
  })
})
