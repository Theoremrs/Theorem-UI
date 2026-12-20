// The Automerge layouts block state is kept in. Workspace state is a flat
// map of `state:[collection, key]` entries, so two replicas can write
// different keys of one collection without racing to create its map. An App's
// state is the page-root `appState` map the page format defines: collection
// name to a map of key to JSON value.
import * as A from '@automerge/automerge'

export type StateDoc = A.Doc<Record<string, unknown>>

/** Reads and writes one collection of a state document. */
export interface StateCodec {
  read: (doc: StateDoc, name: string) => Record<string, unknown>
  /** Every collection, for diagnostics. */
  readAll: (doc: StateDoc) => Record<string, Record<string, unknown>>
  set: (doc: StateDoc, name: string, key: string, value: unknown) => StateDoc
  delete: (doc: StateDoc, name: string, key: string) => StateDoc
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const isMap = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return false
  return !(
    value instanceof A.ImmutableString ||
    value instanceof A.Int ||
    value instanceof A.Uint ||
    value instanceof A.Float64 ||
    value instanceof A.Counter ||
    value instanceof Date ||
    value instanceof Uint8Array
  )
}

/**
 * An Automerge value as plain JSON: scalar strings unwrapped, Ints, Counters
 * and bytes as themselves. `A.toJS` leaves the scalar wrappers in place.
 */
function plainValue(value: unknown): unknown {
  if (value instanceof A.ImmutableString) return value.val
  // A wrapper this client wrote stays a wrapper in its own view until reload.
  if (
    value instanceof A.Int ||
    value instanceof A.Uint ||
    value instanceof A.Float64
  )
    return value.value
  if (value instanceof A.Counter) return value.value
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(plainValue)
  if (value instanceof Date || value instanceof Uint8Array) return value
  const plain: Record<string, unknown> = {}
  for (const key of Object.keys(value))
    plain[key] = plainValue((value as Record<string, unknown>)[key])
  return plain
}

/**
 * A JSON value as Automerge must hold it. In Automerge 3 a plain string is
 * collaborative Text; a state value is a JSON scalar, so strings are written
 * as `ImmutableString` (the page's app-state admission refuses a text object).
 */
export function stateValue(value: unknown): unknown {
  // Loro stored a set `undefined` as null; Automerge refuses it. Keep the
  // behavior a block already saw.
  if (value === undefined) return null
  if (typeof value === 'string') return new A.ImmutableString(value)
  if (Array.isArray(value)) return value.map(stateValue)
  if (isPlainObject(value)) {
    const encoded: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value))
      encoded[key] = stateValue(item)
    return encoded
  }
  return value
}

const PREFIX = 'state:'

/** The root key one workspace collection entry occupies. */
export const stateEntryKey = (name: string, key: string): string =>
  `${PREFIX}${JSON.stringify([name, key])}`

function parseEntry(encoded: string): [string, string] | undefined {
  if (!encoded.startsWith(PREFIX)) return undefined
  try {
    const parsed: unknown = JSON.parse(encoded.slice(PREFIX.length))
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    )
      return [parsed[0], parsed[1]]
  } catch {
    // Not a state entry.
  }
  return undefined
}

/**
 * A workspace's state. Entries are flat root keys, so concurrent first writes
 * to one collection merge instead of conflicting on a map only one replica
 * can win.
 */
export const workspaceStateCodec: StateCodec = {
  read(doc, name) {
    const values: Record<string, unknown> = {}
    for (const [encoded, value] of Object.entries(A.toJS(doc))) {
      const entry = parseEntry(encoded)
      if (entry?.[0] === name) values[entry[1]] = plainValue(value)
    }
    return values
  },
  readAll(doc) {
    const collections: Record<string, Record<string, unknown>> = {}
    for (const [encoded, value] of Object.entries(A.toJS(doc))) {
      const entry = parseEntry(encoded)
      if (!entry) continue
      ;(collections[entry[0]] ??= {})[entry[1]] = plainValue(value)
    }
    return collections
  },
  set(doc, name, key, value) {
    return A.change(doc, (state) => {
      state[stateEntryKey(name, key)] = stateValue(value)
    })
  },
  delete(doc, name, key) {
    return A.change(doc, (state) => {
      delete state[stateEntryKey(name, key)]
    })
  },
}

/** The page-root map an App keeps its interactive state in. */
const APP_STATE = 'appState'

function rawAppState(doc: Record<string, unknown>): Record<string, unknown> | undefined {
  const state = doc[APP_STATE]
  return isMap(state) ? state : undefined
}

/**
 * Every copy of collection `name` in `state`: when two peers both created the
 * same collection before seeing each other's write, Automerge holds the losing
 * map in `getConflicts`, and merging both copies preserves both peers' keys.
 */
function collectionCopies(
  state: Record<string, unknown>,
  name: string,
): Record<string, unknown>[] {
  const conflicts = A.getConflicts(state, name)
  const candidates =
    conflicts === undefined ? [state[name]] : Object.values(conflicts)
  return candidates.filter(isMap)
}

function readMergedCollection(
  state: Record<string, unknown> | undefined,
  name: string,
): Record<string, unknown> {
  if (state === undefined) return {}
  const shown = state[name]
  const values: Record<string, unknown> = {}
  for (const copy of collectionCopies(state, name)) {
    if (copy === shown) continue
    for (const [key, value] of Object.entries(copy))
      values[key] = plainValue(value)
  }
  if (isMap(shown)) {
    for (const [key, value] of Object.entries(shown))
      values[key] = plainValue(value)
  }
  return values
}

const isTheoremPage = (doc: Record<string, unknown>): boolean =>
  plainValue(doc.format) === 'theorem.page'

/**
 * An App's state, in the page-root `appState` map the page format defines:
 * collection name to a map of key to JSON value. The App writer founds the
 * `appState` map, so clients write into one map rather than racing to make it,
 * and never re-create `appState` on an existing `theorem.page` (`protected_root_key`).
 */
export const appStateCodec: StateCodec = {
  read(doc, name) {
    return readMergedCollection(rawAppState(doc), name)
  },
  readAll(doc) {
    const state = rawAppState(doc)
    if (state === undefined) return {}
    const collections: Record<string, Record<string, unknown>> = {}
    for (const name of Object.keys(state)) {
      const merged = readMergedCollection(state, name)
      if (isMap(state[name]) || Object.keys(merged).length > 0)
        collections[name] = merged
    }
    return collections
  },
  set(doc, name, key, value) {
    const view = rawAppState(doc)
    if (view === undefined && isTheoremPage(doc)) return doc
    const copies = view === undefined ? [] : collectionCopies(view, name)
    return A.change(doc, (page) => {
      if (!isMap(page[APP_STATE])) page[APP_STATE] = {}
      const state = page[APP_STATE] as Record<string, unknown>
      if (copies.length > 1) {
        const merged = readMergedCollection(view, name)
        merged[key] = value ?? null
        state[name] = stateValue(merged)
        return
      }
      if (!isMap(state[name])) state[name] = {}
      // Re-read after making a map: the local object is copied into the
      // document, and only the proxy writes through to it.
      const collection = state[name] as Record<string, unknown>
      collection[key] = stateValue(value)
    })
  },
  delete(doc, name, key) {
    const view = rawAppState(doc)
    if (view === undefined) return doc
    const copies = collectionCopies(view, name)
    return A.change(doc, (page) => {
      const state = page[APP_STATE]
      if (!isMap(state)) return
      if (copies.length > 1) {
        const merged = readMergedCollection(view, name)
        delete merged[key]
        state[name] = stateValue(merged)
        return
      }
      const collection = state[name]
      if (isMap(collection)) delete collection[key]
    })
  },
}
