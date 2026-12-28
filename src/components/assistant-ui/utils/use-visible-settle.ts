import { useRef, useState } from 'react'
import { useIsomorphicLayoutEffect } from './useIsomorphicLayoutEffect'

const VISIBLE_SETTLE_MS = 500

/**
 * Returns true once `key` has stayed non-null and unchanged for 500 ms while
 * the page is visible. `visibilitychange` and `pageshow` restart from zero;
 * `pagehide` clears until the page shows again.
 */
export function useVisibleSettle(key: string | number | null): boolean {
  const keyRef = useRef(key)
  const pageHiddenRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [readyKey, setReadyKey] = useState<string | number | null>(null)
  const fns = useRef({
    clear() {
      if (timerRef.current !== undefined) clearTimeout(timerRef.current)
      timerRef.current = undefined
      setReadyKey(null)
    },
    arm(showPage = false) {
      if (showPage) pageHiddenRef.current = false
      fns.current.clear()
      const current = keyRef.current
      if (
        current === null ||
        pageHiddenRef.current ||
        document.visibilityState === 'hidden'
      )
        return
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined
        setReadyKey(current)
      }, VISIBLE_SETTLE_MS)
    },
  })

  useIsomorphicLayoutEffect(() => {
    const onVisibility = () =>
      document.visibilityState === 'hidden'
        ? fns.current.clear()
        : fns.current.arm(true)
    const onShow = () => fns.current.arm(true)
    const onHide = () => {
      pageHiddenRef.current = true
      fns.current.clear()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onShow)
    window.addEventListener('pagehide', onHide)
    return () => {
      fns.current.clear()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('pagehide', onHide)
    }
  }, [])

  useIsomorphicLayoutEffect(() => {
    keyRef.current = key
    if (key === null) fns.current.clear()
    else fns.current.arm()
  }, [key])

  return key !== null && readyKey === key
}
