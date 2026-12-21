// SOURCING: none — a seven-line cache-until-rejection (no promise-memo dependency in package.json) and the
// React hook that shows a load, and asks again after it fails.
import { useEffect, useState } from 'react'

/**
 * Memoizes an async load until it fails.
 *
 * A successful load is shared by every caller. A failed one (a lazy chunk a
 * deploy has since replaced, a dropped connection) is forgotten, so the next
 * caller tries again instead of inheriting the rejection forever.
 */
export function loadOnceUntilFailure<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined
  return (): Promise<T> => {
    pending ??= load().catch((error: unknown) => {
      pending = undefined
      throw error
    })
    return pending
  }
}

/** Where a load stands. */
export type Loaded<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly value: T }
  | { readonly status: 'failed' }

/**
 * A load as a component sees it, with the way to ask again after it fails.
 *
 * `held` is what an earlier mount already loaded: a mount that starts with it
 * shows it at once.
 */
export function useLoaded<T>(
  load: () => Promise<T>,
  held: T | undefined,
  onFailure: (error: unknown) => void,
): { loaded: Loaded<T>; retry: () => void } {
  const [loaded, setLoaded] = useState<Loaded<T>>(() =>
    held === undefined
      ? { status: 'loading' }
      : { status: 'ready', value: held },
  )
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (loaded.status === 'ready') return
    let alive = true
    load().then(
      (value) => {
        if (alive) setLoaded({ status: 'ready', value })
      },
      (error: unknown) => {
        onFailure(error)
        if (alive) setLoaded({ status: 'failed' })
      },
    )
    return () => {
      alive = false
    }
    // A new attempt is the only reason to load again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])
  const retry = () => {
    setLoaded({ status: 'loading' })
    setAttempt((count) => count + 1)
  }
  return { loaded, retry }
}
