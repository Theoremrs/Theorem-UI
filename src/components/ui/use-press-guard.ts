'use client'

import { useRef } from 'react'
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
 * - Mouse, pen and touch can each have a primary pointer at once. Match
 *   native clicks by id. Older Firefox and Safari send MouseEvents instead:
 *   an ambiguous click cannot act while any stale press remains, or erase
 *   a press that has not yet been released. A drag off the button may leave
 *   a stale record until the next primary down of that type.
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
  /** Each press keeps its starting revision or INVALID until it ends. */
  const pointers = useRef(
    new Map<number, { type: string; revision: number; released: boolean }>(),
  )
  const spaceRef = useRef<number | null>(null)

  useIsomorphicLayoutEffect(() => {
    if (ready) return
    for (const press of pointers.current.values()) press.revision = INVALID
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
        // Only one primary per type. Retire a drag that ended elsewhere,
        // including touches whose next contact gets a new id.
        for (const [id, press] of pointers.current) {
          if (event.pointerType && press.type === event.pointerType)
            pointers.current.delete(id)
        }
        pointers.current.set(event.pointerId, {
          type: event.pointerType,
          revision: canPress() ? revision : INVALID,
          released: false,
        })
      },
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.isPrimary === false || event.button !== 0) return
        const press = pointers.current.get(event.pointerId)
        if (press) press.released = true
      },
      onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.isPrimary !== false) pointers.current.delete(event.pointerId)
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
          const presses = pointers.current
          const { pointerId } =
            event.nativeEvent as Partial<globalThis.PointerEvent>
          const match =
            pointerId === undefined ? undefined : presses.get(pointerId)
          if (match && pointerId !== undefined) {
            stale = match.revision !== revision
            presses.delete(pointerId)
          } else {
            // A label or assistive click may have no corresponding down.
            // Never guess which still-held pointer an anonymous click ended.
            const released = []
            for (const [id, press] of presses) {
              if (press.revision !== revision) stale = true
              if (
                pointerId === undefined &&
                (press.released || id === undefined)
              )
                released.push(id)
            }
            if (released.length === 1) presses.delete(released[0]!)
          }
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
