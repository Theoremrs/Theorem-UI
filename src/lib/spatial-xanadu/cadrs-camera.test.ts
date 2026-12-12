import { beforeAll, describe, expect, test } from 'bun:test'
import {
  cadrsPanCameraSync,
  cadrsZoomCameraAtSync,
  ensureCadrsWasm,
} from './cadrs-wasm'
import {
  computeCameraBasis,
  createDefaultSpatialCamera,
  intersectRayPlane,
  panCamera,
  projectScenePoint,
  screenCssToRay,
  zoomCameraFocusPreserving,
} from './spatial-core'
import type { SpatialCameraState, Vec2, ViewportContract } from './spatial-core'

const viewport: ViewportContract = {
  viewportCss: [48, 32, 800, 600],
  dpr: 2,
  viewId: 'view:test',
  frameId: 'frame:1',
}

const cameraFor = (projection: SpatialCameraState['projection']) =>
  createDefaultSpatialCamera({
    projection,
    pivot: [12, -30, 4],
    yawDeg: 35,
    pitchDeg: 28,
    radiusScene: 420,
    orthoHeightScene: 340,
    nearScene: 1,
    farScene: 10_000,
  })

/** The world point on the focus plane (through the pivot, facing the camera) under `cursor`. */
function focusPlanePointUnder(camera: SpatialCameraState, cursor: Vec2) {
  const { forward } = computeCameraBasis(camera)
  const hit = intersectRayPlane(
    screenCssToRay(cursor, camera, viewport),
    camera.pivot,
    forward,
  )
  if (!hit) throw new Error('cursor ray misses the focus plane')
  return hit.point
}

beforeAll(async () => {
  expect(await ensureCadrsWasm()).toBe(true)
})

describe('CADrs camera bridge', () => {
  for (const projection of ['perspective', 'orthographic'] as const) {
    test(`${projection} wheel zoom keeps the world point under the cursor`, () => {
      const camera = cameraFor(projection)
      // Off-center on both axes, so a y-up/y-down mix-up lands on the mirrored point.
      const cursor: Vec2 = [48 + 640, 32 + 120]
      const world = focusPlanePointUnder(camera, cursor)

      const zoomed = cadrsZoomCameraAtSync(
        camera,
        1.6,
        cursor,
        viewport.viewportCss,
      )
      expect(zoomed).not.toBeNull()
      const after = projectScenePoint(world, zoomed!, viewport).screenCss
      expect(after[0]).toBeCloseTo(cursor[0], 2)
      expect(after[1]).toBeCloseTo(cursor[1], 2)

      // The product path the view calls goes through the same kernel.
      const viaCore = zoomCameraFocusPreserving(camera, 1.6, cursor, viewport)
      const afterCore = projectScenePoint(world, viaCore, viewport).screenCss
      expect(afterCore[0]).toBeCloseTo(cursor[0], 2)
      expect(afterCore[1]).toBeCloseTo(cursor[1], 2)
    })
  }

  test('orthographic pan and zoom leave the eye distance unchanged', () => {
    let camera = cameraFor('orthographic')
    const radius = camera.radiusScene
    for (let i = 0; i < 6; i++) {
      camera = cadrsZoomCameraAtSync(
        camera,
        i % 2 ? 1 / 1.12 : 1.12,
        [300 + i * 40, 200 + i * 25],
        viewport.viewportCss,
      )!
      expect(camera.radiusScene).toBe(radius)
      camera = cadrsPanCameraSync(camera, 37, -21, 600)!
      expect(camera.radiusScene).toBe(radius)
      camera = panCamera(camera, -12, 8, viewport)
      expect(camera.radiusScene).toBe(radius)
    }
    // The zoom itself still landed in the visible height.
    expect(camera.orthoHeightScene).not.toBe(
      cameraFor('orthographic').orthoHeightScene,
    )
  })
})
