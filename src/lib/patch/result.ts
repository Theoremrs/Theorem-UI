// SOURCING: none. What a transformer made is drawn as its own card beside the transformer. The card
// is a view of the transformer's result, not a node in the canvas data: a wire drawn from the
// card is a wire from the transformer. Where the card sits, and whether it was put away, are
// kept in the transformer's `ui`.
import { uiOf, uiWith } from './place'
import type { Point } from './place'
import type { JsonValue, Node, NodeStatus, Outputs } from './types'

const PREFIX = 'result~'

export const resultIdFor = (nodeId: string) => `${PREFIX}${nodeId}`

/** The transformer a card belongs to, or undefined when the id is an ordinary node's. */
export function ownerOfResult(id: string): string | undefined {
  return id.startsWith(PREFIX) ? id.slice(PREFIX.length) : undefined
}

/** The node an id stands for when wiring: a card stands for its transformer. */
export const wiringNodeOf = (id: string) => ownerOfResult(id) ?? id

/** The socket a transformer's link to its card lands on, and the pair used when the card sits under the transformer. */
export const RESULT_IN = 'made'
export const RESULT_IN_TOP = 'made-top'
export const MADE_BELOW = 'made-below'

export type Box = Point & { w: number; h: number }

const GAP = 56
const GAP_BELOW = 28
const CLEAR = 12

/** Where a person left the card, relative to its transformer. Undefined until they move it. */
export function keptResultOffset(node: Node): Point | undefined {
  const kept = uiOf(node).result
  if (
    kept &&
    typeof kept === 'object' &&
    !Array.isArray(kept) &&
    typeof kept.dx === 'number' &&
    typeof kept.dy === 'number'
  )
    return { x: kept.dx, y: kept.dy }
  return undefined
}

const hits = (a: Box, b: Box) =>
  a.x < b.x + b.w + CLEAR &&
  b.x < a.x + a.w + CLEAR &&
  a.y < b.y + b.h + CLEAR &&
  b.y < a.y + a.h + CLEAR

/**
 * Where a card goes when nobody has placed it: beside its transformer, or, when something is
 * already there (the next transformer in a row, usually), under the transformer where there is room.
 */
export function freeResultOffset(
  owner: Box,
  card: { w: number; h: number },
  taken: ReadonlyArray<Box>,
): Point {
  const free = (offset: Point) => {
    const box = { x: owner.x + offset.x, y: owner.y + offset.y, ...card }
    return !taken.some((other) => hits(box, other))
  }
  const beside = { x: owner.w + GAP, y: 0 }
  if (free(beside)) return beside
  const under = { x: 0, y: owner.h + GAP_BELOW }
  for (let tries = 0, y = under.y; tries < 16; tries++, y += 80)
    if (free({ x: 0, y })) return { x: 0, y }
  return under
}

/** Is a card at this offset under its transformer (rather than beside it)? */
export const resultIsUnder = (offset: Point, ownerWidth: number) =>
  offset.x < ownerWidth && offset.y > 24

export const uiWithResultOffset = (node: Node, offset: Point): JsonValue =>
  uiWith(node, {
    result: { dx: Math.round(offset.x), dy: Math.round(offset.y) },
  })

/** Items worth a card: at least one output with something in it. */
export function resultItems(status: NodeStatus | undefined): Outputs | undefined {
  const outputs = status?.outputs
  if (!outputs) return undefined
  return Object.values(outputs).some((bundle) => bundle.length > 0)
    ? outputs
    : undefined
}

/**
 * A card that was put away stays away, whatever the transformer makes next, until it is asked
 * for again from the transformer.
 */
export function resultPutAway(node: Node) {
  const hidden = uiOf(node).result_hidden
  return hidden === true || typeof hidden === 'string'
}

export const uiPuttingResultAway = (node: Node): JsonValue =>
  uiWith(node, { result_hidden: true })

export const uiShowingResult = (node: Node): JsonValue =>
  uiWith(node, { result_hidden: null })
