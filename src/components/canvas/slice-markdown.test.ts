// What a card at rest takes from a note it already holds: the section's own span of the Markdown, found by
// the heading's block id in the page (never by name, so a duplicate or renamed heading is not mistaken),
// and the Markdown that is not placed against the page is left to the server rather than guessed.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { readFileSync } from 'node:fs'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { pageFromMarkdown } from '@/lib/pages/note-markdown'
import { headingsOf } from '@/components/notes/page/page-headings'
import type { Note } from '@/lib/theorem/notes'
import { excerptOf, sectionMarkdown } from './slice-markdown'

const capabilities = pageCapabilities(
  JSON.parse(
    readFileSync(new URL('../../../packages/document-engine/fixtures/blocks-registration.json', import.meta.url), 'utf8'),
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
