// SOURCING: bun:test over @automerge/automerge, checking the page layouts
// Theorem Documents v2 stores: an ordinary note's paragraph and an App's code
// block plus appState.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { createBlock, createPage } from '@theorem/automerge-editorjs'
import type { PageRoot } from '@theorem/automerge-editorjs'
import {
  contentDigest,
  encodeAppPage,
  encodeNote,
  isEditableNote,
  mergeText,
  noteAttribute,
  noteMarkdown,
  readAppPage,
  reviseAppSource,
  reviseNote,
} from './note-canonical'

type AppDoc = PageRoot & {
  appState?: Record<string, Record<string, unknown>>
}

function pageWith(
  blocks: Array<{
    kind: string
    text: string
    attrs?: Record<string, unknown>
  }>,
) {
  const page = createPage('test')
  return A.save(
    A.change(page, (draft) => {
      for (const [index, block] of blocks.entries()) {
        createBlock(
          draft,
          `b${index}`,
          { kind: block.kind, text: block.text, attrs: block.attrs ?? {} },
          null,
          { at: 'last' },
        )
      }
    }),
  )
}

describe('note canonical snapshots', () => {
  test('encode and read back', () => {
    const canonical = encodeNote('# Title\n\nBody\n')
    expect(isEditableNote(canonical)).toBe(true)
    expect(noteMarkdown(canonical)).toBe('# Title\n\nBody\n')
  })

  test('a revision keeps the history of the one before it', () => {
    const first = encodeNote('one')
    const second = reviseNote(first, 'one two')
    expect(noteMarkdown(second)).toBe('one two')
    const before = A.getHeads(A.load(first))
    const after = A.load(second)
    // The new snapshot contains every change of the old one.
    expect(A.hasHeads(after, before)).toBe(true)
  })

  test('concurrent edits on one base merge instead of overwriting', () => {
    const base = 'alpha\n\nomega\n'
    expect(
      mergeText(base, 'alpha remote\n\nomega\n', 'alpha\n\nomega local\n'),
    ).toBe('alpha remote\n\nomega local\n')
  })

  test('text typed during a merged save merges onto the saved result', () => {
    const base = 'alpha\n\nomega\n'
    const sent = 'alpha local\n\nomega\n'
    const saved = mergeText(base, 'alpha\n\nomega remote\n', sent)
    expect(saved).toBe('alpha local\n\nomega remote\n')
    // Typed against the sent text while the merged save was in flight.
    expect(mergeText(sent, saved!, 'alpha local more\n\nomega\n')).toBe(
      'alpha local more\n\nomega remote\n',
    )
  })

  test('layouts with more than one block are not editable notes', () => {
    const canonical = pageWith([
      { kind: 'paragraph', text: 'first' },
      { kind: 'paragraph', text: 'second' },
    ])
    expect(isEditableNote(canonical)).toBe(false)
    expect(noteMarkdown(canonical)).toBeUndefined()
    expect(() => reviseNote(canonical, 'flattened')).toThrow()
  })

  test('a single block of another kind is not an editable note', () => {
    const canonical = pageWith([{ kind: 'heading', text: 'Title' }])
    expect(isEditableNote(canonical)).toBe(false)
    expect(noteMarkdown(canonical)).toBeUndefined()
  })

  test('an App page is a code block with its form and state', () => {
    const canonical = encodeAppPage('{"form":"openui"}', 'openui')
    expect(readAppPage(canonical)).toMatchObject({
      source: '{"form":"openui"}',
      form: 'openui',
    })
    expect(noteAttribute(canonical, 'artifactForm')).toBe('openui')
    expect(noteMarkdown(canonical)).toBe('{"form":"openui"}')
    expect(isEditableNote(canonical)).toBe(false)
    const doc = A.load<AppDoc>(canonical)
    expect(doc.appState).toEqual({})
  })

  test('revising an App source keeps its state and history', () => {
    const first = encodeAppPage('<p>one</p>', 'html-app')
    const withState = A.save(
      A.change(A.load<AppDoc>(first), (draft) => {
        draft.appState = { board: { cell: 1 } }
      }),
    )
    const second = reviseAppSource(withState, '<p>two</p>')
    expect(readAppPage(second)?.source).toBe('<p>two</p>')
    expect(A.load<AppDoc>(second).appState).toEqual({
      board: { cell: 1 },
    })
    expect(A.hasHeads(A.load(second), A.getHeads(A.load(first)))).toBe(true)
  })

  test('digest is sha256 over the exact bytes', async () => {
    expect(await contentDigest(new TextEncoder().encode('abc'))).toBe(
      'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})
