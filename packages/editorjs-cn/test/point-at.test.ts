// The DOM point for a text offset: in a checklist item the caret goes after the check box, never before it
// (text typed before the box is read as the item's, but the person did not mean to put it there).
import { describe, expect, test } from 'bun:test'

import { pointAt } from '../src/controller/inline.ts'

const list = (markup: string) => {
  const root = document.createElement('ul')
  root.contentEditable = 'true'
  root.innerHTML = markup
  document.body.append(root)
  return root
}
const box = '<span class="page-check" contenteditable="false" role="checkbox" aria-checked="false"></span>'

describe('pointAt in a checklist item', () => {
  test('an empty item: after the box, before its placeholder', () => {
    const root = list(`<li>${box}<br></li>`)
    const li = root.firstElementChild as HTMLElement
    expect(pointAt(root, 0)).toEqual({ node: li, offset: 1 })
  })

  test('the start of an item with text: in the text, after the box', () => {
    const root = list(`<li>${box}abc</li>`)
    const text = (root.firstElementChild as HTMLElement).lastChild as Text
    expect(pointAt(root, 0)).toEqual({ node: text, offset: 0 })
    expect(pointAt(root, 2)).toEqual({ node: text, offset: 2 })
  })

  test('a chip with text is still an atom: offset 0 is before it', () => {
    const root = document.createElement('p')
    root.innerHTML = '<span contenteditable="false">@ann</span> hi'
    expect(pointAt(root, 0)).toEqual({ node: root, offset: 0 })
  })
})
