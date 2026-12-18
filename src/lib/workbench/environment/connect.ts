// SOURCING: @theoremharness/sdk (TheoremClient, WorkspaceLive) and the app's own session bootstrap
// in src/lib/theorem/client.ts; the workspace id rule is imported from src/components/ide/follow.ts.
// Only wiring: every behavior lives in ./environment.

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
import type { Environment, LiveLike } from './environment'
import { isolateResyncListeners } from './workspace-recovery'

export interface SharedLiveStream
  extends LiveLike,
    Pick<WorkspaceLive, 'onAny' | 'onResync' | 'onState'> {
  readonly state?: WorkspaceLiveState
}

interface SharedLiveEntry {
  live: SharedLiveStream
  refs: number
  started: boolean
  startPromise?: Promise<void>
  currentState: WorkspaceLiveState
}

/**
 * Reference-counted multiplexer for `/api/environment/v1/workspaces/:id/live` SSE streams.
 *
 * Browsers cap HTTP/1.1 persistent connections per origin at 6 (notably Firefox and Chrome on
 * local `http://localhost:*`). Without sharing, each `<Workbench />` mount opens two separate
 * `WorkspaceLive` streams (one for the environment, one for the terminal host), and mounting
 * `/ide` beside the docked workbench opens four — saturating the HTTP/1.1 pool and starving
 * subsequent `/api/environment/v1` API calls until SDK timeouts fire.
 */
export function createSharedLivePool(
  factory: (workspaceId: string, client: TheoremClient) => SharedLiveStream,
) {
  const entries = new Map<string, SharedLiveEntry>()

  return function acquire(
    workspaceId: string,
    client: TheoremClient,
  ): SharedLiveStream {
    let entry = entries.get(workspaceId)
    if (!entry) {
      const live = factory(workspaceId, client)
      isolateResyncListeners(live, (error) => {
        console.warn('A shared live resync listener failed:', error)
      })
      const created: SharedLiveEntry = {
        live,
        refs: 0,
        started: false,
        currentState: live.state ?? 'closed',
      }
      live.onState((next) => {
        created.currentState = next
      })
      entries.set(workspaceId, created)
      entry = created
    }

    const held = entry
    held.refs += 1
    const unsubs = new Set<() => void>()
    let closed = false

    const track = (unsub: () => void) => {
      if (closed) {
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
        return closed ? 'closed' : held.currentState
      },
      on<TKind extends WorkspaceLiveKind>(
        kind: TKind,
        listener: (event: WorkspaceLiveEvent<TKind>) => void | Promise<void>,
      ) {
        if (closed) return () => {}
        return track(held.live.on(kind, listener))
      },
      onAny(
        listener: (
          event: WorkspaceLiveEvent<WorkspaceLiveKind>,
        ) => void | Promise<void>,
      ) {
        if (closed) return () => {}
        return track(held.live.onAny(listener))
      },
      onResync(listener: (resync: WorkspaceResync) => void | Promise<void>) {
        if (closed) return () => {}
        return track(held.live.onResync(listener))
      },
      onState(listener: (state: WorkspaceLiveState) => void) {
        if (closed) return () => {}
        let active = true
        const off = track(() => {
          active = false
          rawOff()
        })
        const rawOff = held.live.onState((state) => {
          if (active && !closed) listener(state)
        })
        if (held.started && held.currentState !== 'closed') {
          const snapshot = held.currentState
          queueMicrotask(() => {
            if (active && !closed) listener(snapshot)
          })
        }
        return off
      },
      start() {
        if (closed) return Promise.resolve()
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
        held.refs -= 1
        if (held.refs <= 0 && entries.get(workspaceId) === held) {
          entries.delete(workspaceId)
          held.live.close()
        }
      },
    }
  }
}

const acquireSharedLive = createSharedLivePool(
  (workspaceId, client) => new WorkspaceLive({ client, workspaceId }),
)

/**
 * The environment for a project, over the signed-in session. Requests go to this
 * origin and the server route adds the bearer, as for every other Theorem call;
 * the host the proxy reaches is set by THEOREM_API_URL on the server.
 */
export function connectEnvironment(
  projectId: string,
): Environment<TheoremClient> {
  const workspaceId = workspaceIdOf(projectId)
  return createEnvironment({
    workspaceId,
    bootstrap,
    createClient: (fetch) =>
      new TheoremClient({
        baseUrl: () => window.location.origin,
        auth: false,
        fetch,
      }),
    createLive: (client) => acquireSharedLive(workspaceId, client),
    fetch: (input, init) => window.fetch(input, init),
  })
}

/**
 * The terminal owner's transport over an environment: shares the workspace's single live stream
 * and the environment's client, so mounting terminals never opens a duplicate `/live` SSE socket.
 * The host lists `terminal.kill`, `terminal.input.bytes` and `terminal.list`, or this does not offer them.
 */
export function connectTerminalHost(environment: Environment<TheoremClient>): {
  host: TerminalHost
  stop: () => void
} {
  const { workspaceId } = environment
  const live = acquireSharedLive(workspaceId, environment.client)
  let stopped = false
  void environment.settled().then(() => {
    if (!stopped) {
      void live.start().catch((error) => {
        console.warn('The terminal live stream ended:', error)
      })
    }
  })
  const stream =
    typeof WebSocket === 'function'
      ? createTerminalStream({ workspaceId })
      : undefined
  return {
    host: terminalHost({
      client: environment.client,
      live,
      workspaceId,
      stream,
      csrfToken: async () => (await bootstrap()).csrfToken,
      offers: async (operation) => {
        await environment.settled()
        return environment.has(operation)
      },
      backend: async (name) => {
        await environment.settled()
        return environment.backend(name)
      },
    }),
    stop: () => {
      stopped = true
      stream?.close()
      live.close()
    },
  }
}
