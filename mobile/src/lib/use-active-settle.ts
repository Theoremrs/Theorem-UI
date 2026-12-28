// SOURCING: react-native AppState over ./active-settle.
import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { ACTIVE_SETTLE_MS, createActiveSettle } from './active-settle'

export { ACTIVE_SETTLE_MS }

/**
 * Returns true once `key` has stayed non-null and unchanged for 500 ms while
 * the app is not in the background or inactive (an unknown state at launch
 * counts as in the foreground).
 * Leaving the app clears readiness even after the wait finishes; returning to
 * `'active'` restarts the full 500 ms wait from zero.
 */
export function useActiveSettle(key: string | null): boolean {
  const [readyKey, setReadyKey] = useState<string | null>(null)
  const controllerRef = useRef<ReturnType<typeof createActiveSettle> | null>(null)

  useEffect(() => {
    const controller = createActiveSettle({
      getState: () => AppState.currentState,
      subscribe: (listener) => {
        const sub = AppState.addEventListener('change', listener)
        return () => sub.remove()
      },
      onReadyChange: setReadyKey,
    })
    controllerRef.current = controller
    return () => {
      controller.dispose()
      controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    controllerRef.current?.setKey(key)
  }, [key])

  return key !== null && readyKey === key
}
