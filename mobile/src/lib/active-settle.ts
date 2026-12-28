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

/** The app is away only in `background` or `inactive`; anything else (including `unknown` on launch) arms. */
export const isAwayAppState = (state: ActiveAppState): boolean =>
  state === 'background' || state === 'inactive'

/**
 * Tracks a single settle key against foreground app state:
 * - arms a 500 ms timer when `key !== null` and the app is not away
 * - clears readiness on any away transition (even after settling)
 * - restarts from zero when returning from away or when `key` changes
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

  const arm = (state: ActiveAppState) => {
    clear()
    const target = currentKey
    if (target === null || isAwayAppState(state)) return
    timer = setTimeout(() => {
      timer = undefined
      driver.onReadyChange(target)
    }, delayMs)
  }

  const unsubscribe = driver.subscribe((state) => {
    if (isAwayAppState(state)) clear()
    else arm(state)
  })

  return {
    setKey(next: string | null) {
      currentKey = next
      if (next === null) clear()
      else arm(driver.getState())
    },
    dispose() {
      clear()
      unsubscribe()
    },
  }
}
