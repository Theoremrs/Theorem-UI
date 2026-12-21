// SOURCING: bun:test over where a node added from outside the canvas lands.
import { expect, test } from 'bun:test'
import { clearBelow } from './place'

const SIZE = { w: 256, h: 96 }

test('with nothing in the way a node lands where it was asked for', () => {
  expect(clearBelow({ x: 10, y: 20 }, SIZE, [])).toEqual({ x: 10, y: 20 })
  // Something elsewhere on the canvas is not in the way.
  expect(
    clearBelow({ x: 10, y: 20 }, SIZE, [{ x: 900, y: 20, w: 256, h: 64 }]),
  ).toEqual({ x: 10, y: 20 })
})

test('it lands below what is in the way, and below the next thing too', () => {
  const first = { x: 0, y: 0, w: 256, h: 64 }
  const second = { x: 100, y: 96, w: 256, h: 64 }
  const at = clearBelow({ x: 40, y: 10 }, SIZE, [second, first])
  expect(at).toEqual({ x: 40, y: 96 + 64 + 32 })
  // Nothing it lands on: every box is clear of the place by the gap.
  for (const box of [first, second])
    expect(at.y >= box.y + box.h + 32 || at.y + SIZE.h + 32 <= box.y).toBe(true)
})
