// SOURCING: Pure AFM live-comm model, binary buffer extraction/hydration, and
// MessagePort/HTTP protocol types for Slice 2b (TR-NC-012). Adapts upstream
// nteract live Anywidget comm semantics (commit 29fbe1dd35157de90f42d44e840a5c17353dc021,
// BSD-3-Clause) onto Theorem's opaque-origin /__output-frame/v2/ MessagePort
// transport (zero network/credentials inside the iframe).

export interface NotebookWireBufferRef {
  digest: string
  bytes: number
  base64?: string
  mediaType?: string
}

export interface NotebookCommSnapshot {
  commId: string
  targetName: string
  modelModule: string
  modelName: string
  seq: number
  cellId?: string
  executionId?: string
  esm?: string
  css?: string
  state: Record<string, unknown>
  bufferPaths: Array<Array<string | number>>
  buffers: Array<NotebookWireBufferRef>
  lastCallbackSeq?: number
  closed: boolean
}

export interface NotebookCellExecutionRecord {
  executionId: string
  cellId: string
  executionCount: number
  codeHash: string
  status: 'ran' | 'failed'
  stdout: string
  stderr: string
  outputs: Array<{ mime: string; data: unknown }>
  commIds: Array<string>
  provenanceActivityId: string
  outputEntityIds: Array<string>
  startedAtMs: number
  endedAtMs: number
}

export interface NotebookSessionSnapshot {
  schema: 'theorem.notebook-runtime-session/1'
  notebookId: string
  sessionId: string
  leaseEpoch: number
  ownerPrincipal: string
  actorLabel: string
  status: 'running' | 'closed' | 'superseded'
  sourceRevision?: string
  runtimeHeads: Array<string>
  commsHeads: Array<string>
  executions: Array<NotebookCellExecutionRecord>
  comms: Record<string, NotebookCommSnapshot>
}

export interface NotebookCommMutationResponse {
  comm?: NotebookCommSnapshot
  lastCallbackSeq?: number
  closed?: boolean
  stateDelta?: Record<string, unknown>
  bufferPaths?: Array<Array<string | number>>
  buffers?: Array<NotebookWireBufferRef>
  customMessages?: Array<{
    callbackSeq?: number
    content: unknown
    buffers: Array<NotebookWireBufferRef>
  }>
  commsHeads: Array<string>
}

export type NotebookSessionSseEvent =
  | {
      type: 'comm_open'
      sessionId: string
      leaseEpoch: number
      comm: NotebookCommSnapshot
      commsHeads: Array<string>
    }
  | {
      type: 'comm_update'
      sessionId: string
      leaseEpoch: number
      commId: string
      originActor?: string
      stateDelta: Record<string, unknown>
      bufferPaths: Array<Array<string | number>>
      buffers: Array<NotebookWireBufferRef>
      commsHeads: Array<string>
    }
  | {
      type: 'comm_custom'
      callbackSeq?: number
      sessionId: string
      leaseEpoch: number
      commId: string
      content: unknown
      buffers: Array<NotebookWireBufferRef>
    }
  | {
      type: 'comm_close'
      lastCallbackSeq?: number
      sessionId: string
      leaseEpoch: number
      commId: string
      commsHeads: Array<string>
    }
  | {
      type: 'cell_executed'
      sessionId: string
      leaseEpoch: number
      execution: NotebookCellExecutionRecord
      openedComms: Array<NotebookCommSnapshot>
    }
  | {
      type: 'session_superseded'
      sessionId: string
      leaseEpoch: number
      supersededByEpoch: number
    }
  | {
      type: 'session_closed'
      sessionId: string
      leaseEpoch: number
    }

export type LiveCommStatusState =
  | 'connecting'
  | 'connected'
  | 'closed'
  | 'superseded'
  | 'error'

export interface LiveCommStatus {
  state: LiveCommStatusState
  reason?: string
}

export function sliceToArrayBuffer(
  input: ArrayBuffer | ArrayBufferView,
): ArrayBuffer {
  if (input instanceof ArrayBuffer) {
    return input.slice(0)
  }
  const copy = new Uint8Array(input.byteLength)
  copy.set(new Uint8Array(input.buffer, input.byteOffset, input.byteLength))
  return copy.buffer
}

function isBinaryBufferLeaf(
  value: unknown,
): value is ArrayBuffer | ArrayBufferView {
  return value instanceof ArrayBuffer || ArrayBuffer.isView(value)
}

function walkExtract(
  value: unknown,
  path: Array<string | number>,
  buffers: Array<ArrayBuffer>,
  bufferPaths: Array<Array<string | number>>,
): unknown {
  if (isBinaryBufferLeaf(value)) {
    buffers.push(sliceToArrayBuffer(value))
    bufferPaths.push([...path])
    return null
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      walkExtract(item, [...path, idx], buffers, bufferPaths),
    )
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = walkExtract(v, [...path, k], buffers, bufferPaths)
    }
    return out
  }
  return value
}

/**
 * Extracts binary `ArrayBuffer` / `ArrayBufferView` leaves from a dirty AFM
 * state patch into transferable `ArrayBuffer` slices and `bufferPaths`, leaving
 * `null` placeholders in `jsonPatch` per the Jupyter/Anywidget comm protocol.
 */
export function extractBinaryBuffersFromPatch(patch: Record<string, unknown>): {
  jsonPatch: Record<string, unknown>
  buffers: Array<ArrayBuffer>
  bufferPaths: Array<Array<string | number>>
} {
  const buffers: Array<ArrayBuffer> = []
  const bufferPaths: Array<Array<string | number>> = []
  const jsonPatch: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(patch)) {
    jsonPatch[key] = walkExtract(val, [key], buffers, bufferPaths)
  }
  return { jsonPatch, buffers, bufferPaths }
}

function replaceAtPath(
  container: unknown,
  path: ReadonlyArray<string | number>,
  leaf: DataView,
): unknown {
  if (path.length === 0) return leaf
  const [head, ...rest] = path
  if (head === undefined) return leaf
  const base =
    container !== null && typeof container === 'object' ? container : {}
  const copy = Array.isArray(base)
    ? [...base]
    : { ...(base as Record<string, unknown>) }
  Reflect.set(copy, head, replaceAtPath(Reflect.get(copy, head), rest, leaf))
  return copy
}

/**
 * Rehydrates transferred binary buffers as `DataView` instances at each
 * `bufferPath` inside `state`, returning a new shallow-copied state record and
 * the top-level keys touched by binary buffer injection.
 */
export function injectBinaryBuffersIntoState(
  state: Record<string, unknown>,
  buffers: ReadonlyArray<ArrayBuffer | Uint8Array>,
  bufferPaths: ReadonlyArray<ReadonlyArray<string | number>>,
): {
  state: Record<string, unknown>
  changedKeys: Array<string>
} {
  const next: Record<string, unknown> = { ...state }
  const touched = new Set<string>()
  const count = Math.min(buffers.length, bufferPaths.length)
  for (let i = 0; i < count; i++) {
    const raw = buffers[i]
    const path = bufferPaths[i]
    if (!raw || !path || path.length === 0) continue
    const topKey = String(path[0])
    const ab = raw instanceof Uint8Array ? sliceToArrayBuffer(raw) : raw
    const dv = new DataView(ab)
    next[topKey] = replaceAtPath(next[topKey], path.slice(1), dv)
    touched.add(topKey)
  }
  return { state: next, changedKeys: [...touched] }
}

export type LiveAfmListener = (...args: Array<unknown>) => void

export interface LiveAfmModel {
  get: (key: string) => unknown
  set: (key: string, value: unknown) => void
  on: (event: string, fn: LiveAfmListener) => void
  off: (event?: string | null, fn?: LiveAfmListener | null) => void
  listening: (key: string | number) => boolean
  save_changes: () => void
  send: (
    content: unknown,
    callbacks?: unknown,
    buffers?: ReadonlyArray<ArrayBuffer | ArrayBufferView>,
  ) => void
  applyRemoteUpdate: (
    stateDelta: Record<string, unknown>,
    buffers: ReadonlyArray<ArrayBuffer | Uint8Array>,
    bufferPaths: ReadonlyArray<ReadonlyArray<string | number>>,
  ) => void
  deliverCustomMessage: (
    content: unknown,
    buffers: ReadonlyArray<ArrayBuffer | Uint8Array>,
  ) => void
  markClosed: (reason?: string) => void
  isClosed: () => boolean
}

export interface CreateLiveAfmModelOptions {
  initialState: Record<string, unknown>
  initialBuffers?: ReadonlyArray<ArrayBuffer | Uint8Array>
  initialBufferPaths?: ReadonlyArray<ReadonlyArray<string | number>>
  onSaveChanges: (payload: {
    patch: Record<string, unknown>
    buffers: Array<ArrayBuffer>
    bufferPaths: Array<Array<string | number>>
  }) => void
  onCustomSend: (content: unknown, buffers: Array<ArrayBuffer>) => void
}

/**
 * Full Anywidget AFM `AnyModel` backed by a live kernel comm channel.
 * Tracks dirty keys set locally via `set()`, flushes them on `save_changes()`,
 * delivers bidirectional `msg:custom` + `DataView` buffers, and fails closed
 * once the comm or kernel lease closes.
 */
export function createLiveAfmModel(
  options: CreateLiveAfmModelOptions,
): LiveAfmModel {
  const hydrated = injectBinaryBuffersIntoState(
    options.initialState,
    options.initialBuffers ?? [],
    options.initialBufferPaths ?? [],
  )
  const values = new Map<string, unknown>(Object.entries(hydrated.state))
  const dirtyKeys = new Set<string>()
  const listeners = new Map<string, Set<LiveAfmListener>>()
  let closedReason: string | null = null

  const fire = (event: string, ...args: Array<unknown>) => {
    const set = listeners.get(event)
    if (!set) return
    for (const fn of [...set]) {
      fn(...args)
    }
  }

  return {
    get: (key: string) => values.get(key),
    set(key: string, value: unknown) {
      if (Object.is(values.get(key), value) && values.has(key)) return
      values.set(key, value)
      dirtyKeys.add(key)
      fire(`change:${key}`)
      fire('change')
    },
    on(event: string, fn: LiveAfmListener) {
      let set = listeners.get(event)
      if (!set) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(fn)
    },
    off(event?: string | null, fn?: LiveAfmListener | null) {
      const keys = event == null ? [...listeners.keys()] : [event]
      for (const k of keys) {
        if (fn == null) {
          listeners.delete(k)
        } else {
          listeners.get(k)?.delete(fn)
        }
      }
    },
    listening: (key: string | number) =>
      (listeners.get(`change:${String(key)}`)?.size ?? 0) > 0 ||
      (listeners.get('change')?.size ?? 0) > 0,
    save_changes() {
      if (closedReason !== null) {
        throw new Error(`Live kernel comm is closed: ${closedReason}`)
      }
      if (dirtyKeys.size === 0) return
      const rawPatch: Record<string, unknown> = {}
      for (const key of dirtyKeys) {
        rawPatch[key] = values.get(key)
      }
      dirtyKeys.clear()
      const { jsonPatch, buffers, bufferPaths } =
        extractBinaryBuffersFromPatch(rawPatch)
      options.onSaveChanges({ patch: jsonPatch, buffers, bufferPaths })
    },
    send(
      content: unknown,
      _callbacks?: unknown,
      buffers?: ReadonlyArray<ArrayBuffer | ArrayBufferView>,
    ) {
      if (closedReason !== null) {
        throw new Error(`Live kernel comm is closed: ${closedReason}`)
      }
      const sliced = (buffers ?? []).map((b) => sliceToArrayBuffer(b))
      options.onCustomSend(content, sliced)
    },
    applyRemoteUpdate(stateDelta, buffers, bufferPaths) {
      const base: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(stateDelta)) {
        base[k] = v
      }
      // Seed existing top-level containers when nested bufferPaths update sub-fields
      for (const path of bufferPaths) {
        const top = path[0]
        if (top !== undefined) {
          const topKey = String(top)
          if (!(topKey in base) && values.has(topKey)) {
            base[topKey] = values.get(topKey)
          }
        }
      }
      const merged = injectBinaryBuffersIntoState(base, buffers, bufferPaths)
      const changed: Array<string> = []
      for (const [key, nextVal] of Object.entries(merged.state)) {
        if (!Object.is(values.get(key), nextVal) || !values.has(key)) {
          values.set(key, nextVal)
          changed.push(key)
        }
      }
      for (const key of changed) {
        fire(`change:${key}`)
      }
      if (changed.length > 0) {
        fire('change')
      }
    },
    deliverCustomMessage(content, buffers) {
      const views = buffers.map((b) =>
        b instanceof Uint8Array
          ? new DataView(sliceToArrayBuffer(b))
          : new DataView(b),
      )
      fire('msg:custom', content, views)
    },
    markClosed(reason?: string) {
      closedReason = reason ?? 'Kernel comm closed.'
    },
    isClosed: () => closedReason !== null,
  }
}
