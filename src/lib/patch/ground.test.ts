import { describe, expect, test } from 'bun:test'
import { GROUND_SPACING, groundStep, showsNetworkGround } from './ground'

describe('which Spaces screens stand on the node canvas ground', () => {
  test('a canvas and the start screen do', () => {
    expect(showsNetworkGround({ patch: 'p1' })).toBe(true)
    expect(showsNetworkGround({})).toBe(true)
    expect(showsNetworkGround({ space: 'project-1' })).toBe(true)
  })

  test('a session graph and an earlier spatial board keep their own', () => {
    expect(showsNetworkGround({ view: 'node-1' })).toBe(false)
    expect(showsNetworkGround({ sessions: 'project:abc' })).toBe(false)
    expect(showsNetworkGround({ canvas: 'space-1' })).toBe(false)
  })

  test('a canvas wins over the others, as the workbench opens it first', () => {
    expect(showsNetworkGround({ patch: 'p1', view: 'node-1' })).toBe(true)
    expect(showsNetworkGround({ patch: 'p1', canvas: 'space-1' })).toBe(true)
  })

  test('a sessions value the workbench cannot read falls through to the start screen', () => {
    expect(showsNetworkGround({ sessions: 'nonsense' })).toBe(true)
  })
})

describe("the ruling's step", () => {
  test('is 1, 2 or 5 times a power of ten', () => {
    expect(groundStep(1)).toBe(50)
    expect(groundStep(2)).toBe(20)
    expect(groundStep(0.5)).toBe(100)
    expect(groundStep(0.25)).toBe(200)
    expect(groundStep(4)).toBe(10)
    expect(groundStep(0.028)).toBe(1000)
  })

  test('keeps its lines apart on screen at any zoom, and never far apart', () => {
    for (let zoom = 0.05; zoom <= 8; zoom *= 1.07) {
      const onScreen = groundStep(zoom) * zoom
      expect(onScreen).toBeGreaterThanOrEqual(GROUND_SPACING * 0.999)
      // The next step down would be at most 2.5 times closer, so never past this.
      expect(onScreen).toBeLessThan(GROUND_SPACING * 2.5 + 0.001)
    }
  })

  test('a zoom that is not a zoom does not break the ruling', () => {
    expect(Number.isFinite(groundStep(0))).toBe(true)
    expect(Number.isFinite(groundStep(-3))).toBe(true)
    expect(Number.isFinite(groundStep(Number.POSITIVE_INFINITY))).toBe(true)
  })
})
