// SOURCING: the note the document read returned (`Note.canonical`: the
// `automerge/1` page bytes) and the one rule for which editor opens it
// (engine-note.ts). An ordinary note is a page and always opens in the block
// editor; a saved artifact, a legacy read-only document and an agent-encoded
// note keep their own paths.
import { describe, expect, test } from 'bun:test'
import { createPage, PageSession } from '@theorem/automerge-editorjs'
import type { Note } from '@/lib/theorem/notes'
import { isEngineNote } from './engine-note'

function page(): Uint8Array {
  const session = new PageSession(createPage('note'))
  session.createBlock('body', { kind: 'paragraph', text: 'Body' }, null, {
    at: 'last',
  })
  return session.save()
}

function note(overrides: Partial<Note> = {}): Note {
  return {
    documentId: 'note-1',
    title: 'Note',
    markdown: 'Body',
    savedMarkdown: 'Body',
    revision: { position: 1, contentDigest: 'digest' },
    canonical: page(),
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

describe('which editor a note opens in', () => {
  test('an ordinary note always opens in the block editor', () => {
    expect(isEngineNote(note())).toBe(true)
  })

  test('a note Theorem would refuse a write to keeps no block editor', () => {
    expect(isEngineNote(note({ editable: false }))).toBe(false)
  })

  test('a document held as an artifact keeps its own path', () => {
    expect(isEngineNote(note({ canonical: undefined }))).toBe(false)
  })
})
