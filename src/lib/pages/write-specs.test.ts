// SOURCING: ./write-specs, read through a recording writer and through buildPage's real page.
import { describe, expect, test } from 'bun:test'
import { blockView, marksOf, outline, pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../src/lib/pages/registry/blocks-registration.json'
import { buildPage } from './markdown-blocks'
import type { BlockSpec } from './markdown-blocks'
import { markValue, writeSpecs } from './write-specs'
import type { SpecWriter } from './write-specs'

const capabilities = pageCapabilities(registrationJson)
const REF = JSON.stringify({ type: 'document', id: 'doc-x' })

function recorder(states: Record<string, 'live' | 'parked'> = {}) {
  const created: Array<{ id: string; parent: string | null; at: string }> = []
  const writer: SpecWriter = {
    state: (id) => states[id] ?? 'free',
    createBlock: (id, _block, parent, placement) =>
      created.push({ id, parent, at: 'block' in placement ? `${placement.at} ${placement.block}` : placement.at }),
    setMark: () => undefined,
  }
  return { writer, created }
}

describe('writing specs into a page', () => {
  test('a mark keeps its string value, a plain mark is true, a link is its address', () => {
    expect(markValue({ start: 0, end: 2, mark: 'reference', value: REF })).toBe(REF)
    expect(markValue({ start: 0, end: 2, mark: 'bold', value: true })).toBe(true)
    expect(markValue({ start: 0, end: 2, mark: 'link', value: { href: ' /a ' } })).toBe('/a')
    expect(markValue({ start: 0, end: 2, mark: 'link', value: {} })).toBeNull()
    // A link is written only to an address the page will draw and follow.
    for (const href of ['javascript:alert(1)', ' java\nscript:alert(1)', 'data:text/html,x', 'vbscript:x']) {
      expect(markValue({ start: 0, end: 2, mark: 'link', value: href })).toBeNull()
      expect(markValue({ start: 0, end: 2, mark: 'link', value: { href } })).toBeNull()
    }
    for (const href of ['https://a.example', 'mailto:a@b.co', 'tel:+1555', '/notes/x#h', '#top'])
      expect(markValue({ start: 0, end: 2, mark: 'link', value: href })).toBe(href)
    expect(markValue({ start: 2, end: 2, mark: 'bold', value: true })).toBeNull()
  })

  test('a named block keeps its id when free; a live one is not written again; a parked one gets a new id', () => {
    const specs: BlockSpec[] = [
      { id: 'free', kind: 'paragraph', text: 'a' },
      { id: 'there', kind: 'paragraph', text: 'b', children: [{ kind: 'paragraph', text: 'kid' }] },
      { id: 'gone', kind: 'paragraph', text: 'c' },
    ]
    const { writer, created } = recorder({ there: 'live', gone: 'parked' })
    const result = writeSpecs(writer, specs, capabilities, { parent: null, after: 'x' })
    expect(created.map((entry) => entry.id).slice(0, 1)).toEqual(['free'])
    expect(result.written).not.toContain('there')
    expect(result.written).not.toContain('gone')
    expect(result.top.slice(0, 2)).toEqual(['free', 'there'])
    // The child of a block already there goes under it, not into the void.
    expect(created.find((entry) => entry.parent === 'there')).toBeDefined()
    expect(created.find((entry) => entry.at === 'after there')?.id).toBe(result.top[2])
  })

  test('a page built from specs keeps their ids and mark values', () => {
    const page = buildPage('t', [
      {
        id: 'p1',
        kind: 'paragraph',
        text: 'See Ada',
        marks: [{ start: 4, end: 7, mark: 'reference', value: REF }],
      },
    ], capabilities)
    expect(outline(page).ordered.map(([id]) => id)).toEqual(['p1'])
    expect(blockView(page, 'p1').text).toBe('See Ada')
    expect(marksOf(page, 'p1').find((mark) => mark.name === 'reference')?.value).toBe(REF)
  })
})
