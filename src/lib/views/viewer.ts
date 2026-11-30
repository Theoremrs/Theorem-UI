// SOURCING: zustand (one store every query key reads its viewer from) over lib/workbench/account's
// createAccountWatch (the session's `tenantId` and `principalId` from `session.bootstrap`, re-read
// on focus and after a 401, and told to the other tabs). DATA-03: a query key names whose data it
// holds, so a cached answer for one tenant's principal is never shown to another.
import type { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { accountKey, createAccountWatch } from '@/lib/workbench/account'
import type { AccountIdentity, AccountWatch } from '@/lib/workbench/account'

/** Before the session is read: the cookie's own session, whoever it turns out to be. */
export const SESSION_VIEWER = 'session'
/** Nobody is signed in. */
export const SIGNED_OUT_VIEWER = 'signed-out'

export const useViewer = create<{ key: string }>(() => ({
  key: SESSION_VIEWER,
}))

/** The viewer every query key is scoped to now: `<tenant>:<principal>` once known. */
export const viewerKey = () => useViewer.getState().key

/** The viewer as a hook, so keys re-scope when the account changes. */
export const useViewerKey = () => useViewer((state) => state.key)

/**
 * Names the viewer. What was cached for anyone else under `roots` is dropped,
 * not merely hidden: another principal's rows never stay in memory to be
 * shown by a key that happens to match.
 */
export function setViewer(
  client: QueryClient | undefined,
  key: string | undefined,
  roots: ReadonlyArray<readonly unknown[]> = VIEWER_SCOPED_ROOTS,
) {
  const next = key ?? SIGNED_OUT_VIEWER
  const previous = viewerKey()
  if (next === previous) return
  useViewer.setState({ key: next })
  // What another viewer's key holds always goes. The first identification
  // names the cookie's own session, so what the root caches under no viewer
  // (its settings) was read by this same session: it stays, and the screens
  // gated on it do not reload. After any later change it goes too.
  const first = previous === SESSION_VIEWER
  for (const root of roots)
    client?.removeQueries({
      predicate: (query) => {
        if (!root.every((part, at) => query.queryKey[at] === part)) return false
        const slot = query.queryKey[root.length]
        if (slot === next) return false
        return isViewerKey(slot) || !first
      },
    })
}

/** A viewer slot: the session, signed out, or `<tenant>:<principal>`. */
const isViewerKey = (slot: unknown) =>
  slot === SESSION_VIEWER ||
  slot === SIGNED_OUT_VIEWER ||
  (typeof slot === 'string' && slot.includes(':'))

/** The query roots whose next key part is the viewer. */
export const VIEWER_SCOPED_ROOTS: ReadonlyArray<readonly unknown[]> = [
  ['theorem', 'work'],
  ['theorem', 'resources'],
]

const watches = new WeakMap<
  QueryClient,
  { users: number; watch: AccountWatch; stop: () => void }
>()

/**
 * Keeps the viewer current for `client` while any caller holds it: read now,
 * again when the page gains focus, and whenever another tab says the session
 * moved. A session that cannot be read changes nothing.
 */
export function holdViewer(
  client: QueryClient,
  identify: () => Promise<AccountIdentity>,
): () => void {
  let held = watches.get(client)
  if (!held) {
    const watch = createAccountWatch({ identify })
    const offChange = watch.onChange((change) =>
      setViewer(client, change.account),
    )
    const refresh = () => void watch.refresh()
    const hasWindow = typeof window !== 'undefined'
    if (hasWindow) window.addEventListener('focus', refresh)
    refresh()
    held = {
      users: 0,
      watch,
      stop: () => {
        if (hasWindow) window.removeEventListener('focus', refresh)
        offChange()
        watch.dispose()
      },
    }
    watches.set(client, held)
  }
  held.users++
  const mine = held
  return () => {
    if (--mine.users > 0) return
    mine.stop()
    watches.delete(client)
  }
}

export { accountKey }
