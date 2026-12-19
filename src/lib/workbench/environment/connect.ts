// SOURCING: @theoremharness/sdk (TheoremClient, WorkspaceLive) and the app's own session bootstrap
// in src/lib/theorem/client.ts; the workspace id rule is imported from src/components/ide/follow.ts.
// Shares open/retry state and `/live` SSE connections strictly by `(account, workspaceId, authorityEpoch)`
// (`RW02` `B02`, `B03`, `B04`), gating `/live` and terminal WebSocket startup on actual open readiness.

import { TheoremClient, WorkspaceLive } from '@theoremharness/sdk'
import type {
  WorkspaceLiveEvent,
  WorkspaceLiveKind,
  WorkspaceLiveState,
  WorkspaceResync,
} from '@theoremharness/sdk'
import { workspaceIdOf } from '@/components/ide/follow'
import { bootstrap } from '@/lib/theorem/client'
import { terminalHost } from '../terminal/host'
import type { TerminalHost } from '../terminal/host'
import { createTerminalStream } from '../terminal/stream'
import { createEnvironment } from './environment'
import type {
  Environment,
  EnvironmentEvent,
  HostClient,
  LiveLease,
  LiveLike,
  Superseded,
} from './environment'
import {
  readEnvironmentReadiness,
  resolveAccountScope,
  resolveAuthorityEpoch,
  workspaceScopeKey,
} from './readiness'
import type {
  SessionBootstrapLike,
  WorkspaceAuthorityScope,
} from './readiness'
import type { Availability } from './result'
import { isolateResyncListeners } from './workspace-recovery'
import type { OpenUntilReadyOptions, Send } from './workspace-recovery'

export interface SharedLiveStream
  extends LiveLike,
    Pick<WorkspaceLive, 'onAny' | 'onResync' | 'onState'> {
  readonly state?: WorkspaceLiveState
}

interface SharedLiveEntry<TClient> {
  key: string
  scope: WorkspaceAuthorityScope
  client: TClient
  live: SharedLiveStream
  refs: number
  started: boolean
  retired: boolean
  startPromise?: Promise<void>
  currentState: WorkspaceLiveState
}

export interface SharedLivePool<TClient = TheoremClient> {
  (
    scopeOrWorkspaceId: string | WorkspaceAuthorityScope,
    client: TClient,
  ): SharedLiveStream
  retireWhere: (predicate: (scope: WorkspaceAuthorityScope) => boolean) => void
  clear: () => void
  size: () => number
}

function normalizeScope(
  scopeOrWorkspaceId: string | WorkspaceAuthorityScope,
): { key: string; scope: WorkspaceAuthorityScope } {
  if (typeof scopeOrWorkspaceId === 'string') {
    return {
      key: scopeOrWorkspaceId,
      scope: {
        account: 'default',
        workspaceId: scopeOrWorkspaceId,
        authorityEpoch: 'legacy',
      },
    }
  }
  return {
    key: workspaceScopeKey(scopeOrWorkspaceId),
    scope: scopeOrWorkspaceId,
  }
}

/**
 * Reference-counted multiplexer for `/api/environment/v1/workspaces/:id/live` SSE streams,
 * isolated by `(account, workspaceId, authorityEpoch)` (`RW02` `B04`).
 *
 * Browsers cap HTTP/1.1 persistent connections per origin at 6. Sharing under the verified
 * `(account, workspaceId, authorityEpoch)` tuple prevents duplicate `/live` sockets for the
 * same principal while guaranteeing zero cross-principal stream or callback sharing.
 */
export function createSharedLivePool<TClient = TheoremClient>(
  factory: (
    workspaceId: string,
    client: TClient,
    scope: WorkspaceAuthorityScope,
  ) => SharedLiveStream,
): SharedLivePool<TClient> {
  const entries = new Map<string, SharedLiveEntry<TClient>>()

  function retireEntry(entry: SharedLiveEntry<TClient>) {
    if (entry.retired) return
    entry.retired = true
    entry.currentState = 'closed'
    if (entries.get(entry.key) === entry) {
      entries.delete(entry.key)
    }
    entry.live.close()
  }

  function acquire(
    scopeOrWorkspaceId: string | WorkspaceAuthorityScope,
    client: TClient,
  ): SharedLiveStream {
    const { key, scope } = normalizeScope(scopeOrWorkspaceId)
    let entry = entries.get(key)
    if (!entry || entry.retired) {
      const live = factory(scope.workspaceId, client, scope)
      isolateResyncListeners(live, (error) => {
        console.warn('A shared live resync listener failed:', error)
      })
      const created: SharedLiveEntry<TClient> = {
        key,
        scope,
        client,
        live,
        refs: 0,
        started: false,
        retired: false,
        currentState: live.state ?? 'closed',
      }
      live.onState((next) => {
        if (!created.retired) {
          created.currentState = next
        }
      })
      entries.set(key, created)
      entry = created
    }

    const held = entry
    held.refs += 1
    const unsubs = new Set<() => void>()
    let closed = false

    const isInactive = () => closed || held.retired

    const track = (unsub: () => void) => {
      if (isInactive()) {
        unsub()
        return () => {}
      }
      let removed = false
      const cleanup = () => {
        if (removed) return
        removed = true
        unsubs.delete(cleanup)
        unsub()
      }
      unsubs.add(cleanup)
      return cleanup
    }

    return {
      get state() {
        return isInactive() ? 'closed' : held.currentState
      },
      on<TKind extends WorkspaceLiveKind>(
        kind: TKind,
        listener: (event: WorkspaceLiveEvent<TKind>) => void | Promise<void>,
      ) {
        if (isInactive()) return () => {}
        return track(
          held.live.on(kind, (event) => {
            if (isInactive()) return
            return listener(event)
          }),
        )
      },
      onAny(
        listener: (
          event: WorkspaceLiveEvent<WorkspaceLiveKind>,
        ) => void | Promise<void>,
      ) {
        if (isInactive()) return () => {}
        return track(
          held.live.onAny((event) => {
            if (isInactive()) return
            return listener(event)
          }),
        )
      },
      onResync(listener: (resync: WorkspaceResync) => void | Promise<void>) {
        if (isInactive()) return () => {}
        return track(
          held.live.onResync((resync) => {
            if (isInactive()) return
            return listener(resync)
          }),
        )
      },
      onState(listener: (state: WorkspaceLiveState) => void) {
        if (isInactive()) return () => {}
        let active = true
        const off = track(() => {
          active = false
          rawOff()
        })
        const rawOff = held.live.onState((state) => {
          if (active && !isInactive()) listener(state)
        })
        if (held.started && held.currentState !== 'closed' && !isInactive()) {
          const snapshot = held.currentState
          queueMicrotask(() => {
            if (active && !isInactive()) listener(snapshot)
          })
        }
        return off
      },
      start() {
        if (isInactive()) return Promise.resolve()
        if (!held.started) {
          held.started = true
          held.startPromise = held.live.start().catch((error) => {
            held.started = false
            held.startPromise = undefined
            throw error
          })
        }
        return held.startPromise ?? Promise.resolve()
      },
      close() {
        if (closed) return
        closed = true
        for (const off of [...unsubs]) off()
        unsubs.clear()
        held.refs = Math.max(0, held.refs - 1)
        if (held.refs <= 0 && entries.get(key) === held) {
          entries.delete(key)
          held.retired = true
          held.live.close()
        }
      },
    }
  }

  return Object.assign(acquire, {
    retireWhere(predicate: (scope: WorkspaceAuthorityScope) => boolean) {
      for (const entry of [...entries.values()]) {
        if (predicate(entry.scope)) {
          retireEntry(entry)
        }
      }
    },
    clear() {
      for (const entry of [...entries.values()]) {
        retireEntry(entry)
      }
      entries.clear()
    },
    size: () => entries.size,
  })
}

export const acquireSharedLive = createSharedLivePool(
  (workspaceId, client) => new WorkspaceLive({ client, workspaceId }),
)

export interface SharedEnvironmentAcquireOptions<
  TClient extends HostClient = TheoremClient,
> {
  workspaceId: string
  scope: WorkspaceAuthorityScope
  initialBootstrap?: SessionBootstrapLike
  bootstrap: (force?: boolean) => Promise<SessionBootstrapLike>
  createClient: (fetch: typeof globalThis.fetch) => TClient
  createLive?: (client: TClient, scope: WorkspaceAuthorityScope) => LiveLike
  fetch?: Send
  retryOptions?: OpenUntilReadyOptions
}

interface SharedEnvironmentEntry<TClient extends HostClient> {
  key: string
  options: SharedEnvironmentAcquireOptions<TClient>
  environment: Environment<TClient>
  leases: Set<MovableLease<TClient>>
  retired: boolean
}

interface MovableLease<TClient extends HostClient> {
  moveTo: (next: SharedEnvironmentEntry<TClient>) => void
}

export interface SharedEnvironmentPool<
  TClient extends HostClient = TheoremClient,
> {
  acquire: (
    options: SharedEnvironmentAcquireOptions<TClient>,
  ) => Environment<TClient>
  retireWhere: (predicate: (scope: WorkspaceAuthorityScope) => boolean) => void
  clear: () => void
  size: () => number
}

/** The readiness that says a host is on its way, before anything has been opened on it. */
const WAITING_FOR_HOST: ReadonlySet<string | undefined> = new Set([
  'starting',
  'temporarily_unavailable',
])

const CLOSED: Availability = {
  status: 'unavailable',
  cause: 'closed',
  reason: 'The workspace was closed.',
}

/**
 * Reference-counted shared workspace-open & bounded-retry pool keyed strictly by
 * `(account, workspaceId, authorityEpoch)` (`RW02` `B03`, `B04`).
 *
 * Multiple concurrent mounts under the same `(account, workspaceId, authorityEpoch)` share
 * the single in-flight open, bounded retry budget (1 open + <= 3 retries in 30s), and single
 * `/live` stream, while disposing immediately when all holders release or when the principal changes.
 *
 * An owner whose account moved to another epoch is finished. Its leases are handed to a new owner,
 * under the new epoch and with its own budget, in exactly two cases: a person asked again (`retry`),
 * or the owner was still waiting for its host to start and the session now says the host is ready.
 * The second can happen once per lease, because the new owner starts out on a ready host. In every
 * other case the leases stay where they are, stopped, for their holder to take again: the workspace
 * runtime does, within a budget of its own. Another account's session never moves a lease.
 */
export function createSharedEnvironmentPool<
  TClient extends HostClient = TheoremClient,
>(defaultLivePool?: SharedLivePool<TClient>): SharedEnvironmentPool<TClient> {
  /** Owners that can still be shared, by scope. A superseded owner leaves at once and keeps only its leases. */
  const entries = new Map<string, SharedEnvironmentEntry<TClient>>()
  const owners = new Set<SharedEnvironmentEntry<TClient>>()

  function unlist(entry: SharedEnvironmentEntry<TClient>) {
    if (entries.get(entry.key) === entry) entries.delete(entry.key)
  }

  function retireEntry(entry: SharedEnvironmentEntry<TClient>) {
    if (entry.retired) return
    entry.retired = true
    unlist(entry)
    owners.delete(entry)
    entry.environment.dispose()
  }

  function superseded(
    entry: SharedEnvironmentEntry<TClient>,
    { successor, asked, opened }: Superseded,
  ) {
    unlist(entry)
    if (!successor || entry.leases.size === 0) return
    const hostCameUp =
      !opened &&
      WAITING_FOR_HOST.has(
        readEnvironmentReadiness(entry.options.initialBootstrap)?.status,
      ) &&
      readEnvironmentReadiness(successor)?.status === 'ready'
    if (!asked && !hostCameUp) return
    const next = ownerFor({
      ...entry.options,
      scope: {
        ...entry.options.scope,
        authorityEpoch: resolveAuthorityEpoch(successor),
      },
      initialBootstrap: successor,
    })
    for (const lease of [...entry.leases]) lease.moveTo(next)
    retireEntry(entry)
  }

  function ownerFor(
    options: SharedEnvironmentAcquireOptions<TClient>,
  ): SharedEnvironmentEntry<TClient> {
    const key = workspaceScopeKey(options.scope)
    const shared = entries.get(key)
    if (shared && !shared.environment.disposed) return shared
    const environment = createEnvironment<TClient>({
      workspaceId: options.workspaceId,
      scope: options.scope,
      initialBootstrap: options.initialBootstrap,
      bootstrap: options.bootstrap,
      createClient: options.createClient,
      createLive:
        options.createLive ??
        ((client, scope) => {
          if (!defaultLivePool) {
            throw new Error('createLive or defaultLivePool is required')
          }
          return defaultLivePool(scope, client)
        }),
      fetch: options.fetch,
      retryOptions: options.retryOptions,
      onSuperseded: (change) => superseded(entry, change),
    })
    const entry: SharedEnvironmentEntry<TClient> = {
      key,
      options,
      environment,
      leases: new Set(),
      retired: false,
    }
    entries.set(key, entry)
    owners.add(entry)
    return entry
  }

  function leaseOf(
    first: SharedEnvironmentEntry<TClient>,
  ): Environment<TClient> {
    let entry = first
    let leaseDisposed = false
    const over = () => leaseDisposed || entry.retired
    const leaseListeners = new Set<(event: EnvironmentEvent) => void>()
    const leaseLives = new Set<{ take: () => void; release: () => void }>()
    let letGo: (value: Availability) => void
    const gone = new Promise<Availability>((resolve) => (letGo = resolve))

    const tell = (event: EnvironmentEvent) => {
      for (const listener of [...leaseListeners]) {
        if (over()) return
        try {
          listener(event)
        } catch (error) {
          console.warn('An environment listener failed', error)
        }
      }
    }
    let stopHearing = entry.environment.subscribe(tell)

    const lease: MovableLease<TClient> = {
      moveTo(next) {
        stopHearing()
        entry.leases.delete(lease)
        entry = next
        entry.leases.add(lease)
        stopHearing = entry.environment.subscribe(tell)
        for (const live of leaseLives) live.take()
        tell({ type: 'moved' })
        tell({
          type: 'availability',
          availability: entry.environment.availability,
        })
      },
    }
    entry.leases.add(lease)

    /** The first answer of the owner this lease ends up with, not of one it has been moved away from. */
    const settle = async (): Promise<Availability> => {
      const awaited = entry
      const value = await awaited.environment.settled()
      return entry === awaited ? value : settle()
    }

    return {
      get workspaceId() {
        return entry.environment.workspaceId
      },
      get scope() {
        return entry.environment.scope
      },
      get scopeKey() {
        return entry.environment.scopeKey
      },
      get client() {
        return entry.environment.client
      },
      get identity() {
        return entry.environment.identity
      },
      get availability() {
        return entry.environment.availability
      },
      get liveState() {
        return over() ? 'closed' : entry.environment.liveState
      },
      get disposed() {
        return over() || entry.environment.disposed
      },
      settled: () => Promise.race([settle(), gone]),
      operation: (name) => entry.environment.operation(name),
      operations: () => entry.environment.operations(),
      backends: () => entry.environment.backends(),
      backend: (name) => entry.environment.backend(name),
      has: (name) => entry.environment.has(name),
      availabilityFor: (name, advertised) =>
        entry.environment.availabilityFor(name, advertised),
      headers: (requestId) =>
        over()
          ? {
              workspaceId: entry.environment.workspaceId,
              'X-CSRF-Token': '',
              'Idempotency-Key': requestId,
            }
          : entry.environment.headers(requestId),
      subscribe(listener: (event: EnvironmentEvent) => void) {
        if (over()) return () => {}
        leaseListeners.add(listener)
        return () => void leaseListeners.delete(listener)
      },
      acquireLive() {
        let raw = entry.environment.acquireLive()
        if (over()) {
          raw.release()
          return raw
        }
        let released = false
        const ended = () => released || over()
        /** What this holder listens for, put on each stream the lease comes to have. */
        const wanted: ((live: LiveLease) => void)[] = []
        const want = (listen: (live: LiveLease) => void) => {
          if (ended()) return
          wanted.push(listen)
          listen(raw)
        }
        const held = {
          take() {
            raw.release()
            raw = entry.environment.acquireLive()
            for (const listen of wanted) listen(raw)
          },
          release() {
            if (released) return
            released = true
            leaseLives.delete(held)
            raw.release()
          },
        }
        leaseLives.add(held)
        return {
          get state() {
            return ended() ? 'closed' : raw.state
          },
          on: (kind, listener) =>
            want((live) =>
              live.on(kind, (event) => {
                if (live === raw && !ended()) listener(event)
              }),
            ),
          onReconnected: (listener) =>
            want((live) =>
              live.onReconnected((event) => {
                if (live === raw && !ended()) listener(event)
              }),
            ),
          release: held.release,
        }
      },
      retry() {
        if (!over()) entry.environment.retry()
      },
      reopen() {
        return over()
          ? Promise.reject(
              new Error('The workspace environment lease was disposed'),
            )
          : entry.environment.reopen()
      },
      seat(resourceId) {
        return over()
          ? Promise.reject(
              new Error('The workspace environment lease was disposed'),
            )
          : entry.environment.seat(resourceId)
      },
      dispose() {
        if (leaseDisposed) return
        leaseDisposed = true
        stopHearing()
        leaseListeners.clear()
        for (const live of [...leaseLives]) live.release()
        letGo(CLOSED)
        entry.leases.delete(lease)
        if (entry.leases.size === 0) retireEntry(entry)
      },
    }
  }

  return {
    acquire: (options) => leaseOf(ownerFor(options)),
    retireWhere(predicate) {
      for (const entry of [...owners]) {
        if (predicate(entry.options.scope)) retireEntry(entry)
      }
      defaultLivePool?.retireWhere(predicate)
    },
    clear() {
      for (const entry of [...owners]) retireEntry(entry)
      defaultLivePool?.clear()
    },
    size: () => entries.size,
  }
}

const sharedEnvironmentPool =
  createSharedEnvironmentPool<TheoremClient>(acquireSharedLive)

/** Retires all shared workspace open owners and `/live` streams not matching `(account, authorityEpoch)`. */
export function retireForeignEnvironmentScopes(
  account: string,
  authorityEpoch: string,
): void {
  sharedEnvironmentPool.retireWhere(
    (scope) =>
      scope.account !== account || scope.authorityEpoch !== authorityEpoch,
  )
}

/** Disposes and clears all shared environment and `/live` pool entries (for logout and tests). */
export function resetSharedEnvironmentPools(): void {
  sharedEnvironmentPool.clear()
}

export interface ConnectEnvironmentOptions {
  identity?: SessionBootstrapLike
  retryOptions?: OpenUntilReadyOptions
}

/**
 * The environment for a project, over the signed-in session. Requests go to this
 * origin and the server route adds the bearer, as for every other Theorem call;
 * the host the proxy reaches is set by THEOREM_API_URL on the server.
 */
export function connectEnvironment(
  projectId: string,
  options?: ConnectEnvironmentOptions,
): Environment<TheoremClient> {
  const workspaceId = workspaceIdOf(projectId)
  const identity = options?.identity
  if (identity) {
    const scope: WorkspaceAuthorityScope = {
      account: resolveAccountScope(identity),
      workspaceId,
      authorityEpoch: resolveAuthorityEpoch(identity),
    }
    return sharedEnvironmentPool.acquire({
      workspaceId,
      scope,
      initialBootstrap: identity,
      bootstrap,
      createClient: (fetch) =>
        new TheoremClient({
          baseUrl: () => window.location.origin,
          auth: false,
          fetch,
        }),
      fetch: (input, init) => window.fetch(input, init),
      retryOptions: options.retryOptions,
    })
  }
  return createEnvironment({
    workspaceId,
    bootstrap,
    createClient: (fetch) =>
      new TheoremClient({
        baseUrl: () => window.location.origin,
        auth: false,
        fetch,
      }),
    createLive: (client, scope) => acquireSharedLive(scope, client),
    fetch: (input, init) => window.fetch(input, init),
    retryOptions: options?.retryOptions,
  })
}

/**
 * The token for a request made on this environment's behalf outside its client. Before it has opened
 * that is the page's session, while the session still names the account and epoch the environment was
 * made for; whatever was under way when the session moved on gets none.
 */
export async function ownerToken(
  environment: Pick<Environment, 'disposed' | 'headers' | 'scope'>,
): Promise<string> {
  const own = () => environment.headers(crypto.randomUUID())['X-CSRF-Token']
  const ended = () => environment.disposed
  if (!ended()) {
    if (own()) return own()
    const session = await bootstrap()
    const { account, authorityEpoch } = environment.scope
    const same =
      account === 'default' ||
      (resolveAccountScope(session) === account &&
        resolveAuthorityEpoch(session) === authorityEpoch)
    if (same && !ended()) return own() || session.csrfToken
  }
  throw new Error('This workspace was opened under another session.')
}

export interface ConnectTerminalHostOptions {
  livePool?: SharedLivePool<TheoremClient>
  socketFactory?: (url: string) => WebSocket
}

/**
 * The terminal owner's transport over an environment: shares the workspace's single `(account, workspaceId, authorityEpoch)`
 * live stream and strictly gates BOTH `/live` SSE startup and terminal WebSocket connection on actual open readiness
 * (`environment.availability.status === 'available'`), never on promise settlement alone (`RW02` `B02`, `B04`).
 */
export function connectTerminalHost(
  environment: Environment<TheoremClient>,
  options?: ConnectTerminalHostOptions,
): {
  host: TerminalHost
  stop: () => void
} {
  const { workspaceId } = environment
  const pool = options?.livePool ?? acquireSharedLive
  const canCreateSocket =
    Boolean(options?.socketFactory) || typeof WebSocket === 'function'

  /** The live stream and socket of one owner. Neither outlives it. */
  const openSeat = () => ({
    live: pool(environment.scope, environment.client),
    stream: canCreateSocket
      ? createTerminalStream({
          workspaceId,
          autoConnect: false,
          ...(options?.socketFactory
            ? { socketFactory: options.socketFactory }
            : {}),
        })
      : undefined,
    connected: false,
  })
  let seat = openSeat()
  const closeSeat = () => {
    seat.stream?.close()
    seat.live.close()
  }

  /** What the terminal listens for, put on each owner's stream in turn. */
  const wanted = new Set<{
    listen: (live: SharedLiveStream) => () => void
    off: () => void
  }>()
  const want = (listen: (live: SharedLiveStream) => () => void) => {
    const held = { listen, off: listen(seat.live) }
    wanted.add(held)
    return () => {
      if (wanted.delete(held)) held.off()
    }
  }

  let stopped = false

  const startOnceReady = () => {
    if (
      stopped ||
      seat.connected ||
      environment.disposed ||
      environment.availability.status !== 'available'
    ) {
      return
    }
    seat.connected = true
    seat.stream?.enable?.()
    void seat.live.start().catch((error) => {
      console.warn('The terminal live stream ended:', error)
    })
  }

  const unsubscribe = environment.subscribe((event) => {
    if (event.type === 'moved') {
      closeSeat()
      seat = openSeat()
      for (const held of wanted) held.off = held.listen(seat.live)
    } else if (event.type === 'availability') {
      const { availability } = event
      if (availability.status === 'available') startOnceReady()
      // The owner is finished, so its terminal is too, even if its holder has not let go yet.
      else if (
        availability.cause === 'authority_changed' ||
        availability.cause === 'account_changed'
      ) {
        closeSeat()
      }
    }
  })
  startOnceReady()

  return {
    host: terminalHost({
      get client() {
        return environment.client
      },
      live: {
        onAny: (listener) => want((live) => live.onAny(listener)),
        onResync: (listener) => want((live) => live.onResync(listener)),
        onState: (listener) => want((live) => live.onState(listener)),
      },
      workspaceId,
      get stream() {
        return seat.stream
      },
      csrfToken: async () => {
        if (stopped) throw new Error('Terminal host has been stopped')
        return ownerToken(environment)
      },
      offers: async (operation) => {
        try {
          const availability = await environment.settled()
          if (stopped || environment.disposed || availability.status !== 'available') {
            return false
          }
          return environment.has(operation)
        } catch {
          return false
        }
      },
      backend: async (name) => {
        try {
          const availability = await environment.settled()
          if (stopped || environment.disposed || availability.status !== 'available') {
            return undefined
          }
          return environment.backend(name)
        } catch {
          return undefined
        }
      },
    }),
    stop: () => {
      if (stopped) return
      stopped = true
      unsubscribe()
      closeSeat()
    },
  }
}
