import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  blockView,
  checkedFlags,
  createBlock,
  createPage,
  outline,
} from '@theorem/automerge-editorjs'
import { act, useState } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import type { TaskView } from '@/lib/theorem/notes-index/tasks'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import type { TaskDeps } from './page-tasks'
import { pageEditorIn } from './page-editors'

const DOCUMENT = 'page-tasks'
const PANE = 'pane-page-tasks'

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

const taskFor = (blockId: string, category: TaskView['category']): TaskView => ({
  id: 'task_1',
  title: 'T',
  status: category === 'done' ? 'Done' : 'To do',
  category,
  priority: 1,
  context: [],
  source: { documentId: DOCUMENT, blockId },
  occurrences: [],
})

let setLive!: (next: readonly TaskView[]) => void
async function mount(page: ReturnType<typeof createPage>, extra: Partial<TaskDeps> = {}) {
  const server = pagesServer({ documentId: DOCUMENT, page })
  const deps = depsFor(server)
  const note = noteOf(server)
  function Harness() {
    const [tasks, setTasks] = useState<readonly TaskView[]>([])
    setLive = setTasks
    return (
      <div data-note-pane={PANE}>
        <NotePageEditor
          note={note}
          deps={deps}
          taskDeps={{ tasks, createTask: async () => {}, ...extra }}
        />
      </div>
    )
  }
  const view = await render(<Harness />)
  await waitFor(() => pageEditorIn(PANE))
  return { server, editor: pageEditorIn(PANE)!, ...view }
}
const convertAt = (editor: ReturnType<typeof pageEditorIn> & object, offset: number) =>
  editor.controller.execute({
    action: 'structure:convert-to-task',
    target: {
      kind: 'caret',
      documentId: DOCUMENT,
      revision: editor.controller.getState().revision,
      unit: 'utf16',
      at: { blockId: 'c1', offset },
    },
  })

const checklist = (text: string) =>
  A.change(createPage('seed'), (doc) => {
    createBlock(doc, 'c1', { kind: 'checklist', text }, null, { at: 'last' })
  })

describe('converting a line to a task', () => {
  test('a refused createTask leaves the checklist as it was', async () => {
    const { editor } = await mount(checklist('Buy milk\nSend report\nCall Ada'), {
      createTask: async () => {
        throw new Error('register down')
      },
    })
    let res: { status: string } | undefined
    await act(async () => {
      res = await convertAt(editor, 12)
    })
    expect(res?.status).toBe('refused')
    expect(outline(editor.page()).ordered.length).toBe(1)
    expect(blockView(editor.page(), 'c1').text).toBe('Buy milk\nSend report\nCall Ada')
  })

  test('a register change writes the flags of a linked block that holds several lines without clearing the others', async () => {
    const page = A.change(checklist('A\nB'), (doc) => {
      void doc
    })
    const { editor } = await mount(page)
    // B is already checked on the page (a second line of the task's block).
    await act(async () => {
      editor.edit('seed flags', (session) => session.setChecked('c1', [false, true]))
    })
    expect(checkedFlags(blockView(editor.page(), 'c1'))).toEqual([false, true])
    await act(async () => {
      setLive([taskFor('c1', 'done')])
    })
    await waitFor(() => checkedFlags(blockView(editor.page(), 'c1'))[0] === true)
    expect(checkedFlags(blockView(editor.page(), 'c1'))).toEqual([true, true])
  })

  test('syncing a task into the page is not a step the person can undo', async () => {
    const { editor } = await mount(checklist('A'))
    await act(async () => {
      setLive([taskFor('c1', 'done')])
    })
    await waitFor(() => checkedFlags(blockView(editor.page(), 'c1'))[0] === true)
    // Nothing the person did: the history must be empty.
    const undo = editor.controller
      .describeActions(null)
      .find((a) => a.id === 'history:undo')
    expect(undo?.enabled).toBe(false)
  })

  test('a user toggle that the register refuses is shown again as the register has it', async () => {
    const { editor, container } = await mount(checklist('A'), {
      toggleTask: async () => {
        throw new Error('nope')
      },
    })
    await act(async () => {
      setLive([taskFor('c1', 'todo' as TaskView['category'])])
    })
    const box = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block[data-id="c1"] .page-check'),
    )
    await act(async () => {
      box.click()
    })
    await new Promise((r) => setTimeout(r, 300))
    // the register still says To do: the page must not say Done.
    expect(checkedFlags(blockView(editor.page(), 'c1'))[0]).toBe(false)
  })

  test('converting a middle line is one undo step, and the task is made for the block that holds it', async () => {
    const created: Array<{ source: string }> = []
    const { editor } = await mount(checklist('Buy milk\nSend report\nCall Ada'), {
      createTask: async (input) => {
        created.push(input)
      },
    })
    await act(async () => {
      const res = await convertAt(editor, 12)
      expect(res.status).toBe('accepted')
    })
    const blocks = outline(editor.page()).ordered.map(([id]) => blockView(editor.page(), id))
    expect(blocks.map((b) => b.text)).toEqual(['Buy milk', 'Send report', 'Call Ada'])
    expect(created[0]?.source).toBe(`doc:${DOCUMENT}#^${blocks[1]!.id}`)
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    expect(outline(editor.page()).ordered).toHaveLength(1)
    expect(blockView(editor.page(), 'c1').text).toBe('Buy milk\nSend report\nCall Ada')
  })

  test('unticking a box asks the register to reopen the task', async () => {
    const asked: Array<[string, boolean]> = []
    const page = A.change(checklist('A'), () => undefined)
    const { editor, container } = await mount(page, {
      toggleTask: async (task, done) => {
        asked.push([task.id, done])
      },
    })
    await act(async () => {
      editor.edit('tick', (session) => session.setChecked('c1', [true]))
      setLive([taskFor('c1', 'done')])
    })
    const box = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block[data-id="c1"] .page-check'),
    )
    await act(async () => {
      box.click()
    })
    await waitFor(() => asked.length > 0)
    expect(asked).toEqual([['task_1', false]])
  })

  test('a task whose line was deleted says so instead of keeping a chip for nothing', async () => {
    const page = A.change(checklist('A'), (doc) => {
      createBlock(doc, 'p2', { kind: 'paragraph', text: 'Keep' }, null, { at: 'last' })
    })
    const { editor, container } = await mount(page)
    await act(async () => {
      setLive([taskFor('c1', 'todo' as TaskView['category'])])
    })
    await waitFor(() => container.querySelector('button.note-task-chip[data-task-block="c1"]'))
    await act(async () => {
      editor.edit('delete the line', (session) => session.trashBlock('c1'))
    })
    const notice = await waitFor(() => container.querySelector('[role="status"]'))
    expect(notice.textContent).toContain('no longer has its line')
    expect(container.querySelector('button.note-task-chip[data-task-block="c1"]')).toBeNull()
  })

  test('Cmd+Z while Convert to task is in flight cancels the conversion instead of undoing prior typing', async () => {
    let resolveCreate!: () => void
    const createStarted = new Promise<void>((resolve) => {
      resolveCreate = resolve
    })
    let finishCreate!: () => void
    const pendingCreate = new Promise<void>((resolve) => {
      finishCreate = resolve
    })
    const base = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: '' }, null, { at: 'last' })
    })
    const { editor, container } = await mount(base, {
      createTask: async () => {
        resolveCreate()
        await pendingCreate
      },
    })
    // User types three lines in one undo group.
    await act(async () => {
      editor.edit('type lines', (session) => {
        session.insertText('p1', 0, 'one')
        session.createBlock('p2', { kind: 'paragraph', text: 'two words' }, null, { at: 'after', block: 'p1' })
        session.createBlock('p3', { kind: 'paragraph', text: 'three' }, null, { at: 'after', block: 'p2' })
      })
    })
    const editable = container.querySelector<HTMLElement>('.ce-block[data-id="p2"] [contenteditable="true"]')!
    editable.focus()

    // Start Convert to task on p2 (in flight over HTTP).
    const convertPromise = editor.controller.execute({
      action: 'structure:convert-to-task',
      target: {
        kind: 'caret',
        documentId: DOCUMENT,
        revision: editor.controller.getState().revision,
        unit: 'utf16',
        at: { blockId: 'p2', offset: 0 },
      },
    })
    await createStarted

    // User immediately presses Cmd+Z while createTask is still awaiting.
    await act(async () => {
      editable.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }),
      )
    })

    // Prior typing must NOT have been undone.
    expect(outline(editor.page()).ordered.map(([id]) => blockView(editor.page(), id).text)).toEqual([
      'one',
      'two words',
      'three',
    ])

    // Now the HTTP task creation resolves: the note must remain untouched (still paragraphs, all three lines).
    let result!: { status: string }
    await act(async () => {
      finishCreate()
      result = await convertPromise
    })
    expect(result.status).toBe('refused')
    expect(
      outline(editor.page()).ordered.map(([id]) => [blockView(editor.page(), id).kind, blockView(editor.page(), id).text]),
    ).toEqual([
      ['paragraph', 'one'],
      ['paragraph', 'two words'],
      ['paragraph', 'three'],
    ])
  })

  test('if the target block is edited or trashed while createTask is in flight, the post-await edit aborts without wiping redo', async () => {
    let resolveCreate!: () => void
    const createStarted = new Promise<void>((resolve) => {
      resolveCreate = resolve
    })
    let finishCreate!: () => void
    const pendingCreate = new Promise<void>((resolve) => {
      finishCreate = resolve
    })
    const base = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: 'original line' }, null, { at: 'last' })
    })
    const { editor } = await mount(base, {
      createTask: async () => {
        resolveCreate()
        await pendingCreate
      },
    })
    await act(async () => {
      editor.edit('edit text', (session) => session.insertText('p1', 'original line'.length, ' extra'))
    })

    const convertPromise = editor.controller.execute({
      action: 'structure:convert-to-task',
      target: {
        kind: 'caret',
        documentId: DOCUMENT,
        revision: editor.controller.getState().revision,
        unit: 'utf16',
        at: { blockId: 'p1', offset: 0 },
      },
    })
    await createStarted

    // Undo directly via controller history (bypassing keydown) so p1's text reverts and redo stack is populated.
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    expect(blockView(editor.page(), 'p1').text).toBe('original line')

    // Now createTask finishes: it must abort instead of mutating p1 or wiping the redo stack.
    let result!: { status: string }
    await act(async () => {
      finishCreate()
      result = await convertPromise
    })
    expect(result.status).toBe('conflict')
    expect(blockView(editor.page(), 'p1').kind).toBe('paragraph')
    expect(blockView(editor.page(), 'p1').text).toBe('original line')

    // Redo stack must still be intact.
    await act(async () => {
      await editor.controller.execute({ action: 'history:redo', target: null })
    })
    expect(blockView(editor.page(), 'p1').text).toBe('original line extra')
  })

  test('overlapping Convert to task requests cancel LIFO on Cmd+Z and clean up created tasks', async () => {
    const resolvers: Array<(id: string) => void> = []
    const deleted: string[] = []
    const base = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'p1', { kind: 'paragraph', text: 'task one' }, null, { at: 'last' })
      createBlock(doc, 'p2', { kind: 'paragraph', text: 'task two' }, null, { at: 'last' })
    })
    const { editor, container } = await mount(base, {
      createTask: () =>
        new Promise<string>((resolve) => {
          resolvers.push(resolve)
        }),
      deleteTask: async (id: string) => {
        deleted.push(id)
      },
    })
    const p1El = container.querySelector<HTMLElement>('.ce-block[data-id="p1"] [contenteditable="true"]')!
    p1El.focus()

    const c1 = editor.controller.execute({
      action: 'structure:convert-to-task',
      target: {
        kind: 'caret',
        documentId: DOCUMENT,
        revision: editor.controller.getState().revision,
        unit: 'utf16',
        at: { blockId: 'p1', offset: 0 },
      },
    })
    const c2 = editor.controller.execute({
      action: 'structure:convert-to-task',
      target: {
        kind: 'caret',
        documentId: DOCUMENT,
        revision: editor.controller.getState().revision,
        unit: 'utf16',
        at: { blockId: 'p2', offset: 0 },
      },
    })
    await waitFor(() => (resolvers.length === 2 ? true : null))

    // Two Cmd+Z presses cancel both pending conversions LIFO without undoing page edits.
    await act(async () => {
      p1El.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }))
      p1El.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }))
    })

    let r1!: { status: string }
    let r2!: { status: string }
    await act(async () => {
      resolvers[0]!('created-1')
      resolvers[1]!('created-2')
      ;[r1, r2] = await Promise.all([c1, c2])
    })
    expect(r1.status).toBe('refused')
    expect(r2.status).toBe('refused')
    expect(blockView(editor.page(), 'p1').kind).toBe('paragraph')
    expect(blockView(editor.page(), 'p2').kind).toBe('paragraph')
    expect(deleted.sort()).toEqual(['created-1', 'created-2'])
  })
})
