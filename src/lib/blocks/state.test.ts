// SOURCING: bun:test over the workspace state replica (state.ts), with an
// in-memory transport standing in for the local server's `state` and
// `state-events` routes. Contract: a replica stays alive when the stream hands
// it bytes it cannot merge, and reconverges from the document's own snapshot
// rather than diverging from it.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { StateReplica } from './state'
import type { StateTransport } from './state'
import { workspaceStateCodec } from './state-codec'

/** What the test drives: the pushes made, the loads asked for, the stream. */
interface Driven {
  pushed: Uint8Array[]
  loads: number
  /** The bytes the next load answers with. */
  next: () => Promise<Uint8Array | null>
  /** The stream calls this with a change made elsewhere. */
  remote: (update: Uint8Array) => void
  /** The stream calls this when some changes may have been missed. */
  resync: () => void
}

function drivingTransport(): { transport: StateTransport; driven: Driven } {
  const driven: Driven = {
    pushed: [],
    loads: 0,
    next: async () => null,
    remote: () => {},
    resync: () => {},
  }
  const transport: StateTransport = {
    load() {
      driven.loads++
      return driven.next()
    },
    async push(update) {
      driven.pushed.push(update.slice())
    },
    subscribe(onUpdate, onResync) {
      driven.remote = onUpdate
      driven.resync = onResync
      return () => {}
    },
  }
  return { transport, driven }
}

function docWith(name: string, key: string, value: unknown) {
  return workspaceStateCodec.set(A.init(), name, key, value)
}

/** A change another replica would send: one collection entry. */
function updateFrom(name: string, key: string, value: unknown): Uint8Array {
  const change = A.getLastLocalChange(docWith(name, key, value))
  if (!change) throw new Error('the edit made no change')
  return change
}

/** A document holding one collection entry, in the form `load` answers with. */
function snapshotFrom(name: string, key: string, value: unknown): Uint8Array {
  return A.save(docWith(name, key, value))
}

const restores: Array<() => void> = []
afterEach(() => {
  for (const restore of restores.splice(0)) restore()
})

function quietErrors() {
  const spy = spyOn(console, 'error').mockImplementation(() => {})
  restores.push(() => spy.mockRestore())
  return spy
}

describe('a replica whose remote changes go wrong', () => {
  test('a change it cannot merge is logged, reloaded, and the replica lives on', async () => {
    const errors = quietErrors()
    const { transport, driven } = drivingTransport()
    const replica = new StateReplica(transport)
    await replica.ready
    const start = driven.loads
    const heard: Array<Record<string, unknown>> = []
    replica.subscribe('habits', (value) => heard.push(value))

    // Bytes no document can merge, as a corrupt or mismatched update would be.
    expect(() => driven.remote(new Uint8Array([1, 2, 3, 4]))).not.toThrow()
    await Bun.sleep(1)

    expect(errors).toHaveBeenCalled()
    // The changes the stream skipped cannot be replayed from it, so the whole
    // document is read again, as a reconnected stream does.
    expect(driven.loads).toBe(start + 1)
    // The refused change was not written back to the document as if it were ours.
    expect(driven.pushed).toHaveLength(0)

    // The replica is still a working replica.
    driven.remote(updateFrom('habits', '2026-10-21', { read: true }))
    expect(replica.snapshot('habits')).toEqual({ '2026-10-21': { read: true } })
    expect(heard.at(-1)).toEqual({ '2026-10-21': { read: true } })
    replica.dispose()
  })

  test('a snapshot it cannot open says so through ready, and is logged', async () => {
    const errors = quietErrors()
    const { transport, driven } = drivingTransport()
    driven.next = async () => new Uint8Array([9, 9, 9])
    const replica = new StateReplica(transport)

    await expect(replica.ready).rejects.toThrow()
    expect(errors).toHaveBeenCalled()
    replica.dispose()
  })

  test('a reload that fails too leaves the replica working, and the stream can ask again', async () => {
    const errors = quietErrors()
    const { transport, driven } = drivingTransport()
    const replica = new StateReplica(transport)
    await replica.ready

    driven.next = async () => {
      throw new Error('the state route did not answer')
    }
    driven.remote(new Uint8Array([1, 2, 3, 4]))
    await Bun.sleep(1)
    // The refused change and the reload that could not answer are both logged.
    expect(errors.mock.calls.length).toBeGreaterThan(1)

    // The document answers again: its snapshot arrives and the replica takes it.
    driven.next = async () => snapshotFrom('settings', 'theme', 'sunset-dock')
    driven.resync()
    await Bun.sleep(1)
    expect(replica.snapshot('settings')).toEqual({ theme: 'sunset-dock' })
    replica.dispose()
  })
})
