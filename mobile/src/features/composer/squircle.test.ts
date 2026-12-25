// SOURCING: bun:test over the pure geometry and the acceptance oracle's shape rule.
// Supports (unit level, not acceptance evidence): MT3-T11 resting squircle, MT3-X14 squircle state family.
import { describe, expect, test } from 'bun:test'
import { composerGeometry, squircleVerdict, type Rect } from './squircle'

// Narrowest supported phone (iPhone SE/mini class) and a large phone, in points.
const NARROW = 320
const PHONE = 402

/** Lay the two rows out the way ConversationSurface does, from the geometry alone. */
function layout(fontScale: number, windowWidth: number) {
  const g = composerGeometry({ fontScale, windowWidth })
  const width = windowWidth - 2 * g.horizontalMargin
  const surface: Rect = { x: g.horizontalMargin, y: 0, width, height: g.restingHeight }
  const input: Rect = {
    x: surface.x + g.paddingHorizontal,
    y: g.paddingVertical,
    width: width - 2 * g.paddingHorizontal,
    height: g.inputMinHeight,
  }
  const controls: Rect = { ...input, y: input.y + input.height, height: g.controlsMinHeight }
  return { g, surface, input, controls }
}

describe('composer geometry', () => {
  test('rests inside the 88–108pt two-row design target at the default text size', () => {
    const { restingHeight } = composerGeometry({ fontScale: 1, windowWidth: PHONE })
    expect(restingHeight).toBeGreaterThanOrEqual(88)
    expect(restingHeight).toBeLessThanOrEqual(108)
  })

  test('is a continuous-corner squircle, not a capsule, at rest', () => {
    const { g, surface, input, controls } = layout(1, PHONE)
    expect(g.cornerCurve).toBe('continuous')
    // A capsule has radius = height / 2. The reference keeps visible straight sides.
    expect(g.cornerRadius).toBeLessThan(g.restingHeight * 0.3)
    expect(squircleVerdict({ surface, cornerRadius: g.cornerRadius, cornerCurve: g.cornerCurve, input, controls })).toEqual({ ok: true })
  })

  test('keeps the squircle and touch targets through enlarged text and a narrow phone', () => {
    for (const scale of [1, 1.35, 1.6, 2]) {
      for (const width of [NARROW, PHONE, 1024]) {
        const { g, surface, input, controls } = layout(scale, width)
        expect(g.controlsMinHeight).toBeGreaterThanOrEqual(44)
        expect(g.inputMinHeight).toBeGreaterThanOrEqual(44)
        expect(g.inputMaxHeight).toBeGreaterThanOrEqual(g.inputMinHeight)
        // Height grows with text; the radius does not, so it never reaches capsule ends.
        expect(g.cornerRadius).toBe(22)
        const verdict = squircleVerdict({ surface, cornerRadius: g.cornerRadius, cornerCurve: g.cornerCurve, input, controls })
        expect([scale, width, verdict]).toEqual([scale, width, { ok: true }])
      }
    }
  })

  test('falls back to the default scale for a nonsensical font scale', () => {
    expect(composerGeometry({ fontScale: Number.NaN, windowWidth: PHONE })).toEqual(composerGeometry({ fontScale: 1, windowWidth: PHONE }))
    expect(composerGeometry({ fontScale: 0, windowWidth: PHONE })).toEqual(composerGeometry({ fontScale: 1, windowWidth: PHONE }))
  })
})

describe('squircle verdict rejects the shapes the reference rules out', () => {
  const { g, surface, input, controls } = layout(1, PHONE)
  const base = { surface, cornerRadius: g.cornerRadius, cornerCurve: g.cornerCurve, input, controls }

  test('a one-row capsule (upstream resting pill)', () => {
    const pill: Rect = { ...surface, height: 44 }
    expect(squircleVerdict({ ...base, surface: pill, cornerRadius: 22, input: { ...input, height: 20 }, controls: { ...controls, y: 24, height: 20 } })).toEqual({
      ok: false,
      reason: 'capsule-ends',
    })
  })

  test('circular corners', () => {
    expect(squircleVerdict({ ...base, cornerCurve: 'circular' })).toEqual({ ok: false, reason: 'not-continuous' })
  })

  test('a small square launcher', () => {
    expect(squircleVerdict({ ...base, surface: { ...surface, width: surface.height } })).toEqual({ ok: false, reason: 'not-wide' })
  })

  test('controls placed above the writing area', () => {
    expect(squircleVerdict({ ...base, input: controls, controls: input })).toEqual({ ok: false, reason: 'controls-above-input' })
  })

  test('an action row clipped by the surface', () => {
    expect(squircleVerdict({ ...base, controls: { ...controls, height: controls.height + 40 } })).toEqual({ ok: false, reason: 'clipped' })
  })

  test('square corners', () => {
    expect(squircleVerdict({ ...base, cornerRadius: 0 })).toEqual({ ok: false, reason: 'no-corners' })
  })
})
