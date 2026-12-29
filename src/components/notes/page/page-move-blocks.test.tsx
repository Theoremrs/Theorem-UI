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
import type { TaskView } from '@/lib/theorem/notes-index/tasks'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import type { ExecuteResult } from 'editorjs-cn/controller'
import { NotePageEditor } from './note-page-editor'
import { settleMove } from './page-move-blocks'
import type { MoveSteps } from './page-move-blocks'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageEditorIn } from './page-editors'

const DOCUMENT = 'rv1-move'
const TARGET = 'rv1-move-target'
const PANE = 'pane-rv1-move'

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
function noteOf(server: PagesServer, id = DOCUMENT): Note {
  return {
    documentId: id,
    title: 'Note',
    markdown: '',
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

const REF = JSON.stringify({ type: 'document', id: 'doc-x' })

function target(blockIds: string[]) {
  return {
    kind: 'block' as const,
    documentId: DOCUMENT,
    revision: '',
    unit: 'utf16' as const,
    blockIds,
  }
}

/** Opens `server`'s page in a pane and runs Move to… for `blockIds` into TARGET. */
async function moveInto(
  server: PagesServer,
  targetServer: PagesServer,
  blockIds: string[],
  extra: Record<string, unknown> = {},
) {
  const targetDeps = depsFor(targetServer)
  const note = noteOf(server)
  const moveDeps = {
    targetPageDeps: (id: string) => (id === TARGET ? targetDeps : undefined),
    ...extra,
  }
  await render(
    <div data-note-pane={PANE}>
      <NotePageEditor note={note} deps={depsFor(server)} moveDeps={moveDeps} />
    </div>,
  )
  const editor = await waitFor(() => pageEditorIn(PANE))
  let result: Awaited<ReturnType<typeof editor.controller.execute>> | undefined
  await act(async () => {
    result = await editor.controller.execute({
      action: 'structure:move-to-note',
      target: { ...target(blockIds), revision: editor.controller.getState().revision },
      args: { into: { documentId: TARGET, title: 'Archive' } },
    })
  })
  return { editor, result: result! }
}

const liveTexts = (server: PagesServer) =>
  outline(server.doc).ordered.map(([id]) => blockView(server.doc, id).text)

describe('moving blocks to another note', () => {
  test('a moved block keeps the values of its reference marks', async () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: 'See Ada' }, null, { at: 'last' })
      setMark(doc, 'p1', 4, 7, 'link', '/notes/doc-x', 'none')
      setMark(doc, 'p1', 4, 7, 'reference', REF, 'none')
    })
    const server = pagesServer({ documentId: DOCUMENT, page })
    const targetServer = pagesServer({ documentId: TARGET, page: seedPage('t1', 'Existing') })
    const { result } = await moveInto(server, targetServer, ['p1'])
    expect(result.status).toBe('accepted')
    expect(marksOf(targetServer.doc, 'p1').find((m) => m.name === 'reference')?.value).toBe(REF)
    expect(marksOf(targetServer.doc, 'p1').find((m) => m.name === 'link')?.value).toBe('/notes/doc-x')
  })

  test('a moved block keeps its id, so a task or ((reference)) pointing at it still finds it', async () => {
    const server = pagesServer({
      documentId: DOCUMENT,
      page: A.change(seedPage('p1', 'Keep'), (doc) => {
        createBlock(doc, 'p3', { kind: 'paragraph', text: 'Move me' }, null, { at: 'last' })
      }),
    })
    const targetServer = pagesServer({ documentId: TARGET, page: seedPage('t1', 'Existing') })
    const { result } = await moveInto(server, targetServer, ['p3'])
    expect(result.status).toBe('accepted')
    expect(blockView(targetServer.doc, 'p3').text).toBe('Move me')
    expect(blockView(targetServer.doc, 'p3').trashed).toBe(false)
  })

  test('a task on a moved block now points at the block in its new note', async () => {
    const server = pagesServer({
      documentId: DOCUMENT,
      page: A.change(seedPage('p1', 'Keep'), (doc) => {
        createBlock(doc, 'p3', { kind: 'checklist', text: 'Call Ada' }, null, { at: 'last' })
      }),
    })
    const targetServer = pagesServer({ documentId: TARGET, page: seedPage('t1', 'Existing') })
    const relinked: Array<[string, string]> = []
    const task = {
      id: 'task-1',
      title: 'Call Ada',
      status: 'To do',
      category: 'not_started',
      priority: 0,
      context: [],
      occurrences: [],
      source: { documentId: DOCUMENT, blockId: 'p3' },
    } as TaskView
    const { result } = await moveInto(server, targetServer, ['p3'], {
      tasks: [task],
      relinkTask: async (t: TaskView, source: string) => {
        relinked.push([t.id, source])
      },
    })
    expect(result.status).toBe('accepted')
    expect(relinked).toEqual([['task-1', `doc:${TARGET}#^p3`]])
  })

  test('a block already in the note is not written twice when the move is repeated', async () => {
    const server = pagesServer({
      documentId: DOCUMENT,
      page: A.change(seedPage('p1', 'Keep'), (doc) => {
        createBlock(doc, 'p3', { kind: 'paragraph', text: 'Move me' }, null, { at: 'last' })
      }),
    })
    const targetServer = pagesServer({
      documentId: TARGET,
      page: A.change(seedPage('t1', 'Existing'), (doc) => {
        createBlock(doc, 'p3', { kind: 'paragraph', text: 'Move me' }, null, { at: 'last' })
      }),
    })
    const { result } = await moveInto(server, targetServer, ['p3'])
    expect(result.status).toBe('accepted')
    expect(liveTexts(targetServer).filter((text) => text === 'Move me')).toHaveLength(1)
  })
})

describe('moving a block again after it changed', () => {
  const target = (text: string) =>
    A.change(seedPage('t1', 'Existing'), (doc) => {
      createBlock(doc, 'p3', { kind: 'paragraph', text }, null, { at: 'last' })
    })
  const source = (text: string, kind = 'paragraph') =>
    pagesServer({
      documentId: DOCUMENT,
      page: A.change(seedPage('p1', 'Keep'), (doc) => {
        createBlock(doc, 'p3', { kind, text }, null, { at: 'last' })
      }),
    })

  test('a note that has the old text of the block takes the new text too, and loses neither', async () => {
    // Moved once, undone in the source, edited there, moved again.
    const server = source('Move me, now better')
    const targetServer = pagesServer({ documentId: TARGET, page: target('Move me') })
    const { editor, result } = await moveInto(server, targetServer, ['p3'])
    expect(result.status).toBe('accepted')
    expect(liveTexts(targetServer)).toEqual(['Existing', 'Move me', 'Move me, now better'])
    expect(blockView(editor.page(), 'p3').trashed).toBe(true)
  })

  test('a task follows the id the block was really written under', async () => {
    const server = source('Call Ada today', 'checklist')
    const targetServer = pagesServer({ documentId: TARGET, page: target('Call Ada') })
    const relinked: Array<[string, string]> = []
    const task = {
      id: 'task-1',
      title: 'Call Ada',
      status: 'To do',
      category: 'not_started',
      priority: 0,
      context: [],
      occurrences: [],
      source: { documentId: DOCUMENT, blockId: 'p3' },
    } as TaskView
    await moveInto(server, targetServer, ['p3'], {
      tasks: [task],
      relinkTask: async (t: TaskView, address: string) => {
        relinked.push([t.id, address])
      },
    })
    const written = outline(targetServer.doc)
      .ordered.map(([id]) => id)
      .find((id) => blockView(targetServer.doc, id).text === 'Call Ada today')!
    expect(written).not.toBe('p3')
    expect(relinked).toEqual([['task-1', `doc:${TARGET}#^${written}`]])
  })
})

describe('settling a move across two notes', () => {
  const steps = (linked: ExecuteResult, log: string[]): MoveSteps => ({
    writeTarget: async () => {
      log.push('write')
      return { written: ['a', 'b'], ids: new Map(), title: 'Archive' }
    },
    linkSource: () => {
      log.push('link')
      return linked
    },
    takeBack: async (written) => {
      log.push(`take back ${written.join(',')}`)
    },
    relink: async () => {
      log.push('relink')
    },
    report: (message) => {
      if (message !== undefined) log.push(`report ${message}`)
    },
  })

  test('the target is written first, then the source, then the tasks follow', async () => {
    const log: string[] = []
    const accepted: ExecuteResult = { status: 'accepted', revision: 'r', selection: null }
    expect((await settleMove(steps(accepted, log))).status).toBe('accepted')
    expect(log).toEqual(['write', 'link', 'relink'])
  })

  test('when the source refuses, exactly what the target received is taken back and the reason is shown', async () => {
    const log: string[] = []
    const refused: ExecuteResult = { status: 'refused', reason: 'read-only', message: 'This note is read-only.' }
    expect((await settleMove(steps(refused, log))).status).toBe('refused')
    expect(log).toEqual(['write', 'link', 'take back a,b', 'report This note is read-only.'])
  })

  test('when the target refuses, the source is left as it was', async () => {
    const log: string[] = []
    const failing = {
      ...steps({ status: 'accepted', revision: 'r', selection: null }, log),
      writeTarget: async () => {
        throw new Error('Archive is read-only')
      },
    }
    expect((await settleMove(failing)).status).toBe('refused')
    expect(log).toEqual(['report Archive is read-only'])
  })
})
