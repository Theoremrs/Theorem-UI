'use client'

import { useRef } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useIsomorphicLayoutEffect } from '@/components/assistant-ui/utils/useIsomorphicLayoutEffect'

type PressRecord = {
  kind: 'pointer' | 'key'
  revision: number
}

/**
 * Guards an approval button against pointer or keyboard presses that began
 * while the control was not ready or on an earlier revision.
 *
 * Uses a single press record with no timer and no microtask:
 * - A press counts only if it began while `ready` on the current `revision`.
 * - A pointer click (`event.detail >= 1`) with a pointer record must match it.
 * - A keyboard/assistive click (`event.detail === 0`) with no key record (or
 *   only a stale pointer record from pressing here and releasing elsewhere) is
 *   allowed when `ready`.
 * - A held key stays invalid across every re-arm; blur ends a key press;
 *   invalid Space keyup calls `preventDefault()`.
 * - A valid Space press may be held long enough to repeat: it still acts once,
 *   on release. Repeated Enter never acts.
 * - Refusal buttons never use this guard.
 */
export function usePressGuard(revision: number, ready: boolean) {
  const pressRef = useRef<PressRecord | null>(null)

  useIsomorphicLayoutEffect(() => {
    if (!ready && pressRef.current !== null) {
      pressRef.current = { ...pressRef.current, revision: -1 }
    }
  }, [ready, revision])

  const pressButtonProps = (action: () => void, extraDisabled = false) => ({
    disabled: extraDisabled || undefined,
    'aria-disabled': extraDisabled || !ready || undefined,
    onPointerDown: () => {
      const canStart =
        ready && !extraDisabled && document.visibilityState !== 'hidden'
      pressRef.current = {
        kind: 'pointer',
        revision: canStart ? revision : -1,
      }
    },
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      const isConfirm =
        event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar'
      if (!isConfirm) return
      const canStart =
        ready && !extraDisabled && document.visibilityState !== 'hidden'
      const held = pressRef.current
      if (
        event.repeat &&
        event.key !== 'Enter' &&
        canStart &&
        held?.kind === 'key' &&
        held.revision === revision
      )
        return
      if (event.repeat || !canStart) {
        event.preventDefault()
        pressRef.current = { kind: 'key', revision: -1 }
        return
      }
      pressRef.current = { kind: 'key', revision }
    },
    onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => {
      const started = pressRef.current
      if (event.key === 'Enter') {
        // Enter clicks on keydown, so its record has done its job here.
        if (started?.kind === 'key') pressRef.current = null
        return
      }
      const isSpace = event.key === ' ' || event.key === 'Spacebar'
      if (!isSpace) return
      const invalid =
        !ready ||
        extraDisabled ||
        document.visibilityState === 'hidden' ||
        (started?.kind === 'key' && started.revision !== revision)
      if (invalid) {
        event.preventDefault()
        pressRef.current = { kind: 'key', revision: -1 }
      }
    },
    onBlur: () => {
      if (pressRef.current?.kind === 'key') {
        pressRef.current = null
      }
    },
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      const started = pressRef.current
      pressRef.current = null
      if (!ready || extraDisabled || document.visibilityState === 'hidden') {
        event.preventDefault()
        return
      }
      if (event.detail >= 1) {
        if (started?.kind === 'pointer' && started.revision !== revision) {
          event.preventDefault()
          return
        }
      } else if (started?.kind === 'key' && started.revision !== revision) {
        event.preventDefault()
        return
      }
      action()
    },
  })

  return { pressButtonProps }
}
