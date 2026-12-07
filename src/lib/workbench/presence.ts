// SOURCING: hand-roll. A soft-constraint placement over a sampled grid of candidate points: each candidate's cost sums a weak pull toward the representation's working surface, strong pushes away from the pointer, the caret and selection, the pane strips (tabs and pane controls) and other representations, a preference for empty cells, and a little stickiness so it does not dither. The spatial behaviour SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §6.3 asks for ("a weak attraction toward its working surface while avoiding selected text, active input, and other occupied regions"); the motion between the points it picks is the face's own (components/face/driver.ts and lib/face/body, Rapier). Nothing here reads or owns the terminals: it is given the layout the dock drew and what the page knows of the pointer and the caret.

/** A rectangle in CSS pixels, relative to the workspace's grid. */
export type Box = { left: number; top: number; right: number; bottom: number }
export type Point = { x: number; y: number }
export type Size = { width: number; height: number }

/**
 * How a representation moves: `free` follows the soft constraints, `still` rests at its working
 * surface and moves only when the layout does, `hidden` is not shown at all.
 */
export type PresenceMode = 'free' | 'still' | 'hidden'

export const PRESENCE_MODES: readonly PresenceMode[] = ['free', 'still', 'hidden']

export type PresenceInput = {
  /** The workspace the representation may move in. */
  bounds: Box
  /** The panes as drawn: their strips are never covered. */
  panes: ReadonlyArray<{ box: Box; strip: Box }>
  /** Its working surface: the pane it is drawn toward. None: the bounds' corner. */
  anchor?: Box
  /** The representation's size. */
  size: Size
  /** The pointer over the workspace, when it is there. */
  pointer?: Point
  /** Places it must stay off: the caret and the input around it, a selection, a drag. */
  avoid: ReadonlyArray<Box>
  /** Where the other representations are going. */
  others: ReadonlyArray<Point>
  /** How much of a candidate's area holds text, 0 to 1. Absent: every cell is empty. */
  occupied?: (box: Box) => number
  /** Where it was going: it keeps that unless somewhere is clearly better. */
  previous?: Point
}

/** The weights of the soft constraints; their ratios are what matter. */
export const PRESENCE_WEIGHTS = {
  /** Toward its working surface's resting corner, per workspace diagonal. */
  anchor: 3,
  /** Away from the pointer inside POINTER_REACH. */
  pointer: 40,
  /** Off the caret, the input and a selection. */
  avoid: 200,
  /** Off a pane's strip, where its tabs and controls are. */
  strip: 60,
  /** Away from another representation. */
  others: 30,
  /** Off text, per fraction of its area that holds some. */
  occupied: 8,
  /** Toward where it was going, per workspace diagonal. */
  stay: 1,
} as const

/** How near the pointer has to come before it moves away, in CSS pixels. */
export const POINTER_REACH = 140
/** The clearance kept around the caret, the input and a selection. */
export const AVOID_CLEARANCE = 12
/** How much better somewhere else must be before it leaves where it was going. */
const HYSTERESIS = 0.6

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

const grow = (b: Box, by: number): Box => ({
  left: b.left - by,
  top: b.top - by,
  right: b.right + by,
  bottom: b.bottom + by,
})

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** The box a representation of `size` occupies centred at `at`. */
export const boxAt = (at: Point, size: Size): Box => ({
  left: at.x - size.width / 2,
  top: at.y - size.height / 2,
  right: at.x + size.width / 2,
  bottom: at.y + size.height / 2,
})

/**
 * Where it rests on its working surface: inside the pane's top right, just under the strip, clear
 * of the pane's edge. A corner is where a person's eye least often is in a terminal (text starts
 * at the left and the prompt at the bottom).
 */
export function restingPoint(
  anchor: Box | undefined,
  bounds: Box,
  size: Size,
  stripHeight = 0,
): Point {
  const box = anchor ?? bounds
  const inset = 10
  return clampInto(
    {
      x: box.right - inset - size.width / 2,
      y: box.top + stripHeight + inset + size.height / 2,
    },
    box,
    size,
  )
}

/** Keep a centre where the whole box is inside `within`. */
export function clampInto(at: Point, within: Box, size: Size): Point {
  const half = { x: size.width / 2, y: size.height / 2 }
  const x = Math.min(
    Math.max(at.x, within.left + half.x),
    Math.max(within.left + half.x, within.right - half.x),
  )
  const y = Math.min(
    Math.max(at.y, within.top + half.y),
    Math.max(within.top + half.y, within.bottom - half.y),
  )
  return { x, y }
}

/** What being centred at `at` costs: lower is better. */
export function presenceCost(input: PresenceInput, at: Point): number {
  const { bounds, size } = input
  const w = PRESENCE_WEIGHTS
  const diagonal = Math.max(
    1,
    Math.hypot(bounds.right - bounds.left, bounds.bottom - bounds.top),
  )
  const box = boxAt(at, size)
  const anchorPane = input.panes.find(
    (pane) => input.anchor && sameBox(pane.box, input.anchor),
  )
  const strip = anchorPane ? anchorPane.strip.bottom - anchorPane.strip.top : 0
  const rest = restingPoint(input.anchor, bounds, size, strip)
  let cost = (w.anchor * distance(at, rest)) / diagonal

  if (input.pointer) {
    // Measured from the nearest point of its box, so a large face moves away as soon as a small one would.
    const dx = Math.max(box.left - input.pointer.x, 0, input.pointer.x - box.right)
    const dy = Math.max(box.top - input.pointer.y, 0, input.pointer.y - box.bottom)
    const near = Math.hypot(dx, dy)
    if (near < POINTER_REACH) cost += w.pointer * (1 - near / POINTER_REACH) ** 2
  }
  for (const place of input.avoid)
    if (overlaps(box, grow(place, AVOID_CLEARANCE))) cost += w.avoid
  for (const pane of input.panes)
    if (overlaps(box, pane.strip)) cost += w.strip
  for (const other of input.others) {
    const apart = distance(at, other) / Math.max(1, size.width * 1.5)
    if (apart < 1) cost += w.others * (1 - apart) ** 2
  }
  if (input.occupied) cost += w.occupied * input.occupied(box)
  if (input.previous) cost += (w.stay * distance(at, input.previous)) / diagonal
  return cost
}

const sameBox = (a: Box, b: Box) =>
  a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom

/**
 * Where a representation goes next. `still` rests on its working surface; `free` weighs the soft
 * constraints over candidate points across the whole workspace, so it may cross pane boundaries,
 * and keeps where it was going unless somewhere else is clearly better.
 */
export function presenceTarget(
  input: PresenceInput,
  mode: Exclude<PresenceMode, 'hidden'> = 'free',
): Point {
  const { bounds, size } = input
  const anchorPane = input.panes.find(
    (pane) => input.anchor && sameBox(pane.box, input.anchor),
  )
  const strip = anchorPane ? anchorPane.strip.bottom - anchorPane.strip.top : 0
  const rest = restingPoint(input.anchor, bounds, size, strip)
  if (mode === 'still') return rest

  const step = Math.max(16, Math.min(size.width, size.height))
  let best = rest
  let bestCost = presenceCost(input, rest)
  for (let y = bounds.top + size.height / 2; y <= bounds.bottom - size.height / 2; y += step)
    for (let x = bounds.left + size.width / 2; x <= bounds.right - size.width / 2; x += step) {
      const at = { x, y }
      const cost = presenceCost(input, at)
      if (cost < bestCost) {
        best = at
        bestCost = cost
      }
    }
  if (input.previous) {
    const kept = clampInto(input.previous, bounds, size)
    if (presenceCost(input, kept) <= bestCost + HYSTERESIS) return kept
  }
  return best
}
