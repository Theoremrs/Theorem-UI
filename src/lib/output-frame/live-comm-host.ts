// SOURCING: Host-side mount controller for live kernel-backed Anywidget (AFM)
// outputs (Slice 2b, TR-NC-012). Boots `LIVE_COMM_FRAME_RUNTIME` on the exact
// separate-origin `/__output-frame/v2/` bootstrap (`sandbox="allow-scripts"`,
// `referrerPolicy="no-referrer"`, `connect-src 'none'`, opaque `null` origin)
// and bridges AFM `save_changes()` / `send()` / remote `comm_update` /
// `msg:custom` messages over a dedicated `MessageChannel` port (`Transferable[]`
// `ArrayBuffer`s) to `LiveKernelCommClient`.
import type {
  AnywidgetOutput,
  OutputHandle,
  OutputHostContext,
  OutputState,
} from '@nteract/output-frame'
import { normalizeHostContext } from '../../../packages/output-frame/dist/context.js'
import {
  BOOT_FAILED_MESSAGE,
  BOOT_FAILURE,
  BOOT_MESSAGE,
  BOOT_TIMEOUT_MS,
  connectMessageType,
  outputTransition,
  startupFailure,
} from '../../../packages/output-frame/dist/lifecycle.js'
import type { OutputEvent } from '../../../packages/output-frame/dist/lifecycle.js'
import { preparePayload } from '../../../packages/output-frame/dist/payload.js'
import { sliceToArrayBuffer } from './live-comm-protocol'

export interface MountLiveCommOutputOptions {
  frameUrl: string
  runtime: string | (() => string | Promise<string>)
  hostContext?: OutputHostContext
  initialBuffers?: ReadonlyArray<ArrayBuffer | Uint8Array>
  initialBufferPaths?: ReadonlyArray<ReadonlyArray<string | number>>
  timeoutMs?: number
  bootTimeoutMs?: number
  libraryOrigin?: string
  onState?: (state: OutputState, error?: string) => void
  onUnhandledData?: (name: string) => void
  onSaveChanges: (payload: {
    patch: Record<string, unknown>
    buffers: Array<ArrayBuffer>
    bufferPaths: Array<Array<string | number>>
  }) => void
  onCustomSend: (content: unknown, buffers: Array<ArrayBuffer>) => void
}

export interface LiveCommOutputHandle extends OutputHandle {
  applyRemoteUpdate: (
    stateDelta: Record<string, unknown>,
    buffers: ReadonlyArray<ArrayBuffer | Uint8Array>,
    bufferPaths: ReadonlyArray<ReadonlyArray<string | number>>,
  ) => void
  deliverCustomMessage: (
    content: unknown,
    buffers: ReadonlyArray<ArrayBuffer | Uint8Array>,
  ) => void
  markCommClosed: (reason?: string) => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

export function mountLiveCommOutput(
  container: HTMLElement,
  output: AnywidgetOutput,
  options: MountLiveCommOutputOptions,
): LiveCommOutputHandle {
  const {
    frameUrl,
    runtime,
    hostContext,
    initialBuffers = [],
    initialBufferPaths = [],
    timeoutMs = 20_000,
    bootTimeoutMs = BOOT_TIMEOUT_MS,
    onState = () => {},
    onUnhandledData = () => {},
    libraryOrigin,
    onSaveChanges,
    onCustomSend,
  } = options

  if (!frameUrl) throw new Error('An output frame URL is required.')
  const doc = container.ownerDocument
  const view = doc.defaultView
  if (!view) throw new Error('Output frame requires a window.')

  const pageOrigin =
    doc.location.origin && doc.location.origin !== 'null'
      ? doc.location.origin
      : view.origin && view.origin !== 'null'
        ? view.origin
        : doc.location.origin
  const payload = preparePayload(output, {
    origin: libraryOrigin ?? pageOrigin,
  })
  const url = new URL(frameUrl, doc.location.href)
  if (
    url.origin === pageOrigin ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(url.hostname)
      ))
  ) {
    throw new Error('Outputs require a separate HTTPS origin.')
  }

  let context = normalizeHostContext(hostContext)
  const nonce = crypto.randomUUID()
  url.hash = nonce

  const frame = doc.createElement('iframe')
  frame.title = payload.title || 'Interactive widget output'
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.referrerPolicy = 'no-referrer'
  frame.style.cssText =
    'display:block;width:100%;height:440px;border:0;visibility:hidden'

  const channel = new MessageChannel()
  let state: OutputState = 'connecting'
  const cleanups: Array<() => void> = []
  const pendingQueue: Array<{ msg: unknown; transfers: Array<Transferable> }> =
    []

  const teardown = () => {
    for (const fn of cleanups.splice(0)) {
      try {
        fn()
      } catch {
        // Ignore teardown race
      }
    }
    channel.port1.close()
    channel.port2.close()
    frame.remove()
  }

  const flushOrQueue = (msg: unknown, transfers: Array<Transferable>) => {
    if (state === 'failed' || state === 'disposed') return
    if (state === 'ready') {
      channel.port1.postMessage(msg, transfers)
    } else {
      pendingQueue.push({ msg, transfers })
    }
  }

  const step = (event: OutputEvent, error?: string) => {
    const next = outputTransition(state, event)
    if (next === state) return
    state = next
    if (state === 'ready') {
      frame.style.visibility = 'visible'
      for (const item of pendingQueue.splice(0)) {
        channel.port1.postMessage(item.msg, item.transfers)
      }
    }
    onState(state, error)
    if (state === 'booting') {
      const bootTimer = setTimeout(() => {
        if (state === 'booting') step('fail', BOOT_FAILURE)
      }, bootTimeoutMs)
      cleanups.push(() => clearTimeout(bootTimer))
    }
    if (state === 'failed' || state === 'disposed') {
      pendingQueue.length = 0
      teardown()
    }
  }

  const startupTimer = setTimeout(() => {
    if (state !== 'ready' && state !== 'failed' && state !== 'disposed') {
      step('fail', startupFailure(state))
    }
  }, timeoutMs)
  cleanups.push(() => clearTimeout(startupTimer))

  const runtimePromise = Promise.resolve().then(() =>
    typeof runtime === 'function' ? runtime() : runtime,
  )
  runtimePromise.catch(() => {})

  let loaded = false
  const onFrameLoad = () => {
    if (loaded) {
      step('fail', 'The output navigated away. Run it again to reconnect.')
      return
    }
    loaded = true
    void runtimePromise.then(
      (text) => {
        if (state !== 'connecting') return
        step('boot')
        if (!frame.contentWindow) {
          step('fail', 'Output frame unavailable.')
          return
        }
        frame.contentWindow.postMessage(
          {
            type: BOOT_MESSAGE,
            runtime: text,
            connect: connectMessageType(),
            nonce,
          },
          '*',
          [channel.port2],
        )
      },
      (err) => {
        step(
          'fail',
          String(err instanceof Error ? err.message : err).slice(0, 500),
        )
      },
    )
  }
  frame.addEventListener('load', onFrameLoad)
  cleanups.push(() => frame.removeEventListener('load', onFrameLoad))

  const onWindowMessage = (event: MessageEvent) => {
    if (
      state === 'booting' &&
      event.source === frame.contentWindow &&
      isRecord(event.data) &&
      event.data.type === BOOT_FAILED_MESSAGE
    ) {
      step('fail', BOOT_FAILURE)
    }
  }
  view.addEventListener('message', onWindowMessage)
  cleanups.push(() => view.removeEventListener('message', onWindowMessage))

  channel.port1.onmessage = (event: MessageEvent) => {
    const data = event.data
    if (!isRecord(data)) return

    if (data.type === 'connected' && state === 'booting') {
      step('connected')
      const initBufs = initialBuffers.map((b) => sliceToArrayBuffer(b))
      const initPaths = initialBufferPaths.map((p) => [...p])
      const assetTransfers: Array<Transferable> = [
        ...Object.values(payload.assets).map((a) => a.bytes.buffer),
        ...Object.values(payload.imports ?? {}).map((a) => a.bytes.buffer),
        ...initBufs,
      ]
      step('mount')
      channel.port1.postMessage(
        {
          type: 'mount',
          context,
          payload,
          initialBuffers: initBufs,
          initialBufferPaths: initPaths,
        },
        assetTransfers,
      )
      return
    }

    if (data.type === 'phase') {
      const ev = data.event
      if (ev === 'loaded' || ev === 'initialized' || ev === 'rendered') {
        step(ev)
      }
      return
    }

    if (
      data.type === 'height' &&
      typeof data.height === 'number' &&
      Number.isFinite(data.height)
    ) {
      const h = Math.max(24, Math.min(20_000, Math.ceil(data.height)))
      frame.style.height = `${h}px`
      return
    }

    if (data.type === 'error') {
      step(
        'fail',
        typeof data.message === 'string'
          ? data.message
          : 'Live widget execution failed.',
      )
      return
    }

    if (data.type === 'unhandled-data' && typeof data.name === 'string') {
      onUnhandledData(data.name)
      return
    }

    if (data.type === 'comm_save_changes' && isRecord(data.patch)) {
      const bufs = Array.isArray(data.buffers)
        ? data.buffers.filter((b): b is ArrayBuffer => b instanceof ArrayBuffer)
        : []
      const paths = Array.isArray(data.bufferPaths)
        ? (data.bufferPaths as Array<Array<string | number>>)
        : []
      onSaveChanges({
        patch: data.patch,
        buffers: bufs,
        bufferPaths: paths,
      })
      return
    }

    if (data.type === 'comm_custom_send') {
      const bufs = Array.isArray(data.buffers)
        ? data.buffers.filter((b): b is ArrayBuffer => b instanceof ArrayBuffer)
        : []
      onCustomSend(data.content, bufs)
    }
  }
  channel.port1.start()

  frame.src = url.toString()
  container.replaceChildren(frame)

  return {
    get frame() {
      return frame
    },
    get state() {
      return state
    },
    setHostContext(nextContext: OutputHostContext) {
      if (state === 'failed' || state === 'disposed') return
      context = normalizeHostContext(nextContext)
      if (state !== 'connecting' && state !== 'booting') {
        channel.port1.postMessage({ type: 'context', context })
      }
    },
    setData(name, value) {
      if (state === 'failed' || state === 'disposed') return
      if (!(value instanceof Uint8Array)) {
        throw new Error('Live Anywidget data buffer must be a Uint8Array.')
      }
      const copy = new Uint8Array(value)
      flushOrQueue({ type: 'data', name, bytes: copy }, [copy.buffer])
    },
    snapshot: async () => null,
    applyRemoteUpdate(stateDelta, buffers, bufferPaths) {
      const sliced = buffers.map((b) => sliceToArrayBuffer(b))
      flushOrQueue(
        {
          type: 'comm_state_update',
          stateDelta,
          buffers: sliced,
          bufferPaths: bufferPaths.map((p) => [...p]),
        },
        sliced,
      )
    },
    deliverCustomMessage(content, buffers) {
      const sliced = buffers.map((b) => sliceToArrayBuffer(b))
      flushOrQueue(
        {
          type: 'comm_custom_msg',
          content,
          buffers: sliced,
        },
        sliced,
      )
    },
    markCommClosed(reason) {
      flushOrQueue({ type: 'comm_closed', reason }, [])
    },
    destroy() {
      step('dispose')
    },
  }
}
