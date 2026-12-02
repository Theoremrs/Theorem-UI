import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { LoroDoc } from 'loro-crdt/base64'
import {
  EditorBridge,
  LoroEditorSession,
  ParagraphTool,
  buildToolsConfig,
  caretOffsets,
  createPlainSchemaAdapter,
  createToolBindingSlot,
  offset,
} from '../src/index.ts'
import type {
  EditorJsLike,
  NativeToolRegistration,
  SchemaAdapter,
} from '../src/index.ts'

interface WholeDocumentCalls {
  save: number
  render: number
  blocksRender: number
}

/** Spy on every whole-document Editor.js entry point. */
function spyWholeDocumentCalls(editor: EditorJS): WholeDocumentCalls {
  const calls: WholeDocumentCalls = { save: 0, render: 0, blocksRender: 0 }
  const originalSave = editor.save.bind(editor)
  Object.defineProperty(editor, 'save', {
    configurable: true,
    value: async () => {
      calls.save += 1
      return originalSave()
    },
  })
  Object.defineProperty(editor, 'render', {
    configurable: true,
    value: async () => {
      calls.render += 1
    },
  })
  const blocks = editor.blocks as unknown as {
    render?: (data: unknown) => Promise<void>
  }
  const originalBlocksRender = blocks.render?.bind(editor.blocks)
  blocks.render = async (data: unknown) => {
    calls.blocksRender += 1
    await originalBlocksRender?.(data)
  }
  return calls
}

interface Harness {
  readonly session: LoroEditorSession
  readonly adapter: SchemaAdapter
  readonly doc: LoroDoc
  readonly editor: EditorJS
  readonly bridge: EditorBridge
  readonly calls: WholeDocumentCalls
  readonly holder: HTMLElement
}

const mounted: Harness[] = []

async function mount(
  options: { seed?: (session: LoroEditorSession) => void; peer?: string } = {},
): Promise<Harness> {
  const doc = new LoroDoc()
  doc.setPeerId((options.peer ?? '1') as `${number}`)
  const adapter = createPlainSchemaAdapter({ kinds: ['paragraph', 'heading'] })
  const session = new LoroEditorSession({
    doc,
    adapter,
    peer: options.peer ?? '1',
    undo: { mergeInterval: 0 },
  })
  options.seed?.(session)

  const slot = createToolBindingSlot()
  const nativeTools: NativeToolRegistration[] = [
    { kind: ParagraphTool.kind, tool: ParagraphTool },
  ]
  const tools = buildToolsConfig(slot, { nativeTools })
  const holder = document.createElement('div')
  holder.className = 'codex-editor-holder'
  holder.setAttribute('contenteditable', 'false')
  document.body.appendChild(holder)

  const editor = new EditorJS({ holder, tools, autofocus: false })
  await editor.isReady
  const calls = spyWholeDocumentCalls(editor)
  const bridge = new EditorBridge({
    editor: editor as unknown as EditorJsLike,
    session,
    slot,
    nativeTools,
  })
  bridge.hydrate()

  const harness: Harness = {
    session,
    adapter,
    doc,
    editor,
    bridge,
    calls,
    holder,
  }
  mounted.push(harness)
  return harness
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

/** The contenteditable element of a presentation block. */
function editableOf(harness: Harness, presentationId: string): HTMLElement {
  const block = harness.editor.blocks.getById(presentationId)
  expect(block).not.toBeNull()
  const element = block?.holder?.querySelector('[data-block-id]')
  expect(element).not.toBeNull()
  return element as HTMLElement
}

/** Dispatch a DOM `beforeinput` the way a browser would. */
function dispatchBeforeInput(
  element: HTMLElement,
  inputType: string,
  data?: string,
): void {
  const event = new Event('beforeinput', { bubbles: true, cancelable: true })
  Object.assign(event, { inputType, data })
  element.dispatchEvent(event)
}

/** Select a caret at a UTF-16 offset inside an editable element. */
function placeCaret(element: HTMLElement, textOffset: number): void {
  const textNode = element.firstChild as Text | null
  const selection = document.getSelection()
  if (textNode === null || selection === null) return
  const range = document.createRange()
  range.setStart(textNode, Math.min(textOffset, textNode.data.length))
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
}

describe('EditorBridge over real Editor.js', () => {
  test('hydrates from the model without editor.save() or editor.render()', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'alpha',
        })
        session.addBlock({
          id: 'b',
          parent: null,
          kind: 'paragraph',
          text: 'beta',
        })
      },
    })

    expect(harness.editor.blocks.getBlocksCount()).toBe(2)
    expect(harness.editor.blocks.getById('ejs-b')).not.toBeNull()
    expect(editableOf(harness, 'ejs-a').textContent).toBe('alpha')
    expect(editableOf(harness, 'ejs-b').textContent).toBe('beta')
    expect(harness.calls).toEqual({ save: 0, render: 0, blocksRender: 0 })
    expect(harness.bridge.metrics.wholeDocumentSaves).toBe(0)
    expect(harness.bridge.metrics.wholeDocumentRenders).toBe(0)
    expect(harness.session.metrics.fullSnapshots).toBe(1)
  })

  test('typing becomes a fine-grained operation and never a whole-document save', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'hello',
        })
      },
    })
    const editable = editableOf(harness, 'ejs-a')
    placeCaret(editable, 5)
    dispatchBeforeInput(editable, 'insertText', ' world')

    expect(harness.session.blockText('a')).toBe('hello world')
    expect(editableOf(harness, 'ejs-a').textContent).toBe('hello world')
    expect(harness.calls).toEqual({ save: 0, render: 0, blocksRender: 0 })
    expect(harness.session.metrics.fullSnapshots).toBe(1)
    expect(harness.bridge.metrics.blockSaves).toBe(0)
  })

  test('Enter splits a block through one transaction and one undo step', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'hello world',
        })
      },
    })
    const editable = editableOf(harness, 'ejs-a')
    placeCaret(editable, 5)
    dispatchBeforeInput(editable, 'insertParagraph')

    expect(harness.session.blockIds()).toHaveLength(2)
    expect(harness.editor.blocks.getBlocksCount()).toBe(2)
    expect(harness.session.blockText('a')).toBe('hello')
    expect(
      harness.session.childIds(null).map((id) => harness.session.blockText(id)),
    ).toEqual(['hello', ' world'])

    expect(harness.session.undo()).toBe(true)
    expect(harness.session.blockIds()).toHaveLength(1)
    expect(harness.editor.blocks.getBlocksCount()).toBe(1)
    expect(harness.session.blockText('a')).toBe('hello world')
    expect(harness.calls.save).toBe(0)
  })

  test('paste of multiple lines creates sibling blocks with new identities', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'start',
        })
      },
    })
    const editable = editableOf(harness, 'ejs-a')
    placeCaret(editable, 5)
    harness.bridge.handlePaste({
      blockId: 'a',
      text: 'one\ntwo\nthree',
      selection: { start: 5, end: 5 },
    })

    expect(
      harness.session.childIds(null).map((id) => harness.session.blockText(id)),
    ).toEqual(['startone', 'two', 'three'])
    const ids = harness.session.childIds(null)
    expect(new Set(ids).size).toBe(3)
    expect(harness.editor.blocks.getBlocksCount()).toBe(3)
    expect(harness.calls.save).toBe(0)
  })

  test('remote edits project only affected blocks, without echo', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'alpha',
        })
        session.addBlock({
          id: 'b',
          parent: null,
          kind: 'paragraph',
          text: 'beta',
        })
      },
    })

    const peerDoc = new LoroDoc()
    peerDoc.setPeerId('9')
    peerDoc.import(harness.doc.export({ mode: 'snapshot' }))
    const peer = new LoroEditorSession({
      doc: peerDoc,
      adapter: createPlainSchemaAdapter({ kinds: ['paragraph', 'heading'] }),
      peer: '9',
      undo: false,
    })
    const beforeVersion = harness.doc.oplogVersion()

    const betaBefore = editableOf(harness, 'ejs-b').textContent
    const transactionsBefore = harness.session.metrics.transactions
    const outboundBefore = harness.bridge.metrics.outboundOps
    const cursor = harness.session.captureCursor('a', 2)
    const anchorBefore =
      cursor === null ? null : harness.session.resolveCursor(cursor)?.offset
    expect(anchorBefore).toBe(2)

    peer.insertText({ block: 'a', at: offset(0, 'utf16'), text: 'REMOTE ' })
    harness.session.importRemote(
      peerDoc.export({ mode: 'update', from: beforeVersion }),
    )

    expect(harness.session.blockText('a')).toBe('REMOTE alpha')
    expect(editableOf(harness, 'ejs-a').textContent).toBe('REMOTE alpha')
    expect(editableOf(harness, 'ejs-b').textContent).toBe(betaBefore)
    expect(harness.session.metrics.transactions).toBe(transactionsBefore)
    expect(harness.bridge.metrics.outboundOps).toBe(outboundBefore)
    expect(harness.bridge.metrics.inboundBatches).toBe(1)
    expect(harness.calls).toEqual({ save: 0, render: 0, blocksRender: 0 })

    // Stable caret anchor moves with the inserted remote text.
    const anchorAfter =
      cursor === null ? null : harness.session.resolveCursor(cursor)?.offset
    expect(anchorAfter).toBe(9)
  })

  test('remote insert, move and delete reach presentation block-scoped', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'alpha',
        })
        session.addBlock({
          id: 'b',
          parent: null,
          kind: 'paragraph',
          text: 'beta',
        })
      },
    })
    const peerDoc = new LoroDoc()
    peerDoc.setPeerId('9')
    peerDoc.import(harness.doc.export({ mode: 'snapshot' }))
    const peer = new LoroEditorSession({
      doc: peerDoc,
      adapter: createPlainSchemaAdapter({ kinds: ['paragraph', 'heading'] }),
      peer: '9',
      undo: false,
    })

    let version = harness.doc.oplogVersion()
    peer.addBlock({ id: 'c', parent: null, kind: 'paragraph', text: 'gamma' })
    harness.session.importRemote(
      peerDoc.export({ mode: 'update', from: version }),
    )
    expect(harness.editor.blocks.getBlocksCount()).toBe(3)
    expect(editableOf(harness, 'ejs-c').textContent).toBe('gamma')

    version = harness.doc.oplogVersion()
    peer.moveBlock({ block: 'c', parent: null, index: 0 })
    harness.session.importRemote(
      peerDoc.export({ mode: 'update', from: version }),
    )
    expect(harness.session.childIds(null)).toEqual(['c', 'a', 'b'])
    expect(harness.editor.blocks.getBlockIndex('ejs-c')).toBe(0)

    version = harness.doc.oplogVersion()
    peer.trashBlock({ block: 'b' })
    harness.session.importRemote(
      peerDoc.export({ mode: 'update', from: version }),
    )
    expect(harness.editor.blocks.getBlocksCount()).toBe(2)
    expect(harness.editor.blocks.getById('ejs-b')).toBeNull()
    expect(harness.calls).toEqual({ save: 0, render: 0, blocksRender: 0 })
  })

  test('undo keyboard shortcut is consumed by the session, not the DOM', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'base',
        })
      },
    })
    const editable = editableOf(harness, 'ejs-a')
    placeCaret(editable, 4)
    dispatchBeforeInput(editable, 'insertText', '-local')
    expect(harness.session.blockText('a')).toBe('base-local')

    const consumed = harness.bridge.handleKeyDown({ key: 'z', metaKey: true })
    expect(consumed).toBe(true)
    expect(harness.session.blockText('a')).toBe('base')
    expect(editableOf(harness, 'ejs-a').textContent).toBe('base')
    expect(harness.calls.save).toBe(0)
  })

  test('identity survives a plugin move of the presentation block', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'alpha',
        })
        session.addBlock({
          id: 'b',
          parent: null,
          kind: 'paragraph',
          text: 'beta',
        })
      },
    })
    harness.editor.blocks.move(0, 1)

    expect(harness.session.childIds(null)).toEqual(['b', 'a'])
    expect(harness.bridge.blockIdFor('ejs-a')).toBe('a')
    expect(harness.bridge.presentationIdFor('a')).toBe('ejs-a')
    expect(editableOf(harness, 'ejs-a').textContent).toBe('alpha')
    expect(harness.calls.save).toBe(0)
  })

  test('adopts a block created directly in Editor.js as a new model block', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'alpha',
        })
      },
    })

    // Simulates a tool/plugin inserting a block without going through the bridge.
    harness.editor.blocks.insert(
      'paragraph',
      { text: 'typed here' },
      undefined,
      1,
    )
    await new Promise((resolve) => setTimeout(resolve, 10))

    const ids = harness.session.childIds(null)
    expect(ids).toHaveLength(2)
    const adopted = ids[1] as string
    expect(adopted).not.toBe('a')
    expect(harness.session.blockText(adopted)).toBe('typed here')
    expect(harness.session.parentOf(adopted)).toBe(null)
    expect(harness.calls).toEqual({ save: 0, render: 0, blocksRender: 0 })

    // The adopted block keeps a stable durable ↔ presentation mapping.
    const presentationId = harness.bridge.presentationIdFor(adopted)
    expect(harness.bridge.blockIdFor(presentationId)).toBe(adopted)
  })

  test('dispose detaches presentation from the model', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'alpha',
        })
      },
    })
    harness.bridge.dispose()
    harness.session.insertText({
      block: 'a',
      at: offset(0, 'utf16'),
      text: 'x',
    })
    expect(
      harness.editor.blocks.getById('ejs-a')?.holder?.textContent ?? '',
    ).toContain('alpha')
    expect(harness.calls.save).toBe(0)
  })

  test('keeps the caret anchored through a remote insert in the focused block', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'alpha',
        })
      },
    })
    const editable = editableOf(harness, 'ejs-a')
    placeCaret(editable, 3)

    const peerDoc = new LoroDoc()
    peerDoc.setPeerId('9')
    peerDoc.import(harness.doc.export({ mode: 'snapshot' }))
    const peer = new LoroEditorSession({
      doc: peerDoc,
      adapter: createPlainSchemaAdapter({ kinds: ['paragraph', 'heading'] }),
      peer: '9',
      undo: false,
    })
    const version = harness.doc.oplogVersion()
    peer.insertText({ block: 'a', at: offset(0, 'utf16'), text: 'XY' })
    harness.session.importRemote(
      peerDoc.export({ mode: 'update', from: version }),
    )

    expect(editableOf(harness, 'ejs-a').textContent).toBe('XYalpha')
    // The caret followed the text it was anchored to (3 + 2), not its old index.
    expect(harness.bridge.metrics.caretTransforms).toBe(1)
    expect(caretOffsets(editableOf(harness, 'ejs-a'))).toEqual({
      start: 5,
      end: 5,
    })
    expect(harness.calls).toEqual({ save: 0, render: 0, blocksRender: 0 })
  })

  test('defers remote patches during IME composition and keeps the typed text', async () => {
    const harness = await mount({
      seed: (session) => {
        session.addBlock({
          id: 'a',
          parent: null,
          kind: 'paragraph',
          text: 'alpha',
        })
      },
    })

    harness.bridge.handleCompositionStart({ blockId: 'a', text: 'alpha' })

    const peerDoc = new LoroDoc()
    peerDoc.setPeerId('9')
    peerDoc.import(harness.doc.export({ mode: 'snapshot' }))
    const peer = new LoroEditorSession({
      doc: peerDoc,
      adapter: createPlainSchemaAdapter({ kinds: ['paragraph', 'heading'] }),
      peer: '9',
      undo: false,
    })
    const version = harness.doc.oplogVersion()
    peer.insertText({ block: 'a', at: offset(5, 'utf16'), text: 'REMOTE' })
    harness.session.importRemote(
      peerDoc.export({ mode: 'update', from: version }),
    )
    expect(harness.bridge.metrics.inboundDeferred).toBe(1)
    // The composing view was not disturbed while IME owned the DOM.
    expect(editableOf(harness, 'ejs-a').textContent).toBe('alpha')

    // Composition finishes with the user's IME text; both intents are kept.
    harness.bridge.handleCompositionEnd({ blockId: 'a', text: 'alpha\u4E2D' })
    expect(harness.session.blockText('a')).toContain('REMOTE')
    expect(harness.session.blockText('a')).toContain('\u4E2D')
    expect(editableOf(harness, 'ejs-a').textContent).toBe(
      harness.session.blockText('a'),
    )
    expect(harness.calls).toEqual({ save: 0, render: 0, blocksRender: 0 })
  })
})
