// SOURCING: none — pure logic, no upstream component applies (no promise-memo dependency in package.json; a seven-line cache-until-rejection)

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
