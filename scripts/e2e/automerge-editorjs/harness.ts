// SOURCING: Editor.js 2.31.7 and `@theorem/automerge-editorjs`'s `mountPage`; `./peer.ts`.
//
// The browser peer: the page mounted in Editor.js, syncing through the app's page adapter over the real
// routes (same origin; the harness server adds this person's token). The runner drives it through the
// keyboard and reads it through `window.__page`.
//
// Automerge loads the way the app ships it: the runner aliases the bare `@automerge/automerge` to its
// `/slim` entry, so nothing initialises the wasm until this module fetches it from its own URL.

import EditorJS from '@editorjs/editorjs'
import { initializeWasm, isWasmInitialized } from '@automerge/automerge/slim'
import wasmUrl from '@automerge/automerge/automerge.wasm?url'
import { mountPage, summary } from '../../../packages/automerge-editorjs/src/index.ts'
import type { EditorFactory } from '../../../packages/automerge-editorjs/src/index.ts'
import { openPeer } from './peer'
import { documentClient } from './routes'

declare global {
  interface Window {
    __page?: unknown
  }
}

async function main() {
  const wasm = { before: isWasmInitialized(), url: wasmUrl, after: false }
  await initializeWasm(wasmUrl)
  wasm.after = isWasmInitialized()
  const params = new URLSearchParams(location.search)
  const documentId = params.get('document') as string
  const peer = await openPeer(documentClient(''), documentId, 'person')
  const holder = document.getElementById('editor') as HTMLElement
  const binding = await mountPage({
    session: peer.session,
    holder,
    EditorJS: EditorJS as unknown as EditorFactory,
  })
  let online = true
  let busy = false
  const tick = async () => {
    if (!online || busy) return
    busy = true
    try {
      binding.flush()
      await peer.push()
      await peer.pull()
    } catch (error) {
      console.error('[page sync]', error)
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), 250)
  window.__page = {
    wasm: () => wasm,
    summary: () => summary(peer.session.doc),
    status: () => peer.status,
    heads: () => peer.session.heads(),
    text: (id: string) => (peer.session.doc.blocks[id]?.richText ?? null),
    setOnline: (value: boolean) => {
      online = value
    },
    sync: async () => {
      while (busy) await new Promise((r) => setTimeout(r, 20))
      online = false
      binding.flush()
      await peer.push()
      await peer.pull()
      online = true
    },
    stop: () => clearInterval(timer),
  }
  document.body.dataset.ready = 'true'
}

main().catch((error) => {
  document.body.dataset.error = String(error?.stack ?? error)
  console.error(error)
})
