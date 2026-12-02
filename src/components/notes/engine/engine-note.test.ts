// SOURCING: `isEditableNote` (lib/theorem/note-canonical: the one-paragraph
// layout a note's Markdown is written into) over the note the document read
// returned, and a canonical block tree (engine-note.ts: the rule).
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import { encodeNote } from '@/lib/theorem/note-canonical'
import type { Note } from '@/lib/theorem/notes'
import { isEngineNote } from './engine-note'

function note(overrides: Partial<Note> = {}): Note {
  return {
    documentId: 'note-1',
    title: 'Note',
    markdown: 'Body',
    savedMarkdown: 'Body',
    revision: { position: 1, contentDigest: 'digest' },
    canonical: encodeNote('Body'),
    documentKind: 'authored',
    editable: true,
    origin: {
      kind: 'user_authored',
      actorId: 'person:test',
      originSurface: 'test',
    },
    retired: false,
    ...overrides,
  }
}

/** A block tree: two blocks, which no one-paragraph note is. */
function blockTree(): Uint8Array {
  const doc = new LoroDoc()
  const tree = doc.getTree('blocks')
  const heading = tree.createNode()
  doc.getMap(`attrs:${heading.id}`).set('kind', 'heading')
  doc.getText(`text:${heading.id}`).insert(0, 'Title')
  const body = tree.createNode()
  doc.getMap(`attrs:${body.id}`).set('kind', 'paragraph')
  doc.getText(`text:${body.id}`).insert(0, 'Body')
  doc.commit()
  return doc.export({ mode: 'snapshot' })
}

describe('which editor a note opens in', () => {
  test('a one-paragraph note stays with the Markdown editor', () => {
    expect(isEngineNote(note())).toBe(false)
  })

  test('a block tree opens in the block engine', () => {
    expect(isEngineNote(note({ canonical: blockTree() }))).toBe(true)
  })

  test('a note Theorem would refuse a write to keeps no editor', () => {
    expect(
      isEngineNote(note({ canonical: blockTree(), editable: false })),
    ).toBe(false)
  })

  test('a document held as an artifact keeps the Markdown editor', () => {
    expect(isEngineNote(note({ canonical: undefined }))).toBe(false)
  })
})
