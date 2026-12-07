import { describe, expect, test } from 'bun:test'
import { createBoxGeometry, mergeGeometry } from './geometry-ops'
import { computeFittedCameraOrbit, computeGeometryBounds } from './framing'

describe('Reusable adaptive scene framing helpers (@theorem/procedural)', () => {
  test('computes exact bounds and pulls camera back on narrow portrait viewports while elevating over perimeter walls', () => {
    const geom = mergeGeometry([
      createBoxGeometry({
        id: 'plinth',
        width: 24,
        height: 0.4,
        depth: 18,
        center: [0, 0.2, 0],
      }),
      createBoxGeometry({
        id: 'north-wall',
        width: 24,
        height: 9,
        depth: 2,
        center: [0, 4.5, -9],
      }),
    ])
    const bounds = computeGeometryBounds(geom)
    expect(bounds.empty).toBe(false)
    expect(bounds.size[0]).toBeCloseTo(24, 1)
    expect(bounds.size[1]).toBeCloseTo(9, 1)
    expect(bounds.size[2]).toBeCloseTo(19, 1)

    const desktopPose = computeFittedCameraOrbit(bounds, { aspectRatio: 1440 / 900 })
    const mobilePose = computeFittedCameraOrbit(bounds, { aspectRatio: 390 / 844 })
    expect(desktopPose.elevation).toBeGreaterThan(bounds.size[1])
    expect(mobilePose.radius).toBeGreaterThan(desktopPose.radius * 1.35)
    expect(mobilePose.elevation).toBeGreaterThan(desktopPose.elevation)
  })
})
