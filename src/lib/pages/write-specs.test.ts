// SOURCING: ./write-specs, read through a recording writer and through buildPage's real page.
import { describe, expect, test } from 'bun:test'
import { PageSession, blockView, marksOf, outline, pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../src/lib/pages/registry/blocks-registration.json'
import { buildPage } from './markdown-blocks'
import type { BlockSpec } from './markdown-blocks'
import { defaultMarkExpand, linkHref, markExpand, markValue, sameBlock, sessionWriter, writeSpecs } from './write-specs'
import type { SpecWriter } from './write-specs'

const capabilities = pageCapabilities(registrationJson)
const REF = JSON.stringify({ type: 'document', id: 'doc-x' })

function recorder(states: Record<string, 'live' | 'parked'> = {}) {
  const created: Array<{ id: string; parent: string | null; at: string }> = []
  const writer: SpecWriter = {
    state: (id) => states[id] ?? 'free',
    holds: () => true,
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

  test('a live block with the id that says something else is not "already there": the spec is written under a new id', () => {
    const session = new PageSession(buildPage('t', [{ id: 'p', kind: 'paragraph', text: 'old' }], capabilities))
    const result = writeSpecs(
      sessionWriter(session),
      [{ id: 'p', kind: 'paragraph', text: 'new' }],
      capabilities,
      { parent: null, after: 'p' },
    )
    expect(result.written).toHaveLength(1)
    expect(result.written[0]).not.toBe('p')
    expect(result.ids.get('p')).toBe(result.written[0])
    expect(outline(session.doc).ordered.map(([id]) => blockView(session.doc, id).text)).toEqual(['old', 'new'])
  })

  test('the same block written again is skipped, and its id is the one the spec names', () => {
    const spec: BlockSpec = {
      id: 'p',
      kind: 'paragraph',
      text: 'See Ada',
      marks: [{ start: 4, end: 7, mark: 'reference', value: REF }],
    }
    const session = new PageSession(buildPage('t', [spec], capabilities))
    const result = writeSpecs(sessionWriter(session), [spec], capabilities, { parent: null, after: 'p' })
    expect(result.written).toEqual([])
    expect(result.ids.get('p')).toBe('p')
    expect(outline(session.doc).ordered).toHaveLength(1)
  })

  test('what makes a block say something else: its kind, text, an attribute it is given, or a mark', () => {
    const page = buildPage(
      't',
      [
        {
          id: 'h',
          kind: 'heading',
          text: 'Title here',
          attrs: { level: 2 },
          marks: [{ start: 0, end: 5, mark: 'bold', value: true }],
        },
      ],
      capabilities,
    )
    const says = (spec: Partial<BlockSpec>) =>
      sameBlock(blockView(page, 'h'), marksOf(page, 'h'), {
        id: 'h',
        kind: 'heading',
        text: 'Title here',
        attrs: { level: 2 },
        marks: [{ start: 0, end: 5, mark: 'bold', value: true }],
        ...spec,
      })
    expect(says({})).toBe(true)
    // A mark split in two runs over the same characters is the same mark.
    expect(
      says({
        marks: [
          { start: 0, end: 2, mark: 'bold', value: true },
          { start: 2, end: 5, mark: 'bold', value: true },
        ],
      }),
    ).toBe(true)
    expect(says({ kind: 'paragraph' })).toBe(false)
    expect(says({ text: 'Title there' })).toBe(false)
    expect(says({ attrs: { level: 3 } })).toBe(false)
    expect(says({ marks: [{ start: 0, end: 4, mark: 'bold', value: true }] })).toBe(false)
    expect(says({ marks: [] })).toBe(false)
    expect(says({ marks: [{ start: 0, end: 5, mark: 'bold', value: true }, { start: 6, end: 9, mark: 'italic', value: true }] })).toBe(false)
  })

  test('a link address is the string, or the href of an object, trimmed; nothing else names one', () => {
    expect(linkHref(' /a ')).toBe('/a')
    expect(linkHref({ href: ' https://x.y ' })).toBe('https://x.y')
    for (const none of ['', '   ', {}, { href: 3 }, { href: '  ' }, null, undefined, 4, ['/a']]) expect(linkHref(none)).toBeUndefined()
  })

  test('a mark grows as the registry says for its kind, else a name stays put and a style grows after', () => {
    for (const mark of ['link', 'mention', 'citation', 'reference']) expect(defaultMarkExpand(mark)).toBe('none')
    for (const mark of ['bold', 'italic', 'code', 'strike']) expect(defaultMarkExpand(mark)).toBe('after')
    // A kind the registry does not know, and a mark it does not list, take the default.
    expect(markExpand(capabilities, 'no-such-kind', 'link')).toBe('none')
    expect(markExpand(capabilities, 'paragraph', 'no-such-mark')).toBe('after')
    // One it declares is what it declares, whatever the default would say.
    const declared = capabilities.kinds.get('paragraph')!.marks
    expect(declared.length).toBeGreaterThan(0)
    for (const mark of declared) expect(markExpand(capabilities, 'paragraph', mark.key)).toBe(mark.expand as ReturnType<typeof markExpand>)
    const odd = pageCapabilities({
      blocks: registrationJson.blocks.map((block) =>
        block.kind === 'paragraph'
          ? { ...block, inlineTools: block.inlineTools.map((tool) => ({ ...tool, expand: tool.markKey === 'bold' ? 'before' : tool.expand })) }
          : block,
      ),
    })
    expect(markExpand(odd, 'paragraph', 'bold')).toBe('before')
  })

  test('a mark is written with the expansion its kind declares, and an empty one is not written', () => {
    const calls: Array<[string, number, number, string, unknown, string]> = []
    const writer: SpecWriter = {
      state: () => 'free',
      holds: () => true,
      createBlock: () => undefined,
      setMark: (id, start, end, name, value, expand) => calls.push([id, start, end, name, value, expand]),
    }
    writeSpecs(
      writer,
      [
        {
          id: 'k',
          kind: 'paragraph',
          text: 'abcdef',
          marks: [
            { start: 0, end: 2, mark: 'bold', value: true },
            { start: 2, end: 4, mark: 'link', value: '/x' },
            { start: 4, end: 4, mark: 'italic', value: true },
            { start: 4, end: 6, mark: 'link', value: 'javascript:alert(1)' },
          ],
        },
      ],
      capabilities,
      { parent: null, after: null },
    )
    expect(calls).toEqual([
      ['k', 0, 2, 'bold', true, markExpand(capabilities, 'paragraph', 'bold')],
      ['k', 2, 4, 'link', '/x', markExpand(capabilities, 'paragraph', 'link')],
    ])
  })

  test('marks that touch or overlap are one mark, and ones with a gap, another name or another value are not', () => {
    const page = buildPage('t', [{ id: 'm', kind: 'paragraph', text: 'abcdefghij' }], capabilities)
    const view = blockView(page, 'm')
    const bold = (start: number, end: number) => ({ name: 'bold', value: true as const, start, end })
    const says = (marks: Parameters<typeof sameBlock>[1], spec: BlockSpec['marks']) =>
      sameBlock(view, marks, { id: 'm', kind: 'paragraph', text: 'abcdefghij', marks: spec })
    const asSpec = (start: number, end: number, mark = 'bold', value: string | true = true) => ({ start, end, mark, value })
    expect(says([bold(0, 6)], [asSpec(0, 3), asSpec(3, 6)])).toBe(true)
    expect(says([bold(0, 6)], [asSpec(0, 4), asSpec(2, 6)])).toBe(true)
    expect(says([bold(0, 3), bold(4, 6)], [asSpec(0, 6)])).toBe(false)
    expect(says([bold(0, 3), bold(3, 6)], [asSpec(0, 3), asSpec(4, 6)])).toBe(false)
    expect(says([bold(0, 3)], [asSpec(0, 3, 'italic')])).toBe(false)
    expect(says([{ name: 'link', value: '/a', start: 0, end: 3 }], [asSpec(0, 3, 'link', '/b')])).toBe(false)
    expect(says([{ name: 'link', value: '/a', start: 0, end: 3 }], [asSpec(0, 3, 'link', '/a')])).toBe(true)
    // A mark of the same kind on two names, in either order, is the same set.
    expect(says([bold(0, 3), { name: 'italic', value: true, start: 1, end: 2 }], [asSpec(1, 2, 'italic'), asSpec(0, 3)])).toBe(true)
  })
})
