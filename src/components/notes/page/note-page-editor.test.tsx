import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, createBlock, outline, pageCapabilities } from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import { isPageNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NOTE_VARIANTS, NotePageEditor, noteVariants } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { NOTE_KINDS, NOTE_KIND_TOOLS } from './kind-tools'
import type { NoteKindTool, NoteKindToolRegistry } from './kind-tools'
import { pageEditorIn } from './page-editors'
import type { PageSlice } from './page-headings'

const DOCUMENT = 'note-page-ui'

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

function noteOf(server: PagesServer, editable = true): Note {
  return {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: 'Body',
    revision: { position: 1n, contentDigest: 'sha256:x' },
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

const contentOf = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('.ce-block [contenteditable]')

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

describe('the Notes page editor', () => {
  test('a note made of page bytes is a page note; Markdown-era bytes are not', () => {
    expect(isPageNote({ canonical: A.save(seedPage()) })).toBe(true)
    expect(isPageNote({ canonical: new TextEncoder().encode('not a page') })).toBe(
      false,
    )
    expect(isPageNote({ canonical: undefined })).toBe(false)
  })

  test('draws the page with the Editorcn controls, and typing reaches the server', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const { container } = await render(
      <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />,
    )
    const content = await waitFor(() => contentOf(container))
    expect(content.textContent).toBe('Body')
    expect(content.getAttribute('contenteditable')).toBe('true')
    expect(container.querySelector('.ec-root')).not.toBeNull()

    await act(async () => {
      content.textContent = 'Body, typed'
      content.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await waitFor(() => server.textOf('p1') === 'Body, typed', {
      timeout: 5000,
    })
  })

  test('a note the person may not edit is drawn read-only', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const { container } = await render(
      <NotePageEditor note={noteOf(server, false)} deps={depsFor(server)} />,
    )
    await waitFor(() => container.querySelector('.ce-block'))
    expect(
      contentOf(container)?.getAttribute('contenteditable') ?? 'false',
    ).toBe('false')
  })
})

describe('what a note offers', () => {
  const NEW = ['callout', 'toggle', 'math', 'mermaid', 'attachment', 'bookmark']
  const registration = registrationJson as unknown as RegistrationLike

  test('every kind this server declares', () => {
    expect(noteVariants(pageCapabilities(registration, NOTE_KINDS))).toEqual([...NOTE_VARIANTS])
  })

  test('a server without the newer kinds offers none of them, and keeps a diagram as a code block', () => {
    const older = { ...registration, blocks: registration.blocks.filter((block) => !NEW.includes(block.kind)) }
    const offered = noteVariants(pageCapabilities(older, NOTE_KINDS))
    expect(offered.filter((variant) => NEW.includes(variant.kind))).toEqual([])
    expect(offered.find((variant) => variant.id === 'diagram')).toMatchObject({
      kind: 'code',
      tool: 'pageCode',
      data: { language: 'mermaid' },
    })
    expect(offered.some((variant) => variant.id === 'image')).toBe(true)
  })
})

const PANE = 'registered-insert'
const STATUS = 'status_card'

class StatusCard {
  static get isReadOnlySupported() {
    return true
  }

  constructor(private readonly input: { data: { attrs: { status?: string } } }) {}

  render() {
    const card = document.createElement('div')
    card.dataset.testStatusCard = ''
    card.textContent = this.input.data.attrs.status ?? ''
    return card
  }

  save() {
    return this.input.data
  }
}

const statusTool: NoteKindTool = {
  settings: () => ({ class: StatusCard }),
  insert: { label: 'Status card', keywords: ['statuscard'], attrs: { status: 'Draft' } },
}

const toolRegistry: NoteKindToolRegistry = {
  ...NOTE_KIND_TOOLS,
  [STATUS]: statusTool,
  unknown_widget: statusTool,
  projection_widget: { settings: statusTool.settings },
  required_widget: { ...statusTool, insert: { label: 'Missing required field', attrs: {} } },
  derived_widget: { ...statusTool, insert: { label: 'Protected field', attrs: { status: 'Draft', derived: 'x' } } },
  wrong_value_widget: { ...statusTool, insert: { label: 'Invalid field type', attrs: { status: 3 } } },
}

const registration: RegistrationLike = {
  blocks: [
    ...registrationJson.blocks,
    ...[STATUS, 'data_only_widget', 'projection_widget', 'required_widget', 'derived_widget', 'wrong_value_widget']
      .map((kind) => ({
        kind,
        textBearing: false,
        inlineTools: [],
        conversion: [],
        dataSchema: { fields: [
          { name: 'status', class: 'editable', value: 'text', required: true },
          { name: 'derived', class: 'derived', value: 'text' },
        ] },
      })),
  ],
}

async function mountRegisteredTools(slice?: PageSlice, editable = true) {
  const server = pagesServer({
    documentId: DOCUMENT,
    page: A.change(seedPage('p1', 'Outside section'), (doc) => {
      createBlock(doc, 'h1', { kind: 'heading', text: 'Section', attrs: { level: 1 } }, null, { at: 'last' })
      createBlock(doc, 'p2', { kind: 'paragraph', text: '' }, null, { at: 'last' })
      createBlock(doc, 'h2', { kind: 'heading', text: 'Next section', attrs: { level: 1 } }, null, { at: 'last' })
    }),
  })
  const deps: PageDocumentDeps = { ...depsFor(server), registration: async () => registration, kindTools: toolRegistry }
  const { container } = await render(
    <div data-note-pane={PANE}>
      <NotePageEditor note={noteOf(server, editable)} deps={deps} slice={slice} />
    </div>,
  )
  const editor = await waitFor(() => pageEditorIn(PANE))
  return { container, editor, server }
}

describe('registered tools in mounted Page editors', () => {
  test.each([
    { profile: 'whole page', slice: undefined },
    { profile: 'embedded section', slice: { heading: 'Section', headingBlockId: 'h1' } },
  ])('$profile offers and inserts the registered custom block', async ({ slice }) => {
    const { container, editor, server } = await mountRegisteredTools(slice)
    const action = editor.controller.describeActions(null).find(({ id }) => id === `insert:${STATUS}`)
    expect(action).toMatchObject({ label: 'Status card', enabled: true, keywords: ['statuscard'] })

    const line = await waitFor(() => container.querySelector<HTMLElement>('[data-id="p2"] [contenteditable="true"]'))
    await act(async () => {
      line.focus()
      line.textContent = '/statuscard'
      const selection = document.getSelection()!
      const range = document.createRange()
      range.selectNodeContents(line)
      range.collapse(false)
      selection.removeAllRanges()
      selection.addRange(range)
      line.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const option = await waitFor(() => Array.from(document.querySelectorAll('[role="option"]'))
      .find((entry) => entry.textContent.trim() === 'Status card'))
    expect(option).toBeTruthy()
    await act(async () => {
      line.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    const rendered = await waitFor(() => container.querySelector('[data-test-status-card]'))
    expect(rendered.textContent).toBe('Draft')
    const id = rendered.closest<HTMLElement>('.ce-block')!.dataset.id!
    await waitFor(() => outline(server.doc).ordered.some(([blockId]) => blockId === id), { timeout: 5000 })
    expect(blockView(server.doc, id)).toMatchObject({ kind: STATUS, attrs: { status: 'Draft' } })
    expect(outline(server.doc).ordered.map(([blockId]) => blockId)).toEqual(['p1', 'h1', id, 'h2'])
  })

  test('refuses unavailable kinds without changing the page', async () => {
    const { editor, server } = await mountRegisteredTools()
    const unavailable = ['unknown_widget', 'data_only_widget', 'projection_widget', 'required_widget', 'derived_widget', 'wrong_value_widget']
    const heads = A.getHeads(editor.page())
    const actionIds = editor.controller.describeActions(null).map(({ id }) => id)
    for (const kind of unavailable) {
      const action = `insert:${kind}`
      expect(actionIds).not.toContain(action)
      expect(await editor.controller.execute({ action, target: null })).toMatchObject({ status: 'refused' })
    }
    expect(A.getHeads(editor.page())).toEqual(heads)
    expect(server.applied).toEqual([])
  })

  test('refuses the registered insertion on a read-only page', async () => {
    const { editor, server } = await mountRegisteredTools(undefined, false)
    const action = `insert:${STATUS}`
    const heads = A.getHeads(editor.page())
    expect(editor.controller.describeActions(null).find(({ id }) => id === action)).toMatchObject({ enabled: false })
    expect(await editor.controller.execute({ action, target: null })).toMatchObject({ status: 'refused', reason: 'read-only' })
    expect(A.getHeads(editor.page())).toEqual(heads)
    expect(server.applied).toEqual([])
  })
})
