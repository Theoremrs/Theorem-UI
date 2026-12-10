// SOURCING: Isolated iframe runtime entry for live kernel-backed Anywidget (AFM)
// outputs (Slice 2b, TR-NC-012). Bundled by scripts/build-output-frame-runtime.mjs
// into a self-contained ES2022 classic IIFE (`live-comm-runtime.gen.ts`) and
// booted inside the identical separate-origin `/__output-frame/v2/` bootstrap
// (`sandbox="allow-scripts"`, `connect-src 'none'`, opaque `null` origin).
// Reuses @nteract/output-frame's theme/CSS context, import-map validation, and
// lifecycle constants (commit 29fbe1dd35157de90f42d44e840a5c17353dc021, BSD-3-Clause)
// without modifying any file in packages/output-frame.
import { applyHostContext } from '../../../packages/output-frame/dist/context.js'
import type { NormalizedHostContext } from '../../../packages/output-frame/dist/context.js'
import { frameImportMap } from '../../../packages/output-frame/dist/import-map.js'
import {
  PROTOCOL_VERSION,
  RUNTIME_ENTRY,
  connectVersion,
  outputTransition,
} from '../../../packages/output-frame/dist/lifecycle.js'
import type { PreparedPayload } from '../../../packages/output-frame/dist/payload.js'
import {
  ROOT_MODEL_ID,
  widgetDefinitions,
  widgetState,
} from '../../../packages/output-frame/dist/schema.js'
import type {
  OutputHostContext,
  OutputRuntimeHost,
  OutputState,
} from '@nteract/output-frame'
import { createLiveAfmModel } from './live-comm-protocol'
import type { LiveAfmListener, LiveAfmModel } from './live-comm-protocol'

interface ScopedLiveAfmModel {
  get: (key: string) => unknown
  set: (key: string, value: unknown) => void
  on: (event: string, cb: LiveAfmListener) => void
  off: (event?: string | null, cb?: LiveAfmListener | null) => void
  save_changes: () => void
  send: (
    content: unknown,
    callbacks?: unknown,
    buffers?: ReadonlyArray<ArrayBuffer | ArrayBufferView>,
  ) => void
}

function scopedLiveModel(
  model: LiveAfmModel,
  signal: AbortSignal,
): ScopedLiveAfmModel {
  const registered = new Map<string, Map<LiveAfmListener, LiveAfmListener>>()
  const scoped: ScopedLiveAfmModel = {
    get: model.get,
    set: model.set,
    save_changes: model.save_changes,
    send: model.send,
    on(event, callback) {
      if (signal.aborted) return
      let map = registered.get(event)
      if (!map) {
        map = new Map()
        registered.set(event, map)
      }
      if (map.has(callback)) return
      const wrapped: LiveAfmListener = (...args) => {
        if (!signal.aborted) callback(...args)
      }
      map.set(callback, wrapped)
      model.on(event, wrapped)
    },
    off(event, callback) {
      const keys = event == null ? [...registered.keys()] : [event]
      for (const key of keys) {
        const map = registered.get(key)
        if (!map) continue
        for (const [orig, wrapped] of map) {
          if (callback != null && orig !== callback) continue
          model.off(key, wrapped)
          map.delete(orig)
        }
        if (map.size === 0) registered.delete(key)
      }
    },
  }
  signal.addEventListener('abort', () => scoped.off(), { once: true })
  return scoped
}

interface AnywidgetExport {
  initialize?: (props: {
    model: ScopedLiveAfmModel
    signal: AbortSignal
  }) => unknown
  render?: (props: {
    model: ScopedLiveAfmModel
    el: HTMLElement
    signal: AbortSignal
    host: {
      getContext: () => NormalizedHostContext
      onContextChange: OutputRuntimeHost['onContextChange']
    }
  }) => unknown
}

async function importBlobModule(
  code: string | Uint8Array,
): Promise<{
  default?: AnywidgetExport | (() => PromiseLike<AnywidgetExport> | AnywidgetExport)
  render?: AnywidgetExport['render']
}> {
  const part: BlobPart =
    typeof code === 'string' ? code : new Uint8Array(code)
  const url = URL.createObjectURL(new Blob([part], { type: 'text/javascript' }))
  try {
    return (await import(/* @vite-ignore */ url)) as {
      default?:
        | AnywidgetExport
        | (() => PromiseLike<AnywidgetExport> | AnywidgetExport)
      render?: AnywidgetExport['render']
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

type LiveHostToFrameMessage =
  | { type: 'context'; context: OutputHostContext }
  | {
      type: 'mount'
      context?: OutputHostContext
      payload: PreparedPayload
      initialBuffers?: Array<ArrayBuffer>
      initialBufferPaths?: Array<Array<string | number>>
    }
  | {
      type: 'data'
      name: string
      bytes: Uint8Array
    }
  | {
      type: 'comm_state_update'
      stateDelta: Record<string, unknown>
      buffers: Array<ArrayBuffer>
      bufferPaths: Array<Array<string | number>>
    }
  | {
      type: 'comm_custom_msg'
      content: unknown
      buffers: Array<ArrayBuffer>
    }
  | {
      type: 'comm_closed'
      reason?: string
    }

let rootEl: HTMLElement

export function installLiveCommRuntime(styles: string): void {
  const style = document.createElement('style')
  style.textContent = styles
  document.head.prepend(style)
  rootEl = document.body.appendChild(document.createElement('main'))

  let state: OutputState = 'connecting'
  const lifetime = new AbortController()
  let context: NormalizedHostContext
  let rootModel: LiveAfmModel | null = null
  const bufferBindings = new Map<string, Array<Array<string | number>>>()
  const contextListeners = new Set<
    Parameters<OutputRuntimeHost['onContextChange']>[0]
  >()

  const stop = () => {
    state = outputTransition(state, 'dispose')
    contextListeners.clear()
    lifetime.abort()
  }
  window.addEventListener('pagehide', stop, { once: true })

  const registerCleanup = (fn: unknown) => {
    if (typeof fn !== 'function') return
    const run = () => {
      void Promise.resolve()
        .then(() => (fn as () => unknown)())
        .catch(() => {})
    }
    if (lifetime.signal.aborted) run()
    else lifetime.signal.addEventListener('abort', run, { once: true })
  }

  function connect(
    event: MessageEvent<{ connect?: unknown; nonce?: unknown } | undefined>,
  ): void {
    const version = connectVersion(event.data?.connect)
    if (
      state !== 'connecting' ||
      event.source !== window.parent ||
      version === null ||
      event.data?.nonce !== location.hash.slice(1) ||
      event.ports.length !== 1
    ) {
      throw new Error('The boot message does not belong to this mount.')
    }
    const port = event.ports[0]!
    if (version !== PROTOCOL_VERSION) {
      stop()
      port.postMessage({
        type: 'error',
        message: `Live output runtime speaks protocol v${PROTOCOL_VERSION} and page sent v${version}.`,
      })
      port.close()
      return
    }
    state = outputTransition(outputTransition(state, 'boot'), 'connected')
    const send = (msg: unknown, transfer?: Array<Transferable>) => {
      if (transfer && transfer.length > 0) {
        port.postMessage(msg, transfer)
      } else {
        port.postMessage(msg)
      }
    }
    const phase = (ev: 'loaded' | 'initialized' | 'rendered') => {
      state = outputTransition(state, ev)
      send({ type: 'phase', event: ev })
    }

    const isAborted = () => lifetime.signal.aborted

    port.onmessage = async ({
      data,
    }: MessageEvent<LiveHostToFrameMessage | undefined>) => {
      if (!data || isAborted()) return
      if (data.type === 'context') {
        context = applyHostContext(document, data.context)
        for (const listener of contextListeners) {
          try {
            listener(context)
          } catch {
            // Keep sibling theme listeners alive
          }
        }
        return
      }
      if (data.type === 'comm_state_update') {
        rootModel?.applyRemoteUpdate(
          data.stateDelta,
          data.buffers,
          data.bufferPaths,
        )
        return
      }
      if (data.type === 'comm_custom_msg') {
        rootModel?.deliverCustomMessage(data.content, data.buffers)
        return
      }
      if (data.type === 'comm_closed') {
        rootModel?.markClosed(data.reason)
        return
      }
      if (data.type === 'data') {
        if (state !== 'ready' || !rootModel) return
        const paths = bufferBindings.get(data.name)
        if (!paths || paths.length === 0) {
          send({ type: 'unhandled-data', name: data.name })
          return
        }
        const topKeys = paths
          .map((p) => (p[0] !== undefined ? String(p[0]) : ''))
          .filter(Boolean)
        if (topKeys.some((k) => !rootModel!.listening(k))) {
          send({ type: 'unhandled-data', name: data.name })
          return
        }
        const copies = paths.map(() => {
          const copy = new Uint8Array(data.bytes.byteLength)
          copy.set(data.bytes)
          return copy.buffer
        })
        rootModel.applyRemoteUpdate({}, copies, paths)
        return
      }
      if (state !== 'loading') return
      state = outputTransition(state, 'mount')
      try {
        context = applyHostContext(
          document,
          data.context ?? { theme: 'light' },
        )
        if ('kind' in data.payload) {
          throw new Error(
            'Live kernel comms require an Anywidget AFM specification.',
          )
        }
        const libraries = data.payload.libraries
        const importsMap = data.payload.imports
        if (libraries || importsMap) {
          const bound: Array<[string, string]> = []
          for (const [name, asset] of Object.entries(importsMap ?? {})) {
            const url = URL.createObjectURL(
              new Blob([new Uint8Array(asset.bytes)], {
                type: 'text/javascript',
              }),
            )
            registerCleanup(() => URL.revokeObjectURL(url))
            bound.push([name, url])
          }
          const mapScript = document.createElement('script')
          mapScript.type = 'importmap'
          mapScript.textContent = JSON.stringify(
            frameImportMap(libraries, bound, data.payload.libraryIntegrity),
          )
          document.head.append(mapScript)
        }

        const defs = new Map(widgetDefinitions(data.payload.spec))
        const rootDef = defs.get(ROOT_MODEL_ID)
        if (!rootDef) {
          throw new Error('Missing root Anywidget definition.')
        }
        for (let i = 0; i < (rootDef.buffers ?? []).length; i++) {
          const bName = rootDef.buffers?.[i]
          const bPath = rootDef.buffer_paths?.[i]
          if (bName && bPath) {
            const list = bufferBindings.get(bName) ?? []
            list.push([...bPath])
            bufferBindings.set(bName, list)
          }
        }

        const baseState = widgetState(rootDef, data.payload.assets)
        const model = createLiveAfmModel({
          initialState: baseState,
          initialBuffers: data.initialBuffers ?? [],
          initialBufferPaths: data.initialBufferPaths ?? [],
          onSaveChanges: ({ patch, buffers, bufferPaths }) => {
            send(
              {
                type: 'comm_save_changes',
                patch,
                buffers,
                bufferPaths,
              },
              buffers,
            )
          },
          onCustomSend: (content, buffers) => {
            send(
              {
                type: 'comm_custom_send',
                content,
                buffers,
              },
              buffers,
            )
          },
        })
        rootModel = model

        const code = model.get('_esm')
        if (typeof code !== 'string' && !(code instanceof Uint8Array)) {
          throw new Error('Missing Anywidget _esm module.')
        }
        const exported = await importBlobModule(code)
        lifetime.signal.throwIfAborted()
        const widget =
          typeof exported.default === 'function'
            ? await exported.default()
            : exported.default
        lifetime.signal.throwIfAborted()
        if (
          !widget ||
          (typeof widget.initialize !== 'function' &&
            typeof widget.render !== 'function')
        ) {
          throw new Error('The AFM default export needs initialize or render.')
        }
        phase('loaded')

        const css = model.get('_css')
        if (css !== undefined) {
          const widgetStyle = document.createElement('style')
          widgetStyle.dataset.widgetId = ROOT_MODEL_ID
          widgetStyle.textContent = String(css)
          document.head.append(widgetStyle)
          registerCleanup(() => widgetStyle.remove())
        }

        const initCleanup = await widget.initialize?.({
          model: scopedLiveModel(model, lifetime.signal),
          signal: lifetime.signal,
        })
        registerCleanup(initCleanup)
        lifetime.signal.throwIfAborted()
        phase('initialized')

        if (typeof widget.render !== 'function') {
          throw new Error('Anywidget has no render hook.')
        }
        const renderCleanup = await widget.render({
          model: scopedLiveModel(model, lifetime.signal),
          el: rootEl,
          signal: lifetime.signal,
          host: Object.freeze({
            getContext: () => context,
            onContextChange(
              listener: Parameters<OutputRuntimeHost['onContextChange']>[0],
            ) {
              lifetime.signal.throwIfAborted()
              let active = true
              const wrapped: Parameters<
                OutputRuntimeHost['onContextChange']
              >[0] = (next) => {
                if (active && !lifetime.signal.aborted) listener(next)
              }
              contextListeners.add(wrapped)
              const unsub = () => {
                if (!active) return
                active = false
                contextListeners.delete(wrapped)
              }
              registerCleanup(unsub)
              return unsub
            },
          }),
        })
        registerCleanup(renderCleanup)
        lifetime.signal.throwIfAborted()

        const reportHeight = () =>
          send({
            type: 'height',
            height: document.body.getBoundingClientRect().height,
          })
        reportHeight()
        phase('rendered')
        const observer = new ResizeObserver(reportHeight)
        observer.observe(document.body)
        registerCleanup(() => observer.disconnect())
      } catch (error) {
        if (!isAborted()) {
          state = outputTransition(state, 'fail')
          send({
            type: 'error',
            message: String(
              error instanceof Error ? error.message : error,
            ).slice(0, 500),
          })
          lifetime.abort()
        }
      }
    }

    lifetime.signal.addEventListener('abort', () => port.close(), {
      once: true,
    })
    send({ type: 'connected' })
  }

  Object.assign(window, { [RUNTIME_ENTRY]: connect })
}
