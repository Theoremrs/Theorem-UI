// SOURCING: Host-side authenticated live kernel comm client for Slice 2b
// (TR-NC-012). Connects Theorem's host page to the tenant- and grant-isolated
// `/api/artifacts/v1/notebooks/:notebook_id/sessions/:session_id` routes with
// CSRF + Idempotency-Key + leaseEpoch fencing, 50ms JSON patch debounce,
// immediate binary buffer flush, 500ms self-echo suppression, SHA-256 verified
// ArtifactStore blob resolution, and authenticated EventSource SSE push.
// Zero network access or credentials ever enter the opaque-origin output iframe.
import { digestBytes } from '../blocks/artifact-runtime'
import type { Digest } from '../blocks/artifact-runtime'
import { artifactStore } from '../theorem/artifact-store'
import { mutate } from '../theorem/client'
import { sliceToArrayBuffer } from './live-comm-protocol'
import type {
  LiveCommStatus,
  NotebookCellExecutionRecord,
  NotebookCommMutationResponse,
  NotebookCommSnapshot,
  NotebookSessionSnapshot,
  NotebookSessionSseEvent,
  NotebookWireBufferRef,
} from './live-comm-protocol'

export const NOTEBOOK_RUNTIME_ROUTE = '/api/artifacts/v1/notebooks'
export const DEFAULT_COMM_DEBOUNCE_MS = 50
export const DEFAULT_ECHO_GRACE_MS = 500

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function scalarEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (
    a !== null &&
    b !== null &&
    typeof a === 'object' &&
    typeof b === 'object'
  ) {
    return JSON.stringify(a) === JSON.stringify(b)
  }
  return false
}

export interface LiveKernelCommBinding {
  notebookId: string
  sessionId: string
  commId: string
  leaseEpoch: number
}

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>

export interface LiveKernelCommClientOptions extends LiveKernelCommBinding {
  debounceMs?: number
  echoGraceMs?: number
  fetchFn?: FetchLike
  mutateFn?: typeof mutate
  readBlobBytes?: (digest: string) => Promise<Uint8Array>
  eventSourceFactory?: (url: string) => EventSource
  onRemoteUpdate: (
    stateDelta: Record<string, unknown>,
    buffers: Array<ArrayBuffer>,
    bufferPaths: Array<Array<string | number>>,
  ) => void
  onRemoteCustom: (content: unknown, buffers: Array<ArrayBuffer>) => void
  onStatusChange?: (status: LiveCommStatus) => void
}

export interface LiveKernelCommClient {
  queueStateUpdate: (
    patch: Record<string, unknown>,
    buffers: ReadonlyArray<ArrayBuffer>,
    bufferPaths: ReadonlyArray<ReadonlyArray<string | number>>,
  ) => void
  flushStateUpdates: () => Promise<void>
  sendCustom: (
    content: unknown,
    buffers: ReadonlyArray<ArrayBuffer>,
  ) => Promise<void>
  closeComm: () => Promise<void>
  connectEvents: () => void
  status: () => LiveCommStatus
  dispose: () => void
}

async function resolveWireBuffers(
  refs: ReadonlyArray<NotebookWireBufferRef> | undefined,
  readBlob: (digest: string) => Promise<Uint8Array>,
): Promise<Array<ArrayBuffer>> {
  if (!refs || refs.length === 0) return []
  const resolved = await Promise.all(
    refs.map(async (ref) => {
      const bytes =
        typeof ref.base64 === 'string'
          ? base64ToBytes(ref.base64)
          : await readBlob(ref.digest)
      const actualDigest = await digestBytes(bytes)
      if (actualDigest !== ref.digest) {
        throw new Error(
          `Tampered kernel comm buffer: expected ${ref.digest}, computed ${actualDigest}.`,
        )
      }
      return sliceToArrayBuffer(bytes)
    }),
  )
  return resolved
}

async function parseErrorDetail(response: Response): Promise<{
  code: string
  detail: string
}> {
  try {
    const body = (await response.json()) as Record<string, unknown>
    const code =
      typeof body.code === 'string' ? body.code : `http_${response.status}`
    const detail =
      typeof body.detail === 'string'
        ? body.detail
        : typeof body.message === 'string'
          ? body.message
          : `Request refused with HTTP ${response.status}.`
    return { code, detail }
  } catch {
    return {
      code: `http_${response.status}`,
      detail: `Request refused with HTTP ${response.status}.`,
    }
  }
}

export function createLiveKernelCommClient(
  options: LiveKernelCommClientOptions,
): LiveKernelCommClient {
  const debounceMs = options.debounceMs ?? DEFAULT_COMM_DEBOUNCE_MS
  const echoGraceMs = options.echoGraceMs ?? DEFAULT_ECHO_GRACE_MS
  const fetchFn =
    options.fetchFn ?? ((input, init) => window.fetch(input, init))
  const mutateFn = options.mutateFn ?? mutate
  const readBlob =
    options.readBlobBytes ??
    (async (digest: string) => artifactStore().blob(digest as Digest))

  const commUrl = `${NOTEBOOK_RUNTIME_ROUTE}/${encodeURIComponent(options.notebookId)}/sessions/${encodeURIComponent(options.sessionId)}/comms/${encodeURIComponent(options.commId)}`
  const eventsUrl = `${NOTEBOOK_RUNTIME_ROUTE}/${encodeURIComponent(options.notebookId)}/sessions/${encodeURIComponent(options.sessionId)}/events`

  let currentStatus: LiveCommStatus = { state: 'connected' }
  const lifecycle = { disposed: false }
  const isDisposed = () => lifecycle.disposed
  let pendingPatch: Record<string, unknown> = {}
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let sse: EventSource | null = null
  const recentWrites = new Map<string, { value: unknown; expiresAt: number }>()

  const setStatus = (next: LiveCommStatus) => {
    if (isDisposed()) return
    if (
      currentStatus.state === next.state &&
      currentStatus.reason === next.reason
    ) {
      return
    }
    currentStatus = next
    options.onStatusChange?.(next)
  }

  const recordOutgoingKeys = (
    patch: Record<string, unknown>,
    hasBinaryForKey: Set<string>,
  ) => {
    const expiresAt = Date.now() + echoGraceMs
    for (const [k, v] of Object.entries(patch)) {
      if (!hasBinaryForKey.has(k)) {
        recentWrites.set(k, { value: v, expiresAt })
      }
    }
  }

  const filterEchoedDelta = (
    delta: Record<string, unknown>,
    bufferPaths: ReadonlyArray<ReadonlyArray<string | number>>,
  ): Record<string, unknown> => {
    const now = Date.now()
    const binaryTopKeys = new Set(
      bufferPaths
        .map((p) => (p[0] !== undefined ? String(p[0]) : ''))
        .filter(Boolean),
    )
    const filtered: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(delta)) {
      if (binaryTopKeys.has(key)) {
        filtered[key] = val
        continue
      }
      const recent = recentWrites.get(key)
      if (recent) {
        if (recent.expiresAt < now) {
          recentWrites.delete(key)
        } else if (scalarEqual(recent.value, val)) {
          continue
        }
      }
      filtered[key] = val
    }
    return filtered
  }

  const applyServerResponse = async (
    payload: NotebookCommMutationResponse,
  ): Promise<void> => {
    if (isDisposed()) return
    if (payload.closed || payload.comm?.closed) {
      setStatus({ state: 'closed', reason: 'Kernel comm closed.' })
      return
    }
    if (payload.stateDelta) {
      const bPaths = payload.bufferPaths ?? []
      const filtered = filterEchoedDelta(payload.stateDelta, bPaths)
      const resolvedBuffers = await resolveWireBuffers(
        payload.buffers,
        readBlob,
      )
      if (isDisposed()) return
      if (Object.keys(filtered).length > 0 || resolvedBuffers.length > 0) {
        options.onRemoteUpdate(filtered, resolvedBuffers, bPaths)
      }
    }
    if (payload.customMessages) {
      for (const msg of payload.customMessages) {
        const bufs = await resolveWireBuffers(msg.buffers, readBlob)
        if (isDisposed()) return
        options.onRemoteCustom(msg.content, bufs)
      }
    }
  }

  const postComm = async (
    body: Record<string, unknown>,
  ): Promise<NotebookCommMutationResponse> => {
    if (isDisposed()) {
      throw new Error('Live kernel comm client is disposed.')
    }
    if (
      currentStatus.state === 'closed' ||
      currentStatus.state === 'superseded'
    ) {
      throw new Error(
        `Live kernel comm is ${currentStatus.state}: ${currentStatus.reason ?? 'unavailable'}`,
      )
    }
    return mutateFn(async (headers) => {
      const response = await fetchFn(commUrl, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          ...headers,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          leaseEpoch: options.leaseEpoch,
          ...body,
        }),
      })
      if (!response.ok) {
        const { code, detail } = await parseErrorDetail(response)
        if (response.status === 409) {
          setStatus({
            state: 'superseded',
            reason: `${code}: ${detail}`,
          })
          throw new Error(`Kernel lease superseded (409 ${code}): ${detail}`)
        }
        if (response.status === 404 || response.status === 410) {
          setStatus({
            state: 'closed',
            reason: `${code}: ${detail}`,
          })
          throw new Error(`Kernel comm closed (${response.status} ${code}): ${detail}`)
        }
        setStatus({
          state: 'error',
          reason: `${code}: ${detail}`,
        })
        throw new Error(`Kernel comm failed (${response.status} ${code}): ${detail}`)
      }
      return (await response.json()) as NotebookCommMutationResponse
    })
  }

  const sendUpdateNow = async (
    patch: Record<string, unknown>,
    buffers: ReadonlyArray<ArrayBuffer>,
    bufferPaths: ReadonlyArray<ReadonlyArray<string | number>>,
  ): Promise<void> => {
    const binaryTop = new Set(
      bufferPaths
        .map((p) => (p[0] !== undefined ? String(p[0]) : ''))
        .filter(Boolean),
    )
    recordOutgoingKeys(patch, binaryTop)
    const wireBuffers = buffers.map((ab) => ({
      base64: bytesToBase64(new Uint8Array(ab)),
      mediaType: 'application/octet-stream',
    }))
    const answer = await postComm({
      action: 'update',
      stateDelta: patch,
      bufferPaths: bufferPaths.map((p) => [...p]),
      buffers: wireBuffers,
    })
    await applyServerResponse(answer)
  }

  const flushPending = async (): Promise<void> => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    const keys = Object.keys(pendingPatch)
    if (keys.length === 0) return
    const patch = pendingPatch
    pendingPatch = {}
    await sendUpdateNow(patch, [], [])
  }

  return {
    queueStateUpdate(patch, buffers, bufferPaths) {
      if (isDisposed()) return
      if (buffers.length > 0) {
        const merged = { ...pendingPatch, ...patch }
        pendingPatch = {}
        if (debounceTimer !== null) {
          clearTimeout(debounceTimer)
          debounceTimer = null
        }
        void sendUpdateNow(merged, buffers, bufferPaths).catch(() => {})
        return
      }
      pendingPatch = { ...pendingPatch, ...patch }
      if (debounceTimer === null) {
        debounceTimer = setTimeout(() => {
          debounceTimer = null
          void flushPending().catch(() => {})
        }, debounceMs)
      }
    },
    flushStateUpdates: flushPending,
    async sendCustom(content, buffers) {
      await flushPending()
      const wireBuffers = buffers.map((ab) => ({
        base64: bytesToBase64(new Uint8Array(ab)),
        mediaType: 'application/octet-stream',
      }))
      const answer = await postComm({
        action: 'custom',
        content,
        buffers: wireBuffers,
      })
      await applyServerResponse(answer)
    },
    async closeComm() {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
        debounceTimer = null
      }
      pendingPatch = {}
      const answer = await postComm({ action: 'close' })
      await applyServerResponse(answer)
    },
    connectEvents() {
      if (isDisposed() || sse || typeof EventSource === 'undefined') return
      const makeSource =
        options.eventSourceFactory ??
        ((url: string) => new EventSource(url, { withCredentials: true }))
      const source = makeSource(eventsUrl)
      sse = source

      const onEvent = (raw: MessageEvent) => {
        if (isDisposed()) return
        try {
          const parsed = JSON.parse(String(raw.data)) as NotebookSessionSseEvent
          if (parsed.type === 'session_superseded') {
            setStatus({
              state: 'superseded',
              reason: `Kernel lease epoch ${options.leaseEpoch} superseded by epoch ${parsed.supersededByEpoch}.`,
            })
            source.close()
          } else if (parsed.type === 'session_closed') {
            setStatus({ state: 'closed', reason: 'Notebook kernel session closed.' })
            source.close()
          } else if (
            parsed.type === 'comm_close' &&
            parsed.commId === options.commId
          ) {
            setStatus({ state: 'closed', reason: 'Widget comm closed by kernel.' })
          } else if (
            parsed.type === 'comm_update' &&
            parsed.commId === options.commId
          ) {
            const filtered = filterEchoedDelta(
              parsed.stateDelta,
              parsed.bufferPaths,
            )
            void resolveWireBuffers(parsed.buffers, readBlob).then(
              (resolved) => {
                if (isDisposed()) return
                if (Object.keys(filtered).length > 0 || resolved.length > 0) {
                  options.onRemoteUpdate(filtered, resolved, parsed.bufferPaths)
                }
              },
              (err) => {
                setStatus({
                  state: 'error',
                  reason:
                    err instanceof Error ? err.message : 'Comm buffer error.',
                })
              },
            )
          } else if (
            parsed.type === 'comm_custom' &&
            parsed.commId === options.commId
          ) {
            void resolveWireBuffers(parsed.buffers, readBlob).then(
              (resolved) => {
                if (!isDisposed()) {
                  options.onRemoteCustom(parsed.content, resolved)
                }
              },
              () => {},
            )
          }
        } catch {
          // Ignore malformed keepalive frames
        }
      }

      for (const name of [
        'comm_update',
        'comm_custom',
        'comm_close',
        'session_superseded',
        'session_closed',
      ]) {
        source.addEventListener(name, onEvent)
      }
      source.addEventListener('error', () => {
        if (source.readyState === 2 && currentStatus.state === 'connected') {
          setStatus({
            state: 'closed',
            reason: 'Notebook session event stream closed.',
          })
        }
      })
    },
    status: () => currentStatus,
    dispose() {
      lifecycle.disposed = true
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
        debounceTimer = null
      }
      pendingPatch = {}
      sse?.close()
      sse = null
    },
  }
}

/**
 * Typed client helpers for opening, inspecting, executing cells on, and closing
 * a tenant- and grant-isolated notebook kernel session.
 */
export async function openNotebookKernelSession(
  notebookId: string,
  request: {
    expectedLeaseEpoch?: number
    takeover?: boolean
    sourceRevision?: string
  } = {},
  deps: { fetchFn?: FetchLike; mutateFn?: typeof mutate } = {},
): Promise<NotebookSessionSnapshot> {
  const fetchFn = deps.fetchFn ?? ((input, init) => window.fetch(input, init))
  const mutateFn = deps.mutateFn ?? mutate
  const url = `${NOTEBOOK_RUNTIME_ROUTE}/${encodeURIComponent(notebookId)}/sessions`
  return mutateFn(async (headers) => {
    const response = await fetchFn(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    if (!response.ok) {
      const { code, detail } = await parseErrorDetail(response)
      throw new Error(`${code} (${response.status}): ${detail}`)
    }
    return (await response.json()) as NotebookSessionSnapshot
  })
}

export async function executeNotebookKernelCell(
  notebookId: string,
  sessionId: string,
  request: {
    leaseEpoch: number
    cellId: string
    code: string
    inputEntityIds?: Array<string>
  },
  deps: { fetchFn?: FetchLike; mutateFn?: typeof mutate } = {},
): Promise<{
  session: NotebookSessionSnapshot
  execution: NotebookCellExecutionRecord
  openedComms: Array<NotebookCommSnapshot>
}> {
  const fetchFn = deps.fetchFn ?? ((input, init) => window.fetch(input, init))
  const mutateFn = deps.mutateFn ?? mutate
  const url = `${NOTEBOOK_RUNTIME_ROUTE}/${encodeURIComponent(notebookId)}/sessions/${encodeURIComponent(sessionId)}/execute`
  return mutateFn(async (headers) => {
    const response = await fetchFn(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    if (!response.ok) {
      const { code, detail } = await parseErrorDetail(response)
      throw new Error(`${code} (${response.status}): ${detail}`)
    }
    return (await response.json()) as {
      session: NotebookSessionSnapshot
      execution: NotebookCellExecutionRecord
      openedComms: Array<NotebookCommSnapshot>
    }
  })
}

export async function closeNotebookKernelSession(
  notebookId: string,
  sessionId: string,
  leaseEpoch?: number,
  deps: { fetchFn?: FetchLike; mutateFn?: typeof mutate } = {},
): Promise<NotebookSessionSnapshot> {
  const fetchFn = deps.fetchFn ?? ((input, init) => window.fetch(input, init))
  const mutateFn = deps.mutateFn ?? mutate
  const query =
    leaseEpoch !== undefined ? `?leaseEpoch=${encodeURIComponent(String(leaseEpoch))}` : ''
  const url = `${NOTEBOOK_RUNTIME_ROUTE}/${encodeURIComponent(notebookId)}/sessions/${encodeURIComponent(sessionId)}${query}`
  return mutateFn(async (headers) => {
    const response = await fetchFn(url, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers,
    })
    if (!response.ok) {
      const { code, detail } = await parseErrorDetail(response)
      throw new Error(`${code} (${response.status}): ${detail}`)
    }
    return (await response.json()) as NotebookSessionSnapshot
  })
}
