// SOURCING: bun:test over the stage's own double-tap rule (double-tap.ts).
import { expect, test } from 'bun:test'
import { DOUBLE_TAP_MS, DOUBLE_TAP_SLOP_PX, isSecondTap } from './double-tap'

const first = { x: 100, y: 200, at: 1000 }

test('a second tap close in time and place completes a double tap', () => {
  expect(isSecondTap(first, { x: 104, y: 197, at: 1000 + 120 })).toBe(true)
  expect(isSecondTap(first, { x: 100, y: 200, at: 1000 + DOUBLE_TAP_MS })).toBe(true)
})

test('a tap with nothing before it, too late, or too far away does not', () => {
  expect(isSecondTap(null, first)).toBe(false)
  expect(isSecondTap(first, { x: 100, y: 200, at: 1000 + DOUBLE_TAP_MS + 1 })).toBe(false)
  expect(isSecondTap(first, { x: 100 + DOUBLE_TAP_SLOP_PX + 1, y: 200, at: 1100 })).toBe(false)
  expect(isSecondTap(first, { x: 100, y: 200, at: 900 })).toBe(false)
})
