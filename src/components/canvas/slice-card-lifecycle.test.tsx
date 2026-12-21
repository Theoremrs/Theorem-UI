// SOURCING: bun:test over happy-dom with the workspace render harness and the Files and Documents v2 fake
// (notes/blocks/fake-vault) behind the real SDK client; the card is the real NoteNodeView over the real editor.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { ReactFlowProvider } from '@xyflow/react'
import type { NodeProps } from '@xyflow/react'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { blockView, outline } from '@theorem/automerge-editorjs'
import { cardTarget } from '@/components/notes/blocks/card-target'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { closeEngineDocuments, openEngineDocument } from '@/components/notes/engine/document'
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

const B = '# B\n\n## Setup\n\nSetup steps are short.\n\n## Use\n\nRun the thing.\n'

/** A selected card on `ref`, in edit mode, once its editor has drawn the section. */
async function editingCard(ref: string, editables = 2) {
  let bound = ref
  const view = await render(
    <ReactFlowProvider>
      <NoteNodeView
        {...({
          id: 'c',
          data: { documentId: ref, onBindTarget: (next: string) => (bound = next) },
          selected: true,
        } as unknown as NodeProps<NoteNode>)}
      />
    </ReactFlowProvider>,
  )
  await act(async () => {
    useCanvasView.setState({ editing: 'c' })
  })
  await waitFor(() => view.container.querySelector('[data-note-page][aria-busy="false"]'))
  await waitFor(() => view.container.querySelectorAll('[contenteditable="true"]').length >= editables)
  return { view, bound: () => bound }
}

test('a section removed while its card is being edited says so, and the card edits again when the section comes back', async () => {
  const restore = fakeVault({ b: B }, { pages: true }).install()
  try {
    const { view, bound } = await editingCard('b#Setup')
    await waitFor(() => bound().includes('^'))
    const rootId = cardTarget(bound()).slice!.headingBlockId!
    const doc = await openEngineDocument('b')

    await act(async () => {
      doc.session.trashBlock(rootId)
    })
    await waitFor(() => view.container.querySelector('[data-slice-missing]'))
    expect(view.container.querySelectorAll('[contenteditable="true"]').length).toBe(0)

    await act(async () => {
      doc.session.restoreBlock(rootId)
    })
    await waitFor(() => view.container.querySelectorAll('[contenteditable="true"]').length >= 2)
    expect(view.container.querySelector('[data-slice-missing]')).toBeNull()
    expect(view.container.textContent).toContain('Setup steps are short.')
  } finally {
    restore()
  }
}, 30000)

test('a block removed while its card is being edited says so, and the card edits again when it comes back', async () => {
  const restore = fakeVault({ b: B }, { pages: true }).install()
  try {
    const doc = await openEngineDocument('b')
    const line = outline(doc.session.doc)
      .ordered.map(([id]) => id)
      .find((id) => blockView(doc.session.doc, id).text === 'Setup steps are short.')!
    const { view } = await editingCard(`b#^${line}`, 1)

    await act(async () => {
      doc.session.trashBlock(line)
    })
    await waitFor(() => view.container.querySelector('[data-slice-missing]'))
    expect(view.container.querySelectorAll('[contenteditable="true"]').length).toBe(0)

    await act(async () => {
      doc.session.restoreBlock(line)
    })
    await waitFor(() => view.container.querySelectorAll('[contenteditable="true"]').length >= 1)
    expect(view.container.querySelector('[data-slice-missing]')).toBeNull()
  } finally {
    restore()
  }
}, 30000)
