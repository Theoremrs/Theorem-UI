import { describe, expect, test } from 'bun:test'
import { invalidateCanvasViewportOwner, useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import {
  FIELD_OF_VIEW_DEG,
  FRONT,
  HOME,
  PLAN,
  cameraOf,
  forgetWorldCamera,
  useWorldCameras,
  clipProjection,
  cssMatrix,
  groundUnder,
  isPlan,
  lensOf,
  multiply,
  orbit,
  transform,
  worldFrame,
} from './world'
import type { WorldCamera } from './world'

const box = { width: 1200, height: 800 }

/** Where a box pixel on the ground lands after the CSS matrix. */
function throughCss(camera: WorldCamera, x: number, y: number) {
  const [X, Y, , W] = transform(cssMatrix(worldFrame(camera, box)), [x, y, 0, 1])
  return { x: X! / W!, y: Y! / W! }
}

/** Where the same ground point lands through the WebGL camera, in box pixels. */
function throughGl(camera: WorldCamera, x: number, y: number) {
  const frame = worldFrame(camera, box)
  const clip = transform(
    multiply(
      clipProjection(frame, box, { x: box.width / 2, y: box.height / 2 }),
      multiply(frame.view, frame.embed),
    ),
    [x, y, 0, 1],
  )
  const ndc = { x: clip[0]! / clip[3]!, y: clip[1]! / clip[3]! }
  return {
    x: ((ndc.x + 1) / 2) * box.width,
    y: ((1 - ndc.y) / 2) * box.height,
  }
}

describe('world camera', () => {
  test('the plan view is the canvas untouched', () => {
    expect(isPlan(PLAN)).toBe(true)
    expect(isPlan({ ...PLAN, yawDeg: 15 })).toBe(false)
    for (const [x, y] of [
      [0, 0],
      [1200, 800],
      [311, 97],
    ] as const) {
      const p = throughCss(PLAN, x, y)
      expect(p.x).toBeCloseTo(x, 6)
      expect(p.y).toBeCloseTo(y, 6)
    }
  })

  test('a lens sets how far the eye stands, and the DOM tilt keeps to the WebGL camera', () => {
    expect(lensOf(HOME)).toBe(FIELD_OF_VIEW_DEG)
    expect(lensOf({ ...HOME, fovDeg: 500 })).toBe(120)
    const wide = { ...HOME, fovDeg: 60 }
    expect(worldFrame(wide, box).focal).toBeCloseTo(box.height / (2 * Math.tan(Math.PI / 6)), 9)
    expect(worldFrame(wide, box).distance).toBeLessThan(worldFrame(HOME, box).distance)
    for (const [x, y] of [
      [600, 400],
      [80, 700],
    ] as const) {
      const css = throughCss(wide, x, y)
      const gl = throughGl(wide, x, y)
      expect(css.x).toBeCloseTo(gl.x, 4)
      expect(css.y).toBeCloseTo(gl.y, 4)
    }
    // The middle of the box keeps its place whatever the lens.
    expect(throughCss(wide, 600, 400).x).toBeCloseTo(600, 6)
    expect(throughCss(wide, 600, 400).y).toBeCloseTo(400, 6)
  })

  test('the DOM tilt and the WebGL camera put a ground point in one place', () => {
    for (const camera of [
      HOME,
      FRONT,
      { ...HOME, projection: 'orthographic' as const },
      { yawDeg: 120, pitchDeg: 61, projection: 'perspective' as const },
    ])
      for (const [x, y] of [
        [600, 400],
        [80, 700],
        [1100, 120],
      ] as const) {
        const css = throughCss(camera, x, y)
        const gl = throughGl(camera, x, y)
        expect(css.x).toBeCloseTo(gl.x, 4)
        expect(css.y).toBeCloseTo(gl.y, 4)
      }
  })

  test('the pivot stays put and keeps its size when tilting', () => {
    const centre = throughCss(HOME, 600, 400)
    expect(centre.x).toBeCloseTo(600, 6)
    expect(centre.y).toBeCloseTo(400, 6)
    const right = throughCss({ ...HOME, yawDeg: 0 }, 601, 400)
    expect(right.x - centre.x).toBeCloseTo(1, 3)
  })

  test('tilting back puts the far side of the canvas higher and smaller', () => {
    const tilted = { yawDeg: 0, pitchDeg: 40, projection: 'perspective' as const }
    const near = throughCss(tilted, 600, 700)
    const far = throughCss(tilted, 600, 100)
    expect(far.y).toBeLessThan(near.y)
    const farWidth = throughCss(tilted, 700, 100).x - far.x
    const nearWidth = throughCss(tilted, 700, 700).x - near.x
    expect(farWidth).toBeLessThan(nearWidth)
  })

  test('the ground under a seen point is the point that was drawn there', () => {
    for (const camera of [HOME, { ...HOME, projection: 'orthographic' as const }])
      for (const [x, y] of [
        [600, 400],
        [200, 650],
        [950, 300],
      ] as const) {
        const seen = throughCss(camera, x, y)
        const ground = groundUnder(worldFrame(camera, box), seen)
        expect(ground?.x).toBeCloseTo(x, 4)
        expect(ground?.y).toBeCloseTo(y, 4)
      }
  })

  test('a point above the horizon has no ground under it', () => {
    const low = { yawDeg: 0, pitchDeg: 10, projection: 'perspective' as const }
    expect(groundUnder(worldFrame(low, box), { x: 600, y: -2000 })).toBe(
      undefined,
    )
  })

  test('the CSS tilt can be inverted, so the browser paints and hit-tests it', () => {
    // A singular matrix3d leaves the element undrawn and unclickable.
    const det = (m: ArrayLike<number>) => {
      const a = Array.from(m)
      let d = 1
      for (let c = 0; c < 4; c++) {
        let p = c
        for (let r = c + 1; r < 4; r++)
          if (Math.abs(a[c * 4 + r]!) > Math.abs(a[c * 4 + p]!)) p = r
        if (Math.abs(a[c * 4 + p]!) < 1e-12) return 0
        if (p !== c) {
          for (let k = 0; k < 4; k++) {
            const t = a[k * 4 + c]!
            a[k * 4 + c] = a[k * 4 + p]!
            a[k * 4 + p] = t
          }
          d = -d
        }
        d *= a[c * 4 + c]!
        for (let r = c + 1; r < 4; r++) {
          const f = a[c * 4 + r]! / a[c * 4 + c]!
          for (let k = c; k < 4; k++) a[k * 4 + r]! -= f * a[k * 4 + c]!
        }
      }
      return d
    }
    for (const camera of [
      HOME,
      FRONT,
      { ...HOME, projection: 'orthographic' as const },
    ]) {
      const m = cssMatrix(worldFrame(camera, box))
      expect(Math.abs(det(m) / m[15]! ** 4)).toBeGreaterThan(1e-9)
    }
  })

  test('orbit turns and tilts and never goes under the ground', () => {
    const turned = orbit(PLAN, 100, 0)
    expect(turned.yawDeg).toBeCloseTo(-30, 6)
    const down = orbit(HOME, 0, -10_000)
    expect(down.pitchDeg).toBe(8)
    const up = orbit(HOME, 0, 10_000)
    expect(up.pitchDeg).toBe(90)
  })
})

test('world camera storage and live state follow verified canvas authority', () => {
  const view = 'patch-view:shared'
  const legacy = 'theorem.patch.world.' + view
  const mount = (tenantId: string, principalId: string) => {
    invalidateCanvasViewportOwner()
    useScopedCanvasViews.setState({ owner: { tenantId, principalId } })
  }
  try {
    window.localStorage.setItem(legacy, JSON.stringify(FRONT))
    mount('one', 'alice')
    // Flat PLAN is the default camera; 3D (HOME) and FRONT remain opt-in.
    expect(cameraOf(view)).toEqual(PLAN)
    const firstEpoch = useScopedCanvasViews.getState().epoch
    useWorldCameras.getState().set(view, HOME, firstEpoch)
    mount('one', 'alice')
    expect(cameraOf(view)).toEqual(HOME)
    const secondEpoch = useScopedCanvasViews.getState().epoch
    useWorldCameras.getState().set(view, FRONT, secondEpoch)
    mount('one', 'alice')
    expect(cameraOf(view)).toEqual(FRONT)
    mount('one', 'bob')
    expect(cameraOf(view)).toEqual(PLAN)
    useWorldCameras.getState().set(view, FRONT, firstEpoch)
    expect(cameraOf(view)).toEqual(PLAN)
    mount('two', 'alice')
    expect(cameraOf(view)).toEqual(PLAN)
    invalidateCanvasViewportOwner()
    useWorldCameras.getState().set(view, FRONT)
    expect(cameraOf(view)).toEqual(PLAN)
    useScopedCanvasViews.setState({ owner: null })
    useWorldCameras.getState().set(view, FRONT)
    expect(cameraOf(view)).toEqual(FRONT)
    invalidateCanvasViewportOwner()
    expect(cameraOf(view)).toEqual(PLAN)
    mount('one', 'alice')
    expect(cameraOf(view)).toEqual(FRONT)
    forgetWorldCamera(view)
    expect(cameraOf(view)).toEqual(PLAN)
    mount('one', 'alice')
    expect(cameraOf(view)).toEqual(PLAN)
    expect(window.localStorage.getItem(legacy)).toBe(JSON.stringify(FRONT))
    // Applying the camera read from a server bookmark uses the same local camera setter.
    useWorldCameras.getState().set(view, FRONT)
    mount('one', 'alice')
    expect(cameraOf(view)).toEqual(FRONT)
  } finally {
    invalidateCanvasViewportOwner()
    window.localStorage.clear()
  }
})
