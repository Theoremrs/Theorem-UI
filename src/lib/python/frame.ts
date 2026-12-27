// SOURCING: the platform's sandboxed iframe (`allow-scripts` without
// `allow-same-origin`, as an App's frame is, lib/blocks/executor.ts), a module
// Web Worker from a data: URL, and MessageChannel.
//
// Agent-run Python runs apart from the page's origin, without the page's
// sign-in, cookies or storage, as an App's frame does. The worker is started
// by a hidden sandboxed frame with an origin of its own and talks to the page
// over the one port it is handed. A data: URL, because a browser starts no
// module worker from a blob: URL in such a frame, and Pyodide loads in no
// other kind of worker.

/** Scripts, and nothing else: above all not this origin. */
export const PYTHON_SANDBOX = 'allow-scripts'

export const FRAME_READY = 'theorem:python-ready'
export const FRAME_START = 'theorem:python-start'
export const FRAME_FAILED = 'theorem:python-failed'

/** What the frame runs: it starts the worker once, with the script and port its parent sends. */
export const FRAME_SCRIPT = `
let worker
const failed = (message) => parent.postMessage({ type: '${FRAME_FAILED}', message }, '*')
addEventListener('message', (event) => {
  if (worker || event.source !== parent || event.data?.type !== '${FRAME_START}') return
  try {
    worker = new Worker('data:text/javascript;charset=utf-8,' + encodeURIComponent(event.data.script), { type: 'module', name: 'theorem-python' })
    worker.onerror = (error) => {
      error.preventDefault()
      failed(error.message)
    }
    worker.postMessage(null, [event.ports[0]])
  } catch (error) {
    failed(String(error?.message ?? error))
  }
})
parent.postMessage({ type: '${FRAME_READY}' }, '*')
`

/**
 * Starts `script` as a worker on an origin of its own and gives it `port`.
 * Returns what ends the worker, with its frame.
 */
export function startIsolatedWorker(
  script: string,
  port: MessagePort,
  onFailure: (message: string) => void,
): () => void {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', PYTHON_SANDBOX)
  frame.hidden = true
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><script>${FRAME_SCRIPT}</script>`
  let started = false
  const heard = (event: MessageEvent) => {
    // Another window's word is not the frame's.
    if (event.source !== frame.contentWindow) return
    const data = event.data as { type?: unknown; message?: unknown } | null
    if (data?.type === FRAME_READY && !started) {
      started = true
      // The frame's origin is opaque, so no narrower target exists.
      frame.contentWindow?.postMessage({ type: FRAME_START, script }, '*', [
        port,
      ])
    } else if (data?.type === FRAME_FAILED)
      onFailure(typeof data.message === 'string' ? data.message : '')
  }
  window.addEventListener('message', heard)
  document.body.append(frame)
  return () => {
    window.removeEventListener('message', heard)
    frame.remove()
  }
}
