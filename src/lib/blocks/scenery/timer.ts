/**
 * Single realm-wide UI animation & `stepTimer` pump for `@theorem/scenery`.
 *
 * Satisfies TR-06 / TR-07 / SI-05:
 * - Emits `scenerystack/axon`'s `stepTimer` AT MOST ONCE per frame across all
 *   mounted Displays (so KeyboardDragListener repeat stays responsive even
 *   when the scientific/physics model is paused, and N views never step UI
 *   time N times).
 * - Never advances any `RunCoordinator` or domain simulation clock.
 * - Cancels `requestAnimationFrame` automatically when the last view disposes.
 */
import { stepTimer } from 'scenerystack/axon'
import { markInstanceDisposed, registerOwnedResource } from './registry'

export interface UiTimerHandle {
  readonly resourceId: string
  release: () => void
}

interface TimerSubscriber {
  readonly id: string
  readonly onFrame: (dt: number) => void
}

interface SharedUiTimerState {
  readonly subscribers: Map<string, TimerSubscriber>
  rafId: number | null
  lastTimestamp: number | null
  ticks: number
}

const TIMER_KEY = Symbol.for('theorem.scenery.ui-timer.v1')
const MAX_UI_DT = 0.05
const MIN_UI_DT = 1 / 240

interface TimerGlobal {
  [TIMER_KEY]?: SharedUiTimerState
}

function getTimerState(): SharedUiTimerState {
  const holder = globalThis as unknown as TimerGlobal
  if (!holder[TIMER_KEY]) {
    holder[TIMER_KEY] = {
      subscribers: new Map(),
      rafId: null,
      lastTimestamp: null,
      ticks: 0,
    }
  }
  return holder[TIMER_KEY]
}

function pumpFrame(timestamp: number): void {
  const state = getTimerState()
  if (state.subscribers.size === 0) {
    state.rafId = null
    state.lastTimestamp = null
    return
  }
  const dt =
    state.lastTimestamp === null
      ? 1 / 60
      : Math.min(MAX_UI_DT, Math.max(MIN_UI_DT, (timestamp - state.lastTimestamp) / 1000))
  state.lastTimestamp = timestamp
  state.ticks += 1

  // Advance Scenery's shared UI stepTimer ONCE per realm frame (keyboard repeat, UI animations).
  stepTimer.emit(dt)

  for (const subscriber of [...state.subscribers.values()]) {
    try {
      subscriber.onFrame(dt)
    } catch {
      // One failing view update must not starve sibling Displays' frames.
    }
  }

  if (state.subscribers.size > 0 && typeof requestAnimationFrame === 'function') {
    state.rafId = requestAnimationFrame(pumpFrame)
  } else {
    state.rafId = null
  }
}

function ensureRunning(): void {
  const state = getTimerState()
  if (state.rafId !== null || state.subscribers.size === 0) return
  if (typeof requestAnimationFrame === 'function') {
    state.lastTimestamp = null
    state.rafId = requestAnimationFrame(pumpFrame)
  }
}

export function acquireUiTimer(
  artifactId: string,
  onFrame: (dt: number) => void,
): UiTimerHandle {
  const state = getTimerState()
  const resourceId = registerOwnedResource('timer', artifactId)
  state.subscribers.set(resourceId, { id: resourceId, onFrame })
  ensureRunning()
  let released = false
  return {
    resourceId,
    release: () => {
      if (released) return
      released = true
      state.subscribers.delete(resourceId)
      markInstanceDisposed(resourceId)
      if (state.subscribers.size === 0 && state.rafId !== null) {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(state.rafId)
        }
        state.rafId = null
        state.lastTimestamp = null
      }
    },
  }
}

/** Deterministic single UI tick for tests or explicit flush (never advances model time). */
export function tickUiTimerForTest(dt = 1 / 60): void {
  const state = getTimerState()
  const clamped = Math.min(MAX_UI_DT, Math.max(MIN_UI_DT, dt))
  state.ticks += 1
  stepTimer.emit(clamped)
  for (const subscriber of [...state.subscribers.values()]) {
    subscriber.onFrame(clamped)
  }
}

export function readUiTimerStats(): {
  activeSubscribers: number
  running: boolean
  ticks: number
} {
  const state = getTimerState()
  return {
    activeSubscribers: state.subscribers.size,
    running: state.rafId !== null,
    ticks: state.ticks,
  }
}
