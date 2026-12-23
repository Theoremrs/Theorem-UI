// SOURCING: bun:test over happy-dom with the workspace render harness (test/workspace), the Documents v2 fake (blocks/fake-vault) behind the real SDK client with a GraphQL route for the Data door's dataView, and the editor's own plugin list (noteEditorPlugins) to reach its view, as blocks/block-views.test.tsx does. The lanes' plugins are each tested in their own files; this checks that the note editor loads them. NP-AI-01, NP-QUERY-06, NP-TASK-04, NP-MEDIA-02, NP-MEDIA-03
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { Plugin } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { act } from 'react'
import { agentEditsKey } from '@/lib/theorem/notes-index/ai'
import { fetchNote } from '@/lib/theorem/notes'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { fakeVault } from './blocks/fake-vault'
import { agentEditsKey as agentEditsPluginKey } from './editor-plugins/agent-edits'
import { theoremLinkApi } from './editor/link-api'
import { highlightBlockPlugin } from './media/highlight-blocks'
import { mediaPastePlugin } from './media/media-paste'
import { NoteEditor, noteEditorPlugins } from './note-editor'
import * as engineNote from './engine/engine-note'
import { useBlockRegistry } from './blocks/registry'
import {
  QUERY_BLOCK,
  queryBlockMarkdown,
  registerQueryBlock,
} from './queries/query-block'
import { taskLiveKey } from './tasks/task-live-plugin'

// These are the Markdown editor's lanes (the artifact/legacy surface). An
// ordinary note now opens in the block editor, so this file keeps the Markdown
// path explicitly rather than depending on a note's canonical layout.
const markdownLanes = spyOn(engineNote, 'isEngineNote').mockReturnValue(false)
const original = { ...theoremLinkApi }
let uninstallQuery: () => void = () => undefined
let pageFetch: typeof window.fetch
beforeAll(() => {
  pageFetch = window.fetch
  ;(
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL('http://localhost:3000/')
  Object.assign(theoremLinkApi, {
    resolve: async () => ({ candidates: [] }),
    vaultPathOf: async () => undefined,
    documentIdOf: async () => undefined,
    backlinks: async () => [],
    outline: async () => [],
    open: () => undefined,
  })
  // The app installs it at start; a run that has not loaded the app installs it here.
  if (!useBlockRegistry.getState().blocks.has(QUERY_BLOCK.id))
    uninstallQuery = registerQueryBlock()
})
afterAll(() => {
  markdownLanes.mockRestore()
  Object.assign(theoremLinkApi, original)
  uninstallQuery()
})
afterEach(async () => {
  await cleanup()
  window.fetch = pageFetch
})

/** Every editor view the note editor makes. */
const views: EditorView[] = []
beforeAll(() => {
  noteEditorPlugins.push(
    $prose(
      () =>
        new Plugin({
          view: (view) => {
            views.push(view)
            return { destroy: () => void views.splice(views.indexOf(view), 1) }
          },
        }),
    ),
  )
})

/** The GraphQL bodies sent, for the Data door's saved query runs. */
const sent: Array<{ query?: string; variables?: Record<string, unknown> }> = []

/**
 * The notes in the Documents fake, and Theorem's /graphql (outside `/api/`,
 * which the fake leaves alone) answering the Data door's saved queries.
 */
function serve(notes: Record<string, string>) {
  fakeVault(notes).install()
  const inner = window.fetch
  window.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      if (new URL(request.url).pathname !== '/graphql')
        return inner(input, init)
      sent.push(await request.json())
      return Response.json({
        data: { dataViews: [], dataView: { records: [] } },
      })
    },
    { preconnect: inner.preconnect },
  )
}

test('the note editor loads the media, agent edit and task plugins', async () => {
  expect(noteEditorPlugins).toContain(highlightBlockPlugin)
  expect(noteEditorPlugins).toContain(mediaPastePlugin)
  serve({ a: '# A\n\nFirst line.\n' })
  const note = await fetchNote('a')
  const pane = await render(<NoteEditor note={note} />)
  const editor = await waitFor(() =>
    pane.container.querySelector('.ProseMirror'),
  )
  const view = views.find((v) => v.dom === editor)!
  const keys = view.state.plugins.map((p) => p.spec.key)
  expect(keys).toContain(agentEditsPluginKey)
  expect(keys).toContain(taskLiveKey)
})

test('NP-AI-01: a block the agent changed shows Review and Undo; Review shows the change and its Undo puts the block back', async () => {
  serve({ a: '# A\n\nFirst line.\n\nThe agent wrote this.\n' })
  const note = await fetchNote('a')
  const pane = await render(<NoteEditor note={note} />)
  const editor = await waitFor(() =>
    pane.container.querySelector('.ProseMirror'),
  )
  await waitFor(() => editor.textContent.includes('The agent wrote this.'))
  // The fake keeps no provenance, so the read is answered here once the
  // editor's own read has settled.
  const key = agentEditsKey('a')
  await waitFor(() => {
    const status = pane.queryClient.getQueryState(key)?.status
    return status === 'success' || status === 'error'
  })
  await act(async () =>
    pane.queryClient.setQueryData(key, {
      order: ['h', 'p1', 'p2'],
      edits: [
        {
          blockId: 'p2',
          actorId: 'agent:theorem',
          after: 'The agent wrote this.',
          before: 'I wrote this.',
        },
      ],
    }),
  )
  const bar = await waitFor(() =>
    pane.container.querySelector('[data-agent-edit-bar="p2"]'),
  )
  await act(async () =>
    bar
      .querySelector<HTMLButtonElement>('[aria-label="Review the agent edit"]')!
      .click(),
  )
  const review = await waitFor(() =>
    document.querySelector('[data-agent-review="p2"]'),
  )
  const undo = [...review.querySelectorAll('button')].find(
    (b) => b.textContent === 'Undo',
  )!
  await act(async () => undo.click())
  await waitFor(() => editor.textContent.includes('I wrote this.'))
  expect(editor.textContent).not.toContain('The agent wrote this.')
  expect(document.querySelector('[data-agent-review]')).toBeNull()
})

test('NP-QUERY-06: a query block in a note runs for that note', async () => {
  sent.length = 0
  serve({
    a: `# A\n\n${queryBlockMarkdown({ id: 'q-books', title: 'Books' })}\n`,
  })
  const note = await fetchNote('a')
  await render(<NoteEditor note={note} />)
  const runs = () =>
    sent.filter((b) => b.query?.includes('dataView(')).map((b) => b.variables)
  await waitFor(() => runs().length > 0)
  expect(runs().at(-1)).toMatchObject({ id: 'q-books', this: 'note:a' })
})
