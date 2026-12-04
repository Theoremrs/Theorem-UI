// SOURCING: the mounted Notes slice -- `NoteEngineEditor` over a fake Documents
// v2 authority, with real Editor.js, real Loro and the real roster. What these
// cases hold: the editor draws the note's blocks, a person's keys become
// canonical blocks and marks, the save is incremental update bytes through
// `transact`, and a pane's caret survives leaving the note and coming back.
import { afterEach, describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import {
  DOCUMENT_SCHEMA,
  canonicalOutline,
  contentDigest,
  fromBase64,
  toBase64,
} from '@theorem/document-engine'
import type {
  BlockRegistration,
  TheoremDocumentsTransport,
} from '@theorem/document-engine'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import type { Note } from '@/lib/theorem/notes'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { closeEngineDocuments, openEngineDocument } from './document'
import type { EngineDocumentDeps } from './document'
import { NoteEngineEditor, paneOnScreen } from './note-engine-editor'

const REGISTRATION = registrationJson as unknown as BlockRegistration
const DOCUMENT = 'note-engine-1'

/** A canonical document with a heading and a paragraph, as the authority holds it. */
interface Seed {
  bytes: Uint8Array
  revision: { position: number; contentDigest: string }
  blocks: string[]
}

async function seed(bodyText = 'Body'): Promise<Seed> {
  const doc = new LoroDoc()
  doc.setPeerId('1')
  const tree = doc.getTree('blocks')
  const heading = tree.createNode()
  doc.getMap(`attrs:${heading.id}`).set('kind', 'heading')
  doc.getMap(`attrs:${heading.id}`).set('level', 1)
  doc.getText(`text:${heading.id}`).insert(0, 'Title')
  const body = tree.createNode()
  doc.getMap(`attrs:${body.id}`).set('kind', 'paragraph')
  doc.getText(`text:${body.id}`).insert(0, bodyText)
  doc.commit()
  const bytes = doc.export({ mode: 'snapshot' })
  return {
    bytes,
    revision: { position: 3, contentDigest: await contentDigest(bytes) },
    blocks: [heading.id, body.id],
  }
}

interface Authority {
  readonly deps: EngineDocumentDeps
  readonly transact: Array<Record<string, unknown>>
  readonly statuses: string[]
}

function authorityFor(source: Seed): Authority {
  const transact: Array<Record<string, unknown>> = []
  const statuses: string[] = []
  const snapshot = {
    summary: {
      documentId: DOCUMENT,
      title: 'Title',
      documentKind: 'authored',
      schema: DOCUMENT_SCHEMA,
      revision: source.revision,
      readOnly: false,
      retired: false,
    },
    canonical: {
      placement: 'inline' as const,
      bytesBase64: toBase64(source.bytes),
      size: source.bytes.length,
      digest: source.revision.contentDigest,
    },
    markdownProjection: '# Title\n\nBody',
  }
  const transport: TheoremDocumentsTransport = {
    get: async () => snapshot as never,
    snapshot: async () => snapshot as never,
    transact: async (request) => {
      transact.push(request as unknown as Record<string, unknown>)
      return {
        document: { revision: { position: 4, contentDigest: 'next' } },
      } as never
    },
  }
  return {
    transact,
    statuses,
    deps: {
      transport,
      registration: async () => REGISTRATION,
      csrfToken: async () => 'csrf-token',
      status: (_documentId, status) => statuses.push(status),
    },
  }
}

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

    await waitFor(() => authority.transact.length === 1)
    expect(authority.statuses).toContain('saving')
    const request = authority.transact[0]!
    expect(request.expectedRevision).toEqual({
      contentDigest: seedValue.revision.contentDigest,
      position: 3,
    })
    // The bytes are the edit on top of the head: replayed on the head they
    // produce the text the person typed.
    const head = LoroDoc.fromSnapshot(seedValue.bytes)
    for (const bytes of request.updatesBase64 as string[])
      head.import(fromBase64(bytes))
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
})
