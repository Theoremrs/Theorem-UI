import { useId, useLayoutEffect, useSyncExternalStore } from 'react'

/**
 * Typed menus (`/`, `[[`, `@`, `#`) share one editor, so two of them can match one line at once
 * ("@ada /" is an `@` query and a `/` query). One answers: the menu whose trigger sits nearest the caret
 * is the one the person just typed, and the others stay closed until they are the nearest.
 */
interface Slot {
  readonly claims: Map<string, number>
  readonly listeners: Set<() => void>
  version: number
}

const slots = new WeakMap<object, Slot>()

function slotOf(controller: object): Slot {
  let slot = slots.get(controller)
  if (slot === undefined) {
    slot = { claims: new Map(), listeners: new Set(), version: 0 }
    slots.set(controller, slot)
  }
  return slot
}

/**
 * Publishes this menu's claim (null: not matching) and answers whether it is the one to show. A claim is
 * where its trigger starts in the text before the caret, then the longer trigger; ties go to the earlier id.
 */
export function useMenuSlot(controller: object, claim: number | null): boolean {
  const id = useId()
  const slot = slotOf(controller)
  useLayoutEffect(() => {
    if (claim === null) slot.claims.delete(id)
    else slot.claims.set(id, claim)
    slot.version += 1
    for (const listener of slot.listeners) listener()
    return () => {
      slot.claims.delete(id)
      slot.version += 1
      for (const listener of slot.listeners) listener()
    }
  }, [claim, id, slot])
  useSyncExternalStore(
    (listener) => {
      slot.listeners.add(listener)
      return () => slot.listeners.delete(listener)
    },
    () => slot.version,
    () => slot.version,
  )
  if (claim === null) return false
  for (const [other, theirs] of slot.claims) {
    if (other === id) continue
    if (theirs > claim || (theirs === claim && other < id)) return false
  }
  return true
}
