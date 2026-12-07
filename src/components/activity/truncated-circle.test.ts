import { describe, expect, test } from 'bun:test'
import {
  DRAWER_TRUNCATED_CIRCLE_CUT_PX,
  TRUNCATED_CIRCLE_CUT_PX,
  TRUNCATED_CIRCLE_RADIUS_RATIO,
  truncatedCirclePath,
} from './truncated-circle'

describe('truncatedCirclePath', () => {
  test('returns undefined for zero or negative dimensions', () => {
    expect(truncatedCirclePath(0, 40)).toBeUndefined()
    expect(truncatedCirclePath(288, 0)).toBeUndefined()
    expect(truncatedCirclePath(-10, 40)).toBeUndefined()
  })

  test('builds a closed 4-arc softened truncated-circle path with quadratic shoulder transitions', () => {
    const path = truncatedCirclePath(288, 36)
    expect(path).toBeDefined()
    expect(path).toStartWith('path("M ')
    expect(path).toEndWith(' Z")')

    const expectedR =
      Math.round(TRUNCATED_CIRCLE_CUT_PX * TRUNCATED_CIRCLE_RADIUS_RATIO * 100) /
      100
    expect(expectedR).toBeGreaterThan(TRUNCATED_CIRCLE_CUT_PX)
    // 4 circular corner arcs of radius R > cut
    const arcs = path!.match(new RegExp(`A ${expectedR} ${expectedR} 0 0 1`, 'g'))
    expect(arcs?.length).toBe(4)
    // 8 quadratic Bézier shoulder transitions softening each truncation vertex
    const quads = path!.match(/ Q /g)
    expect(quads?.length).toBe(8)
  })

  test('supports larger drawer corner cuts cleanly', () => {
    const path = truncatedCirclePath(620, 780, DRAWER_TRUNCATED_CIRCLE_CUT_PX)
    expect(path).toBeDefined()
    const expectedR =
      Math.round(
        DRAWER_TRUNCATED_CIRCLE_CUT_PX * TRUNCATED_CIRCLE_RADIUS_RATIO * 100,
      ) / 100
    const arcs = path!.match(new RegExp(`A ${expectedR} ${expectedR} 0 0 1`, 'g'))
    expect(arcs?.length).toBe(4)
  })

  test('clamps corner cut proportionally for short heights so vertical flats remain', () => {
    const path = truncatedCirclePath(288, 20)
    expect(path).toBeDefined()
    // cut = 20 * 0.3 = 6; R = 6 * 2.05 = 12.3
    expect(path).toContain('A 12.3 12.3 0 0 1')
  })
})
