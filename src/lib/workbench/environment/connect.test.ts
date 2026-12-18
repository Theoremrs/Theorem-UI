import { describe, expect, test } from 'bun:test'
import type {
  TheoremClient,
  WorkspaceLiveEvent,
  WorkspaceLiveKind,
  WorkspaceLiveState,
  WorkspaceResync,
} from '@theoremharness/sdk'
import { createSharedLivePool } from './connect'
import type { SharedLiveStream } from './connect'

function fakeLive() {
  const kindListeners = new Map<
    WorkspaceLiveKind,
    Set<(event: WorkspaceLiveEvent<WorkspaceLiveKind>) => void | Promise<void>>
  >()
  const anyListeners = new Set<
    (event: WorkspaceLiveEvent<WorkspaceLiveKind>) => void | Promise<void>
  >()
  const stateListeners = new Set<(state: WorkspaceLiveState) => void>()
  const resyncListeners = new Set<
    (resync: WorkspaceResync) => void | Promise<void>
  >()
  let state: WorkspaceLiveState = 'closed'
  let startCalls = 0
  let closeCalls = 0

  const stream: SharedLiveStream = {
    get state() {
      return state
    },
    on(kind, listener) {
      let set = kindListeners.get(kind)
      if (!set) {
        set = new Set()
        kindListeners.set(kind, set)
      }
      const wrapped = listener as (
        event: WorkspaceLiveEvent<WorkspaceLiveKind>,
      ) => void | Promise<void>
      set.add(wrapped)
      return () => set.delete(wrapped)
    },
    onAny(listener) {
      anyListeners.add(listener)
      return () => anyListeners.delete(listener)
    },
    onResync(listener) {
      resyncListeners.add(listener)
      return () => resyncListeners.delete(listener)
    },
    onState(listener) {
      stateListeners.add(listener)
      return () => stateListeners.delete(listener)
    },
    async start() {
      startCalls += 1
      state = 'open'
      for (const listener of [...stateListeners]) listener('open')
    },
    close() {
      closeCalls += 1
      state = 'closed'
      for (const listener of [...stateListeners]) listener('closed')
    },
  }

  return {
    stream,
    get startCalls() {
      return startCalls
    },
    get closeCalls() {
      return closeCalls
    },
    emit(event: WorkspaceLiveEvent<WorkspaceLiveKind>) {
      for (const l of [...(kindListeners.get(event.kind) ?? [])]) void l(event)
      for (const l of [...anyListeners]) void l(event)
    },
  }
}

describe('createSharedLivePool (HTTP/1.1 SSE connection multiplexing)', () => {
  test('four callers for the same workspace share one underlying live stream and close only when all release', async () => {
    const created: ReturnType<typeof fakeLive>[] = []
    const acquire = createSharedLivePool(() => {
      const f = fakeLive()
      created.push(f)
      return f.stream
    })
    const client = {} as TheoremClient

    const a = acquire('ws-1', client)
    const b = acquire('ws-1', client)
    const c = acquire('ws-1', client)
    const d = acquire('ws-1', client)
    expect(created).toHaveLength(1)

    const seenStatesA: WorkspaceLiveState[] = []
    const seenStatesB: WorkspaceLiveState[] = []
    a.onState((s) => seenStatesA.push(s))
    await a.start()
    await b.start()
    await c.start()
    await d.start()
    expect(created[0]!.startCalls).toBe(1)
    expect(seenStatesA).toContain('open')

    // Late subscriber receives current open state via microtask
    b.onState((s) => seenStatesB.push(s))
    await Promise.resolve()
    expect(seenStatesB).toContain('open')

    // Closing three leases leaves the shared stream open
    a.close()
    b.close()
    c.close()
    expect(created[0]!.closeCalls).toBe(0)

    // Closing the final lease closes the underlying stream once
    d.close()
    d.close()
    expect(created[0]!.closeCalls).toBe(1)

    // Re-acquiring after full release creates a fresh underlying stream
    const e = acquire('ws-1', client)
    expect(created).toHaveLength(2)
    e.close()
    expect(created[1]!.closeCalls).toBe(1)
  })
})
