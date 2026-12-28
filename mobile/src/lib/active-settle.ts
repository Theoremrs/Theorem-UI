// SOURCING: none. Pure foreground-settle state machine mirroring web use-visible-settle.ts.

/** Milliseconds a decision stays drawn unchanged on an active screen before Allow unlocks. */
export const ACTIVE_SETTLE_MS = 500

export type ActiveAppState = string

export type ActiveSettleDriver = {
  getState: () => ActiveAppState
  subscribe: (listener: (state: ActiveAppState) => void) => () => void
  onReadyChange: (readyKey: string | null) => void
  delayMs?: number
}

/**
 * Tracks a single settle key against foreground app state:
 * - arms a 500 ms timer when `key !== null` and the app is `'active'`
 * - clears readiness on any non-`'active'` transition (even after settling)
 * - restarts from zero when returning to `'active'` or when `key` changes
 */
export function createActiveSettle(driver: ActiveSettleDriver) {
  const delayMs = driver.delayMs ?? ACTIVE_SETTLE_MS
  let currentKey: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    driver.onReadyChange(null)
  }

  const arm = () => {
    clear()
    const target = currentKey
    if (target === null || driver.getState() !== 'active') return
    timer = setTimeout(() => {
      timer = undefined
      driver.onReadyChange(target)
    }, delayMs)
  }

  const unsubscribe = driver.subscribe((state) => {
    if (state === 'active') arm()
    else clear()
  })

  return {
    setKey(next: string | null) {
      currentKey = next
      if (next === null) clear()
      else arm()
    },
    dispose() {
      clear()
      unsubscribe()
    },
  }
}
