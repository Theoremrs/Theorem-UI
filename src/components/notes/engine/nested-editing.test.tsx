// SOURCING: the mounted Notes editor (`NoteEngineEditor`) over a fake Documents v2
// authority, with real Editor.js, real Loro and the real roster -- the same
// harness as `note-engine-editor.test.tsx`, with a document that NESTS.
//
// What these cases hold: a block's children are drawn in the note, in a region at
// the parent's foot (`[data-block-children]`, the binding's own selector), from
// the SAME session -- typing there is one edit of the one canonical document,
// undo is the note's undo -- and Tab/Shift+Tab move a block in and out of the
// tree with its identity and its caret.
import { afterEach, describe, expect, test } from 'bun:test'
import {
  ATTRS_PREFIX,
  BLOCKS_TREE,
  KIND_ATTR,
  TEXT_PREFIX,
  canonicalOutline,
  contentDigest,
} from '@theorem/document-engine'
import type { BlockRegistration } from '@theorem/document-engine'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import type { Note } from '@/lib/theorem/notes'
import { documentsServer } from '@/lib/sync/loro/test-documents'
import type { DocumentsServer } from '@/lib/sync/loro/test-documents'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { closeEngineDocuments, openEngineDocument } from './document'
import type { EngineDocumentDeps } from './document'
import { NoteEngineEditor } from './note-engine-editor'

const REGISTRATION = registrationJson as unknown as BlockRegistration
const DOCUMENT = 'note-nested-1'

interface Seed {
  readonly server: DocumentsServer
  readonly deps: EngineDocumentDeps
  readonly bytes: Uint8Array
  readonly revision: { position: bigint; contentDigest: string }
  /** `intro`, `section`, and `section`'s two children. */
  readonly blocks: readonly string[]
}

/** A canonical note whose second root holds two children. */
async function seed(): Promise<Seed> {
  const server = documentsServer({ documentId: DOCUMENT, contentDigest: true })
  const doc = server.doc
  const tree = doc.getTree(BLOCKS_TREE)
  const add = (kind: string, text: string, parent?: string) => {
    const node =
      parent === undefined
        ? tree.createNode()
        : tree.createNode(parent as never)
    doc.getMap(`${ATTRS_PREFIX}${node.id}`).set(KIND_ATTR, kind)
    doc.getText(`${TEXT_PREFIX}${node.id}`).insert(0, text)
    return node
  }
  const intro = add('paragraph', 'Intro')
  const section = add('paragraph', 'Section')
  const first = add('paragraph', 'First child', section.id)
  const second = add('paragraph', 'Second child', section.id)
  doc.commit()
  server.position = 3n
  const bytes = doc.export({ mode: 'snapshot' })
  const database = memoryDatabase()
  return {
    server,
    bytes,
    revision: { position: 3n, contentDigest: await contentDigest(bytes) },
    blocks: [intro.id, section.id, first.id, second.id],
    deps: {
      transport: server,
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
      registration: async () => REGISTRATION,
      csrfToken: async () => server.csrf,
      status: () => undefined,
    },
  }
}

function noteFor(source: Seed): Note {
  return {
    documentId: DOCUMENT,
    title: 'Section',
    markdown: 'Intro',
    savedMarkdown: 'Intro',
    revision: source.revision,
    canonical: source.bytes,
    documentKind: 'authored',
    editable: true,
    origin: {
      kind: 'user_authored',
      actorId: 'person:test',
      originSurface: 'test',
    },
    retired: false,
  }
}

/** The region one block's children are drawn in. */
function regionOf(container: HTMLElement, parent: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(
    `[data-block-children="${parent}"]`,
  )
}

/** The text a block is drawn with, empty while it is not drawn yet. */
function drawn(container: HTMLElement, block: string): string {
  return (
    container.querySelector<HTMLElement>(`[data-block-id="${block}"]`)
      ?.textContent ?? ''
  )
}

/** The contenteditable element presenting `block`. */
function blockElement(container: HTMLElement, block: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(
    `[data-block-id="${block}"]`,
  )
  if (element === null) throw new Error(`no block ${block}`)
  return element
}

/** Put a collapsed caret at `offset` inside `element`. */
function caretAt(element: HTMLElement, offset: number): void {
  const walker = element.ownerDocument.createTreeWalker(element, 4)
  const node = walker.nextNode() as Text | null
  const selection = element.ownerDocument.getSelection()
  if (selection === null) throw new Error('no selection')
  const range = element.ownerDocument.createRange()
  if (node === null) range.setStart(element, 0)
  else range.setStart(node, Math.min(offset, node.data.length))
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  element.ownerDocument.dispatchEvent(new Event('selectionchange'))
}

/** Type one character the way a browser reports it. */
function type(element: HTMLElement, text: string): void {
  const key = new KeyboardEvent('keydown', {
    key: text,
    bubbles: true,
    cancelable: true,
  })
  element.dispatchEvent(key)
  if (key.defaultPrevented) return
  const event = new Event('beforeinput', { bubbles: true, cancelable: true })
  Object.assign(event, { inputType: 'insertText', data: text })
  element.dispatchEvent(event)
}

/** A structural key, from inside a block's text. */
function press(element: HTMLElement, key: string, shiftKey = false): void {
  element.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      shiftKey,
      bubbles: true,
      cancelable: true,
    }),
  )
}

afterEach(async () => {
  cleanup()
  await closeEngineDocuments()
})

describe('nested blocks in the Notes editor', () => {
  test('a block’s children are drawn under it, from the note’s own session', async () => {
    const source = await seed()
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={source.deps}
      />,
    )
    await waitFor(() => regionOf(container, source.blocks[1]!) !== null)
    await waitFor(
      () =>
        blockElement(container, source.blocks[2]!).textContent ===
        'First child',
    )
    const region = regionOf(container, source.blocks[1]!)
    expect(region?.classList.contains('loro-children')).toBe(true)
    // The child is inside its parent's region, and not also a root block.
    expect(region?.querySelectorAll('[data-block-id]').length).toBe(2)
    expect(blockElement(container, source.blocks[2]!).textContent).toBe(
      'First child',
    )
    expect(blockElement(container, source.blocks[3]!).textContent).toBe(
      'Second child',
    )

    // Typing in the child is one edit of the one canonical document.
    const child = blockElement(container, source.blocks[2]!)
    caretAt(child, 11)
    await act(async () => {
      type(child, '!')
    })
    const document = await openEngineDocument(DOCUMENT, source.deps)
    const outline = canonicalOutline(document.session.editor.doc)
    const block = outline.find((entry) => entry.id === source.blocks[2]!)
    expect(block?.text).toBe('First child!')

    // And undo is the note's undo, not the level's own.
    await act(async () => {
      document.session.editor.undo()
    })
    await waitFor(
      () =>
        blockElement(container, source.blocks[2]!).textContent ===
        'First child',
    )
  })

  test('Tab indents a block into its previous sibling and Shift+Tab takes it back', async () => {
    const source = await seed()
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={source.deps}
      />,
    )
    await waitFor(() => regionOf(container, source.blocks[1]!) !== null)

    // Indent the section under the intro: a new level appears at Intro's foot.
    const section = blockElement(container, source.blocks[1]!)
    caretAt(section, 3)
    await act(async () => {
      press(section, 'Tab')
    })
    await waitFor(() => regionOf(container, source.blocks[0]!) !== null)
    await waitFor(() => drawn(container, source.blocks[1]!) === 'Section')

    const document = await openEngineDocument(DOCUMENT, source.deps)
    expect(document.session.editor.parentOf(source.blocks[1]!)).toBe(
      source.blocks[0]!,
    )
    // The children came with it: they are the section's, wherever it is drawn.
    expect(document.session.editor.parentOf(source.blocks[2]!)).toBe(
      source.blocks[1]!,
    )
    // One gesture, one undo step.
    await act(async () => {
      document.session.editor.undo()
    })
    await waitFor(
      () => document.session.editor.parentOf(source.blocks[1]!) === null,
    )
    await waitFor(() => regionOf(container, source.blocks[0]!) === null)

    // Shift+Tab on the section takes it back out of Intro, after Intro.
    caretAt(blockElement(container, source.blocks[1]!), 3)
    await act(async () => {
      press(blockElement(container, source.blocks[1]!), 'Tab')
    })
    await waitFor(() => regionOf(container, source.blocks[0]!) !== null)
    await waitFor(() => drawn(container, source.blocks[1]!) === 'Section')
    await act(async () => {
      press(blockElement(container, source.blocks[1]!), 'Tab', true)
    })
    await waitFor(
      () => document.session.editor.parentOf(source.blocks[1]!) === null,
    )
  })
})
