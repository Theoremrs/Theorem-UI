// SOURCING: none: the adapters that turn a device into a gesture (SPEC 4.3,
// TR-02). A pointer drag binds pointer capture to the surface it was taken on and
// opens one gesture; every move updates it in the operation's own units; the
// release commits it. Losing the pointer, the surface, the focus or the
// connection ends it as a cancellation, so no capture is left held and no
// half-made object stays behind. An arrow key is the same operation with a
// precise step — one key press, one semantic call.
//
// These adapters own no state of their own: they read the object where it is,
// ask the caller's own functions what a screen position means and whether it is
// on the object, and dispatch through the construction's one validated path.
import { beginGesture } from './gesture'
import type { Gesture } from './gesture'
import type { Construction } from './construction'
import { refuse } from './refusal'
import type { ObjectRef } from './types'

/**
 * A surface that may hold the pointer capture: every browser surface does, and a
 * test's own element may not, so both are read through the same optional pair.
 */
interface CaptureSurface {
  setPointerCapture?: (pointerId: number) => void
  releasePointerCapture?: (pointerId: number) => void
}

/** A point on the page, in client coordinates. */
export interface PointerPoint {
  x: number
  y: number
}

/** What a pointer drag is bound to, and what the view says a pointer means. */
export interface DragOptions<TArgs = unknown> {
  construction: Construction
  /** The operation a drag reaches: the same one a key and an agent reach. */
  operation: string
  /** The object it acts on, by durable identity. */
  target: string
  /** The surface the drag is taken on: the pointer is captured to it. */
  surface: HTMLElement
  /**
   * What this pointer position means, in the operation's own units. `where.box`
   * is the surface's box at the moment of the event, and `where.state` the
   * object as it stands.
   */
  toArgs: (
    pointer: PointerPoint,
    where: { box: DOMRect; state: unknown },
  ) => TArgs
  /** Whether the pointer is on the object: the hit test and its tolerance, in the view's terms. */
  grab: (at: TArgs, state: unknown) => boolean
  /** Which entry path this is; a touch surface says `touch`. */
  entry?: 'pointer' | 'touch'
  /**
   * Told the gesture this drag opened, once per change: when it opens, after
   * every update it applied, and when it ends. A view that projects the
   * transaction into what an object LOOKS like (`feedback/grabbable.ts`) reads
   * it from here, so the picture and the act are one event rather than two.
   */
  watch?: (gesture: Gesture<TArgs>) => void
  /** Where focus, escape and the connection are watched. The page, by default. */
  view?: Window
}

/** A bound drag. `stop` takes the listeners off and cancels a gesture left open. */
export interface Drag {
  /** The updates and the commit so far, so a test (or a caller) can wait for them in order. */
  settled: () => Promise<void>
  stop: () => void
}

/**
 * Binds one pointer drag: a press on the object opens a gesture, moves update
 * it, letting go commits it. Escape, a cancelled pointer, a lost capture, a
 * lost surface, a lost focus or a lost connection cancels it.
 */
export function attachDrag<TArgs>(options: DragOptions<TArgs>): Drag {
  const view = options.view ?? window
  const entry = options.entry ?? 'pointer'
  const surface: CaptureSurface = options.surface
  const definition = options.construction.object(options.target)?.definition
  if (!definition)
    throw refuse(
      'unknown-target',
      `There is no object ${options.target} to take a drag on.`,
    )
  const target: ObjectRef = { id: options.target, definition }
  let open: Gesture<TArgs> | undefined
  let pointer: number | undefined
  let queue: Promise<void> = Promise.resolve()

  /** Runs one piece of work after the ones before it, so samples stay in order. */
  const later = (work: () => Promise<unknown>) => {
    queue = queue.then(work, work).then(
      () => undefined,
      () => undefined,
    )
  }

  const argsAt = (event: PointerEvent): TArgs =>
    options.toArgs(
      { x: event.clientX, y: event.clientY },
      {
        box: options.surface.getBoundingClientRect(),
        state: options.construction.object(options.target)?.state,
      },
    )

  const cancel = (
    reason:
      | 'escape'
      | 'pointer-cancel'
      | 'focus-lost'
      | 'surface-removed'
      | 'disconnected',
  ) => {
    if (!open) return
    const gesture = open
    open = undefined
    gesture.cancel(reason)
    options.watch?.(gesture)
  }

  const down = (event: PointerEvent) => {
    if (open || (event.button !== 0 && event.pointerType !== 'touch')) return
    const at = argsAt(event)
    const state = options.construction.object(options.target)?.state
    if (!options.grab(at, state)) return
    pointer = event.pointerId
    // The surface captures the pointer, so a move off it still arrives here;
    // the gesture is what gives the capture back, exactly once.
    surface.setPointerCapture?.(event.pointerId)
    const gesture = beginGesture({
      construction: options.construction,
      operation: options.operation,
      target,
      entry,
      args: at,
      release: () => {
        if (pointer === undefined) return
        surface.releasePointerCapture?.(pointer)
        pointer = undefined
      },
    })
    open = gesture
    options.watch?.(gesture)
  }

  const move = (event: PointerEvent) => {
    if (!open || event.pointerId !== pointer) return
    // The page took the surface away under the person's finger.
    if (!options.surface.isConnected) {
      cancel('surface-removed')
      return
    }
    const gesture = open
    const at = argsAt(event)
    later(() =>
      gesture.update(at).then(() => {
        options.watch?.(gesture)
      }),
    )
  }

  const up = (event: PointerEvent) => {
    if (!open || event.pointerId !== pointer) return
    const gesture = open
    open = undefined
    later(() =>
      gesture.commit().then(() => {
        options.watch?.(gesture)
      }),
    )
  }

  const cancelled = (event: PointerEvent) => {
    if (event.pointerId === pointer) cancel('pointer-cancel')
  }
  const lostCapture = (event: PointerEvent) => {
    if (event.pointerId === pointer) cancel('pointer-cancel')
  }
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape') cancel('escape')
  }
  const focusLost = () => cancel('focus-lost')
  const disconnected = () => cancel('disconnected')

  options.surface.addEventListener('pointerdown', down)
  options.surface.addEventListener('pointermove', move)
  options.surface.addEventListener('pointerup', up)
  options.surface.addEventListener('pointercancel', cancelled)
  options.surface.addEventListener('lostpointercapture', lostCapture)
  view.addEventListener('keydown', key)
  view.addEventListener('blur', focusLost)
  view.addEventListener('offline', disconnected)
  view.addEventListener('pagehide', disconnected)

  return {
    settled: () => queue,
    stop() {
      options.surface.removeEventListener('pointerdown', down)
      options.surface.removeEventListener('pointermove', move)
      options.surface.removeEventListener('pointerup', up)
      options.surface.removeEventListener('pointercancel', cancelled)
      options.surface.removeEventListener('lostpointercapture', lostCapture)
      view.removeEventListener('keydown', key)
      view.removeEventListener('blur', focusLost)
      view.removeEventListener('offline', disconnected)
      view.removeEventListener('pagehide', disconnected)
      cancel('surface-removed')
    },
  }
}

/** What a set of arrow keys asks for, in the operation's own units. */
export interface NudgeOptions {
  construction: Construction
  /** The operation a key reaches: the same one a drag and an agent reach. */
  operation: string
  target: string
  /** What one arrow press is worth, in the operation's unit. */
  step: number
  /** What a modified arrow press is worth (Shift, and a page's own key). */
  coarse: number
  /**
   * The arguments one arrow press means, from the object as it stands and the
   * step: the domain's own rule, so a key cannot invent a value the model has
   * no meaning for.
   */
  argsFor: (state: unknown, delta: PointerPoint) => unknown
  /** Where the keys are listened for. The page, by default. */
  view?: Window
}

/** A bound keyboard. `stop` takes the listener off. */
export interface Keys {
  settled: () => Promise<void>
  stop: () => void
}

/**
 * The step an arrow key is, in the workspace's own axes (`y` grows up): the
 * page's down arrow is the model's negative `y`.
 */
export function arrowStep(
  event: { key: string; shiftKey?: boolean },
  step: number,
  coarse: number,
): PointerPoint | undefined {
  const amount = event.shiftKey ? coarse : step
  switch (event.key) {
    case 'ArrowLeft':
      return { x: -amount, y: 0 }
    case 'ArrowRight':
      return { x: amount, y: 0 }
    case 'ArrowUp':
      return { x: 0, y: amount }
    case 'ArrowDown':
      return { x: 0, y: -amount }
    default:
      return undefined
  }
}

/**
 * Binds arrow keys: one press is one call of the operation, at a precise step.
 * Each press is its own edit, so each is one undo — a key is a deliberate act,
 * not a frame of a drag.
 */
export function attachNudge(options: NudgeOptions): Keys {
  const view = options.view ?? window
  const definition = options.construction.object(options.target)?.definition
  if (!definition)
    throw refuse(
      'unknown-target',
      `There is no object ${options.target} to nudge.`,
    )
  const target: ObjectRef = { id: options.target, definition }
  let queue: Promise<void> = Promise.resolve()

  const key = (event: KeyboardEvent) => {
    const delta = arrowStep(event, options.step, options.coarse)
    if (!delta) return
    event.preventDefault()
    queue = queue
      .then(() => {
        // Read where the mass is when this press is applied, not when the key
        // went down: two quick presses are two steps, not one request twice.
        const state = options.construction.object(options.target)?.state
        return options.construction.dispatch(options.operation, {
          target,
          args: options.argsFor(state, delta),
          entry: 'keyboard',
        })
      })
      .then(
        () => undefined,
        () => undefined,
      )
  }

  view.addEventListener('keydown', key)
  return {
    settled: () => queue,
    stop: () => view.removeEventListener('keydown', key),
  }
}
