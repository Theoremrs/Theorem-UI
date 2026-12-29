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
  LiveLike,
} from './environment'
import { createHourlyAllowance, workspaceHosts } from './host-owner'
import type { HostOwnerOptions, HourlyAllowance } from './host-owner'
import {
  resolveAccountScope,
  resolveAuthorityEpoch,
  workspaceScopeKey,
} from './readiness'
import type {
  SessionBootstrapLike,
  WorkspaceAuthorityScope,
} from './readiness'
import type { Availability } from './result'
import { isolateResyncListeners, reason } from './workspace-recovery'
import type { Send } from './workspace-recovery'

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

/** The reader asks again at once after a stream ends: the environment holds that call until its owner allows it. */
export const acquireSharedLive = createSharedLivePool(
  (workspaceId, client) =>
    new WorkspaceLive({
      client,
      workspaceId,
      backoff: { initialMs: 0, maxMs: 0 },
    }),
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
  retryOptions?: HostOwnerOptions
}

interface SharedEnvironmentEntry<TClient extends HostClient> {
  key: string
  scope: WorkspaceAuthorityScope
  environment: Environment<TClient>
  leases: number
  retired: boolean
  stopHost?: () => void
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

const CLOSED: Availability = {
  status: 'unavailable',
  cause: 'closed',
  reason: 'The workspace was closed.',
}

/**
 * Reference-counted pool of workspace owners keyed strictly by `(account, workspaceId, authorityEpoch)`
 * (`RW02` `B03`, `B04`).
 *
 * Everyone who shows one workspace under one scope shares one owner: one open, one allowance of
 * automatic retries and one `/live` stream. The owner is disposed as soon as its last holder lets go
 * or the principal changes. An owner whose account moved to another epoch is finished: it sends
 * nothing more, and its holders take the workspace again (the workspace runtime does).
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
      workspaceHosts.set(entry.key, undefined)
    }
    entry.stopHost?.()
    entry.environment.dispose()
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
    })
    const entry: SharedEnvironmentEntry<TClient> = {
      key,
      scope: options.scope,
      environment,
      leases: 0,
      retired: false,
    }
    entries.set(key, entry)
    workspaceHosts.set(key, environment.host)
    entry.stopHost = environment.subscribe((event) => {
      if (event.type === 'host' && entries.get(key) === entry)
        workspaceHosts.set(key, event.state)
    })
    return entry
  }

  function leaseOf(
    entry: SharedEnvironmentEntry<TClient>,
  ): Environment<TClient> {
    const { environment } = entry
    let leaseDisposed = false
    entry.leases += 1
    const over = () => leaseDisposed || entry.retired
    const held = new Set<() => void>()
    let letGo: (value: Availability) => void
    const gone = new Promise<Availability>((resolve) => (letGo = resolve))
    const refuse = () =>
      Promise.reject(
        new Error('The workspace environment lease was disposed'),
      )

    return {
      workspaceId: environment.workspaceId,
      get scope() {
        return environment.scope
      },
      get scopeKey() {
        return environment.scopeKey
      },
      client: environment.client,
      get identity() {
        return environment.identity
      },
      get availability() {
        return environment.availability
      },
      get liveState() {
        return over() ? 'closed' : environment.liveState
      },
      get host() {
        return environment.host
      },
      get stopped() {
        return environment.stopped
      },
      get reconnecting() {
        return environment.reconnecting
      },
      get asked() {
        return environment.asked
      },
      get recovered() {
        return environment.recovered
      },
      get disposed() {
        return over() || environment.disposed
      },
      settled: () => Promise.race([environment.settled(), gone]),
      operation: environment.operation,
      operations: environment.operations,
      backends: environment.backends,
      backend: environment.backend,
      has: environment.has,
      availabilityFor: environment.availabilityFor,
      headers: (requestId) => ({
        ...environment.headers(requestId),
        ...(over() ? { 'X-CSRF-Token': '' } : {}),
      }),
      subscribe(listener: (event: EnvironmentEvent) => void) {
        if (over()) return () => {}
        const off = environment.subscribe((event) => {
          if (!over()) listener(event)
        })
        held.add(off)
        return () => {
          held.delete(off)
          off()
        }
      },
      acquireLive() {
        const live = environment.acquireLive()
        const release = () => {
          held.delete(release)
          live.release()
        }
        if (over()) release()
        else held.add(release)
        return {
          get state() {
            return over() ? 'closed' : live.state
          },
          on: live.on,
          onReconnected: live.onReconnected,
          release,
        }
      },
      retry() {
        if (!over()) environment.retry()
      },
      connectionLost() {
        if (!over()) environment.connectionLost()
      },
      reopen: () => (over() ? refuse() : environment.reopen()),
      seat: (resourceId) => (over() ? refuse() : environment.seat(resourceId)),
      dispose() {
        if (leaseDisposed) return
        leaseDisposed = true
        for (const release of [...held]) release()
        held.clear()
        letGo(CLOSED)
        entry.leases -= 1
        if (entry.leases === 0) retireEntry(entry)
      },
    }
  }

  return {
    acquire: (options) => leaseOf(ownerFor(options)),
    retireWhere(predicate) {
      for (const entry of [...entries.values()]) {
        if (predicate(entry.scope)) retireEntry(entry)
      }
      defaultLivePool?.retireWhere(predicate)
    },
    clear() {
      for (const entry of [...entries.values()]) retireEntry(entry)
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

const hours = new Map<string, HourlyAllowance>()

/**
 * One person's hour of automatic tries on this page, for every project and authority epoch together.
 * Another person has their own, untouched by whoever was here before, and the first person finds theirs
 * as they left it, so going back and forth brings nobody a fresh one.
 */
export function hourOf(account: string): HourlyAllowance {
  const known = hours.get(account)
  if (known) return known
  const hour = createHourlyAllowance()
  hours.set(account, hour)
  return hour
}

/** Disposes and clears all shared environment and `/live` pool entries (for logout and tests). */
export function resetSharedEnvironmentPools(): void {
  sharedEnvironmentPool.clear()
  hours.clear()
}

/**
 * The environment for a project, over the signed-in session. Requests go to this
 * origin and the server route adds the bearer, as for every other Theorem call;
 * the host the proxy reaches is set by THEOREM_API_URL on the server.
 */
export function connectEnvironment(
  projectId: string,
  {
    identity,
    byItself,
  }: { identity: SessionBootstrapLike } & Pick<HostOwnerOptions, 'byItself'>,
): Environment<TheoremClient> {
  const workspaceId = workspaceIdOf(projectId)
  const account = resolveAccountScope(identity)
  return sharedEnvironmentPool.acquire({
    workspaceId,
    scope: {
      account,
      workspaceId,
      authorityEpoch: resolveAuthorityEpoch(identity),
    },
    initialBootstrap: identity,
    bootstrap,
    createClient: (fetch) =>
      new TheoremClient({
        baseUrl: () => window.location.origin,
        auth: false,
        fetch,
        // The SDK would repeat a failed request twice by itself, whatever the host's owner decided.
        maxRetries: 0,
      }),
    fetch: (input, init) => window.fetch(input, init),
    retryOptions: { hour: hourOf(account), byItself },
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

  const live = pool(environment.scope, environment.client)
  const stream = canCreateSocket
    ? createTerminalStream({
        workspaceId,
        autoConnect: false,
        onDropped: () => environment.connectionLost(),
        ...(options?.socketFactory
          ? { socketFactory: options.socketFactory }
          : {}),
      })
    : undefined
  let stopped = false
  let started = false

  const close = () => {
    stream?.close()
    live.close()
  }

  const startOnceReady = () => {
    if (
      stopped ||
      started ||
      environment.disposed ||
      environment.availability.status !== 'available'
    ) {
      return
    }
    started = true
    stream?.enable()
    void live.start().catch((error) => {
      console.warn('The terminal live stream ended:', reason(error))
    })
  }

  const unsubscribe = environment.subscribe((event) => {
    if (event.type === 'availability') {
      // A finished owner's terminal is finished too, even if its holder has not let go yet.
      if (environment.disposed) close()
      else startOnceReady()
    } else if (event.type === 'host' && event.state === 'up' && started) {
      // The host is back: a socket that dropped meanwhile opens again with it.
      stream?.enable()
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
      close()
    },
  }
}
