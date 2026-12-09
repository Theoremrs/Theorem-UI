// SOURCING: hand-rolled. Touch browsers turn two taps into `dblclick` only
// sometimes (zoom handling, emulation, frames), and no dependency in this tree
// recognises a double tap; the stage needs one rule it owns, from pointer
// events it already receives.

/** One finger lifted from the stage: where, and when (event time, ms). */
export interface StageTap {
  readonly x: number
  readonly y: number
  readonly at: number
}

/** The second tap must follow within this long of the first. */
export const DOUBLE_TAP_MS = 350
/** And land within this distance of it, in CSS pixels. */
export const DOUBLE_TAP_SLOP_PX = 24

/** True when `next` completes a double tap begun by `previous`. */
export function isSecondTap(previous: StageTap | null, next: StageTap): boolean {
  if (!previous) return false
  const elapsed = next.at - previous.at
  if (elapsed < 0 || elapsed > DOUBLE_TAP_MS) return false
  return Math.hypot(next.x - previous.x, next.y - previous.y) <= DOUBLE_TAP_SLOP_PX
}
