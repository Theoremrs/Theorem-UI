// SOURCING: bun:test over happy-dom with the workspace render harness (test/workspace: a QueryClient and the act-wrapped root, as note-toolbox.test.tsx renders NoteEditor), the Documents v2 fake (fake-vault) behind the real SDK client, loro-crdt to read what was stored, and the editor's own plugin list (noteEditorPlugins) to reach the editors' views.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { $prose } from '@milkdown/kit/utils'
import { Plugin } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { ReactFlowProvider } from '@xyflow/react'
import type { NodeProps } from '@xyflow/react'
import type { NoteNode } from '@/components/canvas/note-node'
import { LoroDoc } from 'loro-crdt/base64'
import { act } from 'react'
import type { ReactNode } from 'react'
import { NoteNodeView } from '@/components/canvas/note-node'
import { useCanvasView } from '@/components/canvas/canvas-view'
import { withNotesExtension } from '@/lib/objects/classes'
import type { ObjectClass } from '@/lib/objects/classes'
import { isBlockDoc, readBlocks } from '@/lib/theorem/note-blocks'
import { fetchNote, noteKey } from '@/lib/theorem/notes'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { NoteLinksContext, theoremLinkApi } from '../editor/link-api'
import type { LinkApi } from '../editor/link-api'
import { NoteEditor, noteEditorPlugins } from '../note-editor'
import { cardTarget, cardTitle } from './card-target'
import { fakeVault } from './fake-vault'
import { LinkBlock, classLinkView, linkViewOf } from './link-view'
import { moveSelection, takeBlocks } from './block-actions'
import { Transclusion } from './transclusion'

afterEach(cleanup)
beforeAll(() => {
  ;(
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL('http://localhost:3000/')
})

const B =
  '# B\n\n## Setup\n\nSetup steps are short.\n\n## Use\n\nRun the thing.\n'

/** The note editor reads its links from the one Theorem API, so the vault's lookups are set on it for these tests. */
const original = { ...theoremLinkApi }
const stubs = {
  resolve: async (target: string) =>
    target === 'B'
      ? { path: 'B.md', entryId: 'doc:b', candidates: [] }
      : { candidates: [] },
  vaultPathOf: async (id: string) => (id === 'b' ? 'B.md' : undefined),
  documentIdOf: async (r: { entryId?: string }) =>
    r.entryId?.replace(/^doc:/, ''),
  backlinks: async () => [],
  outline: async () => [],
  open: () => undefined,
}
const api: LinkApi = theoremLinkApi
beforeAll(() => {
  Object.assign(theoremLinkApi, stubs)
})
afterAll(() => {
  Object.assign(theoremLinkApi, original)
})

const within = (children: ReactNode, documentId = 'a') => (
  <NoteLinksContext value={{ api, documentId }}>{children}</NoteLinksContext>
)

/** Every editor view the note editor makes, through the plugin list it exposes. */
const views: EditorView[] = []
const spy = $prose(
  () =>
    new Plugin({
      view: (view) => {
        views.push(view)
        return {
          destroy: () => void views.splice(views.indexOf(view), 1),
        }
      },
    }),
)
beforeAll(() => {
  noteEditorPlugins.push(spy)
})

const typeAtEndOf = async (view: EditorView, text: string) => {
  await act(async () => {
    let end = 0
    view.state.doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes('Setup steps'))
        end = pos + node.nodeSize
    })
    view.dispatch(view.state.tr.insertText(text, end))
  })
}

// ---- NP-MODEL-01 UI -----------------------------------------------------

test('NP-MODEL-01 UI: opening a legacy note writes its blocks once and leaves its text alone', async () => {
  const vault = fakeVault({ b: B })
  vault.install()
  const note = await fetchNote('b')
  const pane = await render(within(<NoteEditor note={note} />, 'b'))
  await waitFor(() => vault.log.some((entry) => entry.kind === 'revise'))
  const doc = LoroDoc.fromSnapshot(vault.notes.get('b')!.bytes)
  expect(isBlockDoc(doc)).toBe(true)
  expect(vault.markdown('b')).toBe(B)
  const ids = readBlocks(doc).map((block) => block.id)
  expect(new Set(ids).size).toBe(ids.length)
  // Opening the same note again changes nothing.
  await act(async () => pane.root.unmount())
  const again = await fetchNote('b')
  await render(within(<NoteEditor note={again} />, 'b'))
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
  expect(vault.log.filter((entry) => entry.kind === 'revise')).toHaveLength(1)
  expect(
    readBlocks(LoroDoc.fromSnapshot(vault.notes.get('b')!.bytes)).map(
      (b) => b.id,
    ),
  ).toEqual(ids)
})

// ---- NP-BLOCK-02 ----------------------------------------------------------

test("NP-BLOCK-02: B's Setup block embedded in A is edited in place, and B shows the edit after a reload", async () => {
  const vault = fakeVault(
    { a: '# A\n\n![[B#Setup]]\n', b: B },
    { blocks: ['a', 'b'] },
  )
  vault.install()
  const note = await fetchNote('a')
  const pane = await render(within(<NoteEditor note={note} />))
  const embedded = await waitFor(() =>
    pane.container.querySelector('.note-transclusion .ProseMirror'),
  )
  await waitFor(() => embedded.textContent.includes('Setup steps are short.'))
  const nested = views.find((view) => view.dom === embedded)!
  const revision = vault.notes.get('b')!.position
  await typeAtEndOf(nested, ' Edited here.')
  await waitFor(() => vault.log.some((entry) => entry.kind === 'transact'), {
    timeout: 4000,
  })
  const wrote = vault.log.filter((entry) => entry.kind === 'transact')
  expect(wrote.map((entry) => entry.documents)).toEqual([['b']])
  expect(wrote[0]!.ifMatch).toContain(String(revision))
  // Neither note was saved over the other.
  expect(vault.log.filter((entry) => entry.kind === 'revise')).toHaveLength(0)
  const reloaded = await fetchNote('b')
  expect(reloaded.markdown).toContain('Setup steps are short. Edited here.')
  expect(reloaded.markdown).toContain('Run the thing.')
  expect(vault.markdown('a')).toBe('# A\n\n![[B#Setup]]\n')
})

test('NP-BLOCK-02: a note that holds itself shows the fallback, not itself', async () => {
  const vault = fakeVault({ b: B }, { blocks: ['b'] })
  vault.install()
  const pane = await render(
    within(
      <Transclusion documentId="b" fallback={<i data-testid="fallback" />} />,
      'b',
    ),
  )
  expect(
    pane.container.querySelector('[data-testid="fallback"]'),
  ).not.toBeNull()
  expect(pane.container.querySelector('.note-transclusion')).toBeNull()
})

// ---- NP-BLOCK-04 ------------------------------------------------------------

const ref = (view?: string) => ({
  kind: 'document' as const,
  id: 'b',
  title: 'B',
  settings: view ? { view } : undefined,
})

test('NP-BLOCK-04: the view buttons write settings.view, and a stored view is what is drawn', async () => {
  const vault = fakeVault({ b: B }, { blocks: ['b'] })
  vault.install()
  const written: unknown[] = []
  const pane = await render(
    within(
      <LinkBlock embed={ref('wide')} update={(next) => written.push(next)} />,
    ),
  )
  const block = await waitFor(() =>
    pane.container.querySelector('.note-link-block'),
  )
  expect(block.getAttribute('data-view')).toBe('wide')
  expect(
    pane.container
      .querySelector('button[aria-label="Show as a wide card"]')!
      .getAttribute('aria-pressed'),
  ).toBe('true')
  await act(async () => {
    pane.container
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Show as the note"]',
      )!
      .click()
  })
  expect(written).toEqual([{ ...ref('wide'), settings: { view: 'embed' } }])
  // A block stored as `embed` draws the note itself after a reload.
  const stored = await render(within(<LinkBlock embed={ref('embed')} />))
  await waitFor(() => stored.container.querySelector('.note-transclusion'))
})

test('NP-BLOCK-04: a class that links wide starts a new link to its objects wide', () => {
  const page = {
    id: 'page',
    label: 'Page',
    plural: 'Pages',
    native: 'documents',
    type: {
      name_singular: 'page',
      extensions: withNotesExtension({ extensions: {} }, { linkView: 'wide' }),
    },
  } as unknown as ObjectClass
  expect(classLinkView([page], '# Plain\n')).toBe('wide')
  const person = {
    id: 'person',
    label: 'Person',
    plural: 'People',
    type: {
      name_singular: 'person',
      extensions: withNotesExtension({ extensions: {} }, { linkView: 'embed' }),
    },
  } as unknown as ObjectClass
  expect(classLinkView([page, person], '---\nclass: Person\n---\n\nHi\n')).toBe(
    'embed',
  )
  // The link's own view wins over the class default, and a card is the floor.
  expect(linkViewOf({ view: 'card' }, 'wide')).toBe('card')
  expect(linkViewOf(undefined, 'wide')).toBe('wide')
  expect(linkViewOf(undefined, undefined)).toBe('card')
})

// ---- NP-BLOCK-05 ------------------------------------------------------------

const PAGE =
  '# Plan\n\nFirst idea, to keep.\n\nSecond idea, to move.\n\nThird idea, to keep.\n'

test('NP-BLOCK-05: Turn into Page writes the new page and the source in one transaction, with a link in place', async () => {
  const vault = fakeVault({ p: PAGE })
  vault.install()
  const { queryClient } = await render(<i />)
  queryClient.setQueryData(noteKey('p'), await fetchNote('p'))
  // The blocks as the editor has them: heading, three paragraphs; the second is selected.
  const made = await moveSelection(queryClient, {
    documentId: 'p',
    range: { from: 2, to: 2, count: 4 },
  })
  expect(
    vault.log.filter((entry) => entry.kind === 'transaction'),
  ).toHaveLength(1)
  expect(made.title).toBe('Second idea, to move.')
  expect(vault.markdown('p')).toBe(
    '# Plan\n\nFirst idea, to keep.\n\n[[Second idea, to move.]]\n\nThird idea, to keep.\n',
  )
  expect(vault.markdown(made.documentId!)).toContain('# Second idea, to move.')
})

test('NP-BLOCK-05: moving blocks to another object appends them there and links to it from their place', async () => {
  const vault = fakeVault({ p: PAGE, c: '# C\n\nHere.\n' })
  vault.install()
  const { queryClient } = await render(<i />)
  queryClient.setQueryData(noteKey('p'), await fetchNote('p'))
  await moveSelection(queryClient, {
    documentId: 'p',
    range: { from: 1, to: 2, count: 4 },
    into: 'c',
  })
  expect(vault.markdown('c')).toBe(
    '# C\n\nHere.\n\nFirst idea, to keep.\n\nSecond idea, to move.\n',
  )
  expect(vault.markdown('p')).toBe('# Plan\n\n[[C]]\n\nThird idea, to keep.\n')
  expect(
    vault.log.filter((entry) => entry.kind === 'transaction'),
  ).toHaveLength(1)
})

test('NP-BLOCK-05: the blocks that are not moved keep their bytes', () => {
  const taken = takeBlocks(PAGE, { from: 2, to: 2, count: 4 })!
  expect(taken.moved).toBe('Second idea, to move.\n')
  expect(taken.rest('[[X]]')).toBe(
    '# Plan\n\nFirst idea, to keep.\n\n[[X]]\n\nThird idea, to keep.\n',
  )
})

// ---- NP-CANVAS-02 -------------------------------------------------------------

const card = (documentId: string) =>
  ({
    id: 'card-1',
    data: { documentId },
    selected: false,
  }) as unknown as NodeProps<NoteNode>

const canvasCard = (documentId: string) => (
  <ReactFlowProvider>
    <NoteNodeView {...card(documentId)} />
  </ReactFlowProvider>
)

test('NP-CANVAS-02: a subpath card shows only that heading of the note, titled by it', async () => {
  const vault = fakeVault({ b: B }, { blocks: ['b'] })
  vault.install()
  const pane = await render(within(canvasCard('b#Setup'), 'canvas'))
  await waitFor(() =>
    pane.container.textContent.includes('Setup steps are short.'),
  )
  expect(pane.container.textContent).not.toContain('Run the thing.')
  expect(cardTarget('b#Setup')).toEqual({
    documentId: 'b',
    slice: { heading: 'Setup' },
  })
  expect(cardTarget('b#^k3x9')).toEqual({
    documentId: 'b',
    slice: { block: 'k3x9' },
  })
  expect(cardTarget('b')).toEqual({ documentId: 'b', slice: undefined })
  expect(cardTitle('B', { heading: 'Setup' })).toBe('B › Setup')
})

test('NP-CANVAS-02: a card being edited is the live note, so its edit lands in the note itself', async () => {
  const vault = fakeVault({ b: B }, { blocks: ['b'] })
  vault.install()
  useCanvasView.setState({ editing: 'card-1' })
  try {
    const pane = await render(within(canvasCard('b#Setup'), 'canvas'))
    const embedded = await waitFor(() =>
      pane.container.querySelector('.note-transclusion .ProseMirror'),
    )
    await waitFor(() => embedded.textContent.includes('Setup steps are short.'))
    const nested = views.find((view) => view.dom === embedded)!
    await typeAtEndOf(nested, ' Live.')
    await waitFor(() => vault.log.some((entry) => entry.kind === 'transact'), {
      timeout: 4000,
    })
    expect((await fetchNote('b')).markdown).toContain(
      'Setup steps are short. Live.',
    )
  } finally {
    useCanvasView.setState({ editing: undefined })
  }
})

// ---- NP-MEDIA-01: a media object embedded in a note ----------------------------

test('NP-MEDIA-01: ![[path]] of a media object is drawn by the media viewer, and a plain file is not', async () => {
  const { installFakeTheorem } = await import('@/stories/fake-theorem')
  const { EmbedBody } = await import('../editor/note-embed')
  const client = {
    workspace: { id: 'vault' },
    subscribe: () => () => undefined,
    read: async () => ({ bytes: new Uint8Array([1, 2, 3]) }),
  }
  const embedApi = {
    useVault: () => client,
    vaultPathOf: async () => undefined,
    resolve: async (target: string) => ({
      path: `Files/${target}`,
      entryId: `file:${target}`,
      candidates: [],
    }),
  } as unknown as LinkApi
  for (const [target, properties, found] of [
    ['song.mp3', { class: 'Audio' }, 'audio'],
    ['plain.txt', {}, undefined],
  ] as const) {
    const restore = installFakeTheorem({
      'GET /api/chat/v1/bootstrap': () => ({
        csrfToken: 'csrf',
        tenantId: 't',
      }),
      'GET /api/files/v1/properties': () => ({
        schema: 'theorem-files/1',
        properties,
      }),
    })
    try {
      const pane = await render(
        <NoteLinksContext value={{ documentId: 'a', api: embedApi }}>
          <EmbedBody value={target} alias={null} onResize={() => undefined} />
        </NoteLinksContext>,
      )
      if (found) await waitFor(() => pane.container.querySelector(found))
      else {
        await act(() => new Promise((resolve) => setTimeout(resolve, 200)))
        expect(pane.container.querySelector('audio')).toBeNull()
      }
    } finally {
      restore()
    }
  }
})
