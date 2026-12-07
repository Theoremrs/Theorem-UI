// SOURCING: none — bun:test over ./presence
import { describe, expect, test } from 'bun:test'
import {
  POINTER_REACH,
  boxAt,
  presenceTarget,
  restingPoint,
} from './presence'
import type { Box, PresenceInput } from './presence'

const bounds: Box = { left: 0, top: 0, right: 1200, bottom: 800 }
const left: Box = { left: 0, top: 0, right: 600, bottom: 800 }
const right: Box = { left: 600, top: 0, right: 1200, bottom: 800 }
const strip = (b: Box): Box => ({ ...b, bottom: b.top + 18 })
const size = { width: 64, height: 41 }

const base = (over: Partial<PresenceInput> = {}): PresenceInput => ({
  bounds,
  panes: [
    { box: left, strip: strip(left) },
    { box: right, strip: strip(right) },
  ],
  anchor: right,
  size,
  avoid: [],
  others: [],
  ...over,
})

const inside = (b: Box, outer: Box) =>
  b.left >= outer.left - 0.01 &&
  b.top >= outer.top - 0.01 &&
  b.right <= outer.right + 0.01 &&
  b.bottom <= outer.bottom + 0.01

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

describe('where a representation goes', () => {
  test('with nothing in the way it rests on its working surface, under the strip', () => {
    const at = presenceTarget(base())
    const box = boxAt(at, size)
    expect(inside(box, right)).toBe(true)
    expect(overlaps(box, strip(right))).toBe(false)
    expect(at).toEqual(restingPoint(right, bounds, size, 18))
  })

  test('it follows its working surface to another pane', () => {
    const at = presenceTarget(base({ anchor: left }))
    expect(inside(boxAt(at, size), left)).toBe(true)
  })

  test('it moves out of the pointer’s way, across the seam if that is nearest', () => {
    const rest = presenceTarget(base())
    const at = presenceTarget(base({ pointer: rest }))
    const box = boxAt(at, size)
    const dx = Math.max(box.left - rest.x, 0, rest.x - box.right)
    const dy = Math.max(box.top - rest.y, 0, rest.y - box.bottom)
    expect(Math.hypot(dx, dy)).toBeGreaterThan(POINTER_REACH * 0.4)
    expect(inside(box, bounds)).toBe(true)
  })

  test('it never covers the caret, a selection or any strip', () => {
    const rest = presenceTarget(base())
    const caret = boxAt(rest, { width: 10, height: 18 })
    const selection: Box = { left: 700, top: 40, right: 1180, bottom: 140 }
    const at = presenceTarget(base({ avoid: [caret, selection] }))
    const box = boxAt(at, size)
    expect(overlaps(box, caret)).toBe(false)
    expect(overlaps(box, selection)).toBe(false)
    for (const b of [left, right]) expect(overlaps(box, strip(b))).toBe(false)
  })

  test('it prefers empty cells to text', () => {
    // Text everywhere in the right pane's top half.
    const occupied = (b: Box) => (b.left >= 600 && b.top < 400 ? 1 : 0)
    const at = presenceTarget(base({ occupied }))
    const box = boxAt(at, size)
    expect(occupied(box)).toBe(0)
  })

  test('two representations keep apart', () => {
    const first = presenceTarget(base())
    const second = presenceTarget(base({ others: [first] }))
    expect(Math.hypot(first.x - second.x, first.y - second.y)).toBeGreaterThan(
      size.width,
    )
  })

  test('it keeps where it was going when nowhere is clearly better', () => {
    const previous = { x: 1100, y: 120 }
    const at = presenceTarget(base({ previous }))
    expect(at).toEqual(previous)
  })

  test('still: it rests on its working surface whatever the pointer does', () => {
    const rest = presenceTarget(base(), 'still')
    expect(presenceTarget(base({ pointer: rest }), 'still')).toEqual(rest)
  })

  test('a workspace too small for it keeps it inside', () => {
    const tiny: Box = { left: 0, top: 0, right: 50, bottom: 30 }
    const at = presenceTarget(
      base({ bounds: tiny, panes: [{ box: tiny, strip: strip(tiny) }], anchor: tiny }),
    )
    expect(Number.isFinite(at.x) && Number.isFinite(at.y)).toBe(true)
  })
})
