import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  blockView,
  checkedFlags,
  createBlock,
  createPage,
  marksOf,
  outline,
} from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { act, useState } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { useDocumentAsks } from '@/lib/documents/ask-store'
import { buildPage } from '@/lib/pages/markdown-blocks'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import type { TaskView } from '@/lib/theorem/notes-index/tasks'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import { NotePageEditor } from './note-page-editor'
import { pageAsksKey } from './page-asks'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageEditorIn } from './page-editors'

const DOCUMENT = 'note-page-step7'
const TARGET_DOC = 'note-page-target'
const PANE = 'pane-step7'
const capabilities = pageCapabilities(
  registrationJson as unknown as RegistrationLike,
)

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
    registration: async () => registrationJson as unknown as RegistrationLike,
    csrfToken: async () => server.csrf,
  }
}

function noteOf(server: PagesServer, id = DOCUMENT): Note {
  return {
    documentId: id,
    title: 'Source Note',
    markdown: '',
    savedMarkdown: '',
    revision: { position: 1n, contentDigest: 'sha256:x' } as Note['revision'],
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable: true,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

afterEach(async () => {
  useDocumentAsks.setState({ asks: {}, threads: {} })
  cleanup()
  await closePageDocuments()
})

describe('Convert to task, Agent edit review, Move blocks, Ask Theorem & Margin notes', () => {
  test('Convert to task splits the middle line of a 3-item checklist into its own block, links sourceRef, and syncs task status', async () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(
        doc,
        'c1',
        {
          kind: 'checklist',
          text: 'Buy milk\nSend report\nCall Ada',
        },
        null,
        { at: 'last' },
      )
    })
    const server = pagesServer({ documentId: DOCUMENT, page })
    const createdTasks: Array<{
      title: string
      checked: boolean
      source: string
    }> = []
    let setLiveTasks!: (next: readonly TaskView[]) => void
    const deps = depsFor(server)

    function Harness() {
      const [tasks, setTasks] = useState<readonly TaskView[]>([])
      setLiveTasks = setTasks
      return (
        <div data-note-pane={PANE}>
          <NotePageEditor
            note={noteOf(server)}
            deps={deps}
            taskDeps={{
              tasks,
              createTask: async (input) => {
                createdTasks.push(input)
              },
            }}
          />
        </div>
      )
    }

    const { container } = await render(<Harness />)

    await waitFor(() => pageEditorIn(PANE))
    const editor = pageEditorIn(PANE)!

    // Offset 12 sits inside line 1 ("Send report", which starts at offset 9).
    await act(async () => {
      const res = await editor.controller.execute({
        action: 'structure:convert-to-task',
        target: {
          kind: 'caret',
          documentId: DOCUMENT,
          revision: editor.controller.getState().revision,
          unit: 'utf16',
          at: { blockId: 'c1', offset: 12 },
        },
      })
      expect(res.status).toBe('accepted')
    })

    expect(createdTasks).toHaveLength(1)
    expect(createdTasks[0]?.title).toBe('Send report')

    await waitFor(
      () => outline(server.doc).ordered.length === 3,
      { timeout: 5000 },
    )
    const blocks = outline(server.doc).ordered.map(([id]) =>
      blockView(server.doc, id),
    )
    expect(blocks.map((b) => b.text)).toEqual([
      'Buy milk',
      'Send report',
      'Call Ada',
    ])
    const middleId = blocks[1]!.id
    expect(createdTasks[0]?.source).toBe(`doc:${DOCUMENT}#^${middleId}`)

    // Re-render with the task now marked Done in the register -> syncs checkbox flag on `middleId` and draws chip!
    const syncedTask: TaskView = {
      id: 'task_1',
      title: 'Send report',
      status: 'Done',
      category: 'done',
      priority: 1,
      context: [],
      source: { documentId: DOCUMENT, blockId: middleId },
      occurrences: [],
    }
    await act(async () => {
      setLiveTasks([syncedTask])
    })

    const chip = await waitFor(() =>
      container.querySelector<HTMLButtonElement>(
        `button.note-task-chip[data-task-block="${middleId}"]`,
      ),
    )
    expect(chip.textContent).toBe('Done')
    await waitFor(
      () => checkedFlags(blockView(server.doc, middleId))[0] === true,
      { timeout: 5000 },
    )
  })

  test('Agent edit badge opens AgentEditReview diff dialog and Undo reverts only that block', async () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(
        doc,
        'p1',
        { kind: 'paragraph', text: 'Human intro' },
        null,
        { at: 'last' },
      )
      createBlock(
        doc,
        'p2',
        { kind: 'paragraph', text: 'Agent rewrote this paragraph' },
        null,
        { at: 'last' },
      )
    })
    const server = pagesServer({ documentId: DOCUMENT, page })
    const { container } = await render(
      <NotePageEditor
        note={noteOf(server)}
        deps={depsFor(server)}
        agentEditsOverride={[
          {
            blockId: 'p2',
            actorId: 'agent:claude',
            before: 'Original human draft',
            after: 'Agent rewrote this paragraph',
          },
        ]}
      />,
    )

    const badge = await waitFor(() =>
      container.querySelector<HTMLButtonElement>(
        'button.note-agent-badge[data-agent-block="p2"]',
      ),
    )
    await act(async () => {
      badge.click()
    })

    const dialog = await waitFor(() =>
      document.querySelector<HTMLElement>('[data-agent-review="p2"]'),
    )
    expect(dialog.textContent).toContain('Agent')
    const undoBtn = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === 'Undo')!
    await act(async () => {
      undoBtn.click()
    })

    await waitFor(() => server.textOf('p2') === 'Original human draft', {
      timeout: 5000,
    })
    expect(server.textOf('p1')).toBe('Human intro')
  })

  test('Turn into Page and Move to… transfer blocks cleanly and leave canonical links behind', async () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(
        doc,
        'p1',
        { kind: 'paragraph', text: 'Keep here' },
        null,
        { at: 'last' },
      )
      createBlock(
        doc,
        'p2',
        { kind: 'paragraph', text: 'Spin out project\nSecond line' },
        null,
        { at: 'last' },
      )
      createBlock(
        doc,
        'p3',
        { kind: 'paragraph', text: 'Move me to archive' },
        null,
        { at: 'last' },
      )
    })
    const server = pagesServer({ documentId: DOCUMENT, page })
    const targetServer = pagesServer({
      documentId: TARGET_DOC,
      page: seedPage('t1', 'Existing target'),
    })
    const targetDeps = depsFor(targetServer)

    let createdSpecs: readonly BlockSpec[] = []
    const openedNotes: string[] = []

    await render(
      <div data-note-pane={PANE}>
        <NotePageEditor
          note={noteOf(server)}
          deps={depsFor(server)}
          moveDeps={{
            createPageNote: async (specs) => {
              createdSpecs = specs
              const built = buildPage('new-actor', specs, capabilities)
              return {
                ...noteOf(pagesServer({ documentId: 'doc-spun', page: built }), 'doc-spun'),
                title: 'Spin out project',
              }
            },
            targetPageDeps: (id) => (id === TARGET_DOC ? targetDeps : undefined),
            openCreatedNote: (id) => void openedNotes.push(id),
          }}
        />
      </div>,
    )

    const editor = await waitFor(() => pageEditorIn(PANE))

    // 1. Turn block `p2` into its own Page.
    await act(async () => {
      const res = await editor.controller.execute({
        action: 'structure:turn-into-page',
        target: {
          kind: 'block',
          documentId: DOCUMENT,
          revision: editor.controller.getState().revision,
          unit: 'utf16',
          blockIds: ['p2'],
        },
      })
      expect(res.status).toBe('accepted')
    })

    expect(createdSpecs).toMatchObject([
      { kind: 'heading', text: 'Spin out project', attrs: { level: 1 } },
      { kind: 'paragraph', text: 'Second line' },
    ])
    expect(openedNotes).toEqual(['doc-spun'])

    // 2. Move block `p3` into existing `TARGET_DOC`.
    await act(async () => {
      const res = await editor.controller.execute({
        action: 'structure:move-to-note',
        target: {
          kind: 'block',
          documentId: DOCUMENT,
          revision: editor.controller.getState().revision,
          unit: 'utf16',
          blockIds: ['p3'],
        },
        args: { into: { documentId: TARGET_DOC, title: 'Archive' } },
      })
      expect(res.status).toBe('accepted')
    })

    await waitFor(
      () =>
        outline(targetServer.doc).ordered.some(
          ([id]) => blockView(targetServer.doc, id).text === 'Move me to archive',
        ),
      { timeout: 5000 },
    )

    await waitFor(
      () => {
        const texts = outline(server.doc).ordered.map(
          ([id]) => blockView(server.doc, id).text,
        )
        return texts.includes('Spin out project') && texts.includes('Archive')
      },
      { timeout: 5000 },
    )

    const liveSource = outline(server.doc).ordered.map(([id]) => ({
      id,
      view: blockView(server.doc, id),
      marks: marksOf(server.doc, id),
    }))
    expect(liveSource.map((b) => b.view.text)).toEqual([
      'Keep here',
      'Spin out project',
      'Archive',
    ])
    expect(liveSource[1]?.marks).toContainEqual({
      name: 'link',
      value: '/notes/doc-spun',
      start: 0,
      end: 16,
    })
    expect(liveSource[2]?.marks).toContainEqual({
      name: 'link',
      value: `/notes/${TARGET_DOC}`,
      start: 0,
      end: 7,
    })
  })

  test('Ask Theorem and Add note open PageAskPopover and render saved margin notes alongside the page', async () => {
    const server = pagesServer({
      documentId: DOCUMENT,
      page: seedPage('p1', 'Important claim to verify'),
    })
    const { container } = await render(
      <div data-note-pane={PANE}>
        <NotePageEditor
          note={noteOf(server)}
          deps={depsFor(server)}
          projectIdOverride="proj-ask"
        />
      </div>,
    )

    const editor = await waitFor(() => pageEditorIn(PANE))
    // Slash menu includes `insert:ask`.
    expect(
      editor.controller
        .describeActions(null)
        .some((a) => a.id === 'insert:ask' && a.enabled),
    ).toBe(true)

    // Selection range offers `reference:ask` and `reference:margin-note`.
    const rangeTarget = {
      kind: 'range' as const,
      documentId: DOCUMENT,
      revision: editor.controller.getState().revision,
      unit: 'utf16' as const,
      start: { blockId: 'p1', offset: 0 },
      end: { blockId: 'p1', offset: 15 },
    }
    const refActions = editor.controller
      .describeActions(rangeTarget)
      .filter((a) => a.group === 'reference')
      .map((a) => a.id)
    expect(refActions).toEqual(['reference:ask', 'reference:margin-note'])

    await act(async () => {
      const res = await editor.controller.execute({
        action: 'reference:margin-note',
        target: rangeTarget,
      })
      expect(res.status).toBe('accepted')
    })

    const textarea = await waitFor(() =>
      document.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Note on this passage"]',
      ),
    )
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(textarea, 'Check citation #4')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const addBtn = Array.from(
      document.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === 'Add note')!
    await act(async () => {
      addBtn.click()
    })

    const marginAside = await waitFor(() =>
      container.querySelector<HTMLElement>('aside[aria-label="Margin notes"]'),
    )
    expect(marginAside.textContent).toContain('Check citation #4')
    expect(marginAside.textContent).toContain('Important claim')
    expect(
      useDocumentAsks.getState().asks[pageAsksKey(DOCUMENT)]?.length,
    ).toBe(1)
  })
})
