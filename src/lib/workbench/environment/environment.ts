// SOURCING: @theoremharness/sdk — TheoremClient carries every request (remoteWorkspaces.open and
// .capabilities and .live, documentSessions.open) and WorkspaceLive reads the live stream; recovery
// and error wording come from ./workspace-recovery, copied verbatim from the Theia extension's
// TheoremConnection helpers. This file is the plain-TypeScript counterpart of TheoremConnection (no
// Theia, no React): it holds one open workspace, its advertised operations and one shared live
// stream, and never talks to an endpoint by hand. ./host-owner decides every time the host is asked
// without a person asking: the first open, each retry, each reopening and each live connection.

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
import { createHostOwner } from './host-owner'
import type { HostOwnerOptions, HostState } from './host-owner'
import {
  codeOf,
  NOT_OPEN,
  reason,
  recoveringSend,
  statusOf,
} from './workspace-recovery'
import type { Send } from './workspace-recovery'

/** The calls the workbench makes of a Theorem client; `TheoremClient` satisfies it, and a test stub can. */
export interface HostClient {
  remoteWorkspaces: Pick<
    TheoremClient['remoteWorkspaces'],
    'open' | 'capabilities'
  > &
    Partial<Pick<TheoremClient['remoteWorkspaces'], 'live'>>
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
  | { type: 'live'; state: WorkspaceLiveState }
  /** Where the host stands with the one owner of automatic requests to it. */
  | { type: 'host'; state: HostState['state'] }

/** The live stream came back after a gap: re-read whatever the listener shows. */
export interface Reconnected {
  reason: 'reconnected' | WorkspaceResync['reason']
}

/** Why the host is left alone until a person asks again. */
export interface Stopped {
  cause:
    | UnavailableCause
    | 'disconnected'
    /** Only the terminal's own connection is lost: live updates still arrive. */
    | 'terminal_disconnected'
  reason: string
  /** Whether the workspace had been open here, so there may be work to keep. */
  opened: boolean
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
  /** Where the host stands with the owner of automatic requests to it. */
  readonly host: HostState['state']
  /**
   * Set while automatic attempts have ended, so a person has to ask (`retry`). `disconnected` means
   * the workspace still opens but its live connection does not stay up.
   */
  readonly stopped: Stopped | undefined
  /** Set from a person's `retry` of a stopped workspace until it is up or has stopped again. */
  readonly reconnecting: Pick<Stopped, 'opened'> | undefined
  /** Whether the host was ever asked for anything here. */
  readonly asked: boolean
  /** Whether the host stayed up long enough to count as recovered (`RECOVERED_AFTER_MS`). */
  readonly recovered: boolean
  /** True once the environment was let go, or the session no longer names its account and epoch. */
  readonly disposed: boolean
  /**
   * Resolves once the workspace has opened, or its owner has stopped asking for it, or with cause
   * `closed` when the environment is disposed before that. What is asked of a workspace while it is
   * still being tried waits here, so it is answered by the workspace and not by a try that failed.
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
   * A person asked to try again: a fresh allowance, starting now, with the session read anew. Does
   * nothing while the host is up.
   */
  retry: () => void
  /**
   * Another connection to the host ended, such as the terminal's socket. It must not open itself
   * again: it does so on the next `host` event that says `up`.
   */
  connectionLost: () => void
  reopen: () => Promise<void>
  seat: (resourceId: string) => Promise<unknown>
  dispose: () => void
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
  retryOptions?: HostOwnerOptions
}

/** The host turns away a session that holds: a refusal, which signing in would not change. */
const notAccepted = () =>
  Object.assign(
    new Error('The workspace did not accept your sign-in. Try again in a moment.'),
    { statusCode: 403 },
  )

type LiveRoute = NonNullable<HostClient['remoteWorkspaces']['live']>
type LiveStream = Awaited<ReturnType<LiveRoute>>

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
  let personAsked = false
  let openings = 0
  /** The next try opens the workspace; otherwise it only connects what dropped. */
  let mustOpen = true
  let superseded = false
  let hostStarting = false
  let stopped: Stopped | undefined
  let reconnecting: Environment['reconnecting']
  let capabilities: Theorem.WorkspaceCapabilities | undefined
  let availability: Availability = {
    status: 'unavailable',
    cause: 'opening',
    reason: 'Opening the workspace',
  }
  let disposed = false
  let liveState: WorkspaceLiveState = 'closed'
  let live:
    | { channel: LiveLike; refs: number; started: boolean; stop: () => void }
    | undefined
  const reconnected = new Set<(event: Reconnected) => void>()

  const over = (signal?: AbortSignal) =>
    disposed || superseded || signal?.aborted === true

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
    recoveringSend(tokenSend, {
      reopen,
      openings: () => openings,
      seat,
    }) as typeof fetch,
  )

  /**
   * The session names another account or epoch than this owner's. It drops its credential and stream
   * and stops for good, so it can never send, or silently widen to, the new one (`B03`, `B04`).
   */
  function supersede(code: string, detail: string) {
    superseded = true
    csrf = ''
    live?.stop()
    return Object.assign(new Error(detail), {
      statusCode: 409,
      body: { code, detail },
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
        )
      }
    }

    const readiness = readEnvironmentReadiness(boot)
    hostStarting = readiness?.status === 'starting'
    const blocked = availabilityFromReadiness(readiness)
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
  async function attach(fresh: boolean, signal?: AbortSignal): Promise<void> {
    const boot =
      !fresh && cachedBootstrap !== undefined
        ? cachedBootstrap
        : await options.bootstrap(fresh)
    cachedBootstrap = undefined
    if (over(signal)) return
    verifyAndApplyBootstrap(boot)
    try {
      await openOnHost(signal)
    } catch (error) {
      if (over(signal)) throw error
      const signedOut = statusOf(error) === 401
      // Refusing the token refuses no one: the server has restarted or the token ran out. A 401 is about
      // the session this page last read, which may have ended or been replaced since. Either way the
      // session is read anew, once, and says who is signed in and under which authority.
      if (!fresh && (signedOut || refusesToken(error)))
        return attach(true, signal)
      // Only the session's own 401 means nobody is signed in. This one has just been read and holds.
      throw signedOut ? notAccepted() : error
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
    if (over(signal)) return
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
    if (over(signal)) return
    capabilities = read
    emit({ type: 'capabilities' })
  }

  const newOpening = () => {
    let resolve!: (value: Availability) => void
    const outcome = new Promise<Availability>((told) => (resolve = told))
    return { outcome, resolve }
  }
  /** One allowance's outcome: the workspace opened, or its owner stopped asking. */
  let opening = newOpening()

  /** Opens the workspace on its host and reads what the host offers. */
  async function openWorkspace(fresh: boolean, signal?: AbortSignal) {
    await attach(fresh, signal)
    if (over(signal)) return
    await readCapabilities(signal)
    if (over(signal)) return
    const again = openings > 0
    openings += 1
    mustOpen = false
    personAsked = false
    setAvailability({ status: 'available' })
    opening.resolve(availability)
    if (again) emit({ type: 'reopened' })
  }

  /** The live stream's reader asking for a connection. It waits here until the owner lets it through. */
  let wantedStream:
    | {
        request: Parameters<LiveRoute>[0]
        signal: AbortSignal | undefined
        resolve: (stream: LiveStream) => void
        reject: (error: unknown) => void
      }
    | undefined
  /** Whether the reader was given a stream it has not closed: asking again means that one ended. */
  let streaming = false
  let everStreamed = false
  const openStream = direct.remoteWorkspaces.live?.bind(direct.remoteWorkspaces)

  /**
   * The host says `closed` when the workspace itself was closed there. The SDK's reader would take that
   * as the end of live updates for good, without a word, so it sees the stream end instead: a loss like
   * any other, which the owner mends by opening the workspace again.
   */
  async function* untilClosed(stream: LiveStream) {
    for await (const frame of stream) {
      if (frame.kind === 'closed') {
        mustOpen = true
        return
      }
      yield frame
    }
  }

  /** Connects the live stream if its reader waits for one. */
  async function connectStream() {
    const wanted = wantedStream
    if (!wanted || !openStream) return
    try {
      const stream = await openStream(wanted.request, {
        abortSignal: wanted.signal,
        maxRetries: 0,
      })
      if (wantedStream !== wanted) return
      streaming = true
      everStreamed = true
      wanted.resolve(untilClosed(stream) as unknown as LiveStream)
    } catch (error) {
      if (wantedStream !== wanted) return
      const status = statusOf(error) ?? 0
      if (
        everStreamed ||
        codeOf(error) === NOT_OPEN ||
        ![403, 404, 501].includes(status)
      ) {
        throw error
      }
      // This host offers no live stream. The workspace works without one, so the reader is told to
      // close, which it does on a 404.
      wanted.reject(Object.assign(new Error(reason(error)), { statusCode: 404 }))
    }
    wantedStream = undefined
  }

  /**
   * Stands in for the SDK's own `live` call. Its reader (`WorkspaceLive`) connects again for ever by
   * a rule of its own, so each call is held here and made only when the owner allows one.
   */
  function heldLive(
    request: Parameters<LiveRoute>[0],
    { abortSignal: signal }: Parameters<LiveRoute>[1] = {},
  ): Promise<LiveStream> {
    return new Promise((resolve, reject) => {
      const wanted = { request, signal, resolve, reject }
      const dropped = streaming
      streaming = false
      wantedStream = wanted
      signal?.addEventListener(
        'abort',
        () => {
          streaming = false
          if (wantedStream === wanted) wantedStream = undefined
          reject(signal.reason)
        },
        { once: true },
      )
      if (dropped) streamLost()
      else if (owner.state === 'up') void connectNow()
    })
  }
  if (openStream) client.remoteWorkspaces.live = heldLive as unknown as LiveRoute

  /** Opening again answers both: the host lost the workspace, or it knows of another session than this page. */
  const wantsOpening = (error: unknown) =>
    codeOf(error) === NOT_OPEN || statusOf(error) === 401

  async function connectNow() {
    try {
      await connectStream()
    } catch (error) {
      if (wantsOpening(error)) reopen().catch(() => undefined)
      else owner.lost(error)
    }
  }

  const ended = () => new Error('The connection to the workspace ended.')

  function connectionLost() {
    owner.lost(ended())
  }

  function streamLost() {
    connectionLost()
    // Stopped already, for the terminal's sake alone: now live updates have ended as well.
    if (stopped?.cause === 'terminal_disconnected')
      hostChanged({ state: 'stopped', error: ended() })
  }

  /** One try: open the workspace if it is not open, then connect what waits for a stream. */
  async function tryHost(signal: AbortSignal) {
    const tried = { opened: false }
    const open = async (fresh: boolean) => {
      await openWorkspace(fresh, signal)
      tried.opened = true
    }
    try {
      if (mustOpen) await open(personAsked || openings > 0)
      try {
        await connectStream()
      } catch (error) {
        if (tried.opened || !wantsOpening(error)) throw error
        await open(true)
        await connectStream()
      }
    } catch (error) {
      if (over(signal) && !superseded) throw error
      mustOpen = true
      personAsked = false
      if (!tried.opened) setAvailability(failedAvailability(error))
      throw error
    }
  }

  function failedAvailability(error: unknown): Availability {
    const failed = availabilityOf(error)
    return hostStarting &&
      failed.status === 'unavailable' &&
      (failed.cause === 'host_unreachable' || failed.cause === 'host_error')
      ? { ...failed, cause: 'starting' }
      : failed
  }

  /** Whether live updates have ended until a person asks. */
  const liveOff = () =>
    stopped !== undefined && stopped.cause !== 'terminal_disconnected'

  function hostChanged(next: HostState) {
    if (disposed) return
    const liveWasOff = liveOff()
    if (next.state === 'up' || next.state === 'stopped') reconnecting = undefined
    // Stopped before its first try, which is what would have said why.
    if (
      next.state === 'stopped' &&
      availability.status === 'unavailable' &&
      availability.cause === 'opening'
    )
      setAvailability(failedAvailability(next.error))
    stopped =
      next.state !== 'stopped'
        ? undefined
        : availability.status === 'unavailable'
          ? {
              cause: availability.cause,
              reason: availability.reason,
              opened: openings > 0,
            }
          : {
              // Nobody waits for a stream and the workspace is open: what was lost is the terminal's.
              cause:
                mustOpen || wantedStream
                  ? 'disconnected'
                  : 'terminal_disconnected',
              reason: reason(next.error),
              opened: openings > 0,
            }
    if (live?.started && liveWasOff !== liveOff()) {
      liveState = liveOff() ? 'closed' : 'reconnecting'
      emit({ type: 'live', state: liveState })
    }
    emit({ type: 'host', state: next.state })
    if (stopped) opening.resolve(availability)
    if (next.state === 'up' && wantedStream) void connectNow()
  }

  /** One reopening for every request that found the workspace closed. */
  async function reopen(): Promise<void> {
    if (disposed || superseded) {
      throw new Error('The workspace environment was disposed')
    }
    const notOpen = Object.assign(new Error('The workspace is not open.'), {
      statusCode: 404,
      body: { code: NOT_OPEN },
    })
    const stillClosed = () => mustOpen
    mustOpen = true
    await owner.askAgain(notOpen)
    // A try that was already past opening when this arrived has not opened it again.
    if (stillClosed()) await owner.askAgain(notOpen)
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
    let closed = false
    liveState = 'closed'

    const maybeStart = () => {
      if (
        closed ||
        disposed ||
        held.started ||
        availability.status !== 'available'
      ) {
        return
      }
      held.started = true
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
        if (closed || disposed) return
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
        if (closed || disposed) return
        gap = resync.reason
      }),
      channel.on('workspace.capabilities', () => {
        if (closed || disposed) return
        void readCapabilities()
      }),
    ]
    const held: NonNullable<typeof live> = {
      channel,
      refs: 0,
      started: false,
      stop() {
        if (closed) return
        closed = true
        undo.forEach((off) => off())
        // Releases the pool's lease even when `start()` was never called.
        channel.close()
        liveState = 'closed'
      },
    }
    live = held
    maybeStart()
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

  const owner = createHostOwner(tryHost, hostChanged, options.retryOptions)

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
    get host() {
      return owner.state
    },
    get stopped() {
      return stopped
    },
    get reconnecting() {
      return reconnecting
    },
    get asked() {
      return owner.asked
    },
    get recovered() {
      return owner.recovered
    },
    get disposed() {
      return disposed || superseded
    },
    settled: () => opening.outcome,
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
      if (disposed || superseded || owner.state === 'up') return
      personAsked = true
      mustOpen = true
      if (!openings && stopped) opening = newOpening()
      if (stopped) reconnecting = { opened: openings > 0 }
      owner.retryNow()
    },
    reopen,
    connectionLost,
    seat,
    dispose() {
      if (disposed) return
      disposed = true
      csrf = ''
      cachedBootstrap = undefined
      owner.dispose()
      opening.resolve({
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
