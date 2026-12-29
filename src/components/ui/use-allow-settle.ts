'use client'

import { createContext, useContext, useState } from 'react'
import { useVisibleSettle } from '@/components/assistant-ui/utils/use-visible-settle'
import { usePressGuard } from './use-press-guard'

/** Milliseconds a decision stays drawn unchanged on a visible page before Allow unlocks. */
export const ALLOW_SETTLE_MS = 500

/** Retained screens can stay mounted while their controls are off the page. */
export const ApprovalVisible = createContext(true)

/**
 * Shared visible-settle guard built on `useVisibleSettle` and `usePressGuard`:
 * Allow stays blocked until the current request has stayed drawn unchanged for
 * `ALLOW_SETTLE_MS` while the page is visible (re-arming after hiding or
 * returning from bfcache), and pointer or Enter/Space presses that started
 * before settling or across any re-arm cannot trigger it on release. Refusal
 * buttons never call this guard and always work at once.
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

  const visible = useContext(ApprovalVisible)
  const ready = useVisibleSettle(active && visible ? asked.revision : null)
  const blocked = active && !ready
  const { pressButtonProps } = usePressGuard(asked.revision, !blocked)

  return { blocked, allowButtonProps: pressButtonProps }
}
