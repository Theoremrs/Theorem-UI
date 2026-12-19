// Persistent, bounded, pipelined WebSocket transport for interactive terminal
// input, resize, and paste over Theorem's native terminal owner.
//
// Invariants:
// - Preserves strict FIFO sequence ordering on the wire.
// - Pipelines up to `maxInFlight` / `maxInFlightBytes` without waiting for one
//   completed round-trip per keystroke; applies backpressure once full.
// - Never blindly replays unacknowledged frames on disconnect: every in-flight
//   promise rejects with an uncertain transport error so `TerminalSession`
//   leaves reconciliation explicit and falls back cleanly to HTTP/SSE.
import type { InputBody } from './host'
import type { InputKind, InputReply, WriteClaim } from './wire'

export interface StreamInputRequest {
  session: string
  input_id: string
  kind: InputKind
}

export interface TerminalStreamTransport {
  /** True when the persistent channel is open and has room in its bounded window. */
  canPipeline: () => boolean
  /** True when the persistent channel is open (even if momentarily at window capacity). */
  isOpen: () => boolean
  /** Enable and connect the persistent channel once workspace open has succeeded (`RW02` `B02`). */
  enable?: () => void
  input: (
    request: StreamInputRequest & InputBody & WriteClaim,
  ) => Promise<InputReply>
  resize: (
    request: { session: string; cols: number; rows: number } & WriteClaim,
  ) => Promise<unknown>
  paste: (
    request: { session: string; text: string } & WriteClaim,
  ) => Promise<unknown>
  /** Grant output flow-control credit to the server. */
  credit: (bytes: number) => void
  close: () => void
}

interface PendingEntry {
  bytes: number
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
}

interface AckMessage {
  type: 'ack'
  seq: number
  ok: boolean
  result?: unknown
  status?: number
  code?: string
  reason?: string
  body?: unknown
}

/** Error shape recognized by `classify()` in `wire.ts` for typed refusals. */
class StreamRefusalError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly body: unknown

  constructor(statusCode: number, code: string, reason: string, body?: unknown) {
    super(reason)
    this.statusCode = statusCode
    this.code = code
    this.body =
      body && typeof body === 'object' ? body : { code, reason }
  }
}

export interface TerminalStreamOptions {
  workspaceId: string
  /** Override WebSocket constructor (used by unit tests). */
  socketFactory?: (url: string) => WebSocket
  /** Maximum unacknowledged pipelined frames before applying backpressure. */
  maxInFlight?: number
  /** Maximum unacknowledged pipelined bytes before applying backpressure. */
  maxInFlightBytes?: number
  /** Initial output flow-control window advertised on connect. */
  initialCreditBytes?: number
  /**
   * When false, suppresses WebSocket creation until `enable()` is called after a verified
   * successful workspace open (`RW02` `B02`). Defaults to `true` for direct transport tests.
   */
  autoConnect?: boolean
}

const DEFAULT_MAX_IN_FLIGHT = 16
const DEFAULT_MAX_IN_FLIGHT_BYTES = 32 * 1024
const DEFAULT_INITIAL_CREDIT_BYTES = 128 * 1024

function streamUrlFor(workspaceId: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/api/environment/v1/workspaces/${encodeURIComponent(workspaceId)}/terminal/stream`
}

export function createTerminalStream(
  options: TerminalStreamOptions,
): TerminalStreamTransport {
  const maxInFlight = options.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT
  const maxInFlightBytes =
    options.maxInFlightBytes ?? DEFAULT_MAX_IN_FLIGHT_BYTES
  const initialCreditBytes =
    options.initialCreditBytes ?? DEFAULT_INITIAL_CREDIT_BYTES

  let socket: WebSocket | undefined
  let ready = false
  let unreadyCloses = 0
  let seq = 0
  let inFlightBytes = 0
  let closed = false
  let enabled = options.autoConnect ?? true
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let backoffMs = 500
  const pending = new Map<number, PendingEntry>()

  const failPending = (reason: string) => {
    const entries = [...pending.values()]
    pending.clear()
    inFlightBytes = 0
    for (const entry of entries) {
      // No HTTP status => `classify()` treats this as an uncertain transport
      // failure, so the session never blindly replays input that may have landed.
      entry.reject(new Error(reason))
    }
  }

  const scheduleReconnect = () => {
    if (closed || !enabled || reconnectTimer !== undefined) return
    const delay = backoffMs
    backoffMs = Math.min(backoffMs * 2, 10_000)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      connect()
    }, delay)
  }

  const connect = () => {
    if (closed || !enabled || socket) return
    if (typeof window === 'undefined' && !options.socketFactory) return
    const Ctor = options.socketFactory
      ? undefined
      : typeof WebSocket === 'function'
        ? WebSocket
        : undefined
    if (!options.socketFactory && !Ctor) return
    try {
      const url = options.socketFactory
        ? `ws://localhost/api/environment/v1/workspaces/${encodeURIComponent(options.workspaceId)}/terminal/stream`
        : streamUrlFor(options.workspaceId)
      const ws = options.socketFactory
        ? options.socketFactory(url)
        : new Ctor!(url)
      socket = ws
      ready = false
      ws.addEventListener('open', () => {
        if (socket !== ws) return
        try {
          ws.send(
            JSON.stringify({ type: 'credit', bytes: initialCreditBytes }),
          )
        } catch {
          // Ignore if socket closed immediately.
        }
      })
      ws.addEventListener('message', (event) => {
        if (socket !== ws || typeof event.data !== 'string') return
        let parsed: unknown
        try {
          parsed = JSON.parse(event.data)
        } catch {
          return
        }
        if (!parsed || typeof parsed !== 'object') return
        const kind = (parsed as { type?: unknown }).type
        if (kind === 'ready') {
          ready = true
          unreadyCloses = 0
          backoffMs = 500
          return
        }
        if (
          kind !== 'ack' ||
          typeof (parsed as { seq?: unknown }).seq !== 'number'
        ) {
          return
        }
        const msg = parsed as AckMessage
        const entry = pending.get(msg.seq)
        if (!entry) return
        pending.delete(msg.seq)
        inFlightBytes = Math.max(0, inFlightBytes - entry.bytes)
        if (msg.ok) {
          entry.resolve(msg.result ?? {})
        } else {
          entry.reject(
            new StreamRefusalError(
              msg.status ?? 400,
              msg.code ?? 'terminal_stream_refused',
              msg.reason ?? 'The terminal host refused the stream frame',
              msg.body,
            ),
          )
        }
      })
      const onDrop = () => {
        if (socket !== ws) return
        const wasReady = ready
        socket = undefined
        ready = false
        failPending('The terminal stream disconnected before acknowledging input')
        if (!wasReady) {
          unreadyCloses += 1
          if (unreadyCloses >= 2) {
            // Upstream does not offer `/terminal/stream`: stay cleanly on HTTP fallback.
            closed = true
            return
          }
        }
        scheduleReconnect()
      }
      ws.addEventListener('close', onDrop)
      ws.addEventListener('error', onDrop)
    } catch {
      socket = undefined
      ready = false
      scheduleReconnect()
    }
  }

  // Open eagerly only when autoConnect is enabled; `connectTerminalHost` sets `autoConnect: false`
  // and calls `enable()` strictly after `environment.availability.status === 'available'` (`B02`).
  if (enabled) {
    connect()
  }

  const isOpen = () =>
    !closed && ready && socket !== undefined && socket.readyState === 1

  const canPipeline = () =>
    isOpen() &&
    pending.size < maxInFlight &&
    inFlightBytes < maxInFlightBytes

  const sendFrame = <T>(
    payload: Record<string, unknown>,
    byteCost: number,
  ): Promise<T> => {
    if (!isOpen() || !socket) {
      connect()
      return Promise.reject(new Error('Terminal stream is not open'))
    }
    const id = ++seq
    const frame = JSON.stringify({ ...payload, seq: id })
    return new Promise<T>((resolve, reject) => {
      pending.set(id, {
        bytes: byteCost,
        resolve: resolve as (v: unknown) => void,
        reject,
      })
      inFlightBytes += byteCost
      try {
        socket!.send(frame)
      } catch (error) {
        pending.delete(id)
        inFlightBytes = Math.max(0, inFlightBytes - byteCost)
        reject(error)
      }
    })
  }

  return {
    canPipeline,
    isOpen,
    enable() {
      if (closed) return
      enabled = true
      connect()
    },
    input(request) {
      const byteCost =
        'bytes' in request ? request.bytes.length : request.bytes_base64.length
      return sendFrame<InputReply>({ type: 'input', ...request }, byteCost)
    },
    resize(request) {
      return sendFrame({ type: 'resize', ...request }, 32)
    },
    paste(request) {
      return sendFrame({ type: 'paste', ...request }, request.text.length)
    },
    credit(bytes) {
      if (!isOpen() || !socket || bytes <= 0) return
      try {
        socket.send(JSON.stringify({ type: 'credit', bytes }))
      } catch {
        // Ignore transient send errors.
      }
    },
    close() {
      closed = true
      if (reconnectTimer !== undefined) {
        clearTimeout(reconnectTimer)
        reconnectTimer = undefined
      }
      const ws = socket
      socket = undefined
      failPending('The terminal stream was closed')
      try {
        ws?.close()
      } catch {
        // Ignore close errors.
      }
    },
  }
}
