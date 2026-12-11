// SOURCING: none. Where a node sits and the small presentation facts kept in `node.ui`,
// which the engine stores and never reads. Everything the canvas keeps there:
//   x, y           where the node is
//   w              an input's width, once a person has dragged it wider or narrower
//   open           a node's settings are showing
//   result         { dx, dy }: where a person left a transformer's result card, relative to the
//                  transformer (absent until they move it; the canvas finds it a free spot)
//   result_hidden  the result card was put away, and stays away until asked for again
import type { JsonObject, JsonValue, Node } from './types'

export type Point = { x: number; y: number }

export function uiOf(node: Node): JsonObject {
  const ui = node.ui
  return ui && typeof ui === 'object' && !Array.isArray(ui) ? ui : {}
}

/** A node's place: its own, else a slot in a simple grid by its position in the list. */
export function positionOf(node: Node, index: number): Point {
  const ui = uiOf(node)
  if (typeof ui.x === 'number' && typeof ui.y === 'number')
    return { x: ui.x, y: ui.y }
  return { x: 40 + (index % 4) * 300, y: 40 + Math.floor(index / 4) * 280 }
}

/** `node.ui` with some fields changed. A `null` value removes the field. */
export function uiWith(node: Node, changes: JsonObject): JsonValue {
  const next: JsonObject = { ...uiOf(node) }
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) delete next[key]
    else next[key] = value
  }
  return next
}

export const uiAt = (node: Node, at: Point): JsonValue =>
  uiWith(node, { x: Math.round(at.x), y: Math.round(at.y) })

/** Top to bottom, then left to right: the order people read a canvas in. */
export function readingOrder(a: Point, b: Point): number {
  return a.y === b.y ? a.x - b.x : a.y - b.y
}

/**
 * The nearest place at or below `at` where something of `size` touches nothing in
 * `taken`, for a node added from outside the canvas, where no pointer says where.
 */
export function clearBelow(
  at: Point,
  size: { w: number; h: number },
  taken: ReadonlyArray<Point & { w: number; h: number }>,
  gap = 32,
): Point {
  let y = at.y
  // Each pass moves below one thing in the way, so it ends within the list's length.
  for (let pass = 0; pass <= taken.length; pass += 1) {
    const inWay = taken.find(
      (box) =>
        at.x < box.x + box.w + gap &&
        at.x + size.w + gap > box.x &&
        y < box.y + box.h + gap &&
        y + size.h + gap > box.y,
    )
    if (!inWay) break
    y = inWay.y + inWay.h + gap
  }
  return { x: at.x, y }
}
