// SOURCING: bun:test with the workspace render harness (test/workspace) and installFakeTheorem behind
// window.fetch (the Documents v2 create and the block registration), as program-annotations.test does.
//
// The Documents chip of an open canvas makes a page note, not text kept in the layout, and an empty one is
// ready to write in as soon as it is selected.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { ReactFlowProvider } from '@xyflow/react'
import { act } from 'react'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { useProgramDoc } from '@/lib/program/store'
import registrationJson from '../../../packages/document-engine/fixtures/blocks-registration.json'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { StartPanel } from './start-panel'

const page = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM
beforeAll(() => page.setURL('http://localhost:3000'))
afterAll(() => page.setURL('about:blank'))

let restore: (() => void) | undefined
afterEach(() => {
  cleanup()
  restore?.()
  restore = undefined
})

function serve({ fail = false } = {}) {
  let made = 0
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/blocks': () => registrationJson,
    'GET /api/program/v1/starters': () => ({ starters: [] }),
    'POST /api/documents/v2/documents': () => {
      if (fail) return new Response('no', { status: 500 })
      made += 1
      return {
        document: {
          documentId: `doc:${made}`,
          title: 'Untitled note',
          revision: { position: 1, contentDigest: 'sha256:1' },
          origin: { kind: 'user_authored' },
        },
      }
    },
  })
}

const openCanvas = () =>
  useProgramDoc.getState().open(
    {
      node_id: 'program',
      content_id: 'program-content',
      program: { name: 'Price watch', nodes: [], edges: [] } as unknown as ProgramDefinition,
      layout: { notes: [] },
    },
    {},
  )

const documentsChip = (container: HTMLElement) =>
  [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Documents'))!

test('the Documents chip makes a page note the layout points at, with no text of its own', async () => {
  serve()
  openCanvas()
  const { container } = await render(
    <ReactFlowProvider>
      <StartPanel message="Start your canvas" action="Add to canvas" onAction={() => undefined} />
    </ReactFlowProvider>,
  )
  await act(async () => {
    documentsChip(container).click()
  })
  await waitFor(() => (useProgramDoc.getState().layout.notes ?? []).length === 1)
  const [note] = useProgramDoc.getState().layout.notes!
  expect(note?.documentId).toBe('doc:1')
  expect(note?.text).toBeUndefined()
})

test('a note that could not be made is not placed, and the panel says why', async () => {
  serve({ fail: true })
  openCanvas()
  const { container } = await render(
    <ReactFlowProvider>
      <StartPanel message="Start your canvas" action="Add to canvas" onAction={() => undefined} />
    </ReactFlowProvider>,
  )
  await act(async () => {
    documentsChip(container).click()
  })
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(useProgramDoc.getState().layout.notes ?? []).toHaveLength(0)
})
