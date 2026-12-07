/**
 * Domain-agnostic scene bounds & adaptive unobstructed camera framing helpers
 * for `@theorem/procedural`.
 *
 * Computes exact AABB & bounding sphere across meshes, curves, and point fields,
 * then resolves an elevated 3/4 orbit pose (`target`, `radius`, `elevation`,
 * `startAngleDeg`, `fovDeg`) that:
 *  - Fits wide horizontal scenes cleanly on both desktop (16:10) and narrow
 *    portrait mobile viewports (`390x844`) by accounting for horizontal FOV.
 *  - Lifts camera elevation above perimeter geometry heights so foreground walls
 *    or enclosures do not obscure interior subjects.
 */
import type { SceneGeometryStream, Vec3 } from './types'

export interface SceneBounds3D {
  readonly min: Vec3
  readonly max: Vec3
  readonly center: Vec3
  readonly size: Vec3
  readonly radius: number
  readonly empty: boolean
}

export interface AdaptiveOrbitFrameOptions {
  readonly aspectRatio?: number
  readonly fovDeg?: number
  readonly azimuthDeg?: number
  readonly elevationPitchDeg?: number
  readonly paddingFactor?: number
  readonly minRadius?: number
}

export interface AdaptiveOrbitPose {
  readonly target: Vec3
  readonly radius: number
  readonly elevation: number
  readonly startAngleDeg: number
  readonly fovDeg: number
}

export function computeGeometryBounds(geometry: SceneGeometryStream | null | undefined): SceneBounds3D {
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity

  const visit = (pt: Vec3) => {
    const [x, y, z] = pt
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }

  if (geometry) {
    for (const mesh of geometry.meshes) {
      for (const tri of mesh.triangles) {
        visit(tri.a)
        visit(tri.b)
        visit(tri.c)
      }
      for (const edge of mesh.edges) {
        visit(edge.a)
        visit(edge.b)
      }
    }
    for (const curve of geometry.curves) {
      for (const pt of curve.points) visit(pt)
    }
    for (const pts of geometry.points) {
      for (const pt of pts.points) visit(pt)
    }
  }

  if (!Number.isFinite(minX)) {
    return {
      min: [-1, 0, -1],
      max: [1, 2, 1],
      center: [0, 1, 0],
      size: [2, 2, 2],
      radius: Math.sqrt(3),
      empty: true,
    }
  }

  const size: Vec3 = [maxX - minX, maxY - minY, maxZ - minZ]
  const center: Vec3 = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5]
  const radius = Math.max(0.5, Math.hypot(size[0] * 0.5, size[1] * 0.5, size[2] * 0.5))
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center,
    size,
    radius,
    empty: false,
  }
}

/**
 * Compute an unobstructed 3/4 orbit camera pose that frames `bounds` cleanly
 * across desktop and narrow portrait mobile viewports.
 */
export function computeFittedCameraOrbit(
  bounds: SceneBounds3D,
  options: AdaptiveOrbitFrameOptions = {},
): AdaptiveOrbitPose {
  const aspect = Math.max(0.35, Math.min(3.5, options.aspectRatio ?? 16 / 10))
  const fovDeg = Math.max(24, Math.min(75, options.fovDeg ?? 44))
  const vFovRad = (fovDeg * Math.PI) / 180
  const hFovRad = 2 * Math.atan(Math.tan(vFovRad * 0.5) * aspect)
  const limitingHalfFov = Math.min(vFovRad, hFovRad) * 0.5
  const padding = Math.max(1.05, options.paddingFactor ?? (aspect < 0.85 ? 1.32 : 1.18))

  // Distance required so the bounding sphere sits cleanly inside both vertical & horizontal FOV
  const requiredDist = (bounds.radius * padding) / Math.max(0.18, Math.sin(limitingHalfFov))
  const pitchRad = ((options.elevationPitchDeg ?? 34) * Math.PI) / 180

  // Target slightly below geometric center-Y so grounded/architectural interiors sit comfortably
  // above bottom composer chrome.
  const targetY = bounds.min[1] + bounds.size[1] * 0.34
  const target: Vec3 = [
    Number(bounds.center[0].toFixed(2)),
    Number(targetY.toFixed(2)),
    Number(bounds.center[2].toFixed(2)),
  ]

  const horizontalRadius = Math.max(options.minRadius ?? 3, requiredDist * Math.cos(pitchRad))
  // Ensure camera eye clears perimeter heights so foreground rims don't hide the interior
  const minClearanceElevation = Math.max(bounds.size[1] * 1.15, requiredDist * Math.sin(pitchRad))

  return {
    target,
    radius: Number(horizontalRadius.toFixed(2)),
    elevation: Number(minClearanceElevation.toFixed(2)),
    startAngleDeg: options.azimuthDeg ?? 42,
    fovDeg,
  }
}
