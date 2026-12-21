// SOURCING: bun:test over happy-dom with the workspace render harness and the Files and Documents v2 fake
// (notes/blocks/fake-vault) behind the real SDK client; the card is the real NoteNodeView over the real editor.
//
// What a person does in a card that shows part of a note, and what the page and the card hold after.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { blockView, outline } from '@theorem/automerge-editorjs'
import { QueryClient } from '@tanstack/react-query'
import { ReactFlowProvider } from '@xyflow/react'
import type { NodeProps } from '@xyflow/react'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { cardTarget } from '@/components/notes/blocks/card-target'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { closeEngineDocuments, openEngineDocument } from '@/components/notes/engine/document'
import { settleNote } from '@/lib/theorem/notes'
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

async function editingCard(ref: string, editables: number, onBind: (next: string) => void = () => undefined) {
  const view = await render(
    <ReactFlowProvider>
      <NoteNodeView
        {...({
          id: 'c',
          data: { documentId: ref, onBindTarget: onBind },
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
  return view
}

const caretIn = (element: HTMLElement) => {
  element.focus()
  const range = document.createRange()
  range.selectNodeContents(element)
  range.collapse(false)
  const selection = document.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

const paste = (element: HTMLElement, plain: string) => {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { files: [], getData: (type: string) => (type === 'text/plain' ? plain : '') },
  })
  element.dispatchEvent(event)
}

test('pasting several blocks in a block card puts them inside that block, where the card shows them', async () => {
  const restore = fakeVault({ b: B }, { pages: true }).install()
  try {
    const doc = await openEngineDocument('b')
    const line = outline(doc.session.doc)
      .ordered.map(([id]) => id)
      .find((id) => blockView(doc.session.doc, id).text === 'Setup steps are short.')!
    const view = await editingCard(`b#^${line}`, 1)
    const editable = view.container.querySelector<HTMLElement>('[contenteditable="true"]')!
    caretIn(editable)
    await act(async () => {
      paste(editable, '## Pasted heading\n\nPasted line')
    })
    await waitFor(() => view.container.textContent.includes('Pasted line'))
    const pasted = outline(doc.session.doc)
      .ordered.map(([id]) => id)
      .filter((id) => ['Pasted heading', 'Pasted line'].includes(blockView(doc.session.doc, id).text))
    expect(pasted.map((id) => blockView(doc.session.doc, id).parent)).toEqual([line, line])
    expect(blockView(doc.session.doc, line).trashed).toBe(false)
  } finally {
    restore()
  }
}, 30000)

test('pasting a heading as large as the root in a section card keeps the rest of the section in the card', async () => {
  const restore = fakeVault({ b: B }, { pages: true }).install()
  try {
    const view = await editingCard('b#Setup', 2)
    const editables = view.container.querySelectorAll<HTMLElement>('[contenteditable="true"]')
    const body = editables[1]!
    caretIn(body)
    await act(async () => {
      paste(body, '## Same level\n\nAfter it')
    })
    await waitFor(() => view.container.textContent.includes('After it'))
    expect(view.container.textContent).toContain('Setup steps are short.')
    expect(view.container.textContent).toContain('Same level')
    const doc = await openEngineDocument('b')
    const level = [...Object.keys(doc.session.doc.blocks)]
      .map((id) => blockView(doc.session.doc, id))
      .find((view) => view.text === 'Same level')?.attrs.level
    expect(level).toBe(3)
  } finally {
    restore()
  }
}, 30000)

const typeInto = async (element: HTMLElement, text: string) => {
  await act(async () => {
    element.textContent = text
    element.dispatchEvent(new Event('input', { bubbles: true }))
    await settleNote(new QueryClient(), 'b')
  })
}

test('a section card is bound to its heading block once, when it resolves, not on every keystroke in the heading', async () => {
  const restore = fakeVault({ b: B }, { pages: true }).install()
  try {
    const bound: string[] = []
    const view = await editingCard('b#Setup', 2, (next) => bound.push(next))
    await waitFor(() => bound.length >= 1)
    const heading = view.container.querySelectorAll<HTMLElement>('[contenteditable="true"]')[0]!
    for (const text of ['Se', 'Set', 'Setu', 'Setup 2']) await typeInto(heading, text)
    expect(bound).toHaveLength(1)
    // Leaving the heading is when its new name is kept.
    await act(async () => {
      heading.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(bound).toHaveLength(2)
    expect(cardTarget(bound[1]!).slice).toMatchObject({ heading: 'Setup 2' })
    expect(cardTarget(bound[1]!).slice?.headingBlockId).toBe(cardTarget(bound[0]!).slice?.headingBlockId)
  } finally {
    restore()
  }
}, 30000)

test('clearing the heading of a section card never turns it into a block card, and the name is not kept empty', async () => {
  const restore = fakeVault({ b: B }, { pages: true }).install()
  try {
    const bound: string[] = []
    const view = await editingCard('b#Setup', 2, (next) => bound.push(next))
    await waitFor(() => bound.length >= 1)
    const heading = view.container.querySelectorAll<HTMLElement>('[contenteditable="true"]')[0]!
    await typeInto(heading, '')
    await act(async () => {
      heading.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    for (const ref of bound) {
      expect(cardTarget(ref).slice?.block).toBeUndefined()
      expect(cardTarget(ref).slice?.headingBlockId).toBeTruthy()
    }
    expect(bound).toHaveLength(1)
  } finally {
    restore()
  }
}, 30000)

test('undo in a card does not revert what was written outside it, and says so', async () => {
  const restore = fakeVault({ b: B }, { pages: true }).install()
  try {
    const view = await editingCard('b#Setup', 2)
    const doc = await openEngineDocument('b')
    const title = outline(doc.session.doc)
      .ordered.map(([id]) => id)
      .find((id) => blockView(doc.session.doc, id).text === 'B')!
    await act(async () => {
      doc.session.insertText(title, 1, ' (pane)')
    })
    const body = view.container.querySelectorAll<HTMLElement>('[contenteditable="true"]')[1]!
    await act(async () => {
      body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    expect(blockView(doc.session.doc, title).text).toBe('B (pane)')
    expect(view.container.querySelector('[data-undo-refused]')?.textContent).toContain('outside this view')
  } finally {
    restore()
  }
}, 30000)

test('an image card is edited in its card like any other note, as the page that holds the image', async () => {
  const restore = fakeVault({ pic: '![A kiln](https://example.com/kiln.png)\n' }, { pages: true }).install()
  try {
    const view = await editingCard('pic', 0)
    await waitFor(() => view.container.querySelector('[data-note-page][aria-busy="false"]'))
    expect(view.container.querySelector('[data-note-page]')).not.toBeNull()
    expect(view.container.querySelector('.ce-block')).not.toBeNull()
  } finally {
    restore()
  }
}, 30000)

test('a card whose heading is gone from its note offers the note\'s headings in place and binds the one picked', async () => {
  const restore = fakeVault({ b: B }, { pages: true }).install()
  try {
    const bound: string[] = []
    const view = await render(
      <ReactFlowProvider>
        <NoteNodeView
          {...({
            id: 'c',
            data: { documentId: 'b#Gone', onBindTarget: (next: string) => bound.push(next) },
            selected: true,
          } as unknown as NodeProps<NoteNode>)}
        />
      </ReactFlowProvider>,
    )
    await act(async () => {
      useCanvasView.setState({ editing: 'c' })
    })
    await waitFor(() => view.container.querySelector('[data-slice-missing]'))
    const use = [...view.container.querySelectorAll<HTMLElement>('[data-bind-heading-id]')].find((button) =>
      button.textContent.includes('Use'),
    )!
    await act(async () => {
      use.click()
    })
    await waitFor(() => view.container.textContent.includes('Run the thing.'))
    expect(cardTarget(bound.at(-1)!).slice).toMatchObject({ heading: 'Use' })
    expect(view.container.querySelector('[data-slice-missing]')).toBeNull()
  } finally {
    restore()
  }
}, 30000)
