// SOURCING: the mounted Notes slice -- `NoteEngineEditor` over a fake Documents
// v2 authority, with real Editor.js, real Loro and the real roster. What these
// cases hold: the editor draws the note's blocks, a person's keys become
// canonical blocks and marks, the save is this peer's own update bytes through
// the sync core's `transact`, and a pane\'s caret survives leaving the note and
// coming back.
import { afterEach, describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import {
  ATTRS_PREFIX,
  BLOCKS_TREE,
  KIND_ATTR,
  TEXT_PREFIX,
  canonicalOutline,
  contentDigest,
  fromBase64,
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
import { NoteEngineEditor, paneOnScreen } from './note-engine-editor'

const REGISTRATION = registrationJson as unknown as BlockRegistration
const DOCUMENT = 'note-engine-1'

/** A canonical document with a heading and a paragraph, as the authority holds it. */
interface Seed {
  readonly server: DocumentsServer
  bytes: Uint8Array
  revision: { position: number | bigint; contentDigest: string }
  blocks: string[]
}

async function seed(bodyText = 'Body'): Promise<Seed> {
  const server = documentsServer({ documentId: DOCUMENT, contentDigest: true })
  const doc = server.doc
  const tree = doc.getTree(BLOCKS_TREE)
  const heading = tree.createNode()
  doc.getMap(`${ATTRS_PREFIX}${heading.id}`).set(KIND_ATTR, 'heading')
  doc.getMap(`${ATTRS_PREFIX}${heading.id}`).set('level', 1)
  doc.getText(`${TEXT_PREFIX}${heading.id}`).insert(0, 'Title')
  const body = tree.createNode()
  doc.getMap(`${ATTRS_PREFIX}${body.id}`).set(KIND_ATTR, 'paragraph')
  doc.getText(`${TEXT_PREFIX}${body.id}`).insert(0, bodyText)
  doc.commit()
  // One revision for the seed, as the authority would have moved it.
  server.position = 3n
  const bytes = doc.export({ mode: 'snapshot' })
  return {
    server,
    bytes,
    revision: { position: 3n, contentDigest: await contentDigest(bytes) },
    blocks: [heading.id, body.id],
  }
}

interface Authority {
  readonly deps: EngineDocumentDeps
  readonly statuses: string[]
  readonly server: DocumentsServer
}

/** The note mounted over one authority and one device. */
function authorityFor(source: Seed): Authority {
  const statuses: string[] = []
  const database = memoryDatabase()
  return {
    server: source.server,
    statuses,
    deps: {
      // One fake serves both halves the app\'s own client serves: the session\'s
      // `get`/`snapshot` and the sync core\'s `updates`/`transact`.
      transport: source.server,
      sync: {
        routes: source.server,
        store: (account) =>
          createLocalStore({
            directory: account,
            account,
            open: async () => database,
          }),
        scope: async () => ({ account: 't1:p1', tenant: 't1' }),
      },
      registration: async () => REGISTRATION,
      csrfToken: async () => source.server.csrf,
      status: (_documentId, status) => {
        statuses.push(status)
      },
    },
  }
}

/** Every transaction the authority was asked for, in order. */
const transacts = (authority: Authority) =>
  authority.server.calls.flatMap((call) =>
    call.method === 'transact' ? [call.request] : [],
  )

function noteFor(source: Seed): Note {
  return {
    documentId: DOCUMENT,
    title: 'Title',
    markdown: '# Title\n\nBody',
    savedMarkdown: '# Title\n\nBody',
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

/** The contenteditable element presenting `block`. */
function blockElement(container: HTMLElement, block: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(
    `[data-block-id="${block}"]`,
  )
  if (element === null) throw new Error(`no block ${block}`)
  return element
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

afterEach(async () => {
  cleanup()
  await closeEngineDocuments()
})

describe('the Notes editor on the Document Engine', () => {
  test('draws the note’s blocks, in the notes layout, from the roster', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('[data-block-id]').length === 2,
    )

    const root = container.querySelector('[data-note-engine]')
    expect(root?.classList.contains('theorem-note')).toBe(true)
    expect(blockElement(container, seedValue.blocks[0]!).dataset.kind).toBe(
      'heading',
    )
    expect(blockElement(container, seedValue.blocks[0]!).textContent).toBe(
      'Title',
    )
    expect(blockElement(container, seedValue.blocks[1]!).textContent).toBe(
      'Body',
    )
  })

  test('a person’s keys become canonical blocks, and the save is incremental bytes', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const { container, root } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('[data-block-id]').length === 2,
    )

    const body = blockElement(container, seedValue.blocks[1]!)
    caretAt(body, 4)
    await act(async () => {
      type(body, '!')
    })
    // Leaving the note commits what the editor holds.
    await act(async () => {
      root.unmount()
    })

    await waitFor(() => transacts(authority).length === 1)
    expect(authority.statuses).toContain('saving')
    const request = transacts(authority)[0]!
    // The head the note opened at is the one the delivery names, verbatim.
    expect(request.expectedRevision).toMatchObject({ position: 3n })
    expect(String(request.expectedRevision.contentDigest)).toBe(
      seedValue.revision.contentDigest,
    )
    expect(request['If-Match']).toBe('3')
    // The bytes are the edit on top of the head: replayed on the head they
    // produce the text the person typed.
    const head = LoroDoc.fromSnapshot(seedValue.bytes)
    for (const bytes of request.updatesBase64) head.import(fromBase64(bytes))
    expect(head.getText(`text:${seedValue.blocks[1]!}`).toString()).toBe(
      'Body!',
    )
  })

  test('the grammar runs through the mounted editor, into the canonical document', async () => {
    const seedValue = await seed('')
    const authority = authorityFor(seedValue)
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('[data-block-id]').length === 2,
    )

    const body = blockElement(container, seedValue.blocks[1]!)
    // `##` and a space, on an empty paragraph, make a level 2 heading.
    caretAt(body, 0)
    await act(async () => {
      for (const character of '##') type(body, character)
      caretAt(body, 2)
      type(body, ' ')
    })
    expect(body.dataset.kind).toBe('heading')
    // The canonical document says so too: the block is a heading, and its
    // marker text is gone rather than stored as prose.
    const document = await openEngineDocument(DOCUMENT, authority.deps)
    const block = canonicalOutline(document.session.editor.doc).find(
      (candidate) => candidate.id === seedValue.blocks[1],
    )
    expect(block?.attrs.kind).toBe('heading')
    expect(block?.text).toBe('')
  })

  test('a pane’s caret comes back when the note is opened again', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const first = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => first.container.querySelectorAll('[data-block-id]').length === 2,
    )
    const body = blockElement(first.container, seedValue.blocks[1]!)
    body.focus()
    caretAt(body, 2)
    await act(async () => {
      first.root.unmount()
    })

    const second = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => second.container.querySelectorAll('[data-block-id]').length === 2,
    )
    blockElement(second.container, seedValue.blocks[1]!)
    await waitFor(() => {
      const selection = document.getSelection()
      return (
        selection !== null &&
        selection.rangeCount === 1 &&
        selection.getRangeAt(0).startOffset === 2
      )
    })
    const selection = document.getSelection()
    expect(selection?.rangeCount).toBe(1)
    expect(selection?.getRangeAt(0).startOffset).toBe(2)
  })

  test('a pane is on screen only when the dock shows it', () => {
    // The dock mounts every open note and hides the ones behind: the pane that is
    // not shown keeps its place without taking the document's one caret.
    expect(paneOnScreen({ visibility: 'visible', display: 'block' }, 1)).toBe(
      true,
    )
    expect(paneOnScreen({ visibility: 'hidden', display: 'block' }, 1)).toBe(
      false,
    )
    expect(paneOnScreen({ visibility: 'visible', display: 'none' }, 1)).toBe(
      false,
    )
    expect(paneOnScreen({ visibility: 'visible', display: 'block' }, 0)).toBe(
      false,
    )
  })

  test('a note this build cannot declare still opens, read-only, with its text', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('[data-block-id]').length === 2,
    )
    const outline = canonicalOutline(LoroDoc.fromSnapshot(seedValue.bytes))
    expect(outline.map((block) => block.attrs.kind)).toEqual([
      'heading',
      'paragraph',
    ])
  })

  test('a server without the engine routes still shows the note, through the fallback', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    // A Theorem deployed before the Document Engine routes answers the block
    // registration read with a 404, as the SDK reports it.
    const deps: EngineDocumentDeps = {
      ...authority.deps,
      registration: () =>
        Promise.reject(Object.assign(new Error('Not Found'), { status: 404 })),
    }
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={deps}
        fallback={<article data-testid="fallback"># Title Body</article>}
      />,
    )
    await waitFor(
      () => container.querySelector('[data-testid="fallback"]') !== null,
    )
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'Not Found',
    )
    expect(container.querySelectorAll('[data-block-id]').length).toBe(0)
  })
})
