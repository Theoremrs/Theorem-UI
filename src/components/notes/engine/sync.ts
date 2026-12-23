// SOURCING: the sync core's host seam (`src/lib/sync`: `SyncScope`, `SyncState`), the shared Documents v2
// transport (`src/lib/sync/document-transport`), the account-scoped local store the workbench already opens
// (`../workbench/layout/checkpoint`'s `createLocalStore`, whose records carry and check the account), the
// signed-in account (`../workbench/account`'s `accountKey` over `session.bootstrap`) and the Documents v2
// routes the app's own client serves (`../theorem/client`'s `theorem().documents`).
//
// What the sync core needs from its host, for mounted Notes: somewhere durable to keep this account's
// records, the account and tenant they belong to, and the typed native routes they go out on. This file is
// that host glue, and nothing else: the protocol lives in `src/lib/sync`, the note's own lifecycle in
// ./document. It never opens a database of its own -- it hands the core the account's store, as
// STAGE-3-SYNC requires -- and it never reaches for MCP.
import { bootstrap, theorem } from '@/lib/theorem/client'
import type { SaveStatus } from '@/lib/theorem/notes'
import type { SyncScope, SyncState } from '@/lib/sync'
import type { DocumentRoutes } from '@/lib/sync/document-transport'
import { accountKey } from '@/lib/workbench/account'
import { RECORD_LABELS } from '@/lib/sync/records'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import type { LocalStore } from '@/lib/workbench/layout/checkpoint'
import {
  repairingStore,
  storedGenerations
  
} from './store-repair'
import type {StoreReplaced} from './store-repair';

/**
 * One account's sync records, in the origin private file system. The account is
 * its own directory, as the workbench's checkpoint is: a record that reached
 * another account's directory is refused by the store anyway (`wrong_account`),
 * and a sign-out leaves this device's copy under the account it belongs to.
 */
export function syncDirectory(account: string): string {
  // Automerge page records are scoped apart from the retired Loro records:
  // the same account and document id must never read or overwrite a Loro
  // head/segment left on this device.
  return `theorem-sync-automerge.${account.replace(/[^A-Za-z0-9_-]/g, '_')}`
}

/**
 * The directory of an account's store once it has been replaced: the first generation is the account's
 * original directory, and a later one is named after it. A replaced store's directory is left as it was.
 */
export function syncGenerationDirectory(
  account: string,
  generation: number,
): string {
  return generation === 0
    ? syncDirectory(account)
    : `${syncDirectory(account)}.g${generation}`
}

const pointerStorage = (): Pick<Storage, 'getItem' | 'setItem'> | undefined => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

/** One tab at a time replaces an account's store: Web Locks where the browser has them. */
const webLock = <T>(name: string, run: () => Promise<T>): Promise<T> =>
  typeof navigator !== 'undefined' && 'locks' in navigator
    ? navigator.locks.request(name, { mode: 'exclusive' }, run)
    : run()

const replacedListeners = new Set<(event: StoreReplaced) => void>()

/**
 * Hear that an account's store was replaced because its file could not be committed to. A replacement that
 * `complete`d carried every record across; one that did not could not read the old file, and what only it held
 * is gone.
 */
export function onNoteStoreReplaced(
  listener: (event: StoreReplaced) => void,
): () => void {
  replacedListeners.add(listener)
  return () => {
    replacedListeners.delete(listener)
  }
}

/**
 * The notes surface's stores, by account. One store per account for the app's
 * life: an open note's records and every other open note's are in the same file,
 * and a pane closing must not close it under them.
 */
const stores = new Map<string, LocalStore>()
let storeOverrideForTests: ((account: string) => LocalStore) | undefined

/** Test seam for harnesses without browser OPFS/Workers (e.g. `fakeVault({ pages: true })`). */
export function setNoteStoreForTests(
  factory: ((account: string) => LocalStore) | undefined,
): void {
  storeOverrideForTests = factory
  stores.clear()
}

/** The account's store, opened on first use. */
export function noteStore(account: string): LocalStore {
  const held = stores.get(account)
  if (held !== undefined) return held
  const store = storeOverrideForTests
    ? storeOverrideForTests(account)
    : repairingStore({
        account,
        directory: (generation) => syncGenerationDirectory(account, generation),
        make: (directory) => createLocalStore({ directory, account }),
        generations: storedGenerations(
          account,
          pointerStorage(),
          typeof window === 'undefined' ? undefined : window,
        ),
        labels: RECORD_LABELS,
        lock: webLock,
        onReplaced: (event) => {
          for (const listener of [...replacedListeners]) listener(event)
        },
      })
  stores.set(account, store)
  return store
}

/** Close every account's store (a signed-out app, and the tests). */
export async function closeNoteStores(): Promise<void> {
  const held = [...stores.values()]
  stores.clear()
  for (const store of held) await store.dispose()
}

/**
 * A store as one note's core may use it: the records, without the right to close
 * the database. A core's `dispose` closes its store, and this store is the
 * account's -- it outlives the note, so letting go of the core is not shutting
 * the file every other note is writing to.
 */
export function borrowed(store: LocalStore): LocalStore {
  return {
    read: (id) => store.read(id),
    write: (label, id, properties) => store.write(label, id, properties),
    writeBatch: (batch) => store.writeBatch(batch),
    clear: (id) => store.clear(id),
    scan: (labels) => store.scan(labels),
    retire: (reason) => store.retire(reason),
    dispose: async () => {},
  }
}

/** The typed native document routes: `theorem().documents`, never MCP. */
export function documentRoutes(): DocumentRoutes {
  return theorem().documents
}

/**
 * Who this device's records belong to and where they sync: the signed-in
 * account, and its tenant. A note is scoped by its tenant and its own document
 * id, so there is no workspace in its scope.
 */
export async function appSyncScope(): Promise<SyncScope> {
  const identity = await bootstrap()
  return { account: accountKey(identity), tenant: identity.tenantId }
}

/**
 * The note's save status, as the record stands.
 *
 * `saved` is only ever the server having everything (or nothing ever held);
 * `pending` is a copy on this device that the authority has not accepted --
 * including a push that is waiting to be retried, or whose answer was lost;
 * `saving` is a push being made; `error` is material the authority refused, or a
 * device that could not keep it. A head race is not an error a person resolves:
 * the core pulls the head and retries it, so it is still `pending` here.
 */
export function saveStatusOf(state: SyncState): SaveStatus | undefined {
  switch (state.status) {
    case 'empty':
    case 'idle':
      return 'saved'
    case 'inflight':
      return 'saving'
    case 'pending':
    case 'conflicted':
    case 'uncertain':
      return 'pending'
    case 'refused':
      return 'error'
    case 'unknown':
      // The device has not been read: nothing truthful to say yet.
      return undefined
  }
}

/**
 * Tells a listener when the browser is reachable again: back online, or the tab
 * in front of the person after being hidden. That is when a held push is asked
 * again, rather than waiting out a timer nobody is looking at.
 */
export function whenReachable(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const visible = () => {
    if (document.visibilityState === 'visible') listener()
  }
  window.addEventListener('online', listener)
  document.addEventListener('visibilitychange', visible)
  return () => {
    window.removeEventListener('online', listener)
    document.removeEventListener('visibilitychange', visible)
  }
}

/** How long to wait before asking again after a cycle that left work held. */
export const RETRY_MIN_MS = 2_000
/** The ceiling: a device that cannot reach the authority asks every so often. */
export const RETRY_MAX_MS = 60_000

/** The wait after `previousMs` was the last one: doubles, never below the floor or above the ceiling. */
export function retryDelay(previousMs: number): number {
  return Math.min(RETRY_MAX_MS, Math.max(RETRY_MIN_MS, previousMs * 2))
}
