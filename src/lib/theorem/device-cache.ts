// SOURCING: @tanstack/query-persist-client-core `experimental_createQueryPersister` (the library's
// per-query persister: a query restores its last answer on first use, then runs its queryFn, which
// is how a reopened page paints from the device and still validates) over idb-keyval (IndexedDB as
// a key-value store) in the browser. What this file adds is the account scope the persister does not
// have: every key is the signed-in account's, a copy is read only under the account this device last
// confirmed, and an answer is written only under the account the session has confirmed.
import { experimental_createQueryPersister } from '@tanstack/query-persist-client-core'
import type { AsyncStorage } from '@tanstack/query-persist-client-core'
import { notifyManager } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { createStore, del, entries, get, set } from 'idb-keyval'

/** Where the device copies live. */
export interface KeyValue {
  get: (key: string) => Promise<string | undefined>
  set: (key: string, value: string) => Promise<void>
  del: (key: string) => Promise<void>
  entries: () => Promise<Array<[string, string]>>
}

/** The account this device last saw the session confirm, kept across page loads. */
export interface DeviceAccountSlot {
  read: () => string | undefined
  write: (account: string | undefined) => void
}

/**
 * Bumped when what a persisted answer means changes shape, so an older copy is discarded rather than
 * read as the new one.
 */
const BUSTER = 'theorem-l2-1'

/** A copy older than this is not shown: the next reopen waits for the network instead. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export function createDeviceCache(options: {
  keyValue: KeyValue
  slot: DeviceAccountSlot
}) {
  const { keyValue, slot } = options
  /** The account the session confirmed on this page; `undefined` until it has, and after a sign-out. */
  let confirmed: string | undefined
  let waiting: Array<(account: string) => void> = []
  const changes = new Set<() => void>()

  const sessionAccount = (): Promise<string> =>
    confirmed !== undefined
      ? Promise.resolve(confirmed)
      : new Promise((resolve) => waiting.push(resolve))

  const scoped = (account: string, key: string) => `${account}\u0000${key}`

  const storage: AsyncStorage<string> = {
    // Read under the account the device remembers: the session has not answered yet when a reopened
    // page paints, and an account it never confirmed here has nothing to read.
    getItem: (key) => {
      const account = slot.read()
      return account === undefined
        ? undefined
        : keyValue.get(scoped(account, key))
    },
    // Written under the account the session confirmed, never the device's guess: an answer read with
    // another account's session is that account's.
    setItem: async (key, value) =>
      keyValue.set(scoped(await sessionAccount(), key), value),
    removeItem: (key) => {
      const account = slot.read()
      return account === undefined
        ? Promise.resolve()
        : keyValue.del(scoped(account, key))
    },
    entries: async () => {
      const account = slot.read()
      if (account === undefined) return []
      const prefix = scoped(account, '')
      return (await keyValue.entries())
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key.slice(prefix.length), value])
    },
  }

  const persisted = experimental_createQueryPersister<string>({
    storage,
    buster: BUSTER,
    maxAge: MAX_AGE_MS,
    prefix: 'q',
    // The refetch after a restore is started below instead: the library starts it without a handler,
    // so a validation that failed (offline) would surface as an unhandled rejection.
    refetchOnRestore: false,
  })

  /**
   * A copy is only ever a first paint: once one is restored the query asks the network, even when its
   * own staleTime would call the copy fresh. A failed answer is the query's error, with the copy kept.
   */
  const persister: typeof persisted.persisterFn = async (queryFn, ctx, query) => {
    // A record, not a local: the callback's write is invisible to control-flow narrowing.
    const network = { asked: false }
    const value = await persisted.persisterFn(
      (context) => {
        network.asked = true
        return queryFn(context)
      },
      ctx,
      query,
    )
    // Scheduled after the library's own restore task, which sets the copy's timestamps.
    if (!network.asked) notifyManager.schedule(() => void query.fetch().catch(() => {}))
    return value
  }

  return {
    /** Pass as a query's `persister`: the query paints from this device, then asks the network. */
    persister,

    /**
     * The session answered for `account`. Later reads and writes are its; when the device had guessed
     * another account, what was shown from that guess is dropped and read again.
     */
    confirm(account: string) {
      const guessed = slot.read()
      confirmed = account
      slot.write(account)
      const pending = waiting
      waiting = []
      for (const resolve of pending) resolve(account)
      if (guessed !== undefined && guessed !== account) {
        for (const listener of [...changes]) listener()
      }
    },

    /** Signed out: nothing is read or written on this device until a session confirms an account. */
    forget() {
      confirmed = undefined
      slot.write(undefined)
    },

    /** Resets the client's device-backed queries when the session turns out to be someone else's. */
    attach(client: QueryClient) {
      // The refetch a reset starts is the queries' own; a cancelled one is not this caller's failure.
      const reset = () =>
        void client
          .resetQueries({
            predicate: (query) => query.options.persister === persister,
          })
          .catch(() => {})
      changes.add(reset)
      return () => void changes.delete(reset)
    },

    /** Drops expired and busted copies of the remembered account. */
    collect: () => persisted.persisterGc(),
  }
}

export type DeviceCache = ReturnType<typeof createDeviceCache>

const ACCOUNT_SLOT = 'theorem-ui:device-account'

function browserSlot(): DeviceAccountSlot {
  return {
    read: () => {
      try {
        return window.localStorage.getItem(ACCOUNT_SLOT) ?? undefined
      } catch {
        return undefined
      }
    },
    write: (account) => {
      try {
        if (account === undefined) window.localStorage.removeItem(ACCOUNT_SLOT)
        else window.localStorage.setItem(ACCOUNT_SLOT, account)
      } catch {
        // Storage refused (private mode, quota): the next reopen waits for the network.
      }
    },
  }
}

function browserKeyValue(): KeyValue {
  const store = createStore('theorem-ui-device', 'queries')
  return {
    get: (key) => get<string>(key, store),
    set: (key, value) => set(key, value, store),
    del: (key) => del(key, store),
    entries: () => entries<string, string>(store),
  }
}

const inert: KeyValue = {
  get: async () => undefined,
  set: async () => {},
  del: async () => {},
  entries: async () => [],
}

/** The page's device cache: IndexedDB in a browser, nothing where there is none (server, tests). */
export const deviceCache: DeviceCache = createDeviceCache(
  typeof window !== 'undefined' && typeof indexedDB !== 'undefined'
    ? { keyValue: browserKeyValue(), slot: browserSlot() }
    : { keyValue: inert, slot: { read: () => undefined, write: () => {} } },
)
