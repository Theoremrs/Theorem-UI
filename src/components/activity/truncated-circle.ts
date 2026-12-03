// Pure SVG path builder and ResizeObserver hook for a softened truncated-circle
// squircle silhouette. Unlike CSS `border-radius` (where R = cut and arcs meet
// straight edges tangentially at 0°), a truncated circle uses a larger circular
// arc radius (R > cut) so each corner bows gently outward and meets the straight
// flats at a subtle angle — with a small Bézier shoulder soften at each vertex
// so the transition reads as crafted and organic rather than sharp.
import { useLayoutEffect, useRef, useState } from 'react'

/** Default corner cut along each straight edge for the compact bar, in CSS px. */
export const TRUNCATED_CIRCLE_CUT_PX = 10

/** Corner cut for the larger right-hand terminal drawer, in CSS px. */
export const DRAWER_TRUNCATED_CIRCLE_CUT_PX = 14

/**
 * Ratio of circular arc radius R to corner cut c.
 * R = 1.0 * c is a tangent CSS border-radius (0° meeting angle);
 * R -> Infinity is a flat 45° chamfer;
 * R = 2.05 * c gives a gentle truncated-circle corner (~24.8° angle before shoulder soften).
 */
export const TRUNCATED_CIRCLE_RADIUS_RATIO = 2.05

/** Fraction of corner cut used to gently fillet each of the 8 truncation vertices. */
export const TRUNCATED_CIRCLE_SHOULDER_RATIO = 0.26

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Computes the trimmed circular arc endpoints for a single top-right-style corner
 * spanning chord (0, 0) -> (c, c) with outward circular radius `r` and shoulder trim `s`.
 */
function cornerArcPoints(c: number, r: number, s: number) {
  const halfChord = (c * Math.SQRT2) / 2
  const alpha = Math.asin(Math.min(0.999, halfChord / r))
  const d = Math.sqrt(Math.max(0, r * r - halfChord * halfChord))
  // In local coordinates where corner chord runs from (0, 0) to (c, c),
  // circle center sits down-left of midpoint (c/2, c/2).
  const cx = c / 2 - d * Math.SQRT1_2
  const cy = c / 2 + d * Math.SQRT1_2
  const delta = Math.min(alpha * 0.45, s / r)
  const t1 = -Math.PI / 4 - alpha + delta
  const t2 = -Math.PI / 4 + alpha - delta
  return {
    p1x: cx + r * Math.cos(t1),
    p1y: cy + r * Math.sin(t1),
    p2x: cx + r * Math.cos(t2),
    p2y: cy + r * Math.sin(t2),
  }
}

/**
 * Builds a CSS `path("...")` string for a softened truncated circle of exact pixel dimensions.
 * Returns `undefined` for degenerate boxes.
 */
export function truncatedCirclePath(
  width: number,
  height: number,
  cutPx = TRUNCATED_CIRCLE_CUT_PX,
  radiusRatio = TRUNCATED_CIRCLE_RADIUS_RATIO,
  shoulderRatio = TRUNCATED_CIRCLE_SHOULDER_RATIO,
): string | undefined {
  if (width <= 0 || height <= 0) return undefined
  const c = round2(Math.min(cutPx, height * 0.3, width * 0.2))
  if (c <= 0) return undefined
  const r = round2(Math.max(c * radiusRatio, c * Math.SQRT1_2 + 0.01))
  const s = round2(
    Math.min(c * shoulderRatio, Math.max(0, height / 2 - c - 0.5), Math.max(0, width / 2 - c - 0.5)),
  )
  const w = round2(width)
  const h = round2(height)

  if (s <= 0.1) {
    const wc = round2(w - c)
    const hc = round2(h - c)
    return `path("M ${c} 0 L ${wc} 0 A ${r} ${r} 0 0 1 ${w} ${c} L ${w} ${hc} A ${r} ${r} 0 0 1 ${wc} ${h} L ${c} ${h} A ${r} ${r} 0 0 1 0 ${hc} L 0 ${c} A ${r} ${r} 0 0 1 ${c} 0 Z")`
  }

  const { p1x, p1y, p2x, p2y } = cornerArcPoints(c, r, s)
  const fmt = (x: number, y: number) => `${round2(x)} ${round2(y)}`

  // Top-right corner sits in local box [w - c, w] x [0, c]
  const trStart = fmt(w - c - s, 0)
  const trV1 = fmt(w - c, 0)
  const trP1 = fmt(w - c + p1x, p1y)
  const trP2 = fmt(w - c + p2x, p2y)
  const trV2 = fmt(w, c)
  const trEnd = fmt(w, c + s)

  // Bottom-right corner: rotate top-right 90° clockwise around center
  const brStart = fmt(w, h - c - s)
  const brV1 = fmt(w, h - c)
  const brP1 = fmt(w - p1y, h - c + p1x)
  const brP2 = fmt(w - p2y, h - c + p2x)
  const brV2 = fmt(w - c, h)
  const brEnd = fmt(w - c - s, h)

  // Bottom-left corner: rotate 180°
  const blStart = fmt(c + s, h)
  const blV1 = fmt(c, h)
  const blP1 = fmt(c - p1x, h - p1y)
  const blP2 = fmt(c - p2x, h - p2y)
  const blV2 = fmt(0, h - c)
  const blEnd = fmt(0, h - c - s)

  // Top-left corner: rotate 270°
  const tlStart = fmt(0, c + s)
  const tlV1 = fmt(0, c)
  const tlP1 = fmt(p1y, c - p1x)
  const tlP2 = fmt(p2y, c - p2x)
  const tlV2 = fmt(c, 0)
  const tlEnd = fmt(c + s, 0)

  return `path("M ${tlEnd} L ${trStart} Q ${trV1} ${trP1} A ${r} ${r} 0 0 1 ${trP2} Q ${trV2} ${trEnd} L ${brStart} Q ${brV1} ${brP1} A ${r} ${r} 0 0 1 ${brP2} Q ${brV2} ${brEnd} L ${blStart} Q ${blV1} ${blP1} A ${r} ${r} 0 0 1 ${blP2} Q ${blV2} ${blEnd} L ${tlStart} Q ${tlV1} ${tlP1} A ${r} ${r} 0 0 1 ${tlP2} Q ${tlV2} ${tlEnd} Z")`
}

/**
 * Tracks a container's pixel dimensions via `ResizeObserver` and returns an exact
 * softened truncated-circle `clip-path: path(...)` for it.
 */
export function useTruncatedCircleClip(
  active: boolean,
  cutPx = TRUNCATED_CIRCLE_CUT_PX,
) {
  const ref = useRef<HTMLDivElement>(null)
  const [clipPath, setClipPath] = useState<string | undefined>()

  useLayoutEffect(() => {
    const element = ref.current
    if (!active || !element) {
      setClipPath(undefined)
      return
    }
    const measure = () => {
      const rect = element.getBoundingClientRect()
      const next = truncatedCirclePath(rect.width, rect.height, cutPx)
      setClipPath((prev) => (prev === next ? prev : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [active, cutPx])

  return { ref, clipPath }
}
