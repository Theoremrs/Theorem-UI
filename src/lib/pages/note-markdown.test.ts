// A note's Markdown as blocks, against the captured registration: the cases the server's own importer is held
// to (`theorem-doc-session` import.rs, Theorem @ 82f43e4f3), so both sides make the same page of the same text.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, checkNewAttrs, outline, pageCapabilities } from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { starterFor } from '@/lib/theorem/note-kinds'
import { uploadContentPath } from '@/lib/theorem/uploads'
import registrationJson from '../../../packages/document-engine/fixtures/blocks-registration.json'
import type { BlockSpec } from './markdown-blocks'
import { importNoteBlocks, pageFromMarkdown } from './note-markdown'

const registration = registrationJson as unknown as RegistrationLike
const capabilities = pageCapabilities(registration)
const ADDED = ['callout', 'toggle', 'math', 'mermaid', 'attachment', 'bookmark']
/** The registration production served before these kinds. */
const before = pageCapabilities({
  blocks: registration.blocks.filter((block) => !ADDED.includes(block.kind)),
})

const blocks = (markdown: string, caps = capabilities) => importNoteBlocks(markdown, caps)
type Row = [kind: string, text: string, parent: number | null]
/** Reading order, each block with the index of the block it is in: the server's own outline. */
function rows(markdown: string, caps = capabilities): Row[] {
  const out: Row[] = []
  const add = (specs: readonly BlockSpec[], parent: number | null) => {
    for (const spec of specs) {
      const at = out.push([spec.kind, spec.text, parent]) - 1
      add(spec.children ?? [], at)
    }
  }
  add(blocks(markdown, caps), null)
  return out
}
const marks = (spec: BlockSpec | undefined) =>
  (spec?.marks ?? []).map(({ start, end, mark }) => [mark, start, end])

describe('callouts and toggles', () => {
  test('a GFM alert is a callout with its tone and marks', () => {
    const [block] = blocks('> [!WARNING]\n> Mind the **gap**\n')
    expect(block).toMatchObject({ kind: 'callout', text: 'Mind the gap', attrs: { tone: 'warning' } })
    expect(marks(block)).toEqual([['bold', 9, 12]])
    const [two] = blocks('> [!TIP]\n> First\\\n> *Second*\n')
    expect(two?.text).toBe('First\nSecond')
    expect(marks(two)).toEqual([['italic', 6, 12]])
    expect(blocks('> [!NOTE]  \n> Spaced\n')[0]).toMatchObject({ kind: 'callout', text: 'Spaced' })
  })

  test('what an alert holds after its text is its children', () => {
    expect(rows('> [!TIP]\n> Buy:\n> - milk\n> - eggs\n>\n> Soon\n\nAfter\n')).toEqual([
      ['callout', 'Buy:', null],
      ['list', 'milk\neggs', 0],
      ['paragraph', 'Soon', 0],
      ['paragraph', 'After', null],
    ])
    for (const [inside, kind, text] of [
      ['- milk', 'list', 'milk'],
      ['# Title', 'heading', 'Title'],
      ['```\n> run\n> ```', 'code', 'run'],
      ['> said', 'quote', 'said'],
      ['$$\n> x\n> $$', 'math', 'x'],
      ['[Q3.pdf](up-1 "attachment")', 'attachment', ''],
      ['![Cat](up-2)', 'image', ''],
    ] as const)
      expect([inside, rows(`> [!NOTE]\n> ${inside}\n`)]).toEqual([
        inside,
        [
          ['callout', '', null],
          [kind, text, 0],
        ],
      ])
    expect(rows('> [!NOTE]\n>\n> Apart\n')).toEqual([
      ['callout', '', null],
      ['paragraph', 'Apart', 0],
    ])
    expect(rows('> [!NOTE]\n> See ![Cat](up-2) here\n')).toEqual([
      ['callout', 'See  here', null],
      ['image', '', 0],
    ])
    expect(rows('> [!NOTE]\n')).toEqual([['callout', '', null]])
  })

  test('a toggle quote holds its children, nested as deep as it was; a plain quote stays a quote', () => {
    expect(rows('> [!toggle]- Details\n>\n> Inside\n>\n> > [!toggle]- Deeper\n> >\n> > - a\n\nAfter\n')).toEqual([
      ['toggle', 'Details', null],
      ['paragraph', 'Inside', 0],
      ['toggle', 'Deeper', 0],
      ['list', 'a', 2],
      ['paragraph', 'After', null],
    ])
    const [toggle] = blocks('> [!toggle]- **Big** deal\n')
    expect(toggle?.text).toBe('Big deal')
    expect(marks(toggle)).toEqual([['bold', 0, 3]])
    expect(rows('> one\n>\n> two\n')).toEqual([
      ['quote', 'one', null],
      ['quote', 'two', null],
    ])
    expect(rows('> [!note] **not** alone\n')[0]?.[0]).toBe('quote')
  })
})

describe('literal and linked kinds', () => {
  test('a formula, in either spelling, and a diagram are blocks of their own', () => {
    expect(rows('$$\na^2\n+ b\n$$\n\n```math\na\n\nb\n```\n\n$$x$$\n\n```mermaid\ngraph TD\n```\n')).toEqual([
      ['math', 'a^2\n+ b', null],
      ['math', 'a\n\nb', null],
      ['math', 'x', null],
      ['mermaid', 'graph TD', null],
    ])
  })

  test('a formula inside a line stays as written, and prose between dollar signs is prose', () => {
    expect(blocks('Let $\\alpha_1 = \\{x\\}$ be\n')[0]?.text).toBe('Let $\\alpha_1 = \\{x\\}$ be')
    const [prices] = blocks('From $5 and **$6**\n')
    expect(prices?.text).toBe('From $5 and $6')
    expect(marks(prices)).toEqual([['bold', 12, 14]])
    expect(blocks('Both $a **b** c$ now\n')[0]?.text).toBe('Both $a b c$ now')
    expect(blocks('Pays $5 or $10 today\n')[0]?.text).toBe('Pays $5 or $10 today')
    expect(blocks('It costs $5, **really**, $6\n')[0]?.text).toBe('It costs $5, really, $6')
  })

  test('a titled link alone in its paragraph is the file or the page it names', () => {
    expect(blocks('[Q3.pdf](up-1 "attachment")\n')[0]).toEqual({
      kind: 'attachment',
      text: '',
      attrs: { upload_id: 'up-1', name: 'Q3.pdf' },
    })
    // A bookmark's title is the server's to read: it is never written from here.
    expect(blocks('[A page](https://a.test/ "bookmark")\n')[0]).toEqual({
      kind: 'bookmark',
      text: '',
      attrs: { url: 'https://a.test/' },
    })
    expect(rows('See [Q3.pdf](up-1 "attachment")\n')[0]?.[0]).toBe('paragraph')
  })

  test('a canvas file or link is its block, unless the page could not show as much of it', () => {
    const fence = (ref: object) => `\`\`\`theorem-embed\n${JSON.stringify(ref)}\n\`\`\`\n`
    expect(blocks(fence({ kind: 'file', id: 'u9', title: 'q3.pdf', mime: 'application/pdf', size: 3 }))[0]).toEqual({
      kind: 'attachment',
      text: '',
      attrs: { upload_id: 'u9', name: 'q3.pdf' },
    })
    expect(blocks(fence({ kind: 'link', id: 'https://a.test/', title: 'a.test' }))[0]?.kind).toBe('bookmark')
    // No extension: its type would be lost with its viewer. A conversation has no block of its own.
    for (const ref of [
      { kind: 'file', id: 'u9', title: 'recording', mime: 'audio/mpeg' },
      { kind: 'thread', id: 't1' },
    ])
      expect(blocks(fence(ref))[0]).toMatchObject({ kind: 'code', attrs: { language: 'theorem-embed' } })
  })

  test('a reference fence keeps its source and leaves what the server derives', () => {
    const source = { type: 'document', id: 'doc:1' }
    expect(blocks(`\`\`\`theorem-transclusion\n${JSON.stringify({ source, body: 'old' })}\n\`\`\`\n`)[0]).toEqual({
      kind: 'transclusion',
      text: '',
      attrs: { source },
    })
    expect(blocks('```theorem-transclusion\nnot json\n```\n')[0]?.kind).toBe('code')
  })
})

describe('what a note already held', () => {
  test('checklists, mixed lists and nested items are lines, each list of one sort', () => {
    expect(blocks('- [x] done\n- [ ] not **yet**\n- plain\n  - under\n')).toMatchObject([
      { kind: 'checklist', text: 'done\nnot yet', attrs: { checked: [true, false] } },
      { kind: 'list', text: 'plain\nunder', attrs: { style: 'unordered' } },
    ])
    expect(marks(blocks('- one\n- **two**\n')[0])).toEqual([['bold', 4, 7]])
    expect(blocks('1. a\n2. b\n')[0]?.attrs).toEqual({ style: 'ordered' })
    expect(blocks('- [ ] a\n')[0]?.attrs).toBeUndefined()
  })

  test('a table is a grid whose cells keep their links as Markdown', () => {
    expect(blocks('| Name | Site |\n| --- | --- |\n| **Ada** | [x](https://a.test) |\n')[0]).toEqual({
      kind: 'table',
      text: '',
      attrs: { rows: [['Name', 'Site'], ['Ada', '[x](https://a.test)']], with_headings: true },
    })
    expect(blocks('|  |  |\n| --- | --- |\n| a | b |\n')[0]?.attrs).toEqual({ rows: [['a', 'b']], with_headings: false })
  })

  test('an image is its own block, named by its upload', () => {
    expect(blocks(`Look ![A cat](${uploadContentPath('up/2')}) there\n`)).toMatchObject([
      { kind: 'image', attrs: { upload_id: 'up/2', caption: 'A cat' } },
      { kind: 'paragraph', text: 'Look  there' },
    ])
  })

  test('a defined link keeps its address, a soft break is a space, and a footnote its text', () => {
    const [line, note] = blocks('One [two][t]\n~~three~~[^1]\n\n[^1]: Why\n\n[t]: https://a.test\n')
    expect(line?.text).toBe('One two three[^1]')
    expect(line?.marks).toMatchObject([
      { mark: 'link', value: { href: 'https://a.test' } },
      { mark: 'strike', start: 8, end: 13 },
    ])
    expect(note).toEqual({ kind: 'paragraph', text: '[^1]: Why' })
  })
})

describe('the page', () => {
  test('holds children under their block, and every attribute is one a new block may have', () => {
    const page = pageFromMarkdown('t', '> [!TIP]\n> Buy\n>\n> - milk\n\n| a |\n| - |\n| b |\n\nEnd\n', capabilities)
    const order = outline(A.load<never>(A.save(page))).ordered
    expect(order.map(([id, depth]) => [blockView(page, id).kind, depth])).toEqual([
      ['callout', 0],
      ['list', 1],
      ['table', 0],
      ['paragraph', 0],
    ])
    for (const [id] of order) {
      const { kind, attrs } = blockView(page, id)
      checkNewAttrs(capabilities, kind, attrs)
    }
  })

  test('each canvas starter makes the kind it is named for', () => {
    const second = (kind: Parameters<typeof starterFor>[0]) => blocks(starterFor(kind))[1]?.kind
    expect([second('checklist'), second('table'), second('math'), second('diagram'), second('code')]).toEqual([
      'checklist',
      'table',
      'math',
      'mermaid',
      'code',
    ])
  })

  test('a server without the new kinds is never sent one, and no text is lost', () => {
    const source =
      '> [!TIP]\n> Buy\n\n> [!toggle]- Sum\n>\n> In\n\n$$\nx\n$$\n\n$$y$$\n\n```mermaid\ng\n```\n\n[Q](u "attachment")\n'
    const found = rows(source, before)
    expect(found.filter(([kind]) => !before.kinds.has(kind))).toEqual([])
    expect(found).toEqual([
      ['quote', '[!TIP] Buy', null],
      ['quote', '[!toggle]- Sum', null],
      ['quote', 'In', null],
      ['paragraph', '$$\nx\n$$', null],
      ['paragraph', '$$y$$', null],
      ['code', 'g', null],
      ['paragraph', 'Q', null],
    ])
  })
})
