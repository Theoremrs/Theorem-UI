'use client'

import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useIsomorphicLayoutEffect } from '@/components/assistant-ui/utils/useIsomorphicLayoutEffect'

/** Milliseconds a decision stays drawn unchanged on a visible page before Allow unlocks. */
export const ALLOW_SETTLE_MS = 500

/**
 * Shared visible-settle guard matching the chat approval card's rule:
 * Allow stays blocked until the current request has stayed drawn unchanged for
 * `ALLOW_SETTLE_MS` while the page is visible, and held Enter/Space keys or a
 * Space pressed down before settling cannot trigger it. Refusal buttons never
 * call this guard and always work at once.
 */
export function useAllowSettle(active: boolean, fingerprint: string) {
  const [asked, setAsked] = useState(() => ({
    active,
    fingerprint,
    revision: 1,
  }))
  const [settledRevision, setSettledRevision] = useState(0)

  const contentChanged = asked.fingerprint !== fingerprint
  const needReturnWait =
    active && !asked.active && settledRevision >= asked.revision
  if (contentChanged || needReturnWait || asked.active !== active) {
    setAsked({
      active,
      fingerprint,
      revision:
        contentChanged || needReturnWait ? asked.revision + 1 : asked.revision,
    })
  }

  const blocked = active && settledRevision < asked.revision

  useIsomorphicLayoutEffect(() => {
    if (!blocked) return
    const target = asked.revision
    let timer: ReturnType<typeof setTimeout> | undefined

    const stop = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }
    const start = () => {
      stop()
      if (document.visibilityState === 'visible') {
        timer = setTimeout(() => {
          timer = undefined
          setSettledRevision(target)
        }, ALLOW_SETTLE_MS)
      }
    }
    const onVisibilityChange = () =>
      document.visibilityState === 'visible' ? start() : stop()

    start()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pageshow', start)
    window.addEventListener('pagehide', stop)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pageshow', start)
      window.removeEventListener('pagehide', stop)
    }
  }, [blocked, asked.revision])

  const spaceRevisionRef = useRef<number | null>(null)
  const ignoreSpaceClickRef = useRef(false)

  const clearSpaceState = () => {
    spaceRevisionRef.current = null
    ignoreSpaceClickRef.current = false
  }

  const allowButtonProps = (action: () => void, extraDisabled = false) => ({
    disabled: extraDisabled || undefined,
    'aria-disabled': extraDisabled || blocked || undefined,
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      const isSpace = event.key === ' ' || event.key === 'Spacebar'
      if (event.key !== 'Enter' && !isSpace) return
      if (event.repeat || blocked || extraDisabled) {
        event.preventDefault()
        if (isSpace && !event.repeat) spaceRevisionRef.current = -1
        return
      }
      ignoreSpaceClickRef.current = false
      if (isSpace) spaceRevisionRef.current = asked.revision
    },
    onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key !== ' ' && event.key !== 'Spacebar') return
      const started = spaceRevisionRef.current
      spaceRevisionRef.current = null
      if (
        blocked ||
        extraDisabled ||
        (started !== null && started !== asked.revision)
      ) {
        event.preventDefault()
        ignoreSpaceClickRef.current = true
        setTimeout(() => {
          ignoreSpaceClickRef.current = false
        }, 0)
      }
    },
    onBlur: clearSpaceState,
    onPointerDown: clearSpaceState,
    onClick: () => {
      if (ignoreSpaceClickRef.current) {
        ignoreSpaceClickRef.current = false
        return
      }
      if (blocked || extraDisabled) return
      action()
    },
  })

  return { blocked, allowButtonProps }
}
