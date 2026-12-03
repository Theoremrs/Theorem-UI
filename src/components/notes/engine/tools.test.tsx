// SOURCING: a real Editor.js 2.31.7 in happy-dom over a real Loro document and
// the B2 `TheoremSchemaAdapter`, mounted through `mountEditorJs` with the tools
// `nativeToolsFor` derives from the effective block registration (the capture in
// packages/document-engine/fixtures, which is the roster's own output). Every
// assertion reads the CANONICAL document back (`canonicalOutline`, the same walk
// the Rust `blocks_in_order` takes), never Markdown and never `editor.save()`.
//
// These are component-level evidence for TR-B10 and TR-B12's registry-driven
// tooling; the mounted-browser rows stay with scripts/e2e/document-engine.mjs.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { LoroDoc } from 'loro-crdt/base64'
import {
  TheoremSchemaAdapter,
  canonicalOutline,
  projectDocument,
} from '@theorem/document-engine'
import type { BlockRegistration } from '@theorem/document-engine'
import {
  LoroEditorSession,
  caretOffsets,
  mountEditorJs,
} from '@theorem/loro-editorjs'
import type { EditorBridge } from '@theorem/loro-editorjs'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import type { ReferenceCandidate, ReferenceLookup } from './reference-lookup'
import { nativeToolsFor, slashRows } from './tools'

const REGISTRATION = registrationJson as unknown as BlockRegistration

interface Harness {
  readonly doc: LoroDoc
  readonly session: LoroEditorSession
  readonly bridge: EditorBridge
  readonly editor: EditorJS
  readonly holder: HTMLElement
}

const mounted: Harness[] = []

async function mount(
  seed: (session: LoroEditorSession) => void = () => undefined,
  options: { readonly references?: ReferenceLookup } = {},
): Promise<Harness> {
  const doc = new LoroDoc()
  doc.setPeerId('7')
  const adapter = new TheoremSchemaAdapter({ registration: REGISTRATION })
  const session = new LoroEditorSession({
    doc,
    adapter,
    peer: '7',
    undo: { mergeInterval: 0 },
  })
  seed(session)
  const holder = document.createElement('div')
  document.body.appendChild(holder)
  const bridge = await mountEditorJs({
    session,
    holder,
    EditorJS: EditorJS as never,
    nativeTools: nativeToolsFor(REGISTRATION, options),
  })
  const harness: Harness = {
    doc,
    session,
    bridge,
    editor: bridge.editor as unknown as EditorJS,
    holder,
  }
  mounted.push(harness)
  return harness
}

/** One paragraph, as a note opens. */
const oneParagraph = (session: LoroEditorSession) => {
  session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: '' })
}

/** The durable id of the block at `index` among the roots. */
function blockAt(harness: Harness, index: number): string {
  const id = harness.session.childIds(null)[index]
  if (id === undefined) throw new Error(`no block at ${index}`)
  return id
}

/** The contenteditable element presenting `block`. */
function editableOf(harness: Harness, block: string): HTMLElement {
  const element = harness.holder.querySelector<HTMLElement>(
    `[data-block-id="${block}"]`,
  )
  if (element === null) throw new Error(`no presentation for ${block}`)
  return element
}

/** Put a collapsed caret at `offset` inside `element`. */
function caretAt(element: HTMLElement, offset: number): void {
  const walker = element.ownerDocument.createTreeWalker(element, 4)
  const nodes: Text[] = []
  let node = walker.nextNode()
  while (node !== null) {
    nodes.push(node as Text)
    node = walker.nextNode()
  }
  let remaining = offset
  const selection = element.ownerDocument.getSelection()
  if (selection === null) throw new Error('no selection')
  if (nodes.length === 0) {
    const range = element.ownerDocument.createRange()
    range.setStart(element, 0)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
    element.ownerDocument.dispatchEvent(new Event('selectionchange'))
    return
  }
  for (const textNode of nodes) {
    if (remaining <= textNode.data.length) {
      const range = element.ownerDocument.createRange()
      range.setStart(textNode, remaining)
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
      element.ownerDocument.dispatchEvent(new Event('selectionchange'))
      return
    }
    remaining -= textNode.data.length
  }
  throw new Error('caret outside the element')
}

/**
 * Type one character the way a browser reports it: keydown, then beforeinput,
 * then input. A keydown the editor handled stops the rest, as a browser does.
 */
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
  if (element.dispatchEvent(event))
    element.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Press a key on `element`; true when something handled it. */
function press(element: HTMLElement, key: string): boolean {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  })
  element.dispatchEvent(event)
  return event.defaultPrevented
}

/** Type `text` one character at a time, as a person does, without moving the caret. */
function typeAll(element: HTMLElement, text: string): void {
  for (const character of text) type(element, character)
}

/** Write a block's kind and text the way a writer that declares it would. */
function writeKind(
  doc: LoroDoc,
  block: string,
  kind: string,
  text: string,
): void {
  doc.getMap(`attrs:${block}`).set('kind', kind)
  doc.getText(`text:${block}`).insert(0, text)
  doc.commit()
}

/** The canonical outline: what the Rust reader sees. */
function outline(harness: Harness) {
  return canonicalOutline(harness.doc)
}

afterEach(() => {
  while (mounted.length > 0) {
    const harness = mounted.pop()
    if (harness === undefined) continue
    harness.bridge.dispose()
    harness.editor.destroy()
    harness.session.dispose()
    harness.holder.remove()
  }
})

describe('the roster decides the tooling', () => {
  test('every declared kind gets a tool, and `+` lists what the roster lists', () => {
    const tools = nativeToolsFor(REGISTRATION)
    expect(tools.map((tool) => tool.kind)).toEqual(
      REGISTRATION.blocks.map((block) => block.kind),
    )
    for (const descriptor of REGISTRATION.blocks) {
      const listed = (
        tools.find((t) => t.kind === descriptor.kind)?.tool as {
          toolbox?: unknown
        }
      ).toolbox
      expect(listed !== undefined).toBe(descriptor.inToolbox)
    }
  })

  test('the `/` menu offers the roster’s insert list, in roster order', () => {
    expect(slashRows(REGISTRATION).map((row) => row.value)).toEqual(
      REGISTRATION.toolbox.map((row) => row.kind),
    )
  })

  test('a kind added to the roster appears with no code change', async () => {
    const extension: BlockRegistration = {
      ...REGISTRATION,
      blocks: [
        ...REGISTRATION.blocks,
        {
          ...REGISTRATION.blocks[0]!,
          kind: 'callout',
          stableId: 'blk.callout.v1',
          toolbox: { ...REGISTRATION.blocks[0]!.toolbox, title: 'Callout' },
          inToolbox: true,
        },
      ],
      toolbox: [
        ...REGISTRATION.toolbox,
        { kind: 'callout', title: 'Callout', icon: 'quote' },
      ],
    }
    expect(
      nativeToolsFor(extension).some((tool) => tool.kind === 'callout'),
    ).toBe(true)
    expect(slashRows(extension).some((row) => row.value === 'callout')).toBe(
      true,
    )

    // And the roster's own extension is a document block: written here the way
    // another writer (a newer build) would, straight into the canonical layout.
    const harness = await mount((session) => {
      session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: '' })
    })
    writeKind(harness.doc, blockAt(harness, 0), 'callout', 'hi')
    // This build does not declare a callout, so it is the opaque projection.
    const element = editableOf(harness, blockAt(harness, 0))
    expect(element.textContent).toBe('hi')
  })
})

describe('the grammar, through the editor’s own keys', () => {
  test('a third backtick makes a code block with the caret inside, one undo', async () => {
    const harness = await mount(oneParagraph)
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    typeAll(element, '``')
    caretAt(element, 2)
    expect(press(element, '`')).toBe(true)

    const block0 = outline(harness)[0]
    expect(block0?.attrs.kind).toBe('code')
    expect(block0?.text).toBe('')
    expect(harness.session.blockKind(block)).toBe('code')
    // One undo step takes the whole transform back, not just part of it.
    expect(harness.session.undo()).toBe(true)
    expect(harness.session.blockKind(block)).toBe('paragraph')
    expect(harness.session.blockText(block)).toBe('``')
  })

  test('a third hyphen makes a divider and a line to keep writing on', async () => {
    const harness = await mount(oneParagraph)
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    typeAll(element, '--')
    caretAt(element, 2)
    expect(press(element, '-')).toBe(true)

    const blocks = outline(harness)
    expect(blocks.map((b) => b.attrs.kind)).toEqual(['divider', 'paragraph'])
    // The caret is in the new paragraph, which is empty and writable.
    const following = blockAt(harness, 1)
    expect(harness.session.blockText(following)).toBe('')
    const next = editableOf(harness, following)
    type(next, 'x')
    expect(harness.session.blockText(following)).toBe('x')
  })

  test('a hash and a space make a heading, at the level of the hashes', async () => {
    const harness = await mount(oneParagraph)
    const element = editableOf(harness, blockAt(harness, 0))
    typeAll(element, '###')
    caretAt(element, 3)
    expect(press(element, ' ')).toBe(true)
    const block = outline(harness)[0]
    expect(block?.attrs.kind).toBe('heading')
    expect(block?.attrs.level).toBe(3)
    expect(block?.text).toBe('')
  })

  test('a list marker makes a list, a bracket pair a checklist', async () => {
    const harness = await mount((session) => {
      session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: '' })
      session.addBlock({ id: 'b', parent: null, kind: 'paragraph', text: '' })
    })
    const first = editableOf(harness, blockAt(harness, 0))
    typeAll(first, '-')
    caretAt(first, 1)
    press(first, ' ')
    const second = editableOf(harness, blockAt(harness, 1))
    typeAll(second, '[]')
    caretAt(second, 2)
    press(second, ' ')

    const blocks = outline(harness)
    expect(blocks[0]?.attrs.kind).toBe('list')
    expect(blocks[0]?.attrs.style).toBe('bullet')
    expect(blocks[1]?.attrs.kind).toBe('checklist')
  })

  test('a typed pair leaves its marks on the run, in the canonical document', async () => {
    const harness = await mount(oneParagraph)
    const element = editableOf(harness, blockAt(harness, 0))
    typeAll(element, 'a **bold*')
    caretAt(element, 9)
    expect(press(element, '*')).toBe(true)

    const block = outline(harness)[0]
    expect(block?.text).toBe('a bold')
    expect(block?.delta).toEqual([
      { insert: 'a ' },
      { insert: 'bold', attributes: { bold: true } },
    ])
  })

  test('nothing triggers in a code block: its text is literal', async () => {
    const harness = await mount((session) => {
      session.addBlock({ id: 'a', parent: null, kind: 'code', text: '' })
    })
    const element = editableOf(harness, blockAt(harness, 0))
    typeAll(element, '##')
    caretAt(element, 2)
    expect(press(element, ' ')).toBe(false)
    type(element, ' ')
    expect(harness.session.blockKind(blockAt(harness, 0))).toBe('code')
    expect(harness.session.blockText(blockAt(harness, 0))).toBe('## ')
  })

  test('an escaped marker stays the characters a person typed', async () => {
    const harness = await mount(oneParagraph)
    const element = editableOf(harness, blockAt(harness, 0))
    typeAll(element, '\\#')
    caretAt(element, 2)
    expect(press(element, ' ')).toBe(false)
    type(element, ' ')
    expect(harness.session.blockKind(blockAt(harness, 0))).toBe('paragraph')
    expect(harness.session.blockText(blockAt(harness, 0))).toBe('\\# ')
  })

  test('`/` opens the roster and a pick converts the block, one transaction', async () => {
    const harness = await mount(oneParagraph)
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    caretAt(element, 0)
    press(element, '/')
    const menu = document.querySelector('[data-note-slash-menu]')
    expect(menu).not.toBeNull()
    expect(menu?.querySelectorAll('[role="option"]').length).toBe(
      REGISTRATION.toolbox.length,
    )
    type(element, '/')
    typeAll(element, 'head')
    expect(menu?.querySelectorAll('[role="option"]').length).toBe(1)
    press(element, 'Enter')
    expect(document.querySelector('[data-note-slash-menu]')).toBeNull()
    expect(harness.session.blockKind(block)).toBe('heading')
    expect(harness.session.blockText(block)).toBe('')
  })

  test('a composition lands in the model, and the caret follows it', async () => {
    const harness = await mount((session) => {
      session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'ab' })
    })
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    caretAt(element, 2)
    element.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    // The browser owns the DOM while the composition runs.
    element.textContent = 'abに'
    element.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true, data: 'に' }),
    )
    expect(harness.session.blockText(block)).toBe('abに')
    expect(caretOffsets(element)).toEqual({ start: 3, end: 3 })
  })

  test('Enter splits the block and carries the caret to the line it made', async () => {
    const harness = await mount((session) => {
      session.addBlock({
        id: 'a',
        parent: null,
        kind: 'paragraph',
        text: 'one',
      })
    })
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    caretAt(element, 3)
    expect(press(element, 'Enter')).toBe(true)

    // One block became two, in one transaction, and the text stayed in order.
    expect(harness.session.childIds(null)).toHaveLength(2)
    const following = harness.session.childIds(null)[1]
    if (following === undefined) throw new Error('no following block')
    expect(harness.session.blockText(block)).toBe('one')
    expect(harness.session.blockText(following)).toBe('')
    // A person types on the line they just made, not back where they were.
    const next = editableOf(harness, following)
    expect(caretOffsets(next)).toEqual({ start: 0, end: 0 })
    expect(document.activeElement).toBe(next)
  })

  test('Editor.js does not split the block on its own: the tool owns Enter', () => {
    // Editor.js reads this to keep its own paragraph break out of the block. The
    // tool applies every typed change through the session, so Editor.js splitting
    // `currentBlock` would be a second, unauthored block beside the tool's own.
    for (const registration of nativeToolsFor(REGISTRATION))
      expect(
        (registration.tool as unknown as { enableLineBreaks?: boolean })
          .enableLineBreaks,
      ).toBe(true)
  })

  test('Enter on an empty list line leaves the list', async () => {
    const harness = await mount((session) => {
      session.addBlock({ id: 'a', parent: null, kind: 'list', text: '' })
    })
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    caretAt(element, 0)
    expect(press(element, 'Enter')).toBe(true)
    // The block the person is now writing on is a paragraph, not another bullet.
    expect(harness.session.blockKind(block)).toBe('paragraph')
    expect(harness.session.childIds(null)).toHaveLength(1)
  })

  test('Enter on an empty line below a list keeps the items and drops the line', async () => {
    const harness = await mount((session) => {
      session.addBlock({
        id: 'a',
        parent: null,
        kind: 'list',
        text: 'one\ntwo',
      })
    })
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    caretAt(element, 7)
    expect(press(element, 'Enter')).toBe(true)
    expect(harness.session.blockText(block)).toBe('one\ntwo\n')
    press(element, 'Enter')
    expect(harness.session.blockText(block)).toBe('one\ntwo')
    expect(harness.session.blockKind(block)).toBe('list')
  })

  test('a list takes another item on Enter, in the same block', async () => {
    const harness = await mount((session) => {
      session.addBlock({ id: 'a', parent: null, kind: 'list', text: 'one' })
    })
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    caretAt(element, 3)
    expect(press(element, 'Enter')).toBe(true)
    expect(harness.session.blockText(block)).toBe('one\n')
    expect(harness.session.childIds(null).length).toBe(1)
  })
})

describe('the canonical document, read back independently', () => {
  test('a document opened over B2 hydrates from the blocks and keeps them', async () => {
    const harness = await mount((session) => {
      session.addBlock({
        id: 'a',
        parent: null,
        kind: 'heading',
        text: 'Title',
      })
      session.addBlock({
        id: 'b',
        parent: null,
        kind: 'paragraph',
        text: 'Body',
      })
    })
    expect(harness.session.metrics.fullSnapshots).toBe(1)
    expect(
      projectDocument(
        new TheoremSchemaAdapter({ registration: REGISTRATION }),
        harness.doc,
      ),
    ).toEqual([
      {
        id: blockAt(harness, 0),
        type: 'heading',
        data: { text: 'Title' },
        readOnly: false,
      },
      {
        id: blockAt(harness, 1),
        type: 'paragraph',
        data: { text: 'Body' },
        readOnly: false,
      },
    ])
    // Typing is a fine-grained operation, never a whole-document save.
    const element = editableOf(harness, blockAt(harness, 1))
    caretAt(element, 4)
    type(element, '!')
    expect(harness.session.metrics.fullSnapshots).toBe(1)
    expect(harness.bridge.metrics.wholeDocumentSaves).toBe(0)
    expect(harness.bridge.metrics.wholeDocumentRenders).toBe(0)
    expect(outline(harness)[1]?.text).toBe('Body!')
  })

  test('a kind this build does not declare is shown, read-only, with its text', async () => {
    const harness = await mount((session) => {
      session.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: '' })
    })
    writeKind(harness.doc, blockAt(harness, 0), 'callout', 'kept')
    const element = editableOf(harness, blockAt(harness, 0))
    expect(element.textContent).toBe('kept')
    expect(element.contentEditable).toBe('false')
    expect(outline(harness)[0]?.attrs.kind).toBe('callout')
  })
})

describe('`@`, the object lookup', () => {
  /** Two objects, filtered the way a lookup filters: the host asks, it answers. */
  const objects: ReferenceCandidate[] = [
    {
      label: 'Theorem roadmap',
      detail: 'Note',
      target: { type: 'document', id: 'doc-1' },
    },
    {
      label: 'Ada Lovelace',
      detail: 'Person',
      target: { type: 'record', id: 'rec-9', class: 'person' },
    },
  ]
  const lookup: ReferenceLookup = {
    search: async (query) =>
      objects.filter((object) =>
        object.label.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  }

  /** Let the lookup's own promise settle before the menu is read. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  test('a typed `@` opens the lookup and a pick places one reference', async () => {
    const harness = await mount(oneParagraph, { references: lookup })
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    caretAt(element, 0)
    // The at-sign is the person's character: the tool opens the menu and lets
    // the browser insert it.
    expect(press(element, '@')).toBe(false)
    type(element, '@')
    await settle()
    const menu = document.querySelector('[data-note-slash-menu]')
    expect(menu).not.toBeNull()
    expect(menu?.querySelectorAll('[role="option"]').length).toBe(2)

    typeAll(element, 'theo')
    await settle()
    expect(menu?.querySelectorAll('[role="option"]').length).toBe(1)
    expect(harness.session.blockText(block)).toBe('@theo')

    press(element, 'Enter')
    expect(document.querySelector('[data-note-slash-menu]')).toBeNull()
    expect(harness.session.blockText(block)).toBe('Theorem roadmap')
    expect(harness.session.referencesOf(block)).toEqual([
      {
        start: 0,
        end: 15,
        reference: { type: 'document', id: 'doc-1' },
      },
    ])
    // What the document stores is a STRING, which is what the canonical Rust
    // read path keeps: an object there would be read back as bare presence.
    expect(harness.session.blockMarks(block)).toEqual([
      {
        start: 0,
        end: 15,
        mark: 'reference',
        value: JSON.stringify({ type: 'document', id: 'doc-1' }),
      },
    ])
    // And the canonical outline -- the readback the other runtime compares
    // against -- carries the target on the run it covers.
    expect(outline(harness)[0]?.delta).toEqual([
      {
        insert: 'Theorem roadmap',
        attributes: {
          reference: JSON.stringify({ type: 'document', id: 'doc-1' }),
        },
      },
    ])
    // One gesture, one undo: the text and the reference come back together.
    expect(harness.session.undo()).toBe(true)
    expect(harness.session.blockText(block)).toBe('@theo')
    expect(harness.session.referencesOf(block)).toEqual([])
    // A redo places the same reference again.
    expect(harness.session.redo()).toBe(true)
    expect(harness.session.referencesOf(block)).toEqual([
      {
        start: 0,
        end: 15,
        reference: { type: 'document', id: 'doc-1' },
      },
    ])
  })

  test('an escaped at-sign stays the characters a person typed', async () => {
    const harness = await mount(oneParagraph, { references: lookup })
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    typeAll(element, '\\')
    caretAt(element, 1)
    expect(press(element, '@')).toBe(false)
    type(element, '@')
    await settle()
    expect(document.querySelector('[data-note-slash-menu]')).toBeNull()
    expect(harness.session.blockText(block)).toBe('\\@')
    expect(harness.session.referencesOf(block)).toEqual([])
  })

  test('an at-sign inside a word is an address, not a lookup', async () => {
    const harness = await mount(oneParagraph, { references: lookup })
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    typeAll(element, 'ada')
    caretAt(element, 3)
    expect(press(element, '@')).toBe(false)
    type(element, '@')
    await settle()
    expect(document.querySelector('[data-note-slash-menu]')).toBeNull()
    expect(harness.session.blockText(block)).toBe('ada@')
    expect(harness.session.referencesOf(block)).toEqual([])
  })

  test('a code block is literal: no lookup inside it', async () => {
    const harness = await mount((session) => {
      session.addBlock({ id: 'a', parent: null, kind: 'code', text: '' })
    })
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    caretAt(element, 0)
    expect(press(element, '@')).toBe(false)
    type(element, '@')
    await settle()
    expect(document.querySelector('[data-note-slash-menu]')).toBeNull()
    expect(harness.session.blockText(block)).toBe('@')
    expect(harness.session.referencesOf(block)).toEqual([])
  })

  test('an IME composition opens nothing', async () => {
    const harness = await mount(oneParagraph, { references: lookup })
    const element = editableOf(harness, blockAt(harness, 0))
    caretAt(element, 0)
    element.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    expect(press(element, '@')).toBe(false)
    await settle()
    expect(document.querySelector('[data-note-slash-menu]')).toBeNull()
  })

  test('a host with no lookup leaves the at-sign as typed text', async () => {
    const harness = await mount(oneParagraph)
    const block = blockAt(harness, 0)
    const element = editableOf(harness, block)
    caretAt(element, 0)
    press(element, '@')
    type(element, '@')
    await settle()
    expect(document.querySelector('[data-note-slash-menu]')).toBeNull()
    expect(harness.session.blockText(block)).toBe('@')
  })
})
