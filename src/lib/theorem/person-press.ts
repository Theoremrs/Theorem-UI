// SOURCING: none. Single-use interaction gate for a presented card: allows one
// action per trusted person interaction inside the card's own element without
// enumerating control types.

/** How long a trusted card interaction stays usable for one action. */
const RECENT_MS = 1_000

/** How long an undoable button's countdown may finish after the person clicked it. */
const UNDO_MS = 10_000

/** Keys that only move focus or dismiss without acting: allow nothing and block nothing. */
const NAVIGATION_ONLY_KEYS = new Set([
  'Tab',
  'Escape',
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

const INPUT_EVENT_TYPES = new Set([
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'click',
  'keydown',
  'keyup',
  'change',
  'input',
  'submit',
])

export interface PressEventLike {
  readonly type?: string
  readonly isTrusted?: boolean
  readonly key?: string
  readonly repeat?: boolean
  readonly detail?: number
  readonly target?: EventTarget | null
  readonly currentTarget?: EventTarget | null
  readonly nativeEvent?: {
    readonly type?: string
    readonly isTrusted: boolean
    readonly key?: string
    readonly repeat?: boolean
    readonly detail?: number
    readonly target?: EventTarget | null
  }
}

function undoTargetOf(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null
  return target.closest('[data-aui="button"]')
}

/**
 * Single-use gate for a person's interaction inside a presented card.
 * Any trusted person-input event inside the card (pointer, key, click, change,
 * input, submit — not repeated keys or movement-only keys) allows one action.
 * Native menus and date pickers emit a fresh trusted `change` when committed,
 * and an undoable button's countdown finishes once if the person started it.
 */
export function createPressGate(now: () => number = () => performance.now()) {
  let last = Number.NEGATIVE_INFINITY
  let lastTarget: EventTarget | null = null
  let suppressedRepeat = false
  let pointerDownConsumed = false
  let clickConsumed = false
  let keyConsumed = false
  let consumedTarget: EventTarget | null = null
  let activeKind: 'pointerdown' | 'click' | 'key' | 'direct' | null = null
  let pendingUndoButton: Element | null = null
  let pendingUndoAt = Number.NEGATIVE_INFINITY

  const note = (event: PressEventLike) => {
    const native = event.nativeEvent ?? event
    const type = native.type ?? event.type
    if (!type || !INPUT_EVENT_TYPES.has(type)) return

    if (!native.isTrusted) {
      // An untrusted event never arms and must not consume a prior unrelated interaction.
      last = Number.NEGATIVE_INFINITY
      return
    }

    const target = native.target ?? event.target ?? null
    const container = event.currentTarget ?? null
    if (
      container instanceof Element &&
      target instanceof Node &&
      (target === container || !container.contains(target))
    ) {
      return
    }

    if (type === 'keydown') {
      const key = native.key ?? event.key ?? ''
      const repeat = native.repeat ?? event.repeat ?? false
      if (repeat) {
        if (key === 'Enter' || key === ' ') {
          suppressedRepeat = true
          last = Number.NEGATIVE_INFINITY
        }
        return
      }
      if (key === 'Escape') {
        pendingUndoButton = null
        pendingUndoAt = Number.NEGATIVE_INFINITY
        return
      }
      if (NAVIGATION_ONLY_KEYS.has(key)) return
      suppressedRepeat = false
      pointerDownConsumed = false
      clickConsumed = false
      keyConsumed = false
      consumedTarget = null
      activeKind = 'key'
      lastTarget = target
      last = now()
      const button = undoTargetOf(target)
      if (button) {
        if (button.getAttribute('data-aui-state') === 'pending') {
          pendingUndoButton = null
          pendingUndoAt = Number.NEGATIVE_INFINITY
        } else {
          pendingUndoButton = button
          pendingUndoAt = last
        }
      }
      return
    }

    if (type === 'keyup') {
      const key = native.key ?? event.key ?? ''
      if (NAVIGATION_ONLY_KEYS.has(key)) return
      if (
        !suppressedRepeat &&
        !keyConsumed &&
        last !== Number.NEGATIVE_INFINITY
      ) {
        lastTarget = target
        last = now()
      }
      return
    }

    if (type === 'pointerdown' || type === 'mousedown') {
      suppressedRepeat = false
      pointerDownConsumed = false
      clickConsumed = false
      keyConsumed = false
      consumedTarget = null
      activeKind = 'pointerdown'
      lastTarget = target
      last = now()
      return
    }

    if (type === 'pointerup' || type === 'mouseup') {
      if (pointerDownConsumed) return
      activeKind = 'pointerdown'
      lastTarget = target
      last = now()
      return
    }

    if (type === 'click') {
      const detail = native.detail ?? event.detail ?? 0
      if (detail === 0 && suppressedRepeat) {
        suppressedRepeat = false
        last = Number.NEGATIVE_INFINITY
        return
      }
      suppressedRepeat = false
      if (detail > 0 && pointerDownConsumed) return
      if (detail === 0 && keyConsumed && target === consumedTarget) return
      const button = undoTargetOf(target)
      if (button) {
        if (button.getAttribute('data-aui-state') === 'pending') {
          // Clicking an in-progress undo button cancels its countdown.
          pendingUndoButton = null
          pendingUndoAt = Number.NEGATIVE_INFINITY
          last = Number.NEGATIVE_INFINITY
          return
        }
        pendingUndoButton = button
        pendingUndoAt = now()
      }
      pointerDownConsumed = false
      clickConsumed = false
      keyConsumed = false
      consumedTarget = null
      activeKind = 'click'
      lastTarget = target
      last = now()
      return
    }

    // change, input, submit
    suppressedRepeat = false
    if (
      type === 'change' &&
      (pointerDownConsumed || clickConsumed || keyConsumed) &&
      consumedTarget !== null &&
      target === consumedTarget
    ) {
      return
    }
    if (
      type === 'submit' &&
      (pointerDownConsumed || clickConsumed || keyConsumed) &&
      target instanceof Element &&
      consumedTarget instanceof Node &&
      target.contains(consumedTarget)
    ) {
      return
    }
    if (type === 'change') clickConsumed = false
    activeKind = 'direct'
    lastTarget = target
    last = now()
  }

  const consume = () => {
    const current = now()
    if (current - last < RECENT_MS) {
      last = Number.NEGATIVE_INFINITY
      pendingUndoButton = null
      pendingUndoAt = Number.NEGATIVE_INFINITY
      consumedTarget = lastTarget
      if (activeKind === 'pointerdown') pointerDownConsumed = true
      else if (activeKind === 'click') clickConsumed = true
      else if (activeKind === 'key') keyConsumed = true
      activeKind = null
      return true
    }
    if (
      pendingUndoButton?.isConnected &&
      pendingUndoButton.getAttribute('data-aui-state') === 'pending' &&
      current - pendingUndoAt < UNDO_MS
    ) {
      pendingUndoButton = null
      pendingUndoAt = Number.NEGATIVE_INFINITY
      last = Number.NEGATIVE_INFINITY
      activeKind = null
      return true
    }
    return false
  }

  return {
    /** Takes a React event, or the DOM event it carries. */
    note,
    /** Consumes one trusted interaction; one interaction allows at most one action. */
    consume,
    /** Capture handlers to spread onto the card's own element. */
    handlers: {
      onPointerDownCapture: note,
      onPointerUpCapture: note,
      onClickCapture: note,
      onKeyDownCapture: note,
      onKeyUpCapture: note,
      onChangeCapture: note,
      onInputCapture: note,
      onSubmitCapture: note,
    },
  }
}
