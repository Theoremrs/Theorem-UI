// SOURCING: the platform's navigator.userActivation, which says the person
// clicked or typed recently but not where; where and single-use consumption
// are this module's part.

/** How long after a click or key what it set off still counts as that press. */
const RECENT_MS = 1_000

const ACTION_CONTROL_SELECTOR =
  'button, a[href], [role="button"], [role="link"], [role="menuitem"], [role="option"], input[type="button"], input[type="submit"]'

interface PressEventLike {
  readonly type?: string
  readonly isTrusted?: boolean
  readonly key?: string
  readonly repeat?: boolean
  readonly detail?: number
  readonly target?: EventTarget | null
  readonly nativeEvent?: {
    readonly type?: string
    readonly isTrusted: boolean
    readonly key?: string
    readonly repeat?: boolean
    readonly detail?: number
    readonly target?: EventTarget | null
  }
}

function isActionControl(target: EventTarget | null | undefined): boolean {
  if (!(target instanceof Element)) return false
  const control = target.closest(ACTION_CONTROL_SELECTOR)
  if (!control) return false
  if (
    control instanceof HTMLButtonElement ||
    control instanceof HTMLInputElement
  ) {
    return !control.disabled
  }
  return control.getAttribute('aria-disabled') !== 'true'
}

/**
 * Checks browser user activation when the runtime supports it. Older browsers
 * without `navigator.userActivation` rely on the trusted control event alone.
 */
function hasUserActivation(): boolean {
  if (typeof navigator === 'undefined') return true
  const activation = Reflect.get(navigator, 'userActivation') as
    { isActive?: unknown } | undefined
  return activation === undefined || activation.isActive === true
}

/**
 * Single-use gate for a person's own pointer or non-repeated Enter/Space press
 * on an enabled action control inside a presented card.
 */
export function createPressGate(now: () => number = () => performance.now()) {
  let last = Number.NEGATIVE_INFINITY
  let blockedKey = false
  let consumedFromSequence: 'pointer' | 'key' | null = null
  let activeSequence: 'pointer' | 'key' | null = null
  return {
    /** Takes a React event, or the DOM event it carries. */
    note: (event: PressEventLike) => {
      const native = event.nativeEvent ?? event
      const type = native.type ?? event.type
      if (!native.isTrusted) return
      const target = native.target ?? event.target ?? null
      if (!isActionControl(target)) return
      if (type === 'keydown') {
        const key = native.key ?? event.key
        const repeat = native.repeat ?? event.repeat
        if ((key === 'Enter' || key === ' ') && !repeat) {
          blockedKey = false
          consumedFromSequence = null
          activeSequence = 'key'
          last = now()
        } else {
          blockedKey = true
          consumedFromSequence = null
          activeSequence = null
          last = Number.NEGATIVE_INFINITY
        }
        return
      }
      if (type === 'pointerdown' || type === 'mousedown') {
        blockedKey = false
        consumedFromSequence = null
        activeSequence = 'pointer'
        last = now()
        return
      }
      if (type === 'click') {
        const detail = native.detail ?? event.detail ?? 0
        if (detail > 0) {
          blockedKey = false
          if (consumedFromSequence === 'pointer') {
            consumedFromSequence = null
            activeSequence = null
            return
          }
          activeSequence = null
          last = now()
          return
        }
        if (blockedKey) {
          blockedKey = false
          activeSequence = null
          last = Number.NEGATIVE_INFINITY
          return
        }
        if (consumedFromSequence === 'key') {
          consumedFromSequence = null
          activeSequence = null
          return
        }
        activeSequence = null
        last = now()
      }
    },
    /** Consumes one recent trusted press; one press allows at most one action. */
    consume: () => {
      if (!hasUserActivation() || now() - last >= RECENT_MS) return false
      last = Number.NEGATIVE_INFINITY
      if (activeSequence) consumedFromSequence = activeSequence
      return true
    },
  }
}
