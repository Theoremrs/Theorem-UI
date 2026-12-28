'use client'

import { useEffect, useRef } from 'react'
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import { useIsomorphicLayoutEffect } from '@/components/assistant-ui/utils/useIsomorphicLayoutEffect'

/** Marks a press that must not confirm anything, however long it is held. */
const INVALID = -1

/**
 * Guards an approval button against presses that began while the control was not
 * ready or on an earlier revision.
 *
 * Each way of pressing is judged on its own, so a second press made while the
 * first is still held can never vouch for it. No timer and no microtask:
 * - Pointer: a primary press (`isPrimary !== false` and primary button `0`) is
 *   recorded on pointerdown and judged on its click (`event.detail >= 1`).
 *   Non-primary pointers (such as a second touch finger) and non-primary mouse
 *   buttons neither record nor clear an in-progress primary press. Clicks that
 *   arrive with `event.detail >= 1` and no recorded pointerdown (`began === null`)
 *   — such as `<label>` clicks/taps and assistive or voice-control clicks — are
 *   allowed once the control is ready.
 * - Space: browsers click on keyup, unless keyup is cancelled. The press is
 *   recorded on keydown and judged on keyup. It may be held long enough to
 *   repeat and still acts once, on release; blur ends it.
 * - Enter: browsers click on keydown, so the click itself is judged and no
 *   record is needed. Repeats are cancelled and never act.
 * - Assistive technology clicks without a press (`event.detail === 0`) count
 *   whenever the control is ready.
 * - Refusal buttons never use this guard.
 */
export function usePressGuard(revision: number, ready: boolean) {
  /** The revision each press began on, `INVALID`, or null when not pressed. */
  const pointerRef = useRef<number | null>(null)
  const spaceRef = useRef<number | null>(null)
  const cleanupOutsideRef = useRef<(() => void) | null>(null)

  const clearOutsideListener = () => {
    cleanupOutsideRef.current?.()
    cleanupOutsideRef.current = null
  }

  useEffect(() => clearOutsideListener, [])

  useIsomorphicLayoutEffect(() => {
    if (ready) return
    if (pointerRef.current !== null) pointerRef.current = INVALID
    if (spaceRef.current !== null) spaceRef.current = INVALID
  }, [ready, revision])

  const pressButtonProps = (action: () => void, extraDisabled = false) => {
    const canPress = () =>
      ready && !extraDisabled && document.visibilityState !== 'hidden'
    return {
      disabled: extraDisabled || undefined,
      'aria-disabled': extraDisabled || !ready || undefined,
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        const { isPrimary, button } = event as Partial<
          PointerEvent<HTMLButtonElement>
        >
        // Non-primary pointers (e.g. a second touch finger) and non-primary
        // buttons must neither record nor clear an existing press.
        if (isPrimary === false) return
        if (typeof button === 'number' && button !== 0) return
        pointerRef.current = canPress() ? revision : INVALID
        clearOutsideListener()
        const targetButton = event.currentTarget
        const onWindowPointerEnd = (
          endEvent: globalThis.PointerEvent | Event,
        ) => {
          const { isPrimary: endPrimary, button: endButton } =
            endEvent as Partial<globalThis.PointerEvent>
          if (endPrimary === false) return
          if (
            endEvent.type === 'pointerup' &&
            typeof endButton === 'number' &&
            endButton !== 0
          ) {
            return
          }
          clearOutsideListener()
          const target = endEvent.target
          // Only clear on pointercancel or release on a connected node outside
          // the button; releases inside the button keep the record for onClick.
          const outside =
            target instanceof Node &&
            target.isConnected &&
            !targetButton.contains(target)
          if (endEvent.type === 'pointercancel' || outside) {
            pointerRef.current = null
          }
        }
        window.addEventListener('pointerup', onWindowPointerEnd, true)
        window.addEventListener('pointercancel', onWindowPointerEnd, true)
        cleanupOutsideRef.current = () => {
          window.removeEventListener('pointerup', onWindowPointerEnd, true)
          window.removeEventListener('pointercancel', onWindowPointerEnd, true)
        }
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === 'Enter') {
          if (event.repeat) event.preventDefault()
          return
        }
        if (!isSpace(event)) return
        const began = event.repeat ? spaceRef.current : revision
        if (canPress() && began === revision) {
          spaceRef.current = revision
          return
        }
        event.preventDefault()
        spaceRef.current = INVALID
      },
      onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (!isSpace(event)) return
        const began = spaceRef.current
        spaceRef.current = null
        if (!canPress() || began !== revision) event.preventDefault()
      },
      onBlur: () => {
        spaceRef.current = null
      },
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        let stale = false
        if (event.detail >= 1) {
          clearOutsideListener()
          const began = pointerRef.current
          pointerRef.current = null
          // Label clicks/taps and detail >= 1 assistive/voice-control clicks
          // arrive without a pointerdown on the button (began === null), so
          // only a recorded press from an earlier revision or wait is stale.
          stale = began !== null && began !== revision
        }
        if (stale || !canPress()) {
          event.preventDefault()
          return
        }
        // End any held Space press so releasing it after this activation cannot
        // fire a second time.
        spaceRef.current = null
        action()
      },
    }
  }

  return { pressButtonProps }
}

function isSpace(event: KeyboardEvent) {
  return event.key === ' ' || event.key === 'Spacebar'
}
