// SOURCING: @theoremharness/sdk — TheoremClient carries every request (remoteWorkspaces.open and
// .capabilities, documentSessions.open) and WorkspaceLive is the live stream; recovery,
// open-until-ready and error wording come from ./workspace-recovery, copied verbatim from the Theia
// extension's TheoremConnection helpers. This file is the plain-TypeScript counterpart of
// TheoremConnection (no Theia, no React): it holds one open workspace, its advertised operations
// and one shared live stream, and never talks to an endpoint by hand.

import type {
  Theorem,
  TheoremClient,
  WorkspaceLiveEvent,
  WorkspaceLiveKind,
  WorkspaceLiveState,
  WorkspaceResync,
} from '@theoremharness/sdk'
import {
  ACCOUNT_CHANGED,
  AUTHORITY_CHANGED,
  availabilityOf,
  refusesToken,
} from './result'
import type { Availability, UnavailableCause } from './result'
import {
  availabilityFromReadiness,
  readEnvironmentReadiness,
  resolveAccountScope,
  resolveAuthorityEpoch,
  workspaceScopeKey,
} from './readiness'
import type {
  SessionBootstrapLike,
  WorkspaceAuthorityScope,
} from './readiness'
import { herdrIdentity } from '../terminal/protocol'
import { openUntilReady, reason, recoveringSend } from './workspace-recovery'
import type { OpenUntilReadyOptions, Send } from './workspace-recovery'

/** The calls the workbench makes of a Theorem client; `TheoremClient` satisfies it, and a test stub can. */
export interface HostClient {
  remoteWorkspaces: Pick<
    TheoremClient['remoteWorkspaces'],
    'open' | 'capabilities'
  >
  documentSessions: Pick<
    TheoremClient['documentSessions'],
    'open' | 'edit' | 'save' | 'close' | 'head' | 'reconcile'
  > &
    Partial<Pick<TheoremClient['documentSessions'], 'history'>>
  ide: {
    scm: Pick<
      TheoremClient['ide']['scm'],
      | 'status'
      | 'diff'
      | 'show'
      | 'branches'
      | 'stage'
      | 'unstage'
      | 'discard'
      | 'restore'
      | 'commit'
      | 'branch'
      | 'merge'
      | 'fetch'
      | 'push'
      | 'log'
      | 'blame'
      | 'conflict'
      | 'resolve'
    >
    workspace: Pick<
      TheoremClient['ide']['workspace'],
      | 'filesList'
      | 'filesStat'
      | 'filesRead'
      | 'filesCreate'
      | 'filesDelete'
      | 'filesRename'
    > & {
      /** Not in SDK 0.6.0-alpha.5. Used only when the generated client gains it (see the report's SDK gaps). */
      filesCopy?: (
        request: OperationHeaders & { body: Record<string, unknown> },
        options?: { maxRetries?: number },
      ) => PromiseLike<unknown>
    }
  }
}

/** What `WorkspaceLive` offers that the environment uses. */
export interface LiveLike {
  on: <TKind extends WorkspaceLiveKind>(
    kind: TKind,
    listener: (event: WorkspaceLiveEvent<TKind>) => void | Promise<void>,
  ) => () => void
  onState: (listener: (state: WorkspaceLiveState) => void) => () => void
  onResync: (
    listener: (resync: WorkspaceResync) => void | Promise<void>,
  ) => () => void
  start: () => Promise<void>
  close: () => void
}

/** Headers every workspace operation carries. The idempotency key is the request id. */
export interface OperationHeaders {
  workspaceId: string
  'X-CSRF-Token': string
  'Idempotency-Key': string
}

export type OperationState =
  | { state: 'available' }
  | { state: 'unavailable'; reason: string }
  /** The host did not list it: an older host, or capabilities could not be read. */
  | { state: 'unlisted' }

export type EnvironmentEvent =
  | { type: 'availability'; availability: Availability }
  | { type: 'capabilities' }
  /** The host had lost the workspace and it was opened again; documents re-seat from here. */
  | { type: 'reopened' }
  /** A shared lease now speaks for a new owner under another authority epoch: take again whatever was bound to the old one. */
  | { type: 'moved' }
  | { type: 'live'; state: WorkspaceLiveState }

/** The live stream came back after a gap: re-read whatever the listener shows. */
export interface Reconnected {
  reason: 'reconnected' | WorkspaceResync['reason']
}

/** One holder's share of the workspace's live stream. */
export interface LiveLease {
  readonly state: WorkspaceLiveState
  on: <TKind extends WorkspaceLiveKind>(
    kind: TKind,
    listener: (event: WorkspaceLiveEvent<TKind>) => void,
  ) => void
  onReconnected: (listener: (event: Reconnected) => void) => void
  /** Drops this holder's listeners; the stream closes when the last holder releases. */
  release: () => void
}

export interface Environment<TClient extends HostClient = HostClient> {
  readonly workspaceId: string
  /** Bound `(account, workspaceId, authorityEpoch)` isolation scope (`RW02` `B04`). */
  readonly scope: WorkspaceAuthorityScope
  readonly scopeKey: string
  readonly client: TClient
  /** Who is answering: the workspace, and the host's grant and version once capabilities are read. */
  readonly identity: {
    workspaceId: string
    label: string
    version?: string
    epoch?: string
  }
  readonly availability: Availability
  readonly liveState: WorkspaceLiveState
  /** True when the environment has been disposed or retired after an owner change. */
  readonly disposed: boolean
  /**
   * Resolves once the first attempt to open the workspace has either worked or failed, or with cause
   * `closed` when the environment is disposed before that: nobody is left waiting on a dead owner.
   */
  settled: () => Promise<Availability>
  operation: (name: string) => OperationState
  /** Every operation the host listed, as it stands now; empty until capabilities are read or when they could not be. Read again after a `capabilities` event. */
  operations: () => readonly { name: string; state: OperationState }[]
  /** The host backends its capabilities report ready (`herdr`); empty when it reports none, as older hosts do. */
  backends: () => readonly string[]
  /** What the host's capabilities say about one backend, as sent; undefined when they say nothing. */
  backend: (name: string) => unknown
  has: (name: string) => boolean
  /** The environment's availability for one operation: unavailable when the host is, or when it lists the operation as not usable (or, if `advertised`, does not list it). */
  availabilityFor: (name: string, advertised?: boolean) => Availability
  headers: (requestId: string) => OperationHeaders
  subscribe: (listener: (event: EnvironmentEvent) => void) => () => void
  /** One live stream per workspace, shared and reference-counted. */
  acquireLive: () => LiveLease
  /**
   * A person asked to try again: the open attempt that is waiting, or a fresh open, with the session
   * read anew. Does nothing while the workspace is open.
   */
  retry: () => void
  reopen: () => Promise<void>
  seat: (resourceId: string) => Promise<unknown>
  dispose: () => void
}

/** The session no longer names the account and authority epoch this owner was made for. */
export interface Superseded {
  /** The same account's session under its new epoch; absent when another account is signed in. */
  successor?: SessionBootstrapLike
  /** Whether a person asked for the attempt that found it (`retry`). */
  asked: boolean
  /** Whether this owner had ever opened the workspace. */
  opened: boolean
}

export interface EnvironmentOptions<TClient extends HostClient> {
  workspaceId: string
  /** Optional pre-bound `(account, workspaceId, authorityEpoch)` owner scope (`B04`). */
  scope?: WorkspaceAuthorityScope
  /** Optional pre-fetched session bootstrap payload to avoid duplicate bootstrap requests. */
  initialBootstrap?: SessionBootstrapLike
  /** The signed-in session's bootstrap; `force` asks for a fresh CSRF token. */
  bootstrap: (force?: boolean) => Promise<SessionBootstrapLike>
  /** Builds a client over the given fetch. Called twice: plain, and with workspace recovery. */
  createClient: (fetch: typeof globalThis.fetch) => TClient
  createLive: (client: TClient, scope: WorkspaceAuthorityScope) => LiveLike
  fetch?: Send
  retryDelays?: number[]
  retryOptions?: OpenUntilReadyOptions
  /**
   * Called each time this owner finds it has been superseded. It has stopped for good by then: its
   * credential and streams are gone and it sends nothing. Opening again takes a new owner.
   */
  onSuperseded?: (change: Superseded) => void
}

export function createEnvironment<TClient extends HostClient>(
  options: EnvironmentOptions<TClient>,
): Environment<TClient> {
  const { workspaceId } = options
  const send: Send = options.fetch ?? ((input, init) => fetch(input, init))
  const listeners = new Set<(event: EnvironmentEvent) => void>()
  let csrf = ''
  let cachedBootstrap = options.initialBootstrap
  let boundScope: WorkspaceAuthorityScope =
    options.scope ??
    (options.initialBootstrap
      ? {
          account: resolveAccountScope(options.initialBootstrap),
          workspaceId,
          authorityEpoch: resolveAuthorityEpoch(options.initialBootstrap),
        }
      : {
          account: 'default',
          workspaceId,
          authorityEpoch: 'legacy',
        })
  let scopeLocked = Boolean(options.scope || options.initialBootstrap)
  /** A person's retry reads the session again: what stopped the last attempt may be in the cached one. */
  let asked = false
  let opened = false
  let superseded = false
  let successor: SessionBootstrapLike | undefined
  let capabilities: Theorem.WorkspaceCapabilities | undefined
  let availability: Availability = {
    status: 'unavailable',
    cause: 'opening',
    reason: 'Opening the workspace',
  }
  let lastError: unknown
  let reopening: Promise<void> | undefined
  let disposed = false
  let firstSettled = false
  let liveState: WorkspaceLiveState = 'closed'
  let live: { channel: LiveLike; refs: number; stop: () => void } | undefined
  const reconnected = new Set<(event: Reconnected) => void>()

  const ended = (signal?: AbortSignal) => disposed || signal?.aborted === true

  function emit(event: EnvironmentEvent) {
    if (disposed) return
    for (const listener of [...listeners]) {
      try {
        listener(event)
      } catch (error) {
        console.warn('An environment listener failed', error)
      }
    }
  }

  function setAvailability(next: Availability) {
    const same =
      next.status === availability.status &&
      (next.status === 'available' ||
        (availability.status === 'unavailable' &&
          next.cause === availability.cause &&
          next.reason === availability.reason))
    availability = next
    if (!same) emit({ type: 'availability', availability })
  }

  /** A reopen's CSRF token replaces the one a long-lived request captured; disposed owners refuse outbound calls. */
  function withCurrentToken(init: RequestInit | undefined) {
    if (!init?.headers || !csrf) return init
    const headers = new Headers(init.headers)
    if (headers.has('X-CSRF-Token')) headers.set('X-CSRF-Token', csrf)
    return { ...init, headers }
  }
  const tokenSend: Send = (input, init) => {
    if (disposed || superseded) {
      return Promise.reject(new DOMException('Environment disposed', 'AbortError'))
    }
    return send(input, withCurrentToken(init))
  }
  const direct = options.createClient(tokenSend as typeof fetch)
  const client = options.createClient(
    recoveringSend(tokenSend, { reopen, seat }) as typeof fetch,
  )

  /**
   * The session names another account or epoch than this owner's. It drops its credential and stream
   * and stops for good, so it can never send, or silently widen to, the new one (`B03`, `B04`).
   */
  function supersede(code: string, detail: string, next?: SessionBootstrapLike) {
    superseded = true
    successor = next
    csrf = ''
    live?.stop()
    return Object.assign(new Error(detail), {
      statusCode: 409,
      body: { code, detail },
      permanent: true,
    })
  }

  function verifyAndApplyBootstrap(boot: SessionBootstrapLike) {
    const bootAccount = resolveAccountScope(boot)
    const bootEpoch = resolveAuthorityEpoch(boot)
    if (!scopeLocked) {
      boundScope = {
        account: bootAccount,
        workspaceId,
        authorityEpoch: bootEpoch,
      }
      scopeLocked = bootAccount !== 'default' || bootEpoch !== 'legacy'
    } else {
      const moved = superseded || bootEpoch !== boundScope.authorityEpoch
      const known = boundScope.account !== 'default'
      if (bootAccount !== boundScope.account && (known || moved)) {
        throw supersede(ACCOUNT_CHANGED, 'A different account is signed in now.')
      }
      if (moved) {
        throw supersede(
          AUTHORITY_CHANGED,
          'Your workspace access was updated while this was open.',
          boot,
        )
      }
    }

    const blocked = availabilityFromReadiness(readEnvironmentReadiness(boot))
    if (blocked && blocked.status === 'unavailable') {
      csrf = boot.csrfToken
      const isUnconfigured = blocked.cause === 'unconfigured'
      throw Object.assign(new Error(blocked.reason), {
        statusCode: isUnconfigured ? 503 : 403,
        body: {
          code: isUnconfigured
            ? 'environment_unconfigured'
            : 'environment_execution_not_granted',
          detail: blocked.reason,
        },
        permanent: true,
      })
    }

    csrf = boot.csrfToken
  }

  /** Bootstrap, verify readiness & authority epoch, then ask the host to open the workspace. */
  async function attach(fresh: boolean, signal?: AbortSignal) {
    const boot =
      !fresh && cachedBootstrap !== undefined
        ? cachedBootstrap
        : await options.bootstrap(fresh)
    cachedBootstrap = undefined
    if (ended(signal)) return
    verifyAndApplyBootstrap(boot)
    try {
      await openOnHost(signal)
    } catch (error) {
      // Refusing the token refuses no one: the server has restarted or the token ran out. The session
      // is read anew, once, and names the authority that holds now.
      if (fresh || !refusesToken(error) || ended(signal)) throw error
      const renewed = await options.bootstrap(true)
      if (ended(signal)) return
      verifyAndApplyBootstrap(renewed)
      await openOnHost(signal)
    }
  }

  async function openOnHost(signal?: AbortSignal) {
    await (
      direct.remoteWorkspaces.open as (
        req: {
          'X-CSRF-Token': string
          'Idempotency-Key': string
          workspace_id: string
        },
        opts?: { abortSignal?: AbortSignal; maxRetries?: number },
      ) => Promise<unknown>
    )(
      {
        'X-CSRF-Token': csrf,
        'Idempotency-Key': crypto.randomUUID(),
        workspace_id: workspaceId,
      },
      { abortSignal: signal, maxRetries: 0 },
    )
  }

  /** Not fatal: an older host may not answer, and then no operation is listed. */
  async function readCapabilities(signal?: AbortSignal) {
    const over = () => superseded || ended(signal)
    if (over()) return
    let read: Theorem.WorkspaceCapabilities | undefined
    try {
      read = await (
        direct.remoteWorkspaces.capabilities as (
          req: { workspaceId: string },
          opts?: { abortSignal?: AbortSignal; maxRetries?: number },
        ) => Promise<Theorem.WorkspaceCapabilities>
      )({ workspaceId }, { abortSignal: signal, maxRetries: 0 })
    } catch {
      read = undefined
    }
    if (over()) return
    capabilities = read
    emit({ type: 'capabilities' })
  }

  let settleFirst: (value: Availability) => void
  const firstAttempt = new Promise<Availability>(
    (resolve) => (settleFirst = resolve),
  )
  const settleOnce = (value: Availability) => {
    if (firstSettled) return
    firstSettled = true
    settleFirst(value)
  }

  const retryConfig: readonly number[] | OpenUntilReadyOptions | undefined =
    options.retryOptions
      ? {
          ...options.retryOptions,
          ...(options.retryDelays && !options.retryOptions.delays
            ? { delays: options.retryDelays }
            : {}),
        }
      : options.retryDelays

  const opening = openUntilReady(
    async (signal) => {
      if (ended(signal)) return
      try {
        await attach(asked, signal)
        if (ended(signal)) return
        await readCapabilities(signal)
      } catch (error) {
        lastError = error
        throw error
      }
    },
    (state) => {
      if (disposed) return
      if (state.state === 'open') {
        setAvailability({ status: 'available' })
        settleOnce(availability)
        asked = false
        opened = true
      } else if (state.state === 'failed') {
        setAvailability(availabilityOf(lastError))
        settleOnce(availability)
        attemptFailed()
      }
    },
    retryConfig,
  )

  /** Holders hear the new availability first, so one that rebuilds itself has already let go by now. */
  function attemptFailed() {
    const change: Superseded = { successor, asked, opened }
    asked = false
    successor = undefined
    if (superseded && !disposed) options.onSuperseded?.(change)
  }

  /** One reopening for every request that found the workspace closed. */
  function reopen(): Promise<void> {
    if (disposed) {
      return Promise.reject(new Error('The workspace environment was disposed'))
    }
    return (reopening ??= attach(true)
      .then(() => readCapabilities())
      .then(() => {
        if (disposed) return
        asked = false
        setAvailability({ status: 'available' })
        emit({ type: 'reopened' })
      })
      .catch((error: unknown) => {
        if (!disposed) {
          setAvailability(availabilityOf(error))
          attemptFailed()
        }
        throw error
      })
      .finally(() => {
        reopening = undefined
      }))
  }

  function seat(resourceId: string) {
    return direct.documentSessions.open({
      workspaceId,
      'X-CSRF-Token': csrf,
      'Idempotency-Key': crypto.randomUUID(),
      resource_id: resourceId,
    })
  }

  function operation(name: string): OperationState {
    const entry = capabilities?.operations.find(
      (item) => item.operation === name,
    )
    if (!entry) return { state: 'unlisted' }
    const unusable = (fallback: string): OperationState => ({
      state: 'unavailable',
      reason: entry.reason || fallback,
    })
    if (!entry.implemented) return unusable('This host does not implement it')
    if (!entry.granted) return unusable('It is not granted to this account')
    if (!entry.ready) return unusable('It is not ready yet')
    return { state: 'available' }
  }

  function startLive() {
    const channel = options.createLive(client, boundScope)
    let everOpen = false
    let gap: Reconnected['reason'] | undefined
    let stopped = false
    let channelStarted = false
    liveState = availability.status === 'available' ? 'connecting' : 'closed'

    const maybeStart = () => {
      if (
        stopped ||
        disposed ||
        channelStarted ||
        availability.status !== 'available'
      ) {
        return
      }
      channelStarted = true
      liveState = 'connecting'
      void channel
        .start()
        .catch((error) =>
          console.warn('The live stream ended:', reason(error)),
        )
    }

    const onAvailability = (event: EnvironmentEvent) => {
      if (
        event.type === 'availability' &&
        event.availability.status === 'available'
      ) {
        maybeStart()
      }
    }
    listeners.add(onAvailability)

    const undo = [
      () => void listeners.delete(onAvailability),
      channel.onState((state) => {
        if (stopped || disposed) return
        liveState = state
        if (state === 'open') {
          if (everOpen && gap) {
            const event: Reconnected = { reason: gap }
            void readCapabilities()
            for (const listener of [...reconnected]) {
              try {
                listener(event)
              } catch (error) {
                console.warn('A live listener failed to re-read', error)
              }
            }
          }
          everOpen = true
          gap = undefined
        } else if (
          everOpen &&
          (state === 'reconnecting' || state === 'resyncing')
        ) {
          gap ??= 'reconnected'
        }
        emit({ type: 'live', state })
      }),
      // The reason is kept for the next time the stream is open again.
      channel.onResync((resync) => {
        if (stopped || disposed) return
        gap = resync.reason
      }),
      channel.on('workspace.capabilities', () => {
        if (stopped || disposed) return
        void readCapabilities()
      }),
    ]
    maybeStart()
    live = {
      channel,
      refs: 0,
      stop() {
        if (stopped) return
        stopped = true
        undo.forEach((off) => off())
        if (channelStarted) {
          channel.close()
        } else {
          // Release any pool lease even if `start()` was never triggered.
          channel.close()
        }
        liveState = 'closed'
      },
    }
  }

  function acquireLive(): LiveLease {
    if (!live) startLive()
    const held = live!
    held.refs += 1
    const undo: (() => void)[] = []
    let released = false
    return {
      get state() {
        return liveState
      },
      on(kind, listener) {
        undo.push(held.channel.on(kind, listener))
      },
      onReconnected(listener) {
        reconnected.add(listener)
        undo.push(() => reconnected.delete(listener))
      },
      release() {
        if (released) return
        released = true
        undo.forEach((off) => off())
        held.refs -= 1
        if (held.refs === 0 && live === held) {
          live = undefined
          held.stop()
        }
      },
    }
  }

  return {
    workspaceId,
    get scope() {
      return boundScope
    },
    get scopeKey() {
      return workspaceScopeKey(boundScope)
    },
    client,
    get identity() {
      return {
        workspaceId,
        label: capabilities
          ? `${capabilities.granted_by} ${capabilities.version}`
          : workspaceId,
        version: capabilities?.version,
        epoch: capabilities?.epoch,
      }
    },
    get availability() {
      return availability
    },
    get liveState() {
      return liveState
    },
    get disposed() {
      return disposed
    },
    settled: () => firstAttempt,
    operation,
    operations: () =>
      (capabilities?.operations ?? []).map(({ operation: name }) => ({
        name,
        state: operation(name),
      })),
    backend: (name) =>
      (capabilities as { backends?: Record<string, unknown> } | undefined)
        ?.backends?.[name],
    // Herdr counts as ready only when its core is the one this client is pinned to (../terminal/protocol).
    backends: () => {
      const reported = (
        capabilities as
          { backends?: Record<string, { ready?: unknown }> } | undefined
      )?.backends
      return Object.entries(reported ?? {})
        .filter(([name, backend]) =>
          name === 'herdr'
            ? herdrIdentity(backend).supported
            : backend.ready === true,
        )
        .map(([name]) => name)
    },
    has: (name) => operation(name).state === 'available',
    availabilityFor(name, advertised = false) {
      if (availability.status === 'unavailable') return availability
      const state = operation(name)
      if (state.state === 'available') return availability
      if (state.state === 'unavailable' || advertised) {
        const cause: UnavailableCause = 'missing_capability'
        return {
          status: 'unavailable',
          cause,
          reason:
            state.state === 'unavailable'
              ? `${name}: ${state.reason}`
              : `${name}: this host does not advertise it`,
        }
      }
      return availability
    },
    headers: (requestId) => ({
      workspaceId,
      'X-CSRF-Token': disposed ? '' : csrf,
      'Idempotency-Key': requestId,
    }),
    subscribe(listener) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    acquireLive,
    retry() {
      if (disposed || availability.status === 'available') return
      asked = true
      if (opened) {
        void reopen().catch(() => undefined)
      } else {
        opening.retryNow()
      }
    },
    reopen,
    seat,
    dispose() {
      if (disposed) return
      disposed = true
      csrf = ''
      cachedBootstrap = undefined
      successor = undefined
      opening.dispose()
      settleOnce({
        status: 'unavailable',
        cause: 'closed',
        reason: 'The workspace was closed before it opened.',
      })
      live?.stop()
      live = undefined
      listeners.clear()
      reconnected.clear()
    },
  }
}
