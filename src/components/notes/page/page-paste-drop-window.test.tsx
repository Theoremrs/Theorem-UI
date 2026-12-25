import { afterEach, describe, expect, test } from 'bun:test'
import { act, useRef } from 'react'
import { blockView, createPage, outline, PageSession, pageCapabilities } from '@theorem/automerge-editorjs'
import type { PageBinding } from '@theorem/automerge-editorjs'
import { cleanup, render } from '../../../../test/workspace'
import { pageOwner } from '../../../lib/pages/editorcn-owner'
import registrationJson from '../../../lib/pages/registry/blocks-registration.json'
import type { Note } from '../../../lib/theorem/notes'
import type { NoteEngineDocument } from '../engine/document'
import { COPIED_TYPE, decodeCopied } from './page-paste-copy'
import { usePagePasteDrop } from './page-paste-drop'

const capabilities = pageCapabilities(registrationJson)

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

async function setupHarness(
  options: { editable?: boolean; inert?: boolean; nested?: boolean; selected?: boolean; binding?: PageBinding | null } = {},
) {
  const session = new PageSession(createPage('person'))
  session.createBlock('b1', { kind: 'paragraph', text: 'first' }, null, { at: 'last' })
  session.createBlock('b2', { kind: 'paragraph', text: 'second' }, null, { at: 'last' })
  if (options.nested) {
    session.createBlock('c1', { kind: 'paragraph', text: 'child1' }, 'b2', { at: 'last' })
    session.createBlock('c2', { kind: 'paragraph', text: 'child2' }, 'b2', { at: 'last' })
  }
  session.createBlock('b3', { kind: 'paragraph', text: 'third' }, null, { at: 'last' })
  session.closeGroup()
  const owner = pageOwner({ session, capabilities })
  const doc = { capabilities, session, owner } as unknown as NoteEngineDocument
  const note = {
    documentId: 'doc-1',
    editable: options.editable ?? true,
  } as unknown as Note
  const bindingRef: { current: PageBinding | null } = { current: options.binding ?? null }
  const selected = options.selected ?? true

  function Harness() {
    const holderRef = useRef<HTMLDivElement>(null)
    const documentRef = useRef<NoteEngineDocument | null>(doc)
    const pasteDrop = usePagePasteDrop({
      note,
      holderRef,
      documentRef,
      ...(options.binding !== undefined ? { bindingRef } : {}),
      controller: undefined,
      deps: { projectId: 'proj-1' },
    })
    return (
      <div data-note-engine="">
        <div
          ref={holderRef}
          className="note-engine__holder"
          onPasteCapture={pasteDrop.onPasteCapture}
          {...(options.inert ? { inert: true } : {})}
        >
          <div className={selected ? 'ce-block ce-block--selected' : 'ce-block'} data-id="b1">
            <div contentEditable suppressContentEditableWarning>first</div>
          </div>
          <div className={selected ? 'ce-block ce-block--selected' : 'ce-block'} data-id="b2">
            <div contentEditable suppressContentEditableWarning>second</div>
          </div>
          {options.nested && (
            <>
              <div className="ce-block" data-id="c1">
                <div contentEditable suppressContentEditableWarning>child1</div>
              </div>
              <div className="ce-block" data-id="c2">
                <div contentEditable suppressContentEditableWarning>child2</div>
              </div>
            </>
          )}
          <div className="ce-block" data-id="b3">
            <div contentEditable suppressContentEditableWarning>third</div>
          </div>
        </div>
      </div>
    )
  }

  const rendered = await render(<Harness />)
  const holder = rendered.container.querySelector<HTMLDivElement>('.note-engine__holder')!
  holder.getClientRects = () => ([{ width: 400, height: 200 }] as unknown as DOMRectList)
  return { ...rendered, session, holder, bindingRef }
}

const texts = (session: PageSession) =>
  outline(session.doc).ordered
    .filter(([id]) => !blockView(session.doc, id).trashed)
    .map(([id]) => blockView(session.doc, id).text)

describe('page-paste-drop window capture listeners & belongsToHolder allow-list', () => {
  test('Shift+A over cross-block selection replaces selected blocks with "A"', async () => {
    const { session, holder } = await setupHarness()
    act(() => {
      holder.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'A', shiftKey: true, bubbles: true, cancelable: true }),
      )
    })
    expect(texts(session)).toEqual(['A', 'third'])
  })

  test('IME composition (isComposing / keyCode 229) is ignored', async () => {
    const { session, holder } = await setupHarness()
    act(() => {
      holder.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', isComposing: true, bubbles: true, cancelable: true }))
      holder.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', keyCode: 229, bubbles: true, cancelable: true }))
    })
    expect(texts(session)).toEqual(['first', 'second', 'third'])
  })

  test('unmount removes window listeners cleanly', async () => {
    const { session } = await setupHarness()
    cleanup()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
    expect(texts(session)).toEqual(['first', 'second', 'third'])
  })

  test('another [data-note-engine] is not hijacked', async () => {
    const { session } = await setupHarness()
    const other = document.createElement('div')
    other.setAttribute('data-note-engine', '')
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    other.append(editable)
    document.body.append(other)
    const ev = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true })
    editable.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(texts(session)).toEqual(['first', 'second', 'third'])
  })

  test('typing or Backspace inside a sibling StructuredBlocksEditor ([data-structured-blocks]) is not hijacked', async () => {
    const { session } = await setupHarness()
    const structured = document.createElement('div')
    structured.setAttribute('data-structured-blocks', '')
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    structured.append(editable)
    document.body.append(structured)

    const ev = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    editable.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(texts(session)).toEqual(['first', 'second', 'third'])
  })

  test('typing inside a modal dialog [contenteditable] or CodeMirror .cm-content is not hijacked', async () => {
    const { session } = await setupHarness()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const cm = document.createElement('div')
    cm.className = 'cm-content'
    cm.contentEditable = 'true'
    dialog.append(cm)
    document.body.append(dialog)

    const ev = new KeyboardEvent('keydown', { key: 'k', bubbles: true, cancelable: true })
    cm.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(texts(session)).toEqual(['first', 'second', 'third'])
  })

  test('body-targeted keydown is ignored when activeElement is inside an external editor or dialog', async () => {
    const { session } = await setupHarness()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const btn = document.createElement('button')
    btn.tabIndex = 0
    dialog.append(btn)
    document.body.append(dialog)
    btn.focus()

    const ev = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    document.body.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(texts(session)).toEqual(['first', 'second', 'third'])
  })

  test('body-targeted keydown IS handled when activeElement is body or an ancestor pane container', async () => {
    const { session, holder } = await setupHarness()
    const pane = holder.parentElement!
    pane.tabIndex = -1
    pane.focus()
    const ev = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    act(() => {
      document.body.dispatchEvent(ev)
    })
    expect(ev.defaultPrevented).toBe(true)
    expect(texts(session)).toEqual(['third'])
  })

  test('inert hidden tab ignores window keydown', async () => {
    const { session } = await setupHarness({ inert: true })
    const ev = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    document.body.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(texts(session)).toEqual(['first', 'second', 'third'])
  })

  test('cross-block cut conserves blocks exactly when marked parent has unselected visible children', async () => {
    const { session, holder } = await setupHarness({ nested: true })
    const clip = new Map<string, string>()
    const ev = new Event('cut', { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'clipboardData', {
      value: {
        setData: (type: string, value: string) => clip.set(type, value),
        getData: (type: string) => clip.get(type) ?? '',
      },
    })
    act(() => {
      holder.dispatchEvent(ev)
    })
    expect(ev.defaultPrevented).toBe(true)
    const remaining = texts(session)
    expect(remaining).toEqual(['child1', 'child2', 'third'])
    const cutSpecs = decodeCopied(clip.get(COPIED_TYPE) ?? '', capabilities)!
    expect(cutSpecs.map((s) => s.text)).toEqual(['first', 'second'])
    expect(cutSpecs.flatMap((s) => s.children ?? [])).toEqual([])
    expect(clip.get('text/plain')).toBe('first\n\nsecond')
    // Conservation: clipboard + remaining === original (no duplicated child1/child2)
    expect([...cutSpecs.map((s) => s.text), ...remaining]).toEqual(['first', 'second', 'child1', 'child2', 'third'])
  })

  test('nested live transclusion inside outer holder is isolated while outer note keeps .ce-block--selected', async () => {
    const { session, holder } = await setupHarness()
    // Mount a nested [data-note-engine] > .note-engine__holder > .codex-editor inside the outer holder.
    const nestedEngine = document.createElement('div')
    nestedEngine.setAttribute('data-note-engine', '')
    const nestedHolder = document.createElement('div')
    nestedHolder.className = 'note-engine__holder'
    const nestedCodex = document.createElement('div')
    nestedCodex.className = 'codex-editor'
    const nestedBlock = document.createElement('div')
    nestedBlock.className = 'ce-block ce-block--selected'
    nestedBlock.dataset.id = 'nested-b1'
    const nestedEdit = document.createElement('div')
    nestedEdit.contentEditable = 'true'
    nestedEdit.textContent = 'nested text'
    nestedBlock.append(nestedEdit)
    nestedCodex.append(nestedBlock)
    nestedHolder.append(nestedCodex)
    nestedEngine.append(nestedHolder)
    holder.append(nestedEngine)

    nestedEdit.focus()
    const kd = new KeyboardEvent('keydown', { key: 'Q', bubbles: true, cancelable: true })
    nestedEdit.dispatchEvent(kd)
    expect(kd.defaultPrevented).toBe(false)

    const bs = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    nestedEdit.dispatchEvent(bs)
    expect(bs.defaultPrevented).toBe(false)

    const cutEv = new Event('cut', { bubbles: true, cancelable: true })
    Object.defineProperty(cutEv, 'clipboardData', {
      value: { setData: () => {}, getData: () => '' },
    })
    nestedEdit.dispatchEvent(cutEv)
    expect(cutEv.defaultPrevented).toBe(false)
    expect(texts(session)).toEqual(['first', 'second', 'third'])

    // Even if outer blocks are NOT selected, nested `.ce-block--selected` must not be read by outer holder.
    for (const el of holder.querySelectorAll(':scope > .ce-block--selected')) {
      el.classList.remove('ce-block--selected')
    }
    const bodyBs = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    document.body.focus()
    document.body.dispatchEvent(bodyBs)
    expect(bodyBs.defaultPrevented).toBe(false)
    expect(texts(session)).toEqual(['first', 'second', 'third'])
  })

  test('events inside [data-note-find-bar] inside the same [data-note-engine] are never hijacked', async () => {
    const { session, holder } = await setupHarness()
    const findBar = document.createElement('div')
    findBar.setAttribute('data-note-find-bar', '')
    const btn = document.createElement('button')
    btn.textContent = 'Next'
    findBar.append(btn)
    holder.parentElement!.append(findBar)

    btn.focus()
    const kd = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    btn.dispatchEvent(kd)
    expect(kd.defaultPrevented).toBe(false)
    expect(texts(session)).toEqual(['first', 'second', 'third'])
  })

  test('pure-hidden external HTML paste (empty plain text) calls preventDefault and leaves blocks unchanged (single block & cross-block)', async () => {
    const hiddenHtml = '<div aria-hidden="true" style="position:absolute;left:-20px">trap</div><span style="display:none">hidden</span>'
    const makePaste = () => {
      const ev = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'clipboardData', {
        value: {
          files: [],
          types: ['text/html'],
          getData: (type: string) => (type === 'text/html' ? hiddenHtml : ''),
        },
      })
      return ev
    }

    // (a) Single focused block (no .ce-block--selected)
    const single = await setupHarness({ selected: false })
    const b1Edit = single.holder.querySelector<HTMLElement>('.ce-block[data-id="b1"] [contenteditable="true"]')!
    b1Edit.focus()
    const ev1 = makePaste()
    act(() => {
      b1Edit.dispatchEvent(ev1)
    })
    expect(ev1.defaultPrevented).toBe(true)
    expect(texts(single.session)).toEqual(['first', 'second', 'third'])
    cleanup()

    // (b) Cross-block .ce-block--selected (body-targeted window paste)
    const across = await setupHarness({ selected: true })
    document.body.focus()
    const ev2 = makePaste()
    act(() => {
      document.body.dispatchEvent(ev2)
    })
    expect(ev2.defaultPrevented).toBe(true)
    expect(texts(across.session)).toEqual(['first', 'second', 'third'])
  })

  test('focusPlaced 0ms timer does not throw when binding.destroy() clears editor.blocks before tick', async () => {
    const fakeEditor: Record<string, unknown> = {
      blocks: {
        getBlocksCount: () => 1,
        getBlockByIndex: () => ({ id: 'b3' }),
      },
      caret: { setToBlock: () => {} },
    }
    const fakeBinding = {
      editor: fakeEditor,
      flush: () => {},
      setCaret: () => true,
    } as unknown as PageBinding
    const { holder, bindingRef } = await setupHarness({ binding: fakeBinding })

    let timerCallback: (() => void) | null = null
    const origSetTimeout = globalThis.setTimeout
    globalThis.setTimeout = ((fn: () => void) => {
      timerCallback = fn
      return 0 as unknown as ReturnType<typeof setTimeout>
    }) as typeof setTimeout
    try {
      act(() => {
        holder.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
        )
      })
      // Simulate Editor.js destroy() wiping all keys on editor and clearing bindingRef before the 0ms timer fires.
      for (const key of Object.keys(fakeEditor)) delete fakeEditor[key]
      bindingRef.current = null
      expect(timerCallback).not.toBeNull()
      expect(() => timerCallback!()).not.toThrow()
    } finally {
      globalThis.setTimeout = origSetTimeout
    }
  })
})
