'use client'

import { useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useIsomorphicLayoutEffect } from '@/components/assistant-ui/utils/useIsomorphicLayoutEffect'
import { useVisibleSettle } from '@/components/assistant-ui/utils/use-visible-settle'

/** Milliseconds a decision stays drawn unchanged on a visible page before Allow unlocks. */
export const ALLOW_SETTLE_MS = 500

/**
 * Shared visible-settle guard built on `useVisibleSettle`:
 * Allow stays blocked until the current request has stayed drawn unchanged for
 * `ALLOW_SETTLE_MS` while the page is visible (re-arming after hiding or
 * returning from bfcache), and held Enter/Space keys or a key pressed down
 * before any settle or re-arm cannot trigger it on release. Refusal buttons
 * never call this guard and always work at once.
 */
export function useAllowSettle(active: boolean, fingerprint: string) {
  const [asked, setAsked] = useState(() => ({
    active,
    fingerprint,
    revision: 1,
  }))

  const contentChanged = asked.fingerprint !== fingerprint
  const reactivated = active && !asked.active
  if (contentChanged || reactivated || asked.active !== active) {
    setAsked({
      active,
      fingerprint,
      revision:
        contentChanged || reactivated ? asked.revision + 1 : asked.revision,
    })
  }

  const ready = useVisibleSettle(active ? asked.revision : null)
  const blocked = active && !ready

  const heldKeyRevisionRef = useRef<number | null>(null)
  const ignoreKeyClickRef = useRef(false)

  // Invalidate any in-flight Space/Enter press whenever the guard re-arms
  // (including visibilitychange or pagehide re-arms with the same fingerprint).
  useIsomorphicLayoutEffect(() => {
    if (blocked && heldKeyRevisionRef.current !== null) {
      heldKeyRevisionRef.current = -1
    }
  }, [blocked, asked.revision])

  const clearKeyState = () => {
    heldKeyRevisionRef.current = null
    ignoreKeyClickRef.current = false
  }

  const allowButtonProps = (action: () => void, extraDisabled = false) => ({
    disabled: extraDisabled || undefined,
    'aria-disabled': extraDisabled || blocked || undefined,
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      const isConfirm =
        event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar'
      if (!isConfirm) return
      const hidden = document.visibilityState === 'hidden'
      if (event.repeat || blocked || hidden || extraDisabled) {
        event.preventDefault()
        if (!event.repeat) heldKeyRevisionRef.current = -1
        return
      }
      ignoreKeyClickRef.current = false
      heldKeyRevisionRef.current = asked.revision
    },
    onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => {
      const isConfirm =
        event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar'
      if (!isConfirm) return
      const started = heldKeyRevisionRef.current
      heldKeyRevisionRef.current = null
      const hidden = document.visibilityState === 'hidden'
      if (
        blocked ||
        hidden ||
        extraDisabled ||
        (started !== null && started !== asked.revision)
      ) {
        event.preventDefault()
        ignoreKeyClickRef.current = true
        queueMicrotask(() => {
          ignoreKeyClickRef.current = false
        })
      }
    },
    onBlur: clearKeyState,
    onPointerDown: clearKeyState,
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (ignoreKeyClickRef.current) {
        ignoreKeyClickRef.current = false
        event.preventDefault()
        return
      }
      if (blocked || extraDisabled) {
        event.preventDefault()
        return
      }
      action()
    },
  })

  return { blocked, allowButtonProps }
}
