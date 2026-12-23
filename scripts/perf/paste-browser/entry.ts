// SOURCING: Editor.js 2.31.7 and `@theorem/automerge-editorjs`'s `mountPage` (the same mount the Pages
// E2E harness uses). An ISOLATED browser harness: no server, no sync adapter, no auth. The page bytes come
// from the runner; an "agent" is a second PageSession in this tab whose bytes go through `importRemote`,
// the path a pull takes. The runner drives the keyboard; this file only times what happens in the tab.

import EditorJS from '@editorjs/editorjs'
import { blockView, loadPage, mountPage, PageSession } from '../../../packages/automerge-editorjs/src/index.ts'
import type { EditorFactory, PageBinding } from '../../../packages/automerge-editorjs/src/index.ts'

declare global {
  interface Window {
    __bench?: unknown
  }
}

const now = () => performance.now()
/** After the next frame is produced: a rAF callback runs before paint, the task after it runs after. */
const afterPaint = () => new Promise<number>((resolve) => requestAnimationFrame(() => setTimeout(() => resolve(now()), 0)))

async function main() {
  const bytes = new Uint8Array(await (await fetch('/page.am')).arrayBuffer())
  const t0 = now()
  const session = new PageSession(loadPage(bytes, 'person'))
  const tLoaded = now()
  const holder = document.getElementById('editor') as HTMLElement
  const binding: PageBinding = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
  const tMounted = now()
  const tMountPaint = await afterPaint()
  const agent = new PageSession(loadPage(bytes, 'agent'))

  // Time inside the session's text writes (the binding's DOM -> page step calls these).
  const writes: Array<{ op: string; ms: number; length: number }> = []
  for (const op of ['insertText', 'deleteText'] as const) {
    const original = session[op].bind(session) as (id: string, index: number, value: never) => void
    ;(session as unknown as Record<string, unknown>)[op] = (id: string, index: number, value: never) => {
      const t = now()
      original(id, index, value)
      writes.push({ op, ms: now() - t, length: typeof value === 'string' ? (value as string).length : (value as number) })
    }
  }

  // The session's undo and redo, timed: each emits the change the binding redraws from, synchronously.
  const history: Array<{ op: string; ms: number }> = []
  for (const op of ['undo', 'redo'] as const) {
    const original = session[op].bind(session)
    ;(session as unknown as Record<string, unknown>)[op] = () => {
      const t = now()
      const result = original()
      history.push({ op, ms: now() - t })
      return result
    }
  }

  // Key timing: a window capture listener runs before the binding's holder listener. A message posted
  // there is delivered in a later task, after the whole keydown dispatch (the binding's synchronous
  // flush + undo/redo + redraw) is done. (A microtask would run between listeners, too early.)
  let keyMark: { key: string; down: number; handled?: number } | null = null
  window.addEventListener(
    'keydown',
    (event) => {
      if (!(event.ctrlKey || event.metaKey)) return
      const mark = { key: `${event.shiftKey ? 'shift+' : ''}${event.key.toLowerCase()}`, down: now() } as {
        key: string
        down: number
        handled?: number
      }
      keyMark = mark
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        mark.handled = now()
        channel.port1.close()
      }
      channel.port2.postMessage(null)
    },
    true,
  )

  const editableOf = (id: string) =>
    holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`)
  const domText = (id: string) => editableOf(id)?.textContent ?? null
  const pageText = (id: string) => blockView(session.doc, id).text

  /** Resolve when `test` holds for the block's DOM, timed in the MutationObserver callback that saw it. */
  const domWhen = (id: string, test: (text: string) => boolean, timeoutMs = 20000) =>
    new Promise<number>((resolve, reject) => {
      const root = holder
      if (test(domText(id) ?? '')) return resolve(now())
      const observer = new MutationObserver(() => {
        if (test(domText(id) ?? '')) {
          const t = now()
          observer.disconnect()
          clearTimeout(timer)
          resolve(t)
        }
      })
      observer.observe(root, { subtree: true, childList: true, characterData: true })
      const timer = setTimeout(() => {
        observer.disconnect()
        reject(new Error(`dom of ${id} never matched; length ${domText(id)?.length}`))
      }, timeoutMs)
    })
  const pageWhen = (id: string, test: (text: string) => boolean, timeoutMs = 20000) =>
    new Promise<number>((resolve, reject) => {
      const end = now() + timeoutMs
      const poll = () => {
        if (test(pageText(id))) return resolve(now())
        if (now() > end) return reject(new Error(`page text of ${id} never matched; length ${pageText(id).length}`))
        setTimeout(poll, 2)
      }
      poll()
    })

  window.__bench = {
    mount: { blocks: binding.editor.blocks.getBlocksCount(), loadMs: tLoaded - t0, mountMs: tMounted - tLoaded, toPaintMs: tMountPaint - t0 },
    domText,
    pageText,
    /** How the binding's explicit flushes (undo, redo) found their work: changed blocks only, or every block. */
    flushStats: () => binding.flushStats(),
    /** Put the caret at the end of a block, as a click there would. */
    caretAtEnd(id: string) {
      const element = editableOf(id)
      if (element === null) throw new Error(`no editable ${id}`)
      element.focus()
      const range = document.createRange()
      range.selectNodeContents(element)
      range.collapse(false)
      const selection = getSelection() as Selection
      selection.removeAllRanges()
      selection.addRange(range)
      return document.activeElement === element
    },
    armKey() {
      keyMark = null
      writes.length = 0
      history.length = 0
    },
    /** After a paste keystroke: DOM settled (observer), painted, then the page caught up by itself. */
    async pasted(id: string, expected: string) {
      const dom = await domWhen(id, (text) => text === expected)
      const paint = await afterPaint()
      const page = await pageWhen(id, (text) => text === expected)
      const mark = keyMark as { down: number } | null
      if (mark === null) throw new Error('no keydown seen')
      return {
        keyToDomMs: dom - mark.down,
        keyToPaintMs: paint - mark.down,
        keyToPageMs: page - mark.down,
        sessionWrites: writes.map((w) => ({ ...w, ms: +w.ms.toFixed(2) })),
      }
    },
    /** After an undo or redo keystroke: the binding's handler finished, DOM and page as expected, painted. */
    async keyed(id: string, expected: string) {
      const dom = await domWhen(id, (text) => text === expected)
      const paint = await afterPaint()
      const mark = keyMark as { key: string; down: number; handled?: number } | null
      if (mark === null || mark.handled === undefined) throw new Error('no handled keydown seen')
      return {
        key: mark.key,
        keyTaskMs: mark.handled - mark.down,
        sessionMs: +history.reduce((sum, h) => sum + h.ms, 0).toFixed(2),
        keyToDomMs: dom - mark.down,
        keyToPaintMs: paint - mark.down,
        pageMatches: pageText(id) === expected,
      }
    },
    /**
     * A peer edit on the same block: the agent catches up with the person, types inside the pasted run and
     * at the block's end, and its bytes come in through `importRemote` (a pull), which redraws the block.
     */
    async peerEdit(id: string, at: number, word: string) {
      agent.importRemote(session.exportSince(agent.heads()))
      const before = agent.heads()
      agent.insertText(id, at, word)
      agent.insertText(id, blockView(agent.doc, id).text.length, word)
      const bytes = agent.exportSince(before)
      const t = now()
      session.importRemote(bytes)
      const imported = now()
      const paint = await afterPaint()
      return { importAndRedrawMs: imported - t, toPaintMs: paint - t, text: pageText(id), dom: domText(id) }
    },
    agentCatchUp() {
      agent.importRemote(session.exportSince(agent.heads()))
    },
  }
  document.body.dataset.ready = 'true'
}

main().catch((error) => {
  document.body.dataset.error = String(error?.stack ?? error)
  console.error(error)
})
