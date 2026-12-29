import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { bootstrap, reportScope, subscribeSessionOwner } from './client'

/** Remount private view state on account changes, never on a token refresh. */
export function useReportScope() {
  const scope = useSyncExternalStore(subscribeSessionOwner, reportScope, reportScope)
  const [hidden, setHidden] = useState(false)
  useLayoutEffect(() => {
    const hide = () => setHidden(true)
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void bootstrap().catch(() => {})
    }
    const unsubscribe = subscribeSessionOwner((owner) => {
      if (owner) setHidden(false)
    })
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', restore)
    return () => {
      unsubscribe()
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', restore)
    }
  }, [])
  return hidden ? null : scope
}
