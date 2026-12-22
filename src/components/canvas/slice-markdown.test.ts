// What a card at rest takes from a note it already holds: the section's own span of the Markdown, found by
// the heading's block id in the page (never by name, so a duplicate or renamed heading is not mistaken),
// and the Markdown that is not placed against the page is left to the server rather than guessed.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { readFileSync } from 'node:fs'
import { outline, pageCapabilities } from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { pageFromMarkdown } from '@/lib/pages/note-markdown'
import { headingsOf } from '@/components/notes/page/page-headings'
import type { Note } from '@/lib/theorem/notes'
import { blockMarkdown, excerptOf, heldPage, sectionMarkdown } from './slice-markdown'

const capabilities = pageCapabilities(
  JSON.parse(
    readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8'),
  ) as RegistrationLike,
)

function held(markdown: string, projection = markdown) {
  const page = pageFromMarkdown('actor-test', markdown, capabilities)
  const note = { canonical: A.save(page), markdown: projection } as unknown as Note
  return { page, note, headings: headingsOf(page) }
}

const DOC =
  '# Guide\n\n## Setup\n\nFirst **bold** line.\n\n### Detail\n\nDeeper.\n\n## Setup\n\nSecond setup section.\n\n## Use\n\nRun.\n'

describe('sectionMarkdown', () => {
  test('is the heading\'s span up to the next heading of its level or higher, nested headings included', () => {
    const { page, headings } = held(DOC)
    const first = headings.find((h) => h.text === 'Setup')!
    expect(sectionMarkdown(DOC, page, first.id)).toBe('## Setup\n\nFirst **bold** line.\n\n### Detail\n\nDeeper.\n')
  })

  test('of two headings with one name, the one asked for by block id', () => {
    const { page, headings } = held(DOC)
    const second = headings.filter((h) => h.text === 'Setup')[1]!
    expect(sectionMarkdown(DOC, page, second.id)).toBe('## Setup\n\nSecond setup section.\n')
  })

  test('is nothing when the Markdown does not line up with the page\'s headings', () => {
    const { page, headings } = held(DOC)
    const first = headings.find((h) => h.text === 'Setup')!
    expect(sectionMarkdown(`${DOC}\n## Extra\n`, page, first.id)).toBeNull()
  })
})

describe('excerptOf', () => {
  test('places a section by the heading block id it was bound to', () => {
    const { note, headings } = held(DOC)
    const second = headings.filter((h) => h.text === 'Setup')[1]!
    expect(excerptOf(note, { heading: 'Setup', headingBlockId: second.id })).toEqual({
      kind: 'ok',
      markdown: '## Setup\n\nSecond setup section.\n',
    })
  })

  test('says why a name that fits two headings, or none, is not a card', () => {
    const { note } = held(DOC)
    expect(excerptOf(note, { heading: 'Setup' })).toMatchObject({ kind: 'issue' })
    expect(excerptOf(note, { heading: 'Nowhere' })).toMatchObject({ kind: 'issue' })
  })

  test('leaves a note whose Markdown is not its page to the server', () => {
    const { note, headings } = held(DOC, '# Guide\n\nsomething else\n')
    expect(excerptOf(note, { headingBlockId: headings[1]!.id })).toEqual({ kind: 'unplaced' })
  })
})

describe('what a section includes', () => {
  test('the last section runs to the end, and a section of the top heading holds every other', () => {
    const { page, headings } = held(DOC)
    const use = headings.find((h) => h.text === 'Use')!
    expect(sectionMarkdown(DOC, page, use.id)).toBe('## Use\n\nRun.\n')
    const guide = headings.find((h) => h.text === 'Guide')!
    expect(sectionMarkdown(DOC, page, guide.id)).toBe(DOC)
  })

  test('is nothing for a heading the page does not have, or one the Markdown writes at another level', () => {
    const { page, headings } = held(DOC)
    expect(sectionMarkdown(DOC, page, 'not-a-heading')).toBeNull()
    const use = headings.find((h) => h.text === 'Use')!
    expect(sectionMarkdown(DOC.replace('## Use', '### Use'), page, use.id)).toBeNull()
    // Fewer headings written than the page holds, by one.
    expect(sectionMarkdown(DOC.replace('## Use\n\nRun.\n', 'Run.\n'), page, use.id)).toBeNull()
  })
})

describe('the page a note holds', () => {
  test('is none for a note without bytes or with bytes that are no page, and is read once for the same bytes', () => {
    expect(heldPage({ canonical: undefined })).toBeNull()
    expect(heldPage({ canonical: new Uint8Array([1, 2, 3]) })).toBeNull()
    const { note } = held(DOC)
    const first = heldPage(note)
    expect(first).not.toBeNull()
    expect(heldPage({ canonical: note.canonical })).toBe(first)
    const other = held('# Other\n')
    expect(heldPage(other.note)).not.toBe(first)
  })
})

describe('a block of a note', () => {
  const MARKED = 'First line.\n\nThe one asked for. ^pick\n\nLast line.\n'

  test('is the Markdown that carries its ^id, and none that does not', () => {
    expect(blockMarkdown(MARKED, 'pick')).toBe('The one asked for.\n')
    expect(blockMarkdown(MARKED, 'other')).toBeNull()
    expect(blockMarkdown('', 'pick')).toBeNull()
  })

  test('is placed by a card of the block through the id the page gives it, and says when it is gone or nothing is named', () => {
    const page = pageFromMarkdown('actor-test', 'First line.\n\nThe one asked for.\n\nLast line.\n', capabilities)
    const picked = outline(page).ordered[1]![0]
    const markdown = `First line.\n\nThe one asked for. ^${picked}\n\nLast line.\n`
    const note = { canonical: A.save(page), markdown } as unknown as Note
    expect(excerptOf(note, { block: picked })).toEqual({ kind: 'ok', markdown: 'The one asked for.\n' })
    // The page has the block but the Markdown does not carry its id: the server's to place.
    const unmarked = { canonical: A.save(page), markdown: 'First line.\n' } as unknown as Note
    expect(excerptOf(unmarked, { block: picked })).toEqual({ kind: 'unplaced' })
    // A block the page does not have is reported, with the reason.
    expect(excerptOf(note, { block: 'missing-block' })).toMatchObject({ kind: 'issue' })
    // Nothing named: the whole note is the card's to ask the server for.
    expect(excerptOf(note, {})).toEqual({ kind: 'unplaced' })
    // No page held: unplaced.
    expect(excerptOf({ canonical: undefined, markdown } as unknown as Note, { block: picked })).toEqual({ kind: 'unplaced' })
  })
})
