// A caret in a list of a thousand items asks the block what its marks are for every mark, on every key, and the
// block's text again: each ask read the whole block's markup into runs (1,000 items: 17 reads a key, 90 ms a key).
// What a block says is read once for as long as its markup is the same.
import { describe, expect, test } from 'bun:test'

import { markState, readRunsShared, runsText } from '../src/controller/inline.ts'
import type { MarkSpec } from '../src/controller/inline.ts'

const specs: MarkSpec[] = [
  { name: 'bold', label: 'Bold', tag: 'B', aliases: ['STRONG'] },
  { name: 'italic', label: 'Italic', tag: 'I', aliases: ['EM'] },
]
const list = (count: number) => {
  const root = document.createElement('ul')
  root.innerHTML = Array.from({ length: count }, (_, i) => `<li>item ${i} <b>bold</b></li>`).join('')
  return root
}

describe('reading a block for its marks', () => {
  test('the second ask of an unchanged block reads none of its elements again', () => {
    const root = list(500)
    const original = Element.prototype.getAttribute
    let reads = 0
    Element.prototype.getAttribute = function (this: Element, name: string) {
      reads += 1
      return original.call(this, name)
    }
    try {
      markState(root, specs, 'bold', 40, 40)
      const first = reads
      for (const mark of ['bold', 'italic', 'bold', 'italic']) markState(root, specs, mark, 40, 40)
      expect(first).toBeGreaterThan(500)
      expect(reads - first).toBeLessThan(10)
    } finally {
      Element.prototype.getAttribute = original
    }
  })

  test('a block whose markup changed is read again, and says what it now holds', () => {
    const root = list(3)
    expect(runsText(readRunsShared(root, specs))).toBe('item 0 bolditem 1 bolditem 2 bold')
    expect(markState(root, specs, 'italic', 3, 3)).toBe('off')
    root.firstElementChild!.innerHTML = '<i>item 0 </i><b>bold</b>'
    expect(markState(root, specs, 'italic', 3, 3)).toBe('on')
    root.lastElementChild!.textContent = 'last'
    expect(runsText(readRunsShared(root, specs))).toBe('item 0 bolditem 1 boldlast')
  })
})
