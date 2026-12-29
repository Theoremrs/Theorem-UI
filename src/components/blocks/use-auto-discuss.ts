import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  bootstrap,
  captureReportOwner,
  isCurrentBootstrap,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import type { MutationGuard } from '@/lib/theorem/client'

export { captureReportOwner } from '@/lib/theorem/client'

/** Consent belongs to one person watching one App in one conversation. */
export function useAutoDiscuss(documentId: string, threadId?: string) {
  const [enabled, setEnabled] = useState(false)
  const [pending, setPending] = useState(false)
  const starting = useRef(false)
  const watch = useRef<MutationGuard | undefined>(undefined)
  const generation = useRef(0)
  const stop = useCallback(() => {
    generation.current++
    starting.current = false
    setPending(false)
    watch.current = undefined
    setEnabled(false)
  }, [])

  useLayoutEffect(() => {
    const unsubscribe = subscribeSessionOwner(() => {
      if (watch.current && !watch.current.isCurrent()) stop()
    })
    window.addEventListener('pagehide', stop)
    return () => {
      unsubscribe()
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [documentId, threadId, stop])

  const toggle = async () => {
    if (watch.current || starting.current) return stop()
    starting.current = true
    setPending(true)
    const request = ++generation.current
    const session = await bootstrap().finally(() => {
      if (request === generation.current) {
        starting.current = false
        setPending(false)
      }
    })
    if (request !== generation.current || !isCurrentBootstrap(session)) return
    const author = captureReportOwner()
    if (!author) return
    watch.current = {
      owner: author.owner,
      isCurrent: () => request === generation.current && author.isCurrent(),
    }
    setEnabled(true)
  }

  // The frame stays mounted across toggles. Read the current grant at dispatch.
  const currentWatch = useCallback(() => watch.current, [])
  const isProactiveWatchEnabled = useCallback(() => !!watch.current, [])
  return { enabled, pending, toggle, currentWatch, isProactiveWatchEnabled }
}
