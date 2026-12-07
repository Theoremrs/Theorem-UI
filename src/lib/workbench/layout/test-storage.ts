// SOURCING: none — test doubles for ./checkpoint: an in-memory database with the methods of
// `@rustyreddb/browser`'s `Database` that the local store calls, switches that make each of its
// operations throw what the browser or the wasm throws, and a Web Locks manager with the platform's
// queueing rules, so the package's own shared-database protocol can run in a test.

import type { Batch, Node, NodeFilter } from '@rustyreddb/browser'
import type { CheckpointDatabase } from './checkpoint'

/** What a thrown browser error looks like: a DOMException's `name` carries the kind, its message may not. */
export function domError(name: string, message = ''): Error {
  const error = new Error(message)
  error.name = name
  return error
}

export interface MemoryDatabase extends CheckpointDatabase {
  nodes: Map<string, Node>
  /** What the next `mutate` throws; kept until cleared. */
  failWrite: unknown
  /** What the next `getNode` throws; kept until cleared. */
  failRead: unknown
  /** Every batch that committed, in order: what a caller can check was one commit. */
  batches: Batch[]
  /**
   * A shared database answers a commit again when the page holding the file goes: the next `mutate` applies
   * its batch twice. Both applications see the same records, so a whole-record upsert under a stable id
   * leaves one record, and a read-then-increment leaves two.
   */
  applyTwice: boolean
  /** The account's records whose id starts with `prefix`, in byte order of id. */
  queryNodes: (filter?: NodeFilter) => Promise<Node[]>
  closed: number
}

/** ASCII order, which is byte order for the ids these records use. */
const byValue = (a: unknown, b: unknown): number =>
  String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0

export function memoryDatabase(
  nodes: Map<string, Node> = new Map(),
): MemoryDatabase {
  const database: MemoryDatabase = {
    nodes,
    closed: 0,
    batches: [],
    failWrite: undefined,
    failRead: undefined,
    applyTwice: false,
    async getNode(id: string) {
      if (database.failRead) throw database.failRead
      return nodes.get(id) ?? null
    },
    async mutate(batch: Batch) {
      if (database.failWrite) throw database.failWrite
      database.batches.push(batch)
      const rounds = database.applyTwice ? 2 : 1
      database.applyTwice = false
      for (let round = 0; round < rounds; round++) {
        for (const id of batch.deleteNodes ?? []) nodes.delete(id)
        for (const node of batch.upsertNodes ?? []) nodes.set(node.id, node)
      }
      return { txnId: nodes.size, graphVersion: nodes.size }
    },
    async queryNodes(filter: NodeFilter = {}) {
      if (database.failRead) throw database.failRead
      const prefix = filter.prefix
      const matched = [...nodes.values()].filter(
        (node) =>
          (filter.label === undefined || node.labels.includes(filter.label)) &&
          Object.entries(filter.properties ?? {}).every(
            ([key, value]) => node.properties[key] === value,
          ) &&
          (prefix === undefined ||
            (typeof node.properties[prefix.property] === 'string' &&
              (node.properties[prefix.property] as string).startsWith(
                prefix.value,
              ))),
      )
      if (prefix) {
        matched.sort((a, b) =>
          byValue(a.properties[prefix.property], b.properties[prefix.property]),
        )
      }
      return filter.limit === undefined
        ? matched
        : matched.slice(0, filter.limit)
    },
    async close() {
      database.closed += 1
    },
  }
  return database
}

interface Waiter {
  mode: 'exclusive' | 'shared'
  run: () => void
}

/**
 * `navigator.locks` with the platform's rules: an exclusive request waits for every earlier holder, a
 * shared one only for an exclusive holder, in request order; an aborted request that is still waiting
 * rejects. Install with `Object.defineProperty(navigator, 'locks', { value: fakeLocks() })`.
 */
export function fakeLocks() {
  const names = new Map<
    string,
    { holders: Waiter['mode'][]; queue: Waiter[] }
  >()
  const state = (name: string) => {
    let entry = names.get(name)
    if (!entry) {
      entry = { holders: [], queue: [] }
      names.set(name, entry)
    }
    return entry
  }
  const grantable = (holders: Waiter['mode'][], mode: Waiter['mode']) =>
    mode === 'exclusive' ? holders.length === 0 : !holders.includes('exclusive')
  const drain = (name: string) => {
    const entry = state(name)
    while (entry.queue[0] && grantable(entry.holders, entry.queue[0].mode)) {
      entry.queue.shift()!.run()
    }
  }
  return {
    request<T>(
      name: string,
      options: { mode?: Waiter['mode']; signal?: AbortSignal },
      callback: () => T | Promise<T>,
    ): Promise<T> {
      const mode = options.mode ?? 'exclusive'
      const entry = state(name)
      return new Promise<T>((resolve, reject) => {
        const waiter: Waiter = {
          mode,
          run: () => {
            entry.holders.push(mode)
            Promise.resolve()
              .then(callback)
              .then(resolve, reject)
              .finally(() => {
                entry.holders.splice(entry.holders.indexOf(mode), 1)
                drain(name)
              })
          },
        }
        options.signal?.addEventListener('abort', () => {
          const at = entry.queue.indexOf(waiter)
          if (at >= 0) {
            entry.queue.splice(at, 1)
            reject(domError('AbortError', 'aborted'))
          }
        })
        entry.queue.push(waiter)
        drain(name)
      })
    },
  }
}
