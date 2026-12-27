import { useRef, useState } from 'react'
import { useIsomorphicLayoutEffect } from './useIsomorphicLayoutEffect'

const VISIBLE_SETTLE_MS = 500

/**
 * Returns true once `key` has stayed non-null and unchanged for 500 ms while
 * the page is visible. `visibilitychange` and `pageshow` restart from zero;
 * `pagehide` clears until the page shows again.
 */
export function useVisibleSettle(key: string | number | null): boolean {
  const pageHiddenRef = useRef(false)
  const [readyKey, setReadyKey] = useState<string | number | null>(null)

  useIsomorphicLayoutEffect(() => {
    if (key === null) {
      setReadyKey(null)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const clear = (hidePage = false) => {
      if (hidePage) pageHiddenRef.current = true
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      setReadyKey(null)
    }
    const start = (showPage = false) => {
      if (showPage) pageHiddenRef.current = false
      clear()
      if (pageHiddenRef.current || document.visibilityState === 'hidden') return
      timer = setTimeout(() => {
        timer = undefined
        setReadyKey(key)
      }, VISIBLE_SETTLE_MS)
    }
    const onVisibility = () =>
      document.visibilityState === 'hidden' ? clear() : start(true)
    const onShow = () => start(true)
    const onHide = () => clear(true)
    start()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onShow)
    window.addEventListener('pagehide', onHide)
    return () => {
      if (timer !== undefined) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('pagehide', onHide)
    }
  }, [key])

  return key !== null && readyKey === key
}
