// SOURCING: bun:test over happy-dom with the workspace render harness, and the Files and Documents v2 fake (notes/blocks/fake-vault) behind the real SDK client.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { createBlock } from '@theorem/automerge-editorjs'
import { ReactFlowProvider } from '@xyflow/react'
import type { NodeProps } from '@xyflow/react'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import {
  cardRef,
  cardTarget,
  cardTitle,
} from '@/components/notes/blocks/card-target'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { closeEngineDocuments } from '@/components/notes/engine/document'
import { settleNote } from '@/lib/theorem/notes'
import { useCanvasView } from './canvas-view'
import { NoteNodeView } from './note-node'
import type { NoteNode } from './note-node'

const { happyDOM } = window as unknown as {
  happyDOM: { setURL: (url: string) => void }
}
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
afterAll(() => happyDOM.setURL('about:blank'))
afterEach(async () => {
  useCanvasView.setState({ editing: undefined })
  cleanup()
  await closeEngineDocuments()
})

const B =
  '# B\n\n## Setup\n\nSetup steps are short.\n\n## Use\n\nRun the thing.\n'

test('NP-CANVAS-02: a subpath card shows only that heading of the note, titled by it, and edits that slice in place', async () => {
  const restore = fakeVault({ b: B }, { pages: true }).install()
  try {
    const card = {
      id: 'card-1',
      data: { documentId: 'b#Setup' },
      selected: true,
    } as unknown as NodeProps<NoteNode>
    const { container } = await render(
      <ReactFlowProvider>
        <NoteNodeView {...card} />
      </ReactFlowProvider>,
    )
    await waitFor(() =>
      container.textContent.includes('Setup steps are short.'),
    )
    expect(container.textContent).not.toContain('Run the thing.')
    expect(cardTarget('b#Setup')).toEqual({
      documentId: 'b',
      slice: { heading: 'Setup' },
    })
    expect(cardTarget('b#Setup^h1')).toEqual({
      documentId: 'b',
      slice: { heading: 'Setup', headingBlockId: 'h1' },
    })
    expect(cardTarget('b#^k3x9')).toEqual({
      documentId: 'b',
      slice: { block: 'k3x9' },
    })
    expect(
      cardRef({
        documentId: 'b',
        slice: { heading: 'x^2 Setup', headingBlockId: 'h1' },
      }),
    ).toBe('b#x%5E2%20Setup^h1')
    expect(cardTarget('b#x%5E2%20Setup^h1')).toEqual({
      documentId: 'b',
      slice: { heading: 'x^2 Setup', headingBlockId: 'h1' },
    })
    expect(cardTarget('b')).toEqual({ documentId: 'b', slice: undefined })
    expect(cardTitle('B', { heading: 'Setup' })).toBe('B › Setup')

    // Entering edit mode on a slice card mounts an editable page editor scoped to that section.
    await act(async () => {
      useCanvasView.setState({ editing: 'card-1' })
    })
    const editables = await waitFor(() => {
      const found = container.querySelectorAll('[contenteditable="true"]')
      return found.length >= 2 ? found : false
    })
    expect(editables.length).toBe(2)
    expect(container.textContent).toContain('Setup')
    expect(container.textContent).toContain('Setup steps are short.')
    expect(container.textContent).not.toContain('Run the thing.')
  } finally {
    restore()
  }
})

test('renaming a section heading and remounting with a duplicate heading stays bound to the original section block ID', async () => {
  const vault = fakeVault({ b: B }, { pages: true })
  const restore = vault.install()
  try {
    let boundRef = 'b#Setup'
    const firstMount = await render(
      <ReactFlowProvider>
        <NoteNodeView
          {...({
            id: 'card-rename',
            data: {
              documentId: boundRef,
              onBindTarget: (next: string) => {
                boundRef = next
              },
            },
            selected: true,
          } as unknown as NodeProps<NoteNode>)}
        />
      </ReactFlowProvider>,
    )

    await act(async () => {
      useCanvasView.setState({ editing: 'card-rename' })
    })
    await waitFor(() =>
      firstMount.container.querySelector('[data-note-page][aria-busy="false"]'),
    )
    const editables = await waitFor(() => {
      const found = firstMount.container.querySelectorAll<HTMLElement>(
        '[contenteditable="true"]',
      )
      return found.length === 2 ? found : false
    })
    // Wait for durable headingBlockId binding (`b#Setup^<id>`) on initial mount.
    await waitFor(() => boundRef.includes('^'))
    const initialHeadingId = cardTarget(boundRef).slice?.headingBlockId
    expect(initialHeadingId).toBeTruthy()

    // Rename the mounted section's heading from 'Setup' to 'Renamed Setup'.
    const headingEl = editables[0]!
    await act(async () => {
      headingEl.textContent = 'Renamed Setup'
      headingEl.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // Flush the active page editor and await server delivery via settleNote.
    await act(async () => {
      await settleNote('b')
    })
    // The new name is kept when the person leaves the heading.
    await act(async () => {
      headingEl.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(boundRef).toMatch(/^b#Renamed%20Setup\^/)

    // Unmount and cold-close open engine documents, then append a duplicate '## Setup' section on the server page.
    await act(async () => {
      useCanvasView.setState({ editing: undefined })
      firstMount.root.unmount()
    })
    await closeEngineDocuments()

    const stored = vault.notes.get('b')!
    stored.page = A.change(stored.page!, (doc) => {
      createBlock(
        doc,
        'dup-setup-h',
        { kind: 'heading', text: 'Setup', attrs: { level: 2 } },
        null,
        { at: 'last' },
      )
      createBlock(
        doc,
        'dup-setup-p',
        { kind: 'paragraph', text: 'Wrong duplicate section.' },
        null,
        { at: 'last' },
      )
    })
    stored.position += 1

    // Remount from cold reload with the persisted boundRef: must resolve the renamed h1, never dup-setup-h!
    const remount = await render(
      <ReactFlowProvider>
        <NoteNodeView
          {...({
            id: 'card-rename',
            data: { documentId: boundRef },
            selected: true,
          } as unknown as NodeProps<NoteNode>)}
        />
      </ReactFlowProvider>,
    )
    await act(async () => {
      useCanvasView.setState({ editing: 'card-rename' })
    })
    await waitFor(() => {
      const found = remount.container.querySelectorAll('[contenteditable="true"]')
      return found.length === 2 ? found : false
    })
    expect(remount.container.textContent).toContain('Renamed Setup')
    expect(remount.container.textContent).toContain('Setup steps are short.')
    expect(remount.container.textContent).not.toContain(
      'Wrong duplicate section.',
    )
    expect(remount.container.textContent).not.toContain('Run the thing.')
  } finally {
    restore()
  }
})

test('an unbound card pointing at duplicate headings refuses to guess and binds explicitly when chosen', async () => {
  const DUP =
    '# Guide\n\n## Setup\n\nFirst setup section.\n\n## Setup\n\nSecond setup section.\n'
  const restore = fakeVault({ g: DUP }, { pages: true }).install()
  try {
    let boundRef = 'g#Setup'
    const { container } = await render(
      <ReactFlowProvider>
        <NoteNodeView
          {...({
            id: 'card-dup',
            data: {
              documentId: boundRef,
              onBindTarget: (next: string) => {
                boundRef = next
              },
            },
            selected: true,
          } as unknown as NodeProps<NoteNode>)}
        />
      </ReactFlowProvider>,
    )

    await act(async () => {
      useCanvasView.setState({ editing: 'card-dup' })
    })
    const alertEl = await waitFor(() =>
      container.querySelector<HTMLElement>('[data-slice-ambiguous="Setup"]'),
    )
    // No silent editing before disambiguation.
    expect(container.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      0,
    )
    const buttons = alertEl.querySelectorAll<HTMLButtonElement>(
      'button[data-bind-heading-id]',
    )
    expect(buttons).toHaveLength(2)

    // Pick Section 2 explicitly.
    await act(async () => {
      buttons[1]!.click()
    })
    await waitFor(() => {
      const found = container.querySelectorAll('[contenteditable="true"]')
      return found.length === 2 ? found : false
    })
    expect(boundRef).toContain('^')
    expect(container.textContent).toContain('Second setup section.')
    expect(container.textContent).not.toContain('First setup section.')
  } finally {
    restore()
  }
})

test('pressing Enter to split a paragraph inside a canvas heading card keeps both blocks in the section after cold reload', async () => {
  const vault = fakeVault({ b: B }, { pages: true })
  const restore = vault.install()
  try {
    let boundRef = 'b#Setup'
    const first = await render(
      <ReactFlowProvider>
        <NoteNodeView
          {...({
            id: 'card-split',
            data: {
              documentId: boundRef,
              onBindTarget: (next: string) => {
                boundRef = next
              },
            },
            selected: true,
          } as unknown as NodeProps<NoteNode>)}
        />
      </ReactFlowProvider>,
    )
    await act(async () => {
      useCanvasView.setState({ editing: 'card-split' })
    })
    await waitFor(() =>
      first.container.querySelector('[data-note-page][aria-busy="false"]'),
    )
    const editables = await waitFor(() => {
      const found = first.container.querySelectorAll<HTMLElement>(
        '[contenteditable="true"]',
      )
      return found.length === 2 ? found : false
    })
    const bodyEl = editables[1]!
    await act(async () => {
      bodyEl.focus()
      const range = document.createRange()
      const textNode = bodyEl.firstChild!
      range.setStart(textNode, 'Setup steps'.length)
      range.collapse(true)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
      bodyEl.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    const afterSplit = await waitFor(() => {
      const found = first.container.querySelectorAll<HTMLElement>(
        '[contenteditable="true"]',
      )
      return found.length === 3 ? found : false
    })
    // Enter splits where the caret was: after "Setup steps".
    expect(afterSplit[1]!.textContent).toBe('Setup steps')
    expect(afterSplit[2]!.textContent).toBe(' are short.')
    await act(async () => {
      afterSplit[1]!.textContent = 'Prep step.'
      afterSplit[1]!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(afterSplit[0]!.textContent).toBe('Setup')
    expect(afterSplit[1]!.textContent).toBe('Prep step.')
    expect(afterSplit[2]!.textContent).toBe(' are short.')

    // Flush the page editor and await server delivery before cold-closing all engine documents.
    await act(async () => {
      await settleNote('b')
      useCanvasView.setState({ editing: undefined })
      first.root.unmount()
    })
    await closeEngineDocuments()

    const reloaded = await render(
      <ReactFlowProvider>
        <NoteNodeView
          {...({
            id: 'card-split',
            data: { documentId: boundRef },
            selected: true,
          } as unknown as NodeProps<NoteNode>)}
        />
      </ReactFlowProvider>,
    )
    await act(async () => {
      useCanvasView.setState({ editing: 'card-split' })
    })
    const reloadedEditables = await waitFor(() => {
      const found = reloaded.container.querySelectorAll<HTMLElement>(
        '[contenteditable="true"]',
      )
      return found.length === 3 ? found : false
    })
    expect(reloadedEditables[0]!.textContent).toBe('Setup')
    expect(reloadedEditables[1]!.textContent).toBe('Prep step.')
    // A leading space is drawn as a no-break space once the page is read back.
    expect(reloadedEditables[2]!.textContent.replace(/\u00a0/g, ' ')).toBe(' are short.')
    expect(reloaded.container.textContent).not.toContain('Run the thing.')
  } finally {
    restore()
  }
})
