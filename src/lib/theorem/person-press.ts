// SOURCING: none. Single-use interaction gate for a presented card: allows one
// action only while a trusted person event inside the card is being delivered.

const ACCEPTED = new Set([
  'click',
  'change',
  'input',
  'submit',
  'pointerup',
  'keydown',
  'keyup',
])
const IGNORED_KEYS = new Set([
  'Tab',
  'Escape',
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
])
const ARROW_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])
const EDIT_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'Backspace',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])
const NON_TEXT_TYPES = new Set([
  'button',
  'checkbox',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

interface NativePressEventLike {
  readonly type?: string
  readonly isTrusted: boolean
  readonly key?: string
  readonly repeat?: boolean
  readonly altKey?: boolean
  readonly ctrlKey?: boolean
  readonly metaKey?: boolean
  readonly eventPhase?: number
  readonly target?: EventTarget | null
}

export interface PressEventLike extends Partial<NativePressEventLike> {
  readonly currentTarget?: EventTarget | null
  readonly nativeEvent?: NativePressEventLike
}

function isEditableInput(target: EventTarget | null): target is Element {
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && !NON_TEXT_TYPES.has(target.type))
  )
}

/**
 * Single-use gate for a person's interaction inside a presented card.
 * Allows at most one action while a trusted person event inside the card is
 * actively being delivered (`eventPhase !== 0`), with no wall-clock window.
 */
export function createPressGate() {
  let activeEvent: NativePressEventLike | null = null
  let taskConsumed = false
  let resetScheduled = false
  const editedTargets = new WeakSet<EventTarget>()

  const blockTask = () => {
    taskConsumed = true
    if (resetScheduled) return
    resetScheduled = true
    setTimeout(() => {
      taskConsumed = false
      resetScheduled = false
    }, 0)
  }

  const note = (event: PressEventLike) => {
    const native = (event.nativeEvent ?? event) as NativePressEventLike
    const type = native.type ?? event.type
    if (!type) return
    if (!native.isTrusted) {
      activeEvent = null
      return
    }
    const target = native.target ?? event.target ?? null
    const container = event.currentTarget ?? null
    if (
      container instanceof Element &&
      (!(target instanceof Node) ||
        target === container ||
        !container.contains(target))
    ) {
      return
    }
    if (type === 'paste' || type === 'cut') {
      if (isEditableInput(target)) editedTargets.add(target)
      return
    }
    if (type === 'blur' || type === 'focusout') {
      if (target && editedTargets.has(target)) {
        editedTargets.delete(target)
        if (!taskConsumed) activeEvent = native
      }
      return
    }
    if (!ACCEPTED.has(type)) return

    if (type === 'keydown') {
      const key = native.key ?? event.key ?? ''
      if (native.repeat ?? event.repeat) {
        if (key === 'Enter' || key === ' ') {
          activeEvent = null
          blockTask()
        }
        return
      }
      if (IGNORED_KEYS.has(key)) return
      const modified =
        (native.altKey ?? event.altKey) ||
        (native.ctrlKey ?? event.ctrlKey) ||
        (native.metaKey ?? event.metaKey)
      if (
        !modified &&
        (key.length === 1 || EDIT_KEYS.has(key)) &&
        isEditableInput(target)
      ) {
        editedTargets.add(target)
      }
      if (ARROW_KEYS.has(key)) return
    } else if (type === 'keyup') {
      if (IGNORED_KEYS.has(native.key ?? event.key ?? '')) return
    } else if (type === 'input' && isEditableInput(target)) {
      editedTargets.add(target)
    }

    if (!taskConsumed) activeEvent = native
  }

  const consume = () => {
    if (taskConsumed || !activeEvent || !activeEvent.eventPhase) return false
    if (activeEvent.target) editedTargets.delete(activeEvent.target)
    activeEvent = null
    blockTask()
    return true
  }

  return {
    /** Takes a React event, or the DOM event it carries. */
    note,
    /** Consumes one active trusted event; refuses further actions in this task. */
    consume,
    /** Capture handlers to spread onto the card's own element. */
    handlers: {
      onClickCapture: note,
      onChangeCapture: note,
      onInputCapture: note,
      onSubmitCapture: note,
      onPointerUpCapture: note,
      onKeyDownCapture: note,
      onKeyUpCapture: note,
      onBlurCapture: note,
      onPasteCapture: note,
      onCutCapture: note,
    },
  }
}

export type PressGate = ReturnType<typeof createPressGate>
