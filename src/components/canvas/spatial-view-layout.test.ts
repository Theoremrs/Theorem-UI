import { describe, expect, test } from 'bun:test'
import {
  MIN_ORBIT_PITCH_DEG,
  clampOrbitPitch,
  layoutProjectedLabels,
} from './spatial-view-layout'
import type { LabelRect, ProjectedLabelItem } from './spatial-view-layout'

const label = (
  id: string,
  anchorX: number,
  anchorY: number,
  extra: Partial<ProjectedLabelItem> = {},
): ProjectedLabelItem => ({
  id,
  anchorX,
  anchorY,
  width: 120,
  height: 20,
  align: 'above',
  priority: 0,
  ...extra,
})

const overlap = (a: LabelRect, b: LabelRect) =>
  a.left < b.left + b.width &&
  b.left < a.left + a.width &&
  a.top < b.top + b.height &&
  b.top < a.top + a.height

describe('clampOrbitPitch', () => {
  test('a drag cannot bring the camera level with the ground', () => {
    expect(clampOrbitPitch(28, -14)).toBe(MIN_ORBIT_PITCH_DEG)
    expect(clampOrbitPitch(28, 40)).toBe(40)
    expect(clampOrbitPitch(80, 120)).toBe(89)
  })

  test('a camera already below the floor is not snapped up', () => {
    expect(clampOrbitPitch(0, -5)).toBe(0)
    expect(clampOrbitPitch(0, 4)).toBe(4)
  })
})

describe('layoutProjectedLabels', () => {
  const bounds = { width: 800, height: 600 }

  test('a label at the right edge stays inside the viewport', () => {
    const placed = layoutProjectedLabels([label('a', 795, 300)], bounds)
    const rect = placed.get('a')!
    expect(rect.left + rect.width).toBeLessThanOrEqual(800)
    expect(rect.left).toBeGreaterThanOrEqual(0)
  })

  test('labels on the same anchor do not overlap', () => {
    const placed = layoutProjectedLabels(
      [label('a', 400, 300), label('b', 410, 302), label('c', 405, 298)],
      bounds,
    )
    const rects = [...placed.values()]
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++)
        expect(overlap(rects[i]!, rects[j]!)).toBe(false)
  })

  test('the selected label keeps its anchor spot and others move', () => {
    const placed = layoutProjectedLabels(
      [label('other', 400, 300), label('selected', 400, 300, { priority: 2 })],
      bounds,
    )
    expect(placed.get('selected')).toEqual({
      left: 340,
      top: 280,
      width: 120,
      height: 20,
    })
    expect(overlap(placed.get('selected')!, placed.get('other')!)).toBe(false)
  })

  test('labels move clear of the toolbar', () => {
    const toolbar = { left: 0, top: 0, width: 800, height: 40 }
    const placed = layoutProjectedLabels([label('a', 400, 30)], bounds, [
      toolbar,
    ])
    expect(overlap(placed.get('a')!, toolbar)).toBe(false)
  })
})
