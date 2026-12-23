// kills the sameWrapper survivors (inline.ts:158 || -> &&, :159 false -> true) found by the mutation run.
import { describe, expect, test } from 'bun:test'
import { applyMark } from '../src/controller/inline.ts'
import type { MarkSpec } from '../src/controller/inline.ts'

const specs: MarkSpec[] = [
  { name: 'bold', label: 'Bold', tag: 'B', aliases: ['STRONG'] },
  { name: 'italic', label: 'Italic', tag: 'I' },
  { name: 'link', label: 'Link', tag: 'A' },
]
const el = (html: string) => { const p = document.createElement('p'); p.innerHTML = html; return p }

describe('sameWrapper keeps two different wrappers apart', () => {
  test('two links with different attributes are not merged into one (attribute count differs)', () => {
    const root = el('<a href="u">ab</a><a href="u" title="t">cd</a>ef')
    applyMark(root, specs, 'italic', 4, 6, { type: 'add' })
    expect(root.querySelectorAll('a').length).toBe(2)
    expect(root.querySelectorAll('a[title="t"]').length).toBe(1)
  })
  test('a <b> and a <strong> side by side stay the two elements they were (tag differs, mark and source equal)', () => {
    const root = el('<b>ab</b><strong>cd</strong>ef')
    applyMark(root, specs, 'italic', 4, 6, { type: 'add' })
    expect(root.querySelectorAll('b').length).toBe(1)
    expect(root.querySelectorAll('strong').length).toBe(1)
  })
  test('two links to different addresses are not merged into one (same attribute name, other value)', () => {
    const root = el('<a href="u1">ab</a><a href="u2">cd</a>ef')
    applyMark(root, specs, 'italic', 4, 6, { type: 'add' })
    expect([...root.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['u1', 'u2'])
  })
})
