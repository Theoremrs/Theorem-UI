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

/**
 * How long the hidden srcdoc frame has to post `FRAME_READY`. Normally under
 * 50 ms; 10 s leaves ample room for a slow machine while failing well before
 * a run's own time limit.
 */
export const FRAME_READY_TIMEOUT_MS = 10_000

/** What the frame runs: it starts the worker once, with the script and port its parent sends. */
export const FRAME_SCRIPT = `
let started = false
let worker
const failed = (message) => parent.postMessage({ type: '${FRAME_FAILED}', message }, '*')
addEventListener('message', (event) => {
  if (started || event.source !== parent || event.data?.type !== '${FRAME_START}' || !event.ports[0]) return
  started = true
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
  readyTimeoutMs = FRAME_READY_TIMEOUT_MS,
): () => void {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', PYTHON_SANDBOX)
  frame.referrerPolicy = 'no-referrer'
  frame.hidden = true
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><script>${FRAME_SCRIPT}</script>`
  let started = false
  let closed = false
  const observer = new MutationObserver(() => {
    if (frame.isConnected || closed) return
    cleanup()
    onFailure('the isolated frame was removed.')
  })
  const cleanup = () => {
    if (closed) return
    closed = true
    clearTimeout(readyTimer)
    observer.disconnect()
    window.removeEventListener('message', heard)
    if (!started) port.close()
    frame.remove()
  }
  const heard = (event: MessageEvent) => {
    // Another window's word, or a detached frame's null window, is not the frame's.
    if (!frame.contentWindow || event.source !== frame.contentWindow) return
    const data = event.data as { type?: unknown; message?: unknown } | null
    if (data?.type === FRAME_READY && !started) {
      started = true
      clearTimeout(readyTimer)
      // The frame's origin is opaque, so no narrower target exists.
      frame.contentWindow.postMessage({ type: FRAME_START, script }, '*', [
        port,
      ])
    } else if (data?.type === FRAME_FAILED) {
      clearTimeout(readyTimer)
      onFailure(typeof data.message === 'string' ? data.message : '')
    }
  }
  const readyTimer = setTimeout(() => {
    if (started || closed) return
    cleanup()
    onFailure('the isolated frame did not become ready.')
  }, readyTimeoutMs)
  window.addEventListener('message', heard)
  document.body.append(frame)
  observer.observe(document.body, { childList: true })
  observer.observe(document.documentElement, { childList: true })
  return cleanup
}
