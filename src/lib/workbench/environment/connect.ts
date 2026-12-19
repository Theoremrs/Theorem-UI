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
} from './environment'
import {
  resolveAccountScope,
  resolveAuthorityEpoch,
  workspaceScopeKey,
} from './readiness'
import type {
  SessionBootstrapLike,
  WorkspaceAuthorityScope,
} from './readiness'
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
  scope: WorkspaceAuthorityScope
  environment: Environment<TClient>
  refs: number
  retired: boolean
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

/**
 * Reference-counted shared workspace-open & bounded-retry pool keyed strictly by
 * `(account, workspaceId, authorityEpoch)` (`RW02` `B03`, `B04`).
 *
 * Multiple concurrent mounts under the same `(account, workspaceId, authorityEpoch)` share
 * the single in-flight open, bounded retry budget (1 open + <= 3 retries in 30s), and single
 * `/live` stream, while disposing immediately when all holders release or when the principal changes.
 */
export function createSharedEnvironmentPool<
  TClient extends HostClient = TheoremClient,
>(defaultLivePool?: SharedLivePool<TClient>): SharedEnvironmentPool<TClient> {
  const entries = new Map<string, SharedEnvironmentEntry<TClient>>()

  function retireEntry(entry: SharedEnvironmentEntry<TClient>) {
    if (entry.retired) return
    entry.retired = true
    if (entries.get(entry.key) === entry) {
      entries.delete(entry.key)
    }
    entry.environment.dispose()
  }

  function leaseOf(
    entry: SharedEnvironmentEntry<TClient>,
  ): Environment<TClient> {
    entry.refs += 1
    let leaseDisposed = false
    const leaseListeners = new Set<() => void>()
    const leaseLives = new Set<LiveLease>()
    const base = entry.environment

    return {
      get workspaceId() {
        return base.workspaceId
      },
      get scope() {
        return base.scope
      },
      get scopeKey() {
        return base.scopeKey
      },
      get client() {
        return base.client
      },
      get identity() {
        return base.identity
      },
      get availability() {
        return base.availability
      },
      get liveState() {
        return leaseDisposed || entry.retired ? 'closed' : base.liveState
      },
      get disposed() {
        return leaseDisposed || entry.retired || base.disposed
      },
      settled: () => base.settled(),
      operation: (name) => base.operation(name),
      operations: () => base.operations(),
      backends: () => base.backends(),
      backend: (name) => base.backend(name),
      has: (name) => base.has(name),
      availabilityFor: (name, advertised) =>
        base.availabilityFor(name, advertised),
      headers: (requestId) =>
        leaseDisposed || entry.retired
          ? {
              workspaceId: base.workspaceId,
              'X-CSRF-Token': '',
              'Idempotency-Key': requestId,
            }
          : base.headers(requestId),
      subscribe(listener: (event: EnvironmentEvent) => void) {
        if (leaseDisposed || entry.retired) return () => {}
        const off = base.subscribe((event) => {
          if (!leaseDisposed && !entry.retired) listener(event)
        })
        const remove = () => {
          leaseListeners.delete(remove)
          off()
        }
        leaseListeners.add(remove)
        return remove
      },
      acquireLive() {
        const raw = base.acquireLive()
        if (leaseDisposed || entry.retired) {
          raw.release()
          return raw
        }
        let released = false
        const wrapped: LiveLease = {
          get state() {
            return released || leaseDisposed || entry.retired
              ? 'closed'
              : raw.state
          },
          on(kind, listener) {
            if (released || leaseDisposed || entry.retired) return
            raw.on(kind, (event) => {
              if (!released && !leaseDisposed && !entry.retired) {
                listener(event)
              }
            })
          },
          onReconnected(listener) {
            if (released || leaseDisposed || entry.retired) return
            raw.onReconnected((event) => {
              if (!released && !leaseDisposed && !entry.retired) {
                listener(event)
              }
            })
          },
          release() {
            if (released) return
            released = true
            leaseLives.delete(wrapped)
            raw.release()
          },
        }
        leaseLives.add(wrapped)
        return wrapped
      },
      retry() {
        if (leaseDisposed || entry.retired) return
        base.retry()
      },
      reopen() {
        if (leaseDisposed || entry.retired) {
          return Promise.reject(
            new Error('The workspace environment lease was disposed'),
          )
        }
        return base.reopen()
      },
      seat(resourceId) {
        if (leaseDisposed || entry.retired) {
          return Promise.reject(
            new Error('The workspace environment lease was disposed'),
          )
        }
        return base.seat(resourceId)
      },
      dispose() {
        if (leaseDisposed) return
        leaseDisposed = true
        for (const off of [...leaseListeners]) off()
        leaseListeners.clear()
        for (const lease of [...leaseLives]) lease.release()
        leaseLives.clear()
        entry.refs = Math.max(0, entry.refs - 1)
        if (entry.refs <= 0 && entries.get(entry.key) === entry) {
          retireEntry(entry)
        }
      },
    }
  }

  return {
    acquire(options) {
      const key = workspaceScopeKey(options.scope)
      let entry = entries.get(key)
      if (!entry || entry.retired || entry.environment.disposed) {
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
        })
        entry = {
          key,
          scope: options.scope,
          environment,
          refs: 0,
          retired: false,
        }
        entries.set(key, entry)
      }
      return leaseOf(entry)
    },
    retireWhere(predicate) {
      for (const entry of [...entries.values()]) {
        if (predicate(entry.scope)) {
          retireEntry(entry)
        }
      }
      defaultLivePool?.retireWhere(predicate)
    },
    clear() {
      for (const entry of [...entries.values()]) {
        retireEntry(entry)
      }
      entries.clear()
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
      retryOptions: options?.retryOptions,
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
  const live = pool(environment.scope, environment.client)
  const canCreateSocket =
    Boolean(options?.socketFactory) || typeof WebSocket === 'function'
  const stream = canCreateSocket
    ? createTerminalStream({
        workspaceId,
        autoConnect: false,
        ...(options?.socketFactory
          ? { socketFactory: options.socketFactory }
          : {}),
      })
    : undefined

  let stopped = false
  let connected = false

  const startOnceReady = () => {
    if (
      stopped ||
      connected ||
      environment.disposed ||
      environment.availability.status !== 'available'
    ) {
      return
    }
    connected = true
    stream?.enable?.()
    void live.start().catch((error) => {
      console.warn('The terminal live stream ended:', error)
    })
  }

  const unsubscribe = environment.subscribe((event) => {
    if (
      event.type === 'availability' &&
      event.availability.status === 'available'
    ) {
      startOnceReady()
    }
  })
  startOnceReady()

  return {
    host: terminalHost({
      client: environment.client,
      live,
      workspaceId,
      stream,
      csrfToken: async () => {
        if (stopped || environment.disposed) {
          throw new Error('Terminal host has been stopped')
        }
        const envToken = environment.headers(crypto.randomUUID())[
          'X-CSRF-Token'
        ]
        if (envToken) return envToken
        return (await bootstrap()).csrfToken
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
      stream?.close()
      live.close()
    },
  }
}
