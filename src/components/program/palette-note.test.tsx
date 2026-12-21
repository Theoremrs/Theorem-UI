// SOURCING: bun:test with the workspace render harness (test/workspace) and installFakeTheorem behind
// window.fetch (the Documents v2 create and the block registration), as program-annotations.test does.
//
// The two ways a program canvas gets a new note from a menu rather than from the layout: the palette's
// Text card, and a link, document or file picked into the canvas. Each makes a page note the layout points at.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { ReactFlowProvider } from '@xyflow/react'
import { act } from 'react'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { SharedCanvasProvider } from '@/components/canvas-host/shared-canvas-host'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { useProgramDoc } from '@/lib/program/store'
import registrationJson from '../../../packages/document-engine/fixtures/blocks-registration.json'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { Palette, usePalette } from './palette'
import { ProgramCanvas } from './program-canvas'
import { useWorkbenchUi } from './workbench-ui'

const page = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM
beforeAll(() => page.setURL('http://localhost:3000'))
afterAll(() => page.setURL('about:blank'))

let restore: (() => void) | undefined
afterEach(() => {
  cleanup()
  usePalette.getState().close()
  restore?.()
  restore = undefined
})

function serve({ fail = false } = {}) {
  let made = 0
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/blocks': () => registrationJson,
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
      program: { name: 'Price watch', nodes: [], edges: [], metadata: {} } as unknown as ProgramDefinition,
      layout: { notes: [] },
    },
    {},
  )

const notes = () => useProgramDoc.getState().layout.notes ?? []

test('the palette\'s Text card makes a page note at the place it was opened, and closes', async () => {
  serve()
  openCanvas()
  const { container } = await render(
    <ReactFlowProvider>
      <Palette />
    </ReactFlowProvider>,
  )
  await act(async () => {
    usePalette.getState().openAt({ x: 40, y: 60 }, { x: 120, y: 140 })
  })
  const card = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[cmdk-item]')].find((item) => item.textContent.includes('Text card')),
  )
  await act(async () => {
    card.click()
  })
  await waitFor(() => notes().length === 1)
  expect(notes()[0]).toMatchObject({ documentId: 'doc:1', x: 40, y: 60, width: 280, height: 150 })
  expect(notes()[0]?.text).toBeUndefined()
  expect(usePalette.getState().anchor).toBeUndefined()
  void container
})

test('a link picked into a program canvas becomes a page note the layout points at', async () => {
  serve()
  openCanvas()
  await render(
    <SharedCanvasProvider>
      <div style={{ width: 960, height: 600 }}>
        <ProgramCanvas extras={{}} />
      </div>
    </SharedCanvasProvider>,
  )
  await act(async () => {
    useWorkbenchUi.getState().requestBlockPick('link')
  })
  const input = await waitFor(() => document.querySelector<HTMLInputElement>('input[aria-label="Address"]'))
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    set.call(input, 'https://example.com/glaze')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    input.form!.requestSubmit()
  })
  await waitFor(() => notes().length === 1)
  expect(notes()[0]?.documentId).toBe('doc:1')
  expect(notes()[0]?.text).toBeUndefined()
})
