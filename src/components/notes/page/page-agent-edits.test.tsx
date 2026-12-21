// SOURCING: bun:test over the real mounted NotePageEditor with the agent's edits given to it
// (`agentEditsOverride`), as the revision read would give them.
import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  marksOf,
  outline,
  setMark,
} from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { AgentBlockEdit } from '@/lib/theorem/notes-index/ai'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageEditorIn } from './page-editors'
import type { PageEditor } from './page-editors'

const DOCUMENT = 'page-agent-edits'
const PANE = 'pane-agent-edits'

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

function depsFor(server: PagesServer): PageDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
    sync: {
      routes: server,
      store: (account) =>
        createLocalStore({
          directory: account,
          account,
          open: async () => database,
        }),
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

const edit = (
  blockId: string,
  before: string | null,
  after: string,
): AgentBlockEdit => ({
  blockId,
  actorId: 'agent:theorem',
  before,
  after,
})

async function mount(
  page: ReturnType<typeof createPage>,
  edits: readonly AgentBlockEdit[],
) {
  const server = pagesServer({ documentId: DOCUMENT, page })
  const view = await render(
    <div data-note-pane={PANE}>
      <NotePageEditor
        note={noteOf(server)}
        deps={depsFor(server)}
        agentEditsOverride={edits}
      />
    </div>,
  )
  await waitFor(() => pageEditorIn(PANE))
  return { editor: pageEditorIn(PANE)!, ...view }
}

/** Opens the badge of `blockId` and presses Undo in its review. */
async function undoFrom(container: HTMLElement, blockId: string) {
  const badge = await waitFor(() =>
    container.querySelector<HTMLElement>(
      `button.note-agent-badge[data-agent-block="${blockId}"]`,
    ),
  )
  await act(async () => {
    badge.click()
  })
  const undo = await waitFor(() =>
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[data-agent-review] button',
      ),
    ).find((button) => button.textContent.trim() === 'Undo'),
  )
  await act(async () => {
    undo.click()
  })
}

const texts = (editor: PageEditor) =>
  outline(editor.page()).ordered.map(
    ([id]) => blockView(editor.page(), id).text,
  )

const pageWith = (...blocks: Array<[string, string]>) =>
  A.change(createPage('seed'), (doc) => {
    for (const [id, text] of blocks) {
      createBlock(doc, id, { kind: 'paragraph', text }, null, { at: 'last' })
    }
  })

describe('undoing an agent edit', () => {
  test('restores what the edit dropped: the text and the link that was over it', async () => {
    const { editor, container } = await mount(
      pageWith(['p1', 'Intro'], ['p2', 'Visit Bob now']),
      [edit('p2', 'Visit [Ada](/notes/ada) now', 'Visit Bob now')],
    )
    await undoFrom(container, 'p2')
    expect(blockView(editor.page(), 'p2').text).toBe('Visit Ada now')
    expect(marksOf(editor.page(), 'p2')).toContainEqual({
      name: 'link',
      value: '/notes/ada',
      start: 6,
      end: 9,
    })
    expect(blockView(editor.page(), 'p1').text).toBe('Intro')
  })

  test('keeps the marks the edit did not touch, and is one step the person can undo', async () => {
    const page = A.change(
      pageWith(['p1', 'Intro'], ['p2', 'Keep bold, change Bob']),
      (doc) => {
        setMark(doc, 'p2', 0, 4, 'bold', true, 'after')
      },
    )
    const { editor, container } = await mount(page, [
      edit('p2', '**Keep** bold, change Ada', 'Keep bold, change Bob'),
    ])
    await undoFrom(container, 'p2')
    expect(blockView(editor.page(), 'p2').text).toBe('Keep bold, change Ada')
    expect(marksOf(editor.page(), 'p2')).toContainEqual({
      name: 'bold',
      value: true,
      start: 0,
      end: 4,
    })
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    expect(blockView(editor.page(), 'p2').text).toBe('Keep bold, change Bob')
  })

  test('refuses, and says why, when the block changed after the agent edited it', async () => {
    const { editor, container } = await mount(
      pageWith(
        ['p1', 'Intro'],
        ['p2', 'Visit Bob now, and a person added this'],
      ),
      [edit('p2', 'Visit Ada now', 'Visit Bob now')],
    )
    await undoFrom(container, 'p2')
    await waitFor(() => container.querySelector('[role="alert"]'))
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'changed after',
    )
    expect(blockView(editor.page(), 'p2').text).toBe(
      'Visit Bob now, and a person added this',
    )
  })

  test('removes a block the agent added, and a block it emptied is emptied again, not removed', async () => {
    const { editor, container } = await mount(
      pageWith(['p1', 'Intro'], ['p2', 'Added by the agent']),
      [edit('p2', null, 'Added by the agent')],
    )
    await undoFrom(container, 'p2')
    expect(texts(editor)).toEqual(['Intro'])
    cleanup()
    await closePageDocuments()
    const second = await mount(pageWith(['p1', 'Intro'], ['p2', 'Filled in']), [
      edit('p2', '', 'Filled in'),
    ])
    await undoFrom(second.container, 'p2')
    expect(texts(second.editor)).toEqual(['Intro', ''])
  })
})
