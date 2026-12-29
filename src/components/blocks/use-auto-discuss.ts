import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  bootstrap,
  isCurrentBootstrap,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import type { MutationGuard } from '@/lib/theorem/client'

/** Consent belongs to one person watching one App in one conversation. */
export function useAutoDiscuss(documentId: string, threadId?: string) {
  const [enabled, setEnabled] = useState(false)
  const watch = useRef<MutationGuard | undefined>(undefined)
  const generation = useRef(0)
  const stop = useCallback(() => {
    generation.current++
    watch.current = undefined
    setEnabled(false)
  }, [])

  useLayoutEffect(() => {
    const unsubscribe = subscribeSessionOwner((session) => {
      const owner = watch.current?.owner
      if (
        !session ||
        (owner &&
          (owner.tenantId !== session.tenantId ||
            owner.principalId !== session.principalId))
      )
        stop()
    })
    window.addEventListener('pagehide', stop)
    return () => {
      unsubscribe()
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [documentId, threadId, stop])

  const toggle = async () => {
    if (watch.current) return stop()
    const request = ++generation.current
    const session = await bootstrap()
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
  return { enabled, toggle, currentWatch, isProactiveWatchEnabled }
}
