// A mark applied inside a list is written back with the list as it was: one <li> per item. Two <li>s are the
// same element to a reader that compares tags and attributes, and were merged into one when the runs were
// written back, so bold on a word joined every item of the list into one line.
import { describe, expect, test } from 'bun:test'

import { applyMark, clearMarks } from '../src/controller/inline.ts'
import type { MarkSpec } from '../src/controller/inline.ts'

const specs: MarkSpec[] = [
  { name: 'bold', label: 'Bold', tag: 'B', aliases: ['STRONG'] },
  { name: 'italic', label: 'Italic', tag: 'I', aliases: ['EM'] },
]
const box = '<span class="page-check" contenteditable="false" role="checkbox" aria-checked="false"></span>'
const list = (markup: string) => {
  const root = document.createElement('ul')
  root.innerHTML = markup
  return root
}
const items = (root: Element) => [...root.children].map((item) => item.innerHTML.replace(box, '[]'))

describe('applyMark in a list', () => {
  test('bold on a word of the middle item keeps three items', () => {
    const root = list('<li>alpha one</li><li>beta two</li><li>gamma three</li>')
    // "two" is at 14..17 of the text "alpha onebeta twogamma three" (the reader of a list counts no separators).
    expect(applyMark(root, specs, 'bold', 14, 17, { type: 'add' })).toEqual({ ok: true })
    expect(items(root)).toEqual(['alpha one', 'beta <b>two</b>', 'gamma three'])
  })

  test('a mark across two items stays in two items', () => {
    const root = list('<li>alpha</li><li>beta</li><li>gamma</li>')
    applyMark(root, specs, 'italic', 3, 7, { type: 'add' })
    expect(items(root)).toEqual(['alp<i>ha</i>', '<i>be</i>ta', 'gamma'])
  })

  test('removing a mark and clearing marks keep the items', () => {
    const root = list('<li><b>alpha</b></li><li><b>beta</b></li>')
    applyMark(root, specs, 'bold', 0, 5, { type: 'remove' })
    expect(items(root)).toEqual(['alpha', '<b>beta</b>'])
    clearMarks(root, specs, ['bold'], 5, 9)
    expect(items(root)).toEqual(['alpha', 'beta'])
  })

  test('a checklist keeps its boxes, its flags and its empty items', () => {
    const root = list(`<li data-checked="true">${box}aa</li><li data-checked="false">${box}bb</li><li data-checked="false">${box}<br></li>`)
    applyMark(root, specs, 'bold', 2, 4, { type: 'add' })
    expect(items(root)).toEqual(['[]aa', '[]<b>bb</b>', '[]<br>'])
    expect([...root.children].map((item) => item.getAttribute('data-checked'))).toEqual(['true', 'false', 'false'])
  })

  test('two marks of one kind side by side are still merged', () => {
    const root = document.createElement('p')
    root.innerHTML = '<b>a</b><b>b</b>c'
    applyMark(root, specs, 'italic', 2, 3, { type: 'add' })
    expect(root.innerHTML).toBe('<b>ab</b><i>c</i>')
  })
})

describe('a write that would change the block\'s own elements', () => {
  test('is undone and refused: the text is not lost to a fault in the writer', () => {
    // A mark whose element is a list item gives the writer more list items than the block had.
    const odd: MarkSpec[] = [{ name: 'odd', label: 'Odd', tag: 'LI' }]
    const root = list('<li>alpha</li><li>beta</li>')
    const before = root.innerHTML
    const result = applyMark(root, odd, 'odd', 1, 7, { type: 'add' })
    expect(result.ok).toBe(false)
    expect(root.innerHTML).toBe(before)
  })
})
