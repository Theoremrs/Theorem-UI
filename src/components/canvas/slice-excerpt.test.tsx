// SOURCING: bun:test over happy-dom with the workspace render harness and the Files and Documents v2 fake
// (notes/blocks/fake-vault) behind the real SDK client; the cards are the real NoteNodeView.
//
// A card at rest shows part of a note from what the note already holds: no live document, no polling.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { ReactFlowProvider } from '@xyflow/react'
import type { NodeProps } from '@xyflow/react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { closeEngineDocuments } from '@/components/notes/engine/document'
import { useCanvasView } from './canvas-view'
import { NoteNodeView } from './note-node'
import type { NoteNode } from './note-node'

const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
afterAll(() => happyDOM.setURL('about:blank'))
afterEach(async () => {
  useCanvasView.setState({ editing: undefined })
  cleanup()
  await closeEngineDocuments()
})

const card = (id: string, ref: string, selected = false) =>
  ({ id, data: { documentId: ref }, selected }) as unknown as NodeProps<NoteNode>

const MD =
  '# B\n\n## Setup\n\nSome **bold** words and a [link](https://example.com/x).\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n## Use\n\nRun.\n'

test('a section card at rest keeps the section\'s bold, link and table, and not the next section', async () => {
  const restore = fakeVault({ b: MD }, { pages: true }).install()
  try {
    const { container } = await render(
      <ReactFlowProvider>
        <NoteNodeView {...card('c', 'b#Setup')} />
      </ReactFlowProvider>,
    )
    await waitFor(() => container.textContent.includes('bold'))
    const html = container.innerHTML
    expect(/<strong/.test(html)).toBe(true)
    expect(/<a [^>]*href="https:\/\/example.com/.test(html)).toBe(true)
    expect(/<table/.test(html)).toBe(true)
    expect(container.textContent).not.toContain('Run.')
  } finally {
    restore()
  }
}, 20000)

test('of two headings with one name, a card bound by the block id shows its own section', async () => {
  const DUP = '# Guide\n\n## Setup\n\nFirst setup section.\n\n## Setup\n\nSecond setup section.\n'
  const restore = fakeVault({ g: DUP }, { pages: true }).install()
  try {
    const { openEngineDocument } = await import('@/components/notes/engine/document')
    const { headingsOf } = await import('@/components/notes/page/page-headings')
    const doc = await openEngineDocument('g')
    const second = headingsOf(doc.session.doc).filter((heading) => heading.text === 'Setup')[1]!
    await closeEngineDocuments()
    const { container } = await render(
      <ReactFlowProvider>
        <NoteNodeView {...card('c', `g#Setup^${second.id}`)} />
      </ReactFlowProvider>,
    )
    await waitFor(() => container.textContent.includes('Second setup section.'))
    expect(container.textContent).not.toContain('First setup section.')
  } finally {
    restore()
  }
}, 20000)

test('30 cards at rest open no live document and ask the server for nothing once drawn', async () => {
  const seed: Record<string, string> = {}
  for (let i = 0; i < 30; i += 1) seed[`n${i}`] = `# N${i}\n\n## Setup\n\nSetup steps ${i}.\n\n## Use\n\nRun ${i}.\n`
  const restore = fakeVault(seed, { pages: true }).install()
  const requests: string[] = []
  const inner = window.fetch
  window.fetch = Object.assign(
    ((input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url).pathname)
      return inner(input, init)
    }) as typeof fetch,
    { preconnect: (inner as typeof fetch).preconnect },
  )
  try {
    const { container } = await render(
      <ReactFlowProvider>
        {Array.from({ length: 30 }, (_, i) => (
          <NoteNodeView key={i} {...card(`card-${i}`, `n${i}#Setup`)} />
        ))}
      </ReactFlowProvider>,
    )
    await waitFor(() => container.textContent.includes('Setup steps 29.'), { timeout: 10000 })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(requests.filter((path) => path.includes('/updates') || path.includes('/snapshot'))).toEqual([])
    requests.length = 0
    await new Promise((resolve) => setTimeout(resolve, 4600))
    expect(requests).toEqual([])
  } finally {
    window.fetch = inner
    restore()
  }
}, 30000)
