import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  marksOf,
  setMark,
} from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { EMBED_LANGUAGE } from '@/lib/theorem/embeds'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageEditorIn } from './page-editors'
import {
  findMatchesInPage,
  replaceAllMatches,
  replaceOneMatch,
} from './page-find'

const DOCUMENT = 'page-find'
const PANE = 'pane-page-find'

function depsFor(server: PagesServer): PageDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
    sync: {
      routes: server,
      store: (account) =>
        createLocalStore({ directory: account, account, open: async () => database }),
      scope: async () => ({ account: 't1:p1', tenant: 't1' }),
    },
    registration: async () => registrationJson,
    csrfToken: async () => server.csrf,
  }
}
function noteOf(server: PagesServer): Note {
  return {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: '',
    savedMarkdown: '',
    revision: { position: 1n, contentDigest: 'sha256:x' },
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable: true,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}
afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

async function mount(page: ReturnType<typeof createPage>) {
  const server = pagesServer({ documentId: DOCUMENT, page })
  const view = await render(
    <div data-note-pane={PANE}>
      <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
    </div>,
  )
  await waitFor(() => pageEditorIn(PANE))
  return { server, editor: pageEditorIn(PANE)!, ...view }
}
const plain = { caseSensitive: false, regexp: false }

describe('find and replace over the page', () => {
  test('replacing a whole link/bold span keeps its mark', async () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: 'See Ada now' }, null, { at: 'last' })
      setMark(doc, 'p1', 4, 7, 'link', 'https://example.com/ada', 'none')
      setMark(doc, 'p1', 4, 7, 'bold', true, 'after')
    })
    const { editor } = await mount(page)
    const [match] = findMatchesInPage(editor.page(), 'Ada', plain)
    await act(async () => {
      replaceOneMatch(editor, match!, 'Bob', plain)
    })
    const view = blockView(editor.page(), 'p1')
    expect(view.text).toBe('See Bob now')
    const names = marksOf(editor.page(), 'p1').map((m) => `${m.name}:${m.start}-${m.end}`)
    expect(names).toContain('link:4-7')
    expect(names).toContain('bold:4-7')
  })

  test('Replace all never rewrites the hidden JSON of an embed block', async () => {
    const embed = JSON.stringify({ kind: 'note', id: 'doc-1', title: 'Roadmap' })
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: 'The Roadmap is long' }, null, { at: 'last' })
      createBlock(
        doc,
        'e1',
        { kind: 'code', text: embed, attrs: { language: EMBED_LANGUAGE } },
        null,
        { at: 'last' },
      )
    })
    const { editor } = await mount(page)
    const matches = findMatchesInPage(editor.page(), 'Roadmap', plain)
    expect(matches.map((m) => m.blockId)).toEqual(['p1'])
    await act(async () => {
      replaceAllMatches(editor, matches, 'Plan', plain)
    })
    expect(blockView(editor.page(), 'e1').text).toBe(embed)
  })

  test('a regex replace with a lookahead replaces what it found', async () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: 'foobar foobaz' }, null, { at: 'last' })
    })
    const { editor } = await mount(page)
    const options = { caseSensitive: true, regexp: true }
    const matches = findMatchesInPage(editor.page(), 'foo(?=bar)', options)
    expect(matches).toHaveLength(1)
    await act(async () => {
      replaceAllMatches(editor, matches, 'X', options)
    })
    expect(blockView(editor.page(), 'p1').text).toBe('Xbar foobaz')
  })

  test('replace-all keeps the mark on a partly marked match and is one undo step', async () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: 'one two' }, null, { at: 'last' })
      setMark(doc, 'p1', 0, 3, 'bold', true, 'after')
      createBlock(doc, 'p2', { kind: 'paragraph', text: 'one more' }, null, { at: 'last' })
    })
    const { editor } = await mount(page)
    const matches = findMatchesInPage(editor.page(), 'one', plain)
    await act(async () => {
      replaceAllMatches(editor, matches, 'uno', plain)
    })
    expect(blockView(editor.page(), 'p1').text).toBe('uno two')
    expect(blockView(editor.page(), 'p2').text).toBe('uno more')
    expect(marksOf(editor.page(), 'p1').some((m) => m.name === 'bold' && m.start === 0 && m.end === 3)).toBe(true)
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    expect(blockView(editor.page(), 'p1').text).toBe('one two')
    expect(blockView(editor.page(), 'p2').text).toBe('one more')
  })

  test('a regex replacement reads its groups from the whole text, so $1 and $<name> mean what they say', async () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: 'ada@x.org, bob@y.org' }, null, { at: 'last' })
    })
    const { editor } = await mount(page)
    const options = { caseSensitive: true, regexp: true }
    const matches = findMatchesInPage(editor.page(), '(?<who>\\w+)@(?<site>\\w+)\\.org', options)
    expect(matches).toHaveLength(2)
    await act(async () => {
      replaceAllMatches(editor, matches, '$<site>:$1 costs $$5', options)
    })
    expect(blockView(editor.page(), 'p1').text).toBe('x:ada costs $5, y:bob costs $5')
  })

  test('a replacement is literal when the search is not a regular expression', async () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: 'pay now' }, null, { at: 'last' })
    })
    const { editor } = await mount(page)
    const matches = findMatchesInPage(editor.page(), 'pay', plain)
    await act(async () => {
      replaceOneMatch(editor, matches[0]!, '$1&', plain)
    })
    expect(blockView(editor.page(), 'p1').text).toBe('$1& now')
  })
})
