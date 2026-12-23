// SOURCING: No upstream fit. The 3D view's labels are projected DOM nodes, not three.js
// sprites, so @xyflow/react's and three's label helpers do not apply; this is the small
// greedy placement (clamp to the viewport, step clear of placed labels) and the orbit
// pitch floor the Space 3D view uses, kept pure so they are unit tested.

/** Lowest orbit pitch a drag reaches: above it the ground grid stays readable. */
export const MIN_ORBIT_PITCH_DEG = 10
export const MAX_ORBIT_PITCH_DEG = 89

/**
 * Pitch after an orbit drag. A drag cannot take the camera below the floor, but a camera
 * already below it (a Front or Side view) is not snapped up, only kept from going lower.
 */
export function clampOrbitPitch(previousDeg: number, nextDeg: number): number {
  const floor = Math.min(MIN_ORBIT_PITCH_DEG, previousDeg)
  return Math.min(MAX_ORBIT_PITCH_DEG, Math.max(floor, nextDeg))
}

export type LabelRect = {
  left: number
  top: number
  width: number
  height: number
}

export type ProjectedLabelItem = {
  id: string
  anchorX: number
  anchorY: number
  width: number
  height: number
  /** `above`: the label's bottom edge sits on the anchor. `center`: centered on it. */
  align: 'above' | 'center'
  /** Higher places first and keeps its spot (the selection). */
  priority: number
}

const overlaps = (a: LabelRect, b: LabelRect, gap: number) =>
  a.left < b.left + b.width + gap &&
  b.left < a.left + a.width + gap &&
  a.top < b.top + b.height + gap &&
  b.top < a.top + a.height + gap

const clamp = (value: number, min: number, max: number) =>
  max < min ? min : Math.min(max, Math.max(min, value))

/**
 * Places projected labels inside `bounds`, moving each one up or down from its anchor
 * until it clears the labels placed before it and the `obstacles` (the toolbar).
 * When nothing clears, the label keeps its clamped anchor spot.
 */
export function layoutProjectedLabels(
  items: readonly ProjectedLabelItem[],
  bounds: { width: number; height: number },
  obstacles: readonly LabelRect[] = [],
  margin = 4,
  gap = 2,
): Map<string, LabelRect> {
  const order = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.priority - a.item.priority || a.index - b.index)
  const placed: LabelRect[] = [...obstacles]
  const result = new Map<string, LabelRect>()
  for (const { item } of order) {
    const baseLeft = item.anchorX - item.width / 2
    const baseTop =
      item.align === 'above'
        ? item.anchorY - item.height
        : item.anchorY - item.height / 2
    const left = clamp(baseLeft, margin, bounds.width - item.width - margin)
    const at = (dy: number): LabelRect => ({
      left,
      top: clamp(baseTop + dy, margin, bounds.height - item.height - margin),
      width: item.width,
      height: item.height,
    })
    const step = item.height + gap
    let chosen = at(0)
    for (const k of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
      const candidate = at(k * step)
      if (!placed.some((p) => overlaps(candidate, p, gap))) {
        chosen = candidate
        break
      }
    }
    placed.push(chosen)
    result.set(item.id, chosen)
  }
  return result
}
