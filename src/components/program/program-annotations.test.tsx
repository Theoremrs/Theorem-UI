// SOURCING: bun:test with the workspace render harness (test/workspace) and installFakeTheorem behind
// window.fetch (the Documents v2 create and the block registration). A note on a program's canvas is a
// page document the layout points at: placing one writes the page first, and a note the layout still
// holds as text becomes a page the first time someone writes in it.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, outline } from '@theorem/automerge-editorjs'
import type { PageRoot } from '@theorem/automerge-editorjs'
import { ReactFlowProvider } from '@xyflow/react'
import type { NodeProps } from '@xyflow/react'
import { act, useEffect } from 'react'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { CanvasNote } from '@/lib/program/api'
import type { ProgramDefinition } from '@/lib/program/contracts'
import type { NoteFlowNode } from '@/lib/program/flow'
import { useProgramDoc } from '@/lib/program/store'
import { noteKey } from '@/lib/theorem/notes'
import registrationJson from '../../../packages/document-engine/fixtures/blocks-registration.json'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { NoteNodeView, usePlaceNote } from './program-annotations'

// The SDK sends to this origin; about:blank has none.
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000'))
afterAll(() => page.setURL('about:blank'))

let restore: (() => void) | undefined
afterEach(() => {
  cleanup()
  restore?.()
  restore = undefined
})

function open(notes: Array<CanvasNote> = []) {
  useProgramDoc.getState().open(
    {
      node_id: 'program',
      content_id: 'program-content',
      program: {
        name: 'Price watch',
        nodes: [],
        edges: [],
      } as unknown as ProgramDefinition,
      layout: { notes },
    },
    {},
  )
}
beforeEach(() => open())

const notes = () => useProgramDoc.getState().layout.notes ?? []

const fromBase64 = (value: string) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

/** The text of a created page's blocks, in reading order. */
function pageText(bytesBase64: string) {
  const sentPage = A.load<PageRoot>(fromBase64(bytesBase64))
  return outline(sentPage)
    .ordered.map(([id]) => blockView(sentPage, id).text)
    .join('\n')
}

/** Serves note creation, keeping each page's text; `fail` answers every create with a server error. */
function serve({ fail = false } = {}) {
  const sent: Array<string> = []
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/blocks': () => registrationJson,
    'POST /api/documents/v2/documents': async (_p, request) => {
      if (fail) return new Response('no', { status: 500 })
      const { body } = (await request.json()) as {
        body: { title: string; canonical: { bytesBase64: string } }
      }
      sent.push(pageText(body.canonical.bytesBase64))
      return {
        document: {
          documentId: `doc:${sent.length}`,
          title: body.title,
          revision: { position: 1, contentDigest: 'sha256:1' },
          origin: { kind: 'user_authored' },
        },
      }
    },
  })
  return sent
}

type Placing = ReturnType<typeof usePlaceNote>
/** Hands the hook's latest value to the test after each render. */
function Placer({ latestRef }: { latestRef: { current?: Placing } }) {
  const placing = usePlaceNote()
  useEffect(() => {
    latestRef.current = placing
  })
  return null
}

const BOX = { x: 40, y: 80, width: 240, height: 140 }

test('a placed note is a page the layout points at, primed for the card to read', async () => {
  const sent = serve()
  const placer: { current?: Placing } = {}
  const view = await render(<Placer latestRef={placer} />)
  let placed = false
  await act(async () => {
    placed = await placer.current!.place('Bring the glaze samples.', BOX)
  })
  expect(placed).toBe(true)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('Bring the glaze samples.')
  const [note] = notes()
  expect(note).toMatchObject({ ...BOX, documentId: 'doc:1' })
  expect(note?.text).toBeUndefined()
  const cached = view.queryClient.getQueryData(noteKey('doc:1'))
  expect(cached).toMatchObject({ documentId: 'doc:1' })
})

test('a note that could not be written never reaches the layout, and says why', async () => {
  serve({ fail: true })
  const placer: { current?: Placing } = {}
  await render(<Placer latestRef={placer} />)
  let placed = true
  await act(async () => {
    placed = await placer.current!.place('', BOX)
  })
  expect(placed).toBe(false)
  expect(notes()).toHaveLength(0)
  expect(placer.current!.error).toBeDefined()
})

test('a note kept as text becomes a page with that text the first time it is written in', async () => {
  const sent = serve()
  const legacy: CanvasNote = { id: 'n1', text: 'Check the kiln log.', ...BOX }
  open([legacy])
  const props = {
    id: 'n1',
    data: { note: legacy },
    selected: true,
  } as unknown as NodeProps<NoteFlowNode>
  const view = await render(
    <ReactFlowProvider>
      <NoteNodeView {...props} />
    </ReactFlowProvider>,
  )
  // Until then it is read as it was.
  expect(view.container.textContent).toContain('Check the kiln log.')
  expect(sent).toHaveLength(0)

  const card = view.container.firstElementChild!
  await act(async () => {
    card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  await waitFor(() => notes()[0]?.documentId)
  // Two double-clicks while the page is being made still make one page.
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('Check the kiln log.')
  expect(notes()[0]).toMatchObject({ id: 'n1', ...BOX, documentId: 'doc:1' })
  expect(notes()[0]?.text).toBeUndefined()
})
