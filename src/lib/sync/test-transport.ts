// SOURCING: none - test doubles for ./adapter and ./core: a server in memory with the rules the real one
// states (a cursor a pull must match, a strict head CAS, one answer per idempotency key however many times
// a key is delivered), and a domain whose bytes are a list of committed batches, so a test can say what a
// fold, a pending payload or a restored copy should contain without a CRDT or a network.

import type {
  SyncDomainAdapter,
  SyncPull,
  SyncPushResult,
  SyncRefusal,
  SyncScope,
  SyncTransport,
} from './adapter'
import type { SyncKind } from './records'

/** The error classes a host's transport names; `classify` is the one place they are read. */
export function codedError(code: string, message = code): Error {
  return Object.assign(new Error(message), { code })
}

/** The server, in memory. Tokens stand for whatever a real payload means. */
export interface MemoryServer {
  tokens: string[]
  /** What a pull may send as `since`, and what a pull answers with. */
  cursor: string
  /** The head a push must be based on. A position past 2^53 is a BigInt, as the SDK returns it. */
  revision: { position: bigint; digest: string }
  /** The answer already given for a key: a delivery of the same key returns it and appends nothing. */
  keys: Map<string, SyncPushResult>
  /** Bytes the next pull delivers, as both stored payload and typed remote value. */
  deliver?: string[]
  /** The next push is refused as a head conflict. Cleared when it is used. */
  conflict: boolean
  /** What the next attempted call throws. Cleared when it is used. */
  failPush?: unknown
  failPull?: unknown
  /**
   * What the next push answers with after it has committed: the server applied the bytes and the answer was
   * lost on the way back. The key is recorded, so a second delivery returns that answer and appends nothing.
   */
  applyThenFail?: unknown
  /** Refuses a push (`sync_refused`) whose tokens this says no to: a server that judges a push as a whole. */
  refuseIf?: (tokens: string[], held: string[]) => boolean
  /** Runs after `refuseIf` said no and before the refusal is answered: what another tab of the device does meanwhile. */
  whileRefusing?: () => Promise<void>
}

export interface MemoryTransport<T> extends SyncTransport<T> {
  server: MemoryServer
  /** Every call made, in order: what proves nothing was sent. */
  calls: Array<{ method: 'pull' | 'push'; input: unknown }>
}

export const encodeTokens = (tokens: string[]): string =>
  Buffer.from(JSON.stringify(tokens), 'utf8').toString('base64')

export const decodeTokens = (payload: string): string[] =>
  JSON.parse(Buffer.from(payload, 'base64').toString('utf8')) as string[]

export function memoryServer(): MemoryServer {
  return {
    tokens: [],
    cursor: 'vv:0',
    revision: { position: 0n, digest: 'd0' },
    keys: new Map(),
    conflict: false,
  }
}

export function memoryTransport<T>(
  server: MemoryServer = memoryServer(),
): MemoryTransport<T> {
  const calls: MemoryTransport<T>['calls'] = []
  return {
    server,
    calls,
    async pull(input) {
      calls.push({ method: 'pull', input })
      if (server.failPull) {
        const error = server.failPull
        server.failPull = undefined
        throw error
      }
      if (input.since !== undefined && input.since !== server.cursor) {
        throw codedError(
          'stale_update_cursor',
          'The cursor is not one this server issued',
        )
      }
      const deliver = server.deliver
      server.deliver = undefined
      const bootstrap = input.since === undefined
      const payload =
        bootstrap || deliver !== undefined
          ? encodeTokens(deliver ?? server.tokens)
          : undefined
      const answer: SyncPull<T> = {
        cursor: server.cursor,
        revision: { ...server.revision },
        ...(payload !== undefined ? { payload } : {}),
        ...(deliver !== undefined ? { remote: deliver as T } : {}),
      }
      return answer
    },
    async push(input) {
      calls.push({ method: 'push', input })
      if (server.failPush) {
        const error = server.failPush
        server.failPush = undefined
        throw error
      }
      const answered = server.keys.get(input.key)
      if (answered) return answered
      if (server.refuseIf?.(decodeTokens(input.payload), server.tokens)) {
        await server.whileRefusing?.()
        throw codedError('sync_refused', 'The batch is refused as a whole')
      }
      if (
        server.conflict ||
        (input.expected !== undefined &&
          String(input.expected.position) !==
            server.revision.position.toString())
      ) {
        server.conflict = false
        throw codedError(
          'revision_conflict',
          'The head is not the one expected',
        )
      }
      for (const token of decodeTokens(input.payload)) {
        if (!server.tokens.includes(token)) server.tokens.push(token)
      }
      server.revision = {
        position: server.revision.position + 1n,
        digest: `d${server.revision.position + 1n}`,
      }
      server.cursor = `vv:${server.revision.position}`
      const result: SyncPushResult = {
        cursor: server.cursor,
        revision: { ...server.revision },
      }
      server.keys.set(input.key, result)
      if (server.applyThenFail) {
        const lost = server.applyThenFail
        server.applyThenFail = undefined
        throw lost
      }
      return result
    },
    classify(error: unknown): SyncRefusal {
      const code =
        error && typeof error === 'object'
          ? String((error as { code?: unknown }).code ?? '')
          : ''
      const reason =
        error instanceof Error ? error.message : String(error ?? 'unknown')
      if (code === 'revision_conflict')
        return { class: 'conflict', code, reason }
      if (code === 'stale_update_cursor') {
        return { class: 'stale_cursor', code, reason }
      }
      if (code === 'sync_refused') return { class: 'refused', code, reason }
      if (code === 'connection_lost')
        return { class: 'uncertain', code, reason }
      if (code === 'offline') return { class: 'retry', code, reason }
      return { class: 'refused', code: code || undefined, reason }
    },
  }
}

/** The live local document of the fake domain: the batches it holds, oldest first. */
export interface MemoryDomain {
  tokens: string[]
  /** The live local version vector. Never a pull cursor: the core must not send it as `since`. */
  cursor: string
  /** Every payload `applyRemote` was given, in order. */
  applied: string[][]
  /** Every payload `restore` was given, in order. */
  restored: string[]
}

export function memoryDomain(tokens: string[] = []): MemoryDomain {
  return { tokens, cursor: 'local-vv', applied: [], restored: [] }
}

/**
 * A domain whose bytes are its token list: `fold` unions, so folding the same bytes twice changes nothing
 * (which is what a duplicate delivery of a frozen payload does to a recoverable copy).
 */
export function memoryAdapter<T = string[]>(
  domain: MemoryDomain,
  transport: SyncTransport<T>,
  scope: Partial<SyncScope> & { recordId: string; kind?: SyncKind } = {
    recordId: 'doc',
  },
  /** A domain of an older version: it sends every held segment together whatever it is asked. */
  ignoresLimit = false,
): SyncDomainAdapter<T> {
  return {
    scope: {
      account: scope.account ?? 't1:p1',
      tenant: scope.tenant ?? 't1',
      workspaceId: scope.workspaceId ?? 'w1',
    },
    recordId: scope.recordId,
    kind: scope.kind ?? 'crdt',
    async snapshot() {
      return encodeTokens(domain.tokens)
    },
    async restore(payload) {
      domain.restored.push(payload)
      domain.tokens = decodeTokens(payload)
    },
    cursor: () => domain.cursor,
    async pending() {
      return { payload: encodeTokens(domain.tokens) }
    },
    /**
     * The stored device copy -- the base folded with these batches -- which is what a push delivers and
     * what accepting it retires. A token list has no causality to export "since a cursor", so the whole
     * copy is carried and the server's own de-duplication absorbs a repeat.
     */
    async delivery(base, payloads, _since, limit) {
      if ((scope.kind ?? 'crdt') === 'revisioned') {
        // A whole value: the last stored batch IS the value the record holds, and
        // earlier ones are superseded rather than merged.
        const last = payloads.at(-1)
        if (last === undefined) throw codedError('no_intent', 'nothing held')
        return { payload: last, cursorAfter: domain.cursor }
      }
      const tokens = base === undefined ? [] : decodeTokens(base)
      // A token is one change: the ones the base does not hold are what is sent, in order, up to the limit.
      const fresh: string[] = []
      for (const payload of payloads) {
        for (const token of decodeTokens(payload)) {
          if (!tokens.includes(token) && !fresh.includes(token)) fresh.push(token)
        }
      }
      if (ignoresLimit) return { payload: encodeTokens([...tokens, ...fresh]), cursorAfter: domain.cursor }
      const taken = limit === undefined ? fresh : fresh.slice(0, limit)
      let covers = 0
      for (const payload of payloads) {
        if (!decodeTokens(payload).every((token) => tokens.includes(token) || taken.includes(token))) break
        covers += 1
      }
      return {
        payload: encodeTokens([...tokens, ...taken]),
        cursorAfter: domain.cursor,
        parts: taken.length,
        ...(taken.length < fresh.length ? { more: true, covers } : {}),
      }
    },
    async fold(base, payloads) {
      const folded = base === undefined ? [] : decodeTokens(base)
      for (const payload of payloads) {
        for (const token of decodeTokens(payload)) {
          if (!folded.includes(token)) folded.push(token)
        }
      }
      return encodeTokens(folded)
    },
    pull: (input) => transport.pull(input),
    push: (input) => transport.push(input),
    classify: (error) => transport.classify(error),
    async applyRemote(update) {
      domain.applied.push(update as string[])
      for (const token of update as string[]) {
        if (!domain.tokens.includes(token)) domain.tokens.push(token)
      }
    },
  }
}
