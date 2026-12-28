// SOURCING: OP Studio's portable editor (`mount_portable`, op-host-web at the pin
// in vendor/op-studio/PIN.json), in a frame of its own: it holds one canvas for the
// life of a document, so another design, or a crash, takes another frame.
//
// The frame has no origin and no network. OP's web host also carries sign-ins, model
// calls, font and icon downloads and a credential store; here none of them can
// reach anything, and a design cannot leave through them. All it has is what is
// handed to it: its own code, its fonts and the document.
export interface CanvasStatus {
  generation: number
  revision: number
  pageIndex: number
  selection: Array<string>
  /** Words, a path or a colour are half done, so a snapshot now would cut into them. */
  editing: boolean
  zoom: number
}

export interface CanvasFiles {
  js: string
  wasm: ArrayBuffer
  /** By the name the editor asks for, `fonts/Inter-VF.ttf`. */
  assets: Record<string, Uint8Array>
}

interface Methods {
  open: [text: string]
  snapshot: []
  /** Another version of the open document; the person's view of it stays. */
  apply_shared: [text: string]
  follow_selection: [page: number, idsJson: string]
  set_theme: [dark: boolean]
  /** Frames the document in the room between the editor's own panels. */
  fit_panel: [widthOnly: boolean, collapseLayers: boolean]
}

export interface CanvasHears {
  status: (status: CanvasStatus) => void
  /** The editor stopped. Nothing more is answered. */
  gone: (why: string) => void
  /** Save was pressed in it. */
  save: () => void
  /** Escape was pressed with nothing chosen. */
  leave: () => void
}

export interface CanvasPort {
  call: <TMethod extends keyof Methods>(method: TMethod, ...args: Methods[TMethod]) => Promise<unknown>
  focus: () => void
  close: () => void
}

/* The frame's own code. It is text because the frame shares no module with the page. */
const INSIDE = `
addEventListener('message', async function start({ data, ports, source }) {
  if (source !== parent || !ports[0]) return
  removeEventListener('message', start)
  const port = ports[0]
  let timer, canvas, last, stuck = 0, gone = false, now
  const lost = (error) => {
    if (gone) return
    gone = true
    clearInterval(timer)
    port.postMessage({ gone: String(error && error.message || error) })
  }
  // A trap leaves the editor unusable; a refused download does not.
  addEventListener('error', ({ error, message }) => {
    if (error instanceof WebAssembly.RuntimeError) lost(error)
  })
  addEventListener('unhandledrejection', ({ reason }) => {
    if (reason instanceof WebAssembly.RuntimeError) lost(reason)
  })
  addEventListener('keydown', (event) => {
    const command = event.metaKey || event.ctrlKey
    if (command && !event.altKey && ['s', 'o'].includes(event.key.toLowerCase())) {
      // Its own files are not this app's: save applies, and another file is not opened over this one.
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key.toLowerCase() === 's') port.postMessage({ save: true })
    } else if (event.key === 'Escape' && now && !now.editing && !now.selection.length) port.postMessage({ leave: true })
  }, true)
  const tell = () => {
    if (gone) return
    try {
      const text = canvas.status()
      stuck = 0
      if (text === last) return
      last = text
      now = JSON.parse(text)
      port.postMessage({ status: now })
    } catch (error) {
      // Busy for a moment is a gesture; busy for seconds is a trap that was swallowed.
      if (error instanceof WebAssembly.RuntimeError || ++stuck > 25) lost(error)
    }
  }
  try {
    const url = URL.createObjectURL(new Blob([data.js], { type: 'text/javascript' }))
    const editor = await import(url)
    URL.revokeObjectURL(url)
    await editor.default({ module_or_path: data.wasm })
    canvas = await editor.mount_portable('op', data.assets)
    port.onmessage = ({ data: { id, method, args } }) => {
      try {
        const result = canvas[method](...args)
        port.postMessage({ id, result })
        tell()
      } catch (error) {
        port.postMessage({ id, error: String(error && error.message || error) })
        if (error instanceof WebAssembly.RuntimeError) lost(error)
      }
    }
    timer = setInterval(tell, 160)
    port.postMessage({ ready: true })
  } catch (error) {
    lost(error)
  }
})
`

/** Nothing is allowed but this frame's code, the editor's own bytes and what it draws with them. */
const policy = (nonce: string) =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' blob: 'wasm-unsafe-eval'`,
    "style-src 'unsafe-inline'",
    'img-src blob: data:',
    'font-src blob: data:',
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')

export const frameDocument = (nonce: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy(nonce)}">
<title>Design canvas</title>
<style>html,body{margin:0;height:100%;overflow:hidden}canvas{display:block;width:100%;height:100%;outline:none}</style>
</head><body><canvas id="op" tabindex="0" aria-label="Design canvas"></canvas>
<script nonce="${nonce}">${INSIDE}</script></body></html>`

const BUSY_WAIT_MS = 60
const BUSY_TRIES = 20

/** Opens the editor in `box`. Resolves when it can take a document, or says why it cannot start. */
/** The editor in a frame inside `box`, until its port is closed or `leaving` is told so: that may be before it opens. */
export function openCanvasFrame(box: HTMLElement, files: CanvasFiles, on: CanvasHears, leaving: AbortSignal): Promise<CanvasPort> {
  const frame = document.createElement('iframe')
  frame.title = 'Design canvas'
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  frame.style.cssText = 'display:block;width:100%;height:100%;border:0'
  frame.srcdoc = frameDocument(crypto.randomUUID())

  const { port1: port, port2: theirs } = new MessageChannel()
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  let next = 0
  let ended: string | undefined
  let fail: (error: Error) => void = () => {}
  const end = (why: string) => {
    if (ended !== undefined) return
    ended = why
    for (const { reject } of waiting.values()) reject(new Error(why))
    waiting.clear()
    fail(new Error(why))
    // Chrome keeps a port that was ever listened to, closed or not, with all its listener reaches.
    port.onmessage = null
    port.close()
  }
  const once = (method: string, args: ReadonlyArray<unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      if (ended !== undefined) return reject(new Error(ended))
      const id = ++next
      waiting.set(id, { resolve, reject })
      port.postMessage({ id, method, args })
    })
  const canvas: CanvasPort = {
    async call(method, ...args) {
      for (let left = BUSY_TRIES; ; left--)
        try {
          return await once(method, args)
        } catch (error) {
          // It is in the middle of a gesture; the same call is good in a moment.
          if (!left || !(error instanceof Error) || error.message !== 'Canvas is busy') throw error
          await new Promise((again) => setTimeout(again, BUSY_WAIT_MS))
        }
    },
    focus: () => frame.contentWindow?.focus(),
    close() {
      end('The canvas was closed.')
      frame.remove()
    },
  }
  leaving.addEventListener('abort', canvas.close, { once: true })
  return new Promise((resolve, reject) => {
    fail = reject
    port.onmessage = ({ data }: MessageEvent<Record<string, unknown>>) => {
      if ('id' in data) {
        const call = waiting.get(data.id as number)
        waiting.delete(data.id as number)
        if ('error' in data) call?.reject(new Error(String(data.error)))
        else call?.resolve(data.result)
      } else if (data.ready) resolve(canvas)
      else if ('status' in data) on.status(data.status as CanvasStatus)
      else if (data.save) on.save()
      else if (data.leave) on.leave()
      else if ('gone' in data) {
        const why = String(data.gone)
        end(why)
        on.gone(why)
      }
    }
    frame.addEventListener(
      'load',
      () => {
        // The frame has no origin to name. Only the editor's own files go this way; the document takes the port.
        frame.contentWindow?.postMessage(files, '*', [theirs])
      },
      { once: true },
    )
    box.replaceChildren(frame)
  })
}
