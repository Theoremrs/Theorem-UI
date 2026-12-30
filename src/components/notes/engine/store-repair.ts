// SOURCING: ./sync's account store (`createLocalStore`, over `@rustyreddb/browser`), and the Web Locks the
// package's own shared-database protocol already uses. What this file adds is the answer the package does not
// give: a page killed in the middle of a commit leaves the file naming a chunk it never wrote, and from then on
// every write is refused with `graph_tree_chunk_missing` -- for good, for every note of the account, while reads
// still work. Nothing here repairs the file. The account moves to a new directory (a generation) filled from what
// the old one still reads, and the old directory is left exactly as it was.

import type { Outcome } from '@/lib/workbench/environment/result'
import type {
  LocalStore,
  StoreWrite,
} from '@/lib/workbench/layout/checkpoint'

/** Where the account's current generation is kept, so every tab of the account is on the same one. */
export interface Generations {
  read: () => number
  write: (generation: number) => void
  /** Hear a generation written by anyone, this tab included. Returns how to stop. */
  listen: (onChange: (generation: number) => void) => () => void
}

/** What moving to a new store carried over. `complete: false` means the old one could not be read in full. */
export interface StoreReplaced {
  from: number
  to: number
  copied: number
  complete: boolean
}

export interface RepairingStoreOptions {
  account: string
  /** The directory of a generation: the first is the account's original one. */
  directory: (generation: number) => string
  make: (directory: string) => LocalStore
  generations: Generations
  /** The labels of every record the account keeps here: all of them are carried over. */
  labels: readonly string[]
  /** Runs a replacement one at a time across the account's tabs (Web Locks); absent, it just runs. */
  lock?: <T>(name: string, run: () => Promise<T>) => Promise<T>
  onReplaced?: (event: StoreReplaced) => void
}

/** Records are carried across in commits of this many. */
const BATCH = 40

/** How many numbers a repair tries when the stores it moves to are themselves damaged. */
const ATTEMPTS = 5

/** Written last into a replacement: its presence says the copy is whole. */
const COPY_LABEL = 'TheoremStoreCopy'
const COPY_ID = 'theorem-store-copy'

const isDamaged = (done: Outcome<unknown>) =>
  done.outcome === 'failed' && done.code === 'store_damaged'

/**
 * The account's store, on its current generation. A write or read that finds the store damaged
 * (`store_damaged`, and only that: never busy, full, denied or an unknown failure) moves the account to the next
 * generation, carries across what the old one reads, and asks again once.
 */
export function repairingStore(options: RepairingStoreOptions): LocalStore {
  const { account, generations, labels } = options
  let generation = generations.read()
  let current = options.make(options.directory(generation))
  let repairing: Promise<boolean> | undefined
  let stopListening: (() => void) | undefined

  /** The account is on a later generation than this tab: take its store, and let the old file go. */
  function moveTo(next: number, store?: LocalStore) {
    if (next <= generation) return
    const old = current
    generation = next
    current = store ?? options.make(options.directory(next))
    void old.dispose().catch(() => {})
  }

  function listening() {
    stopListening ??= generations.listen((next) => moveTo(next))
  }

  /**
   * Fills the store of generation `to` from what the old file read. `damaged` means the target itself cannot be
   * committed to (it is set aside and the next number is tried); `false` means nothing can be done now (full, busy).
   */
  async function fill(
    next: LocalStore,
    from: number,
    records: StoreWrite[],
  ): Promise<'whole' | 'damaged' | false> {
    const had = await next.scan([...labels, COPY_LABEL])
    if (had.outcome !== 'accepted') return isDamaged(had) ? 'damaged' : false
    // A copy that was made whole is taken as it is: whatever was written to it since is newer than the old file.
    if (had.value.some((record) => record.id === COPY_ID)) return 'whole'
    // A part of an earlier copy stays as it is (it holds what the old file held, or something newer); the rest is added.
    const present = new Set(had.value.map((record) => record.id))
    const missing = records.filter((record) => !present.has(record.id))
    for (let at = 0; at < missing.length; at += BATCH) {
      const done = await next.writeBatch({ upsert: missing.slice(at, at + BATCH) })
      if (done.outcome !== 'accepted') return isDamaged(done) ? 'damaged' : false
    }
    // Written last: the copy is whole only once this is there.
    const done = await next.write(COPY_LABEL, COPY_ID, { from, count: records.length })
    if (done.outcome !== 'accepted') return isDamaged(done) ? 'damaged' : false
    return 'whole'
  }

  async function replace(at: number): Promise<boolean> {
    // Another tab may have done it while this one waited its turn.
    const written = generations.read()
    if (written > at) {
      moveTo(written)
      return true
    }
    if (generation > at) return true
    const scanned = await current.scan(labels)
    let records: StoreWrite[] = []
    let complete = true
    if (scanned.outcome === 'accepted') {
      records = scanned.value
    } else if (isDamaged(scanned)) {
      // The old file cannot be read either: a fresh one, and the caller is told what it lost.
      complete = false
    } else {
      return false
    }
    // A target that is damaged itself is set aside like the first, and the next number is tried.
    for (let to = at + 1; to <= at + ATTEMPTS; to += 1) {
      const next = options.make(options.directory(to))
      const filled = await fill(next, at, records)
      if (filled === 'damaged') {
        void next.dispose().catch(() => {})
        continue
      }
      if (filled === false) {
        // The copy cannot be made now (full, busy): nothing is replaced, and the write stays refused.
        void next.dispose().catch(() => {})
        return false
      }
      // In memory first, then the account's pointer, with nothing awaited between: no write can reach the new
      // store before every tab can be told of it.
      moveTo(to, next)
      try {
        generations.write(to)
      } catch {
        // The pointer could not be kept: this tab is on the new store; another tab will find the damage itself.
      }
      options.onReplaced?.({ from: at, to, copied: records.length, complete })
      return true
    }
    return false
  }

  function repair(at: number): Promise<boolean> {
    if (generation > at) return Promise.resolve(true)
    repairing ??= (
      options.lock
        ? options.lock(`theorem-note-store-repair/${account}`, () => replace(at))
        : replace(at)
    )
      .catch(() => false)
      .finally(() => {
        repairing = undefined
      })
    return repairing
  }

  async function run<T>(
    ask: (store: LocalStore) => Promise<Outcome<T>>,
  ): Promise<Outcome<T>> {
    listening()
    const at = generation
    const done = await ask(current)
    if (!isDamaged(done)) return done
    if (!(await repair(at))) return done
    return ask(current)
  }

  return {
    read: (id) => run((store) => store.read(id)),
    write: (label, id, properties) =>
      run((store) => store.write(label, id, properties)),
    writeBatch: (batch) => run((store) => store.writeBatch(batch)),
    clear: (id) => run((store) => store.clear(id)),
    scan: (scanLabels) => run((store) => store.scan(scanLabels)),
    retire: (reason) => current.retire(reason),
    async dispose() {
      stopListening?.()
      stopListening = undefined
      await current.dispose()
    },
  }
}

/** A generation kept in memory, with the listeners a second tab would have: for tests, and a device with no storage. */
export function memoryGenerations(start = 0): Generations {
  let held = start
  const listeners = new Set<(generation: number) => void>()
  return {
    read: () => held,
    write(generation) {
      held = generation
      for (const listener of [...listeners]) listener(generation)
    },
    listen(onChange) {
      listeners.add(onChange)
      return () => {
        listeners.delete(onChange)
      }
    },
  }
}

/** The part of `Storage` a pointer needs. */
export type PointerStorage = Pick<Storage, 'getItem' | 'setItem'>

/** Where a tab hears another tab's `localStorage` write (`window`). */
export interface StorageEvents {
  addEventListener: (
    type: 'storage',
    listener: (event: { key: string | null; newValue: string | null }) => void,
  ) => void
  removeEventListener: (
    type: 'storage',
    listener: (event: { key: string | null; newValue: string | null }) => void,
  ) => void
}

const pointerKey = (account: string) =>
  `theorem-note-store/${encodeURIComponent(account)}`

const generationOf = (text: string | null): number => {
  const parsed = Number(text)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0
}

/**
 * The account's generation in `localStorage`, shared by every tab of the origin, which hears a change through
 * the `storage` event. Without a usable storage it is the first generation and each tab repairs for itself.
 */
export function storedGenerations(
  account: string,
  storage: PointerStorage | undefined,
  events: StorageEvents | undefined,
): Generations {
  const key = pointerKey(account)
  const own = memoryGenerations()
  const read = () => {
    try {
      return Math.max(generationOf(storage?.getItem(key) ?? null), own.read())
    } catch {
      return own.read()
    }
  }
  return {
    read,
    write(generation) {
      own.write(generation)
      try {
        storage?.setItem(key, String(generation))
      } catch {
        // Kept in memory for this tab.
      }
    },
    listen(onChange) {
      const stopOwn = own.listen(onChange)
      if (!events) return stopOwn
      const heard = (event: { key: string | null; newValue: string | null }) => {
        if (event.key === key) onChange(generationOf(event.newValue))
      }
      events.addEventListener('storage', heard)
      return () => {
        stopOwn()
        events.removeEventListener('storage', heard)
      }
    },
  }
}
