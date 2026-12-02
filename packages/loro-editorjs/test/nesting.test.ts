import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { LoroDoc } from 'loro-crdt/base64'
import {
  LoroEditorSession,
  ParagraphTool,
  createPlainSchemaAdapter,
  mountEditorJs,
  offset,
} from '../src/index.ts'
import type { EditorBridge, EditorJsLike } from '../src/index.ts'

interface View {
  readonly bridge: EditorBridge
  readonly editor: EditorJS
  readonly holder: HTMLElement
}

const views: View[] = []

function newSession(seed: (session: LoroEditorSession) => void) {
  const doc = new LoroDoc()
  doc.setPeerId('1')
  const session = new LoroEditorSession({
    doc,
    adapter: createPlainSchemaAdapter({ kinds: ['paragraph'] }),
    peer: '1',
    undo: { mergeInterval: 0 },
  })
  seed(session)
  return { doc, session }
}

async function present(
  session: LoroEditorSession,
  scope: string | null,
): Promise<View> {
  const holder = document.createElement('div')
  document.body.appendChild(holder)
  const bridge = await mountEditorJs({
    session,
    holder,
    EditorJS: EditorJS as unknown as new (config: unknown) => EditorJsLike,
    nativeTools: [{ kind: ParagraphTool.kind, tool: ParagraphTool }],
    scope,
  })
  const view = { bridge, editor: bridge.editor as unknown as EditorJS, holder }
  views.push(view)
  return view
}

function textOf(view: View, presentationId: string): string {
  const block = view.editor.blocks.getById(presentationId)
  return block?.holder?.querySelector('[data-block-id]')?.textContent ?? ''
}

afterEach(() => {
  while (views.length > 0) {
    const view = views.pop()
    if (view === undefined) continue
    view.bridge.dispose()
    const editor = view.editor as unknown as { destroy?: () => void }
    if (typeof editor.destroy === 'function') editor.destroy()
    view.holder.remove()
  }
})

describe('nested views and lifecycle', () => {
  test('a nested view presents one subtree through the same session', async () => {
    const { session } = newSession((s) => {
      s.addBlock({ id: 'root', parent: null, kind: 'paragraph', text: 'root' })
      s.addBlock({
        id: 'section',
        parent: null,
        kind: 'paragraph',
        text: 'section',
      })
      s.addBlock({
        id: 'c1',
        parent: 'section',
        kind: 'paragraph',
        text: 'child one',
      })
      s.addBlock({
        id: 'c2',
        parent: 'section',
        kind: 'paragraph',
        text: 'child two',
      })
    })

    const parent = await present(session, null)
    const child = await present(session, 'section')

    expect(parent.editor.blocks.getBlocksCount()).toBe(2)
    expect(child.editor.blocks.getBlocksCount()).toBe(2)
    expect(child.bridge.session).toBe(parent.bridge.session)
    expect(textOf(child, 'ejs-c1')).toBe('child one')

    // An edit through the nested view is the same document edit and the same
    // undo stack; the parent view sees only its own blocks.
    session.insertText({ block: 'c1', at: offset(9, 'utf16'), text: '!' })
    expect(textOf(child, 'ejs-c1')).toBe('child one!')
    expect(textOf(parent, 'ejs-section')).toBe('section')
    expect(session.canUndo()).toBe(true)
    session.undo()
    expect(session.blockText('c1')).toBe('child one')

    child.bridge.dispose()
    expect(child.bridge.activeListeners).toBe(0)
    // The parent view is unaffected by the child view's disposal.
    session.insertText({ block: 'root', at: offset(4, 'utf16'), text: '!' })
    expect(textOf(parent, 'ejs-root')).toBe('root!')
  })

  test('presentation identity is stable across reopen', async () => {
    const { doc, session } = newSession((s) => {
      s.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'alpha' })
    })
    const first = await present(session, null)
    expect(first.bridge.presentationIdFor('a')).toBe('ejs-a')
    expect(textOf(first, 'ejs-a')).toBe('alpha')

    const reopenedDoc = new LoroDoc()
    reopenedDoc.setPeerId('2')
    reopenedDoc.import(doc.export({ mode: 'snapshot' }))
    const reopened = new LoroEditorSession({
      doc: reopenedDoc,
      adapter: createPlainSchemaAdapter({ kinds: ['paragraph'] }),
      peer: '2',
    })
    const second = await present(reopened, null)
    expect(second.bridge.presentationIdFor('a')).toBe('ejs-a')
    expect(second.bridge.blockIdFor('ejs-a')).toBe('a')
    expect(textOf(second, 'ejs-a')).toBe('alpha')
    reopened.dispose()
  })

  test('dispose releases every subscription and stops projection', async () => {
    const { doc, session } = newSession((s) => {
      s.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'alpha' })
    })
    const view = await present(session, null)
    expect(view.bridge.activeListeners).toBeGreaterThan(0)

    const batches: number[] = []
    const unsubscribe = session.subscribe((batch) =>
      batches.push(batch.patches.length),
    )

    view.bridge.dispose()
    expect(view.bridge.activeListeners).toBe(0)

    const remoteDoc = new LoroDoc()
    remoteDoc.setPeerId('9')
    remoteDoc.import(doc.export({ mode: 'snapshot' }))
    const remote = new LoroEditorSession({
      doc: remoteDoc,
      adapter: createPlainSchemaAdapter({ kinds: ['paragraph'] }),
      peer: '9',
      undo: false,
    })
    const version = doc.oplogVersion()
    remote.insertText({ block: 'a', at: offset(0, 'utf16'), text: 'x' })
    session.importRemote(remoteDoc.export({ mode: 'update', from: version }))

    // The session still publishes patches; the disposed view just stops applying.
    expect(batches.length).toBeGreaterThan(0)
    expect(textOf(view, 'ejs-a')).toBe('alpha')

    unsubscribe()
    session.dispose()
    const before = batches.length
    remote.insertText({ block: 'a', at: offset(1, 'utf16'), text: 'y' })
    session.importRemote(
      remoteDoc.export({ mode: 'update', from: doc.oplogVersion() }),
    )
    expect(batches.length).toBe(before)
  })
})
