import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  bootstrap,
  isCurrentBootstrap,
  subscribeReportOwnerChange,
} from '@/lib/theorem/client'
import { useDossierQueue } from '@/lib/theorem/dossier-queue'
import type { MutationGuard } from '@/lib/theorem/client'

export { captureReportOwner, subscribeSessionOwner as observeReportSession } from '@/lib/theorem/client'

subscribeReportOwnerChange(() => useDossierQueue.setState({ buckets: {} }))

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
    const unsubscribe = subscribeReportOwnerChange(stop)
    return () => {
      unsubscribe()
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
    watch.current = {
      owner: { tenantId: session.tenantId, principalId: session.principalId },
      isCurrent: () => request === generation.current,
    }
    setEnabled(true)
  }

  // The frame stays mounted across toggles. Read the current grant at dispatch.
  const currentWatch = useCallback(() => watch.current, [])
  const isProactiveWatchEnabled = useCallback(() => !!watch.current, [])
  return { enabled, pending, toggle, currentWatch, isProactiveWatchEnabled }
}
