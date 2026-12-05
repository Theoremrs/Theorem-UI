// SOURCING: spec §6.3 ("Represent nesting in the canonical tree. [...] A nested
// tool may mount child views, including an Editor.js instance if necessary, only
// against the same session and the relevant subtree. No independent child
// snapshots or competing undo stacks.") over the canonical tree the session
// owns. A real Editor.js 2.31.7 in happy-dom, a real Loro document.
//
// What these cases hold: a block's children are drawn in a region of their own,
// the region is a view of the SAME session (not a second document, not a second
// undo stack), typing in it is one operation on the one document, Tab/Shift+Tab
// move a block in and out of the tree with its caret and its identity, a move
// out of a scope leaves no presentation behind, and a disposal takes every level
// with it. A text patch never enumerates the presentation.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { LoroDoc } from 'loro-crdt/base64'
import {
  CHILDREN_ATTR,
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
  options: { children?: boolean; indent?: boolean } = {},
): Promise<View> {
  const holder = document.createElement('div')
  document.body.appendChild(holder)
  const bridge = await mountEditorJs({
    session,
    holder,
    EditorJS: EditorJS as unknown as new (config: unknown) => EditorJsLike,
    nativeTools: [{ kind: ParagraphTool.kind, tool: ParagraphTool }],
    children: options.children,
    indent: options.indent,
  })
  const view = { bridge, editor: bridge.editor as unknown as EditorJS, holder }
  views.push(view)
  return view
}

/** The region one block's children are drawn in. */
function regionOf(view: View, parent: string): HTMLElement | null {
  return view.holder.querySelector<HTMLElement>(
    `[${CHILDREN_ATTR}="${parent}"]`,
  )
}

/** The element presenting a block, wherever it is drawn. */
function blockElement(view: View, block: string): HTMLElement {
  const element = view.holder.querySelector<HTMLElement>(
    `[data-block-id="${block}"]`,
  )
  if (element === null) throw new Error(`no presentation for ${block}`)
  return element
}

/** The text a block is presented with. */
function drawn(view: View, block: string): string {
  return blockElement(view, block).textContent ?? ''
}

/** A keystroke the way a browser reports it, from inside a block's text. */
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

/** A collapsed caret at `offset` inside `element`, announced as a selection. */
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

/** One character, through the browser's typing path. */
function type(element: HTMLElement, text: string): void {
  const before = new Event('beforeinput', { bubbles: true, cancelable: true })
  Object.assign(before, { inputType: 'insertText', data: text })
  element.dispatchEvent(before)
}

/** The caret's offset, when it is inside `scope`. */
async function caretInside(scope: HTMLElement): Promise<number | null> {
  return until(() => {
    const selection = scope.ownerDocument.getSelection()
    if (selection === null || selection.rangeCount === 0) return null
    const range = selection.getRangeAt(0)
    if (!scope.contains(range.startContainer)) return null
    const walker = scope.ownerDocument.createTreeWalker(scope, 4)
    let total = 0
    let node = walker.nextNode()
    while (node !== null && node !== range.startContainer) {
      total += (node as Text).data.length
      node = walker.nextNode()
    }
    return node === null ? null : total + range.startOffset
  }, 'the caret inside the scope')
}

/** A document with one section holding two paragraphs. */
/**
 * Wait for a child level to finish opening.
 *
 * A level is an Editor.js instance, so opening one resolves a tick later than
 * the region that holds it; the assertion is about what it draws, not about when.
 */
async function until<T>(
  check: () => T | undefined | null | false,
  what: string,
  timeout = 3000,
): Promise<T> {
  const start = Date.now()
  for (;;) {
    const value = check()
    if (value !== undefined && value !== null && value !== false) return value
    if (Date.now() - start > timeout)
      throw new Error(`timed out waiting: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/** A document with one section holding two paragraphs. */
function sectioned(session: LoroEditorSession): void {
  session.addBlock({
    id: 'intro',
    parent: null,
    kind: 'paragraph',
    text: 'intro',
  })
  session.addBlock({
    id: 'section',
    parent: null,
    kind: 'paragraph',
    text: 'section',
  })
  session.addBlock({
    id: 'c1',
    parent: 'section',
    kind: 'paragraph',
    text: 'child one',
  })
  session.addBlock({
    id: 'c2',
    parent: 'section',
    kind: 'paragraph',
    text: 'child two',
  })
}

afterEach(() => {
  while (views.length > 0) {
    const view = views.pop()
    if (view === undefined) continue
    view.bridge.dispose()
    view.editor.destroy()
    view.holder.remove()
  }
})

describe('children as scoped views of one session', () => {
  test('a block’s children are drawn in a region of their own, from the same session', async () => {
    const { session } = newSession(sectioned)
    const view = await present(session, { children: true })

    // Two roots, and the section has a region the roots do not have.
    expect(view.editor.blocks.getBlocksCount()).toBe(2)
    expect(regionOf(view, 'intro')).toBeNull()
    const region = regionOf(view, 'section')
    expect(region).not.toBeNull()
    // One document, one outbox, one undo stack: the level is a view, not a copy.
    const child = await until(
      () => view.bridge.childViews[0],
      'the section’s child view',
    )
    expect(child.session).toBe(session)
    expect(child.editor).not.toBe(view.bridge.editor)
    expect(child.presentationIdFor('c1')).toBe(
      view.bridge.presentationIdFor('c1'),
    )
    expect(region?.querySelectorAll('[data-block-id]').length).toBe(2)
    expect(drawn(view, 'c1')).toBe('child one')

    // An edit in the nested view is an edit of the one document.
    caretAt(blockElement(view, 'c1'), 9)
    type(blockElement(view, 'c1'), '!')
    expect(session.blockText('c1')).toBe('child one!')
    expect(drawn(view, 'c2')).toBe('child two')
    expect(session.canUndo()).toBe(true)
    session.undo()
    expect(session.blockText('c1')).toBe('child one')
    expect(drawn(view, 'c1')).toBe('child one')
  })

  test('children are opt-in: a presentation that did not ask for them draws none', async () => {
    const { session } = newSession(sectioned)
    const view = await present(session)
    expect(regionOf(view, 'section')).toBeNull()
    expect(view.bridge.childViews.length).toBe(0)
    expect(view.holder.querySelector('[data-block-id="c1"]')).toBeNull()
  })

  test('Tab indents the focused block into its previous sibling, Shift+Tab takes it back', async () => {
    const { session } = newSession((s) => {
      s.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'alpha' })
      s.addBlock({ id: 'b', parent: null, kind: 'paragraph', text: 'bravo' })
    })
    const view = await present(session, { children: true, indent: true })

    caretAt(blockElement(view, 'b'), 2)
    press(blockElement(view, 'b'), 'Tab')
    expect(session.parentOf('b')).toBe('a')
    await until(() => view.bridge.childViews[0], 'the level `a` now holds')
    // The block kept its identity and its caret: it is drawn under `a` now,
    // with the caret where the person left it.
    expect(regionOf(view, 'a')).not.toBeNull()
    expect(drawn(view, 'b')).toBe('bravo')
    expect(view.bridge.childViews.length).toBe(1)
    expect(await caretInside(regionOf(view, 'a') as HTMLElement)).toBe(2)

    // One gesture, one undo step: the move is the session's own transaction.
    session.undo()
    expect(session.parentOf('b')).toBeNull()
    expect(regionOf(view, 'a')).toBeNull()
    expect(drawn(view, 'b')).toBe('bravo')

    session.redo()
    expect(session.parentOf('b')).toBe('a')

    // Shift+Tab on the nested block takes it back out, after the parent it left.
    const nested = await until(
      () => view.bridge.childViews[0],
      'the level `a` holds again',
    )
    const element = blockElement(view, 'b')
    expect(nested.session).toBe(session)
    element.focus()
    caretAt(element, 5)
    press(element, 'Tab', true)
    expect(session.parentOf('b')).toBeNull()
    expect(session.childIds(null)).toEqual(['a', 'b'])
    expect(regionOf(view, 'a')).toBeNull()
  })

  test('a block moved to another scope leaves no presentation behind', async () => {
    const { session } = newSession(sectioned)
    const view = await present(session, { children: true })
    await until(() => view.bridge.childViews[0], 'the first level')
    expect(regionOf(view, 'section')).not.toBeNull()

    // The child becomes a root: the nested view must stop drawing it, and the
    // top level must draw it exactly once.
    session.moveBlock({ block: 'c1', parent: null, index: 2 })
    expect(regionOf(view, 'section')).not.toBeNull()
    expect(drawn(view, 'c1')).toBe('child one')
    expect(view.holder.querySelectorAll('[data-block-id="c1"]').length).toBe(1)
    expect(session.childIds('section')).toEqual(['c2'])
    await until(() => view.bridge.childViews.length === 1, 'one level left')

    // And the last child going takes the region, and its editor, with it.
    session.moveBlock({ block: 'c2', parent: null, index: 3 })
    expect(regionOf(view, 'section')).toBeNull()
    expect(view.bridge.childViews.length).toBe(0)
    expect(session.blockIds().length).toBe(4)
  })

  test('a nested level nests in turn, against the same session', async () => {
    const { session } = newSession((s) => {
      s.addBlock({ id: 'a', parent: null, kind: 'paragraph', text: 'a' })
      s.addBlock({ id: 'b', parent: 'a', kind: 'paragraph', text: 'b' })
      s.addBlock({ id: 'c', parent: 'b', kind: 'paragraph', text: 'c' })
    })
    const view = await present(session, { children: true })
    const first = await until(
      () => view.bridge.childViews[0],
      'the first level',
    )
    const second = await until(() => first.childViews[0], 'the second level')
    expect(first.session).toBe(session)
    expect(second.session).toBe(session)
    expect(drawn(view, 'c')).toBe('c')
    const region = view.holder.querySelector(
      `[${CHILDREN_ATTR}="b"]`,
    ) as HTMLElement | null
    expect(region).not.toBeNull()
    expect(region?.querySelector('[data-block-id="c"]')).not.toBeNull()
  })

  test('a structural change elsewhere keeps the level it already has', async () => {
    const { session } = newSession(sectioned)
    const view = await present(session, { children: true })
    const child = await until(
      () => view.bridge.childViews[0],
      'the section’s child view',
    )

    // A block beside the nesting changes the tree's shape, so the regions are
    // reconciled -- but a level that is already open is the same level, not a
    // second editor: a remount would drop its caret, its IME state and its
    // listeners on every unrelated insert.
    session.addBlock({
      id: 'new',
      parent: null,
      kind: 'paragraph',
      text: 'new',
    })
    session.insertText({ block: 'new', at: offset(3, 'utf16'), text: '!' })
    expect(view.bridge.childViews.length).toBe(1)
    expect(view.bridge.childViews[0]).toBe(child)
    expect(drawn(view, 'c1')).toBe('child one')
  })

  test('dispose takes every level with it', async () => {
    const { session } = newSession(sectioned)
    const view = await present(session, { children: true })
    const nested = await until(
      () => view.bridge.childViews[0],
      'the child view',
    )
    expect(nested.activeListeners).toBeGreaterThan(0)

    view.bridge.dispose()
    expect(view.bridge.childViews.length).toBe(0)
    expect(nested.isDisposed).toBe(true)
    expect(view.bridge.activeListeners).toBe(0)

    // The disposed levels stop projecting: a remote edit still reaches the
    // session, and nothing draws it.
    session.insertText({ block: 'c1', at: offset(0, 'utf16'), text: 'x' })
    expect(view.bridge.childViews.length).toBe(0)
  })

  test('a text patch does not enumerate the presentation', async () => {
    const { session } = newSession(sectioned)
    const view = await present(session, { children: true })
    await until(() => view.bridge.childViews[0], 'the child view')
    const blocks = view.editor.blocks as unknown as {
      getBlocksCount(): number
      getBlockByIndex(index: number): unknown
      getById(id: string): unknown
    }
    let scans = 0
    for (const name of [
      'getBlocksCount',
      'getBlockByIndex',
      'getById',
    ] as const) {
      const original = blocks[name].bind(blocks)
      ;(blocks as unknown as Record<string, unknown>)[name] = (
        ...args: unknown[]
      ) => {
        scans += 1
        return (original as (...rest: unknown[]) => unknown)(...args)
      }
    }

    // Typing, a mark, an attribute: none of them changes the tree's shape, so
    // none of them walks the editor's blocks (or the scope's children).
    session.transact([
      { type: 'text-insert', block: 'c1', at: offset(9, 'utf16'), text: '!' },
      {
        type: 'mark',
        block: 'c1',
        range: { start: offset(0, 'utf16'), end: offset(5, 'utf16') },
        mark: 'bold',
        value: true,
      },
      { type: 'block-attrs', block: 'c1', attrs: { level: 2 } },
    ])
    expect(scans).toBe(0)
    expect(drawn(view, 'c1')).toBe('child one!')
  })
})
