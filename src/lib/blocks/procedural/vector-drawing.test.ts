import { describe, expect, test } from 'bun:test'
import { backend } from '../../../../test/blocks/artifact-backend'
import { emptyGeometry } from './geometry-ops'
import type {
  CameraPose,
  ProceduralCurve,
  SceneGeometryStream,
  SolidTriangle,
  Vec3,
} from './types'
import {
  drawSurfacePaths,
  projectVisiblePaths,
  pickVisiblePath,
  serializeVisibleSvg,
  saveVisibleSvg,
} from './vector-drawing'

const camera: CameraPose = {
  kind: 'camera',
  position: [0, 0, 5],
  target: [0, 0, 0],
  up: [0, 1, 0],
  orthoBlend: 1,
  orthoHeight: 4,
  fovDeg: 60,
  near: 0.1,
  far: 20,
}
const ink: Vec3 = [0.4, 0.5, 0.6]
const tri = (a: Vec3, b: Vec3, c: Vec3): SolidTriangle => ({
  a,
  b,
  c,
  fillColor: ink,
  alpha: 1,
})
const stroke = (points: Vec3[]): ProceduralCurve => ({
  id: 'private:subject',
  groupId: 'group',
  color: ink,
  alpha: 1,
  points,
})
function geometry(
  curves: ProceduralCurve[],
  triangles: SolidTriangle[] = [],
): SceneGeometryStream {
  return {
    ...emptyGeometry(),
    curves,
    meshes: [
      { id: 'panel', groupId: 'group', tags: ['facade'], edges: [], triangles },
    ],
  }
}
const panels = geometry(
  [],
  [
    tri([-0.5, -0.5, 1], [0.5, -0.5, 1], [0.5, 0.5, 1]),
    tri([-0.5, -0.5, 1], [0.5, 0.5, 1], [-0.5, 0.5, 1]),
  ],
)
const background = geometry([
  stroke([
    [-1, 0, 0],
    [1, 0, 0],
  ]),
])
const view = { width: 200, height: 200, producerNodeId: 'draw' }

describe('EPG-A07/A08 visible vector paths', () => {
  test('two clipped intervals survive the occluder, overlapped duplicate facets, and SVG export', async () => {
    const visible = projectVisiblePaths(background, panels, camera, view)
    expect(visible.paths.map((p) => p.points)).toEqual([
      [
        [50, 100],
        [75, 100],
      ],
      [
        [125, 100],
        [150, 100],
      ],
    ])
    const overlapping = geometry(
      [],
      panels.meshes[0]!.triangles.flatMap((t) => [t, t]),
    )
    expect(projectVisiblePaths(background, overlapping, camera, view)).toEqual(
      visible,
    )
    expect(pickVisiblePath(visible, [100, 100], 2)).toBeNull()
    expect(pickVisiblePath(visible, [60, 100], 2)?.subjectId).toBe(
      'private:subject',
    )
    expect(pickVisiblePath(visible, [60, 100], 2)?.producerNodeId).toBe('draw')
    const svg = serializeVisibleSvg(visible)
    expect(svg).toContain('M50 100L75 100')
    expect(svg).toContain('M125 100L150 100')
    expect(svg).not.toContain('private:')
    expect(svg).not.toContain('M50 100L150 100')
    let saved = ''
    const receipt = await saveVisibleSvg(visible, {
      async putBlob(bytes, options) {
        expect(options?.contentType).toBe('image/svg+xml')
        saved = new TextDecoder().decode(bytes)
        return { digest: 'owner-receipt', sizeBytes: bytes.byteLength }
      },
    })
    expect(saved).toBe(svg)
    expect(receipt.digest).toBe('owner-receipt')
    const store = backend({ staleToken: true }).store
    const blob = await saveVisibleSvg(visible, store)
    expect(new TextDecoder().decode(await store.blob(blob.digest))).toBe(svg)
  })

  test('hatches and seeded stipple retain source identity, with independent appearance and geometry', () => {
    const original = JSON.stringify(panels)
    const coarse = drawSurfacePaths(panels, {
      spacing: 0.3,
      angleDegrees: 15,
      style: 'hatch',
      seed: 13,
    })
    const fine = drawSurfacePaths(panels, {
      spacing: 0.1,
      angleDegrees: 15,
      style: 'hatch',
      seed: 13,
    })
    expect(fine.curves.length).toBeGreaterThan(coarse.curves.length)
    const stipple = (seed: number) =>
      drawSurfacePaths(panels, {
        spacing: 0.2,
        angleDegrees: 0,
        style: 'stipple',
        seed,
      })
    expect(stipple(7)).toEqual(stipple(7))
    expect(stipple(7)).not.toEqual(stipple(8))
    const visible = projectVisiblePaths(fine, panels, camera, view)
    expect(visible.paths.length).toBe(fine.curves.length)
    expect(visible.paths.every((p) => p.subjectId === 'panel')).toBe(true)
    expect(JSON.stringify(panels)).toBe(original)
  })

  test('perspective depth leaves the expected screen intervals and world endpoints', () => {
    const perspective = { ...camera, orthoBlend: 0, fovDeg: 90 }
    const visible = projectVisiblePaths(background, panels, perspective, view)
    expect(visible.paths.length).toBe(2)
    const points = visible.paths.flatMap((p) => p.points.map(([x]) => x))
    for (const [i, value] of [80, 87.5, 112.5, 120].entries())
      expect(points[i]).toBeCloseTo(value, 9)
    expect(visible.paths[0]!.worldPoints[1]![0]).toBeCloseTo(-0.625, 9)
    expect(visible.paths[1]!.worldPoints[0]![0]).toBeCloseTo(0.625, 9)
  })

  test('simplification cannot bridge an occluder even when maximum deviation permits the chord', () => {
    const line = geometry([
      stroke([
        [-0.3, 0, 0],
        [-0.12, 0.15, 0],
        [0.12, 0.15, 0],
        [0.3, 0, 0],
      ]),
    ])
    const occluder = geometry(
      [],
      [tri([-0.1, -0.1, 1], [0.1, -0.1, 1], [0, 0.1, 1])],
    )
    const simplified = projectVisiblePaths(line, occluder, camera, {
      ...view,
      simplifyPx: 16,
    })
    expect(simplified.paths.length).toBe(1)
    expect(simplified.paths[0]!.points.length).toBeGreaterThan(2)
    expect(pickVisiblePath(simplified, [100, 100], 1)).toBeNull()
  })

  test('projection clips near/far and viewport, respects camera rotation and preserves finite bounds', () => {
    const candidates = geometry([
      stroke([
        [-2, 0, 5.2],
        [0.5, 0, 4],
        [10, 0, 0],
        [0, 0, -30],
      ]),
    ])
    for (let i = 0; i <= 40; i++) {
      const angle = i / 12
      const pose: CameraPose = {
        ...camera,
        orthoBlend: (i % 3) / 2,
        position: [Math.sin(angle) * 5, 0, Math.cos(angle) * 5],
      }
      const result = projectVisiblePaths(candidates, panels, pose, view)
      expect(result).toEqual(
        projectVisiblePaths(candidates, panels, pose, view),
      )
      for (const path of result.paths)
        for (const point of path.points)
          for (const coordinate of point) {
            expect(Number.isFinite(coordinate)).toBe(true)
            expect(coordinate).toBeGreaterThanOrEqual(0)
            expect(coordinate).toBeLessThanOrEqual(200)
          }
    }
    expect(
      projectVisiblePaths(
        background,
        panels,
        { ...camera, position: [0, 0, -5] },
        view,
      ).paths.length,
    ).toBe(1)
    const noise = geometry(
      [
        stroke([
          [NaN, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ]),
      ],
      [tri([0, 0, 0], [1, 1, 1], [2, 2, 2])],
    )
    expect(projectVisiblePaths(noise, noise, camera, view).paths).toEqual([])
    expect(() =>
      drawSurfacePaths(panels, {
        spacing: 1e-20,
        angleDegrees: 0,
        style: 'hatch',
        seed: 1,
      }),
    ).toThrow(/budget/)
  })
})

test('EPG-A07/A16 invalid SVG materials fail before issuing a blob write', () => {
  const paths = projectVisiblePaths(background, panels, camera, view)
  let writes = 0
  const owner = {
    async putBlob() {
      writes++
      return { digest: 'unexpected' }
    },
  }
  for (const point of [
    [NaN, 0],
    [Infinity, 0],
    [-1, 0],
    [201, 0],
    [0, 201],
    [1, 2, 3],
    ['" onload="x', 0],
    null,
  ]) {
    const malformed = {
      ...paths,
      paths: [{ ...paths.paths[0]!, points: [[0, 0], point] }],
    } as unknown as typeof paths
    expect(() => saveVisibleSvg(malformed, owner)).toThrow()
  }
  expect(() =>
    saveVisibleSvg(
      { ...paths, frame: 'other' } as unknown as typeof paths,
      owner,
    ),
  ).toThrow()
  expect(writes).toBe(0)
})
