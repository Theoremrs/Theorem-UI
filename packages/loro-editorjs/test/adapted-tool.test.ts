import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { LoroDoc } from 'loro-crdt/base64'
import {
  EditorBridge,
  LoroEditorSession,
  createPlainSchemaAdapter,
  defineAdaptedTool,
  mountEditorJs,
  offset,
} from '../src/index.ts'
import type { AdaptedToolRegistration, EditorJsLike } from '../src/index.ts'

/** A third-party style tool with its own data shape and its own save timing. */
class CaptionTool {
  static gate: Promise<void> | null = null
  static saveCount = 0
  static savedTexts: string[] = []

  static get toolbox(): { title: string } {
    return { title: 'Caption' }
  }

  private element: HTMLElement | null = null
  private readonly data: Record<string, unknown>

  constructor(options: { data?: Record<string, unknown> }) {
    this.data = options.data ?? {}
  }

  render(): HTMLElement {
    const element = document.createElement('div')
    element.contentEditable = 'true'
    element.textContent =
      typeof this.data.text === 'string' ? this.data.text : ''
    this.element = element
    return element
  }

  async save(): Promise<Record<string, unknown>> {
    CaptionTool.saveCount += 1
    const text =
      this.element?.textContent ??
      (typeof this.data.text === 'string' ? this.data.text : '')
    CaptionTool.savedTexts.push(text)
    if (CaptionTool.gate !== null) await CaptionTool.gate
    return { text, align: this.data.align ?? 'left' }
  }
}

const mounted: Array<{
  bridge: EditorBridge
  editor: EditorJS
  holder: HTMLElement
}> = []

async function mount(
  options: {
    capabilities?: 'caption' | 'broken'
    seedTwo?: boolean
  } = {},
) {
  const doc = new LoroDoc()
  doc.setPeerId('1')
  const adapter = createPlainSchemaAdapter({ structuredFields: ['align'] })
  const session = new LoroEditorSession({
    doc,
    adapter,
    peer: '1',
    undo: { mergeInterval: 0 },
  })
  session.addBlock({
    id: 'a',
    parent: null,
    kind: 'caption',
    text: 'alpha',
    attrs: { align: 'left' },
  })
  if (options.seedTwo === true) {
    session.addBlock({
      id: 'b',
      parent: null,
      kind: 'caption',
      text: 'beta',
      attrs: { align: 'left' },
    })
  }
  session.metrics.fullSnapshots = 0

  const tool =
    options.capabilities === 'broken'
      ? defineAdaptedTool(
          class BrokenTool {
            static get toolbox(): { title: string } {
              return { title: 'Broken' }
            }

            render(): HTMLElement {
              const element = document.createElement('div')
              element.contentEditable = 'true'
              return element
            }

            save(): unknown {
              return 'not-a-payload' as unknown
            }
          } as never,
          { kind: 'caption' },
        )
      : defineAdaptedTool(CaptionTool as never, {
          kind: 'caption',
          hooks: { textField: 'text' },
        })

  const holder = document.createElement('div')
  document.body.appendChild(holder)
  const adaptedTools: AdaptedToolRegistration[] = [
    { kind: 'caption', tool: tool.tool, hooks: tool.hooks },
  ]
  const bridge = await mountEditorJs({
    session,
    holder,
    EditorJS: EditorJS as unknown as new (config: unknown) => EditorJsLike,
    adaptedTools,
  })
  const editor = bridge.editor as unknown as EditorJS
  // Editor.js binds per-block event wiring in a requestIdleCallback; let it run
  // before a test fakes a change event.
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
  mounted.push({ bridge, editor, holder })
  return { session, doc, bridge, editor, holder }
}

function presentationBlockId(editor: EditorJS, index: number): string {
  return editor.blocks.getBlockByIndex(index)?.id ?? ''
}

function setToolText(editor: EditorJS, index: number, text: string): void {
  const block = editor.blocks.getBlockByIndex(index)
  const element = block?.holder?.querySelector(
    '[contenteditable="true"]',
  ) as HTMLElement | null
  expect(element).not.toBeNull()
  if (element !== null) element.textContent = text
}

function dispatchChange(editor: EditorJS, id: string): void {
  editor.blocks.getById(id)?.dispatchChange()
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  CaptionTool.gate = null
  CaptionTool.saveCount = 0
  CaptionTool.savedTexts = []
  while (mounted.length > 0) {
    const entry = mounted.pop()
    if (entry === undefined) continue
    entry.bridge.dispose()
    entry.editor.destroy()
    entry.holder.remove()
  }
})

describe('AdaptedTool capture', () => {
  test('captures only the affected block and emits minimal operations', async () => {
    const { session, bridge, editor } = await mount({ seedTwo: true })
    expect(editor.blocks.getBlocksCount()).toBe(2)
    const firstId = presentationBlockId(editor, 0)
    // Hydration is the one whole-document read; nothing below may add another.
    const hydrationReads = session.metrics.fullSnapshots
    expect(hydrationReads).toBe(1)

    setToolText(editor, 0, 'alpha edited')
    dispatchChange(editor, firstId)
    await flush()

    expect(session.blockText('a')).toBe('alpha edited')
    expect(session.blockText('b')).toBe('beta')
    // Only the affected block was captured: the untouched block was never saved.
    expect(CaptionTool.savedTexts.length).toBeGreaterThan(0)
    expect(CaptionTool.savedTexts).toContain('alpha edited')
    expect(CaptionTool.savedTexts).not.toContain('beta')
    expect(session.metrics.fullSnapshots).toBe(hydrationReads)
    expect(bridge.metrics.wholeDocumentSaves).toBe(0)
    expect(bridge.conflicts).toEqual([])
  })

  test('emits no operation for a duplicate change event', async () => {
    const { session, bridge, editor } = await mount()
    const id = presentationBlockId(editor, 0)
    setToolText(editor, 0, 'alpha!')
    dispatchChange(editor, id)
    await flush()
    const afterFirst = session.metrics.transactions
    dispatchChange(editor, id)
    await flush()
    await flush()
    expect(session.metrics.transactions).toBe(afterFirst)
    expect(bridge.metrics.blockSaves).toBeGreaterThan(1)
  })

  test('merges a delayed capture that races an inbound edit, keeping both intents', async () => {
    const { session, doc, bridge, editor } = await mount()
    const id = presentationBlockId(editor, 0)

    let release: () => void = () => {}
    CaptionTool.gate = new Promise((resolve) => {
      release = () => resolve()
    })

    setToolText(editor, 0, 'alpha LOCAL')
    dispatchChange(editor, id)
    await flush()

    // Remote edit lands while the adapted capture is still in flight.
    const remoteDoc = new LoroDoc()
    remoteDoc.setPeerId('9')
    remoteDoc.import(doc.export({ mode: 'snapshot' }))
    const remote = new LoroEditorSession({
      doc: remoteDoc,
      adapter: createPlainSchemaAdapter({ structuredFields: ['align'] }),
      peer: '9',
      undo: false,
    })
    const version = doc.oplogVersion()
    remote.insertText({ block: 'a', at: offset(0, 'utf16'), text: 'REMOTE ' })
    session.importRemote(remoteDoc.export({ mode: 'update', from: version }))
    expect(session.blockText('a')).toBe('REMOTE alpha')

    release()
    await flush()
    await flush()

    // Both intents survive; no full-block replacement.
    expect(session.blockText('a')).toBe('REMOTE alpha LOCAL')
    expect(bridge.conflicts).toEqual([])
    expect(bridge.metrics.wholeDocumentSaves).toBe(0)
  })

  test('refuses an unknown payload and keeps the canonical data intact', async () => {
    const { session, bridge, editor } = await mount({ capabilities: 'broken' })
    const id = presentationBlockId(editor, 0)
    const transactions = session.metrics.transactions
    dispatchChange(editor, id)
    await flush()

    expect(session.blockText('a')).toBe('alpha')
    expect(bridge.conflicts.length).toBeGreaterThan(0)
    expect(bridge.conflicts[0]?.code).toStartWith('refused:')
    expect(session.metrics.transactions).toBe(transactions)
  })

  test('stops capturing after dispose', async () => {
    const { session, bridge, editor } = await mount()
    const id = presentationBlockId(editor, 0)
    bridge.dispose()
    setToolText(editor, 0, 'ignored')
    dispatchChange(editor, id)
    await flush()
    expect(session.blockText('a')).toBe('alpha')
    expect(bridge.activeListeners).toBe(0)
  })
})

describe('a change event for a block the document no longer shows', () => {
  test('is dropped instead of captured, and the block is forgotten', async () => {
    const { session, bridge, editor } = await mount()
    const id = presentationBlockId(editor, 0)
    // Another writer's removal lands first: the document no longer shows the
    // block, while Editor.js still holds the element the person typed in. (A
    // block absent from the session's index entirely -- a subtree another peer
    // removed -- is the harder case of the same rule: before this guard the
    // capture was queued for it and the tool's own save named a block that was
    // gone, recorded as a `refused:unknown-block` change event.)
    session.trashBlock({ block: 'a' })
    expect(session.hasBlock('a')).toBe(false)

    const saves = CaptionTool.saveCount
    setToolText(editor, 0, 'typed into a block that is gone')
    dispatchChange(editor, id)
    await flush()
    await flush()

    // A block the document does not show is not an edit: the tool is not asked
    // to save it, nothing is written, and no refusal is recorded against it.
    expect(CaptionTool.saveCount).toBe(saves)
    expect(bridge.conflicts).toEqual([])
    expect(bridge.metrics.conflicts).toBe(0)
  })
})
