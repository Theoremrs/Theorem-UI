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
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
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
})
