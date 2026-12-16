// SOURCING: SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §5 (C13-07: One description of the theme field;
// C13-08: Local surface compensation; C13-09: Shape is not radius and is not material).
// 1. Samples the shared `ThemeFieldDescription`, any active Life/theme-field canvas, and physical
//    underlying DOM layers (coarse 5×3 `elementsFromPoint` lattice bilinearly interpolated in
//    premultiplied linear light + optional deterministic `backdropObstacles`) across a 2D surface
//    grid (`compute2dContrastVeilGrid`), then paints a bilinearly upscaled `<canvas>` veil so
//    translucent panes protect readability locally in BOTH X and Y without collapsing columns or
//    flattening safe regions into an opaque slab.
// 2. Exports `useSurfaceOpticalVeil` so portaled menus/popovers (`useMenuGlass`) receive the same
//    managed 2D `<canvas>` optical veil without JSX wrapper changes.
// 3. Renders an exact superellipse (`|x/r|^n + |y/r|^n = 1`) background clip + SVG hairline border &
//    unclipped outer `:focus-within` contour when native CSS `corner-shape: squircle` is absent
//    (Firefox, Safari) or during silhouette diagnostics, while leaving foreground DOM text untouched.

import { useTheme } from 'next-themes'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { isVisible, onLifeFrame } from '@/components/life/frames'
import { useAppearance, useScopedAppearance } from '@/lib/appearance'
import type { Material, SurfaceRole } from '@/lib/appearance-policy'
import {
  buildSuperellipseBoxSvgPath,
  compositeLinearPremultiplied,
  compositeLinearRgb,
  compute2dContrastVeilGrid,
  hexToEncodedRgb,
  linearChannelToSrgbEncoded,
  pointInCornerContour,
  relativeLuminanceSrgb,
  resolveEffectiveCornerGeometry,
  sampleThemeFieldAt,
  srgbEncodedChannelToLinear,
} from '@/lib/cdf'
import type {
  ContrastVeil2DResult,
  CornerRecipe,
  EncodedRgb,
  LinearRgb,
  ThemeFieldDescription,
} from '@/lib/cdf'
import { useCustomizeUi } from './customize-store'

export type BackdropObstacle = {
  left: number
  top: number
  width: number
  height: number
  encodedRgb: EncodedRgb
  alpha?: number
}

type RectLike = {
  left: number
  top: number
  width: number
  height: number
}

type PremulLinearSample = {
  r: number
  g: number
  b: number
  a: number
}

const PROBE_COLS = 5
const PROBE_ROWS = 3
const LIFE_THROTTLE_MS = 100

function useEffectiveColorMode(
  resolvedTheme: string | undefined,
): 'light' | 'dark' {
  const [domDark, setDomDark] = useState<boolean | null>(() =>
    typeof document === 'undefined'
      ? null
      : document.documentElement.classList.contains('dark'),
  )
  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    const sync = () => setDomDark(root.classList.contains('dark'))
    sync()
    const mo = new MutationObserver(sync)
    mo.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [resolvedTheme])

  if (domDark !== null) return domDark ? 'dark' : 'light'
  return resolvedTheme === 'dark' ? 'dark' : 'light'
}

const inkProbe =
  typeof document === 'undefined' ? null : document.createElement('canvas')
const cropProbe =
  typeof document === 'undefined' ? null : document.createElement('canvas')
const pixelProbe =
  typeof document === 'undefined' ? null : document.createElement('canvas')

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v
}

function parseRgbChannel(raw: string): number {
  const trimmed = raw.trim()
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed.slice(0, -1))
    return Number.isFinite(pct) ? clamp01(pct / 100) : 0
  }
  const num = Number.parseFloat(trimmed)
  return Number.isFinite(num) ? clamp01(num / 255) : 0
}

function parseAlphaChannel(raw: string | undefined): number {
  if (!raw) return 1
  const trimmed = raw.trim()
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed.slice(0, -1))
    return Number.isFinite(pct) ? clamp01(pct / 100) : 1
  }
  const num = Number.parseFloat(trimmed)
  return Number.isFinite(num) ? clamp01(num) : 1
}

function parseCssColorRgba(
  cssColor: string,
): [number, number, number, number] {
  const trimmed = cssColor.trim()
  if (!trimmed || trimmed === 'transparent' || trimmed === 'none') {
    return [0, 0, 0, 0]
  }

  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1)
    if (/^[0-9a-f]{6}$/i.test(hex)) {
      const [r, g, b] = hexToEncodedRgb(trimmed)
      return [r, g, b, 1]
    }
    if (/^[0-9a-f]{8}$/i.test(hex)) {
      const [r, g, b] = hexToEncodedRgb(`#${hex.slice(0, 6)}`)
      const a = Number.parseInt(hex.slice(6, 8), 16) / 255
      return [r, g, b, a]
    }
    if (/^[0-9a-f]{3}$/i.test(hex)) {
      return [
        Number.parseInt(hex[0]!, 16) / 15,
        Number.parseInt(hex[1]!, 16) / 15,
        Number.parseInt(hex[2]!, 16) / 15,
        1,
      ]
    }
    if (/^[0-9a-f]{4}$/i.test(hex)) {
      return [
        Number.parseInt(hex[0]!, 16) / 15,
        Number.parseInt(hex[1]!, 16) / 15,
        Number.parseInt(hex[2]!, 16) / 15,
        Number.parseInt(hex[3]!, 16) / 15,
      ]
    }
  }

  // Fast comma-separated or CSS Color 4 space/slash rgb()/rgba() parser
  const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/i.exec(trimmed)
  if (rgbMatch?.[1]) {
    const body = rgbMatch[1].trim()
    if (body.includes(',')) {
      const parts = body.split(',')
      if (parts.length >= 3) {
        return [
          parseRgbChannel(parts[0]!),
          parseRgbChannel(parts[1]!),
          parseRgbChannel(parts[2]!),
          parseAlphaChannel(parts[3]),
        ]
      }
    } else {
      const [colorPart, alphaPart] = body.split('/')
      const parts = (colorPart ?? '').trim().split(/\s+/)
      if (parts.length >= 3) {
        return [
          parseRgbChannel(parts[0]!),
          parseRgbChannel(parts[1]!),
          parseRgbChannel(parts[2]!),
          parseAlphaChannel(alphaPart),
        ]
      }
    }
  }

  // Fallback for oklch(), oklab(), hsl(), color-mix(), named colors via 1x1 2D canvas
  try {
    if (inkProbe) {
      inkProbe.width = 1
      inkProbe.height = 1
      const ctx = inkProbe.getContext('2d', { willReadFrequently: true })
      if (ctx) {
        ctx.clearRect(0, 0, 1, 1)
        ctx.fillStyle = trimmed
        ctx.fillRect(0, 0, 1, 1)
        const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
        return [r / 255, g / 255, b / 255, a / 255]
      }
    }
  } catch {
    // Ignore canvas probe failure in restricted/headless environments
  }

  return [0, 0, 0, 0]
}

function readComputedEncodedRgb(
  cssColor: string,
  fallback: EncodedRgb,
): EncodedRgb {
  const [r, g, b, a] = parseCssColorRgba(cssColor)
  return a > 0.005 ? [r, g, b] : fallback
}

function resolveVeilGridDimensions(
  width: number,
  height: number,
): { cols: number; rows: number } {
  if (width >= 260 && height >= 90) {
    return width >= 520 && height >= 160
      ? { cols: 24, rows: 12 }
      : { cols: 20, rows: 10 }
  }
  return { cols: 12, rows: 6 }
}

function trySampleElementPixel(
  el: Element,
  clientX: number,
  clientY: number,
): [number, number, number, number] | null {
  if (!pixelProbe) return null
  const rect = el.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return null

  let srcW = 0
  let srcH = 0
  if (el instanceof HTMLCanvasElement) {
    srcW = el.width
    srcH = el.height
  } else if (el instanceof HTMLImageElement) {
    if (!el.complete || el.naturalWidth <= 0 || el.naturalHeight <= 0) {
      return null
    }
    srcW = el.naturalWidth
    srcH = el.naturalHeight
  } else {
    return null
  }
  if (srcW <= 0 || srcH <= 0) return null

  const u = clamp01((clientX - rect.left) / rect.width)
  const v = clamp01((clientY - rect.top) / rect.height)
  const sx = Math.min(srcW - 1, Math.max(0, Math.floor(u * srcW)))
  const sy = Math.min(srcH - 1, Math.max(0, Math.floor(v * srcH)))

  try {
    pixelProbe.width = 1
    pixelProbe.height = 1
    const ctx = pixelProbe.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.clearRect(0, 0, 1, 1)
    ctx.drawImage(el, sx, sy, 1, 1, 0, 0, 1, 1)
    const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
    return [r / 255, g / 255, b / 255, a / 255]
  } catch {
    // Tainted cross-origin media or unreadable buffer
    return null
  }
}

function sampleCanvasCropToRgbaGrid(
  srcCanvas: HTMLCanvasElement | null,
  hostRect: RectLike,
  cols: number,
  rows: number,
): Uint8ClampedArray | null {
  if (!srcCanvas || !cropProbe || srcCanvas.width <= 0 || srcCanvas.height <= 0) {
    return null
  }
  const srcRect = srcCanvas.getBoundingClientRect()
  if (srcRect.width < 1 || srcRect.height < 1) return null

  const scaleX = srcCanvas.width / srcRect.width
  const scaleY = srcCanvas.height / srcRect.height
  const sx = Math.max(
    0,
    Math.min(srcCanvas.width - 1, (hostRect.left - srcRect.left) * scaleX),
  )
  const sy = Math.max(
    0,
    Math.min(srcCanvas.height - 1, (hostRect.top - srcRect.top) * scaleY),
  )
  const sw = Math.max(1, Math.min(srcCanvas.width - sx, hostRect.width * scaleX))
  const sh = Math.max(
    1,
    Math.min(srcCanvas.height - sy, hostRect.height * scaleY),
  )

  try {
    if (cropProbe.width !== cols) cropProbe.width = cols
    if (cropProbe.height !== rows) cropProbe.height = rows
    const ctx = cropProbe.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.clearRect(0, 0, cols, rows)
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, cols, rows)
    return ctx.getImageData(0, 0, cols, rows).data
  } catch {
    return null
  }
}

function sampleDomStackPremulLinearAtPoint(
  px: number,
  py: number,
  hostEl: HTMLElement,
  sheetEl: Element,
  fgLum: number,
): PremulLinearSample {
  if (
    typeof document === 'undefined' ||
    typeof document.elementsFromPoint !== 'function' ||
    typeof window === 'undefined'
  ) {
    return { r: 0, g: 0, b: 0, a: 0 }
  }

  let hits: Element[]
  try {
    hits = document.elementsFromPoint(px, py)
  } catch {
    return { r: 0, g: 0, b: 0, a: 0 }
  }

  const layers: Array<{ encodedRgb: EncodedRgb; alpha: number }> = []

  for (const hit of hits) {
    if (hit === hostEl || hostEl.contains(hit)) continue
    if (
      hit.hasAttribute('data-surface-contrast-veil') ||
      hit.hasAttribute('data-squircle-contour') ||
      hit.hasAttribute('data-liquid-canvas') ||
      hit.hasAttribute('data-theme-field-canvas')
    ) {
      continue
    }
    if (
      hit === sheetEl ||
      hit.classList.contains('sheet') ||
      hit === document.body ||
      hit === document.documentElement
    ) {
      break
    }

    const cs = window.getComputedStyle(hit)
    if (cs.visibility === 'hidden') continue
    const parsedOpacity = Number.parseFloat(cs.opacity)
    const elOpacity = Number.isFinite(parsedOpacity)
      ? clamp01(parsedOpacity)
      : 1
    if (elOpacity <= 0.02) continue

    const parsedBg = parseCssColorRgba(cs.backgroundColor)
    const bgAlpha = parsedBg[3] * elOpacity
    let opaqueStop = false

    if (bgAlpha > 0.03) {
      layers.push({
        encodedRgb: [parsedBg[0], parsedBg[1], parsedBg[2]],
        alpha: bgAlpha,
      })
      if (bgAlpha >= 0.99) opaqueStop = true
    }

    const tag = hit.tagName.toUpperCase()
    const isMermaid = hit.hasAttribute('data-mermaid-diagram')
    if (tag === 'IMG' || tag === 'CANVAS') {
      const sampled = trySampleElementPixel(hit, px, py)
      if (sampled && sampled[3] * elOpacity > 0.03) {
        layers.push({
          encodedRgb: [sampled[0], sampled[1], sampled[2]],
          alpha: sampled[3] * elOpacity,
        })
        if (sampled[3] * elOpacity >= 0.99) opaqueStop = true
      } else {
        // Conservative warning blend for cross-origin/unreadable media so veil stays protective.
        const conservativeRgb: EncodedRgb =
          fgLum <= 0.18 ? [0.24, 0.25, 0.28] : [0.74, 0.75, 0.78]
        layers.push({ encodedRgb: conservativeRgb, alpha: 0.65 * elOpacity })
      }
    } else if ((tag === 'SVG' || isMermaid) && bgAlpha <= 0.03) {
      const inkToken =
        cs.fill && cs.fill !== 'none'
          ? cs.fill
          : cs.stroke && cs.stroke !== 'none'
            ? cs.stroke
            : cs.color
      const parsedInk = parseCssColorRgba(inkToken)
      const diagramRgb: EncodedRgb =
        parsedInk[3] > 0.05
          ? [parsedInk[0], parsedInk[1], parsedInk[2]]
          : fgLum <= 0.18
            ? [0.25, 0.27, 0.3]
            : [0.76, 0.78, 0.82]
      layers.push({ encodedRgb: diagramRgb, alpha: 0.45 * elOpacity })
    } else if (bgAlpha <= 0.03) {
      let hasDirectText = false
      for (let ci = 0; ci < hit.childNodes.length; ci++) {
        const cn = hit.childNodes[ci]
        if (cn && cn.nodeType === 3 && cn.textContent && cn.textContent.trim().length > 0) {
          hasDirectText = true
          break
        }
      }
      if (hasDirectText) {
        const parsedTextInk = parseCssColorRgba(cs.color)
        if (parsedTextInk[3] > 0.05) {
          layers.push({
            encodedRgb: [parsedTextInk[0], parsedTextInk[1], parsedTextInk[2]],
            alpha: 0.42 * parsedTextInk[3] * elOpacity,
          })
        }
      }
    }

    if (opaqueStop) break
  }

  if (layers.length === 0) {
    return { r: 0, g: 0, b: 0, a: 0 }
  }

  // Composite discovered layers back-to-front in premultiplied linear RGB over transparent.
  let accLin: LinearRgb = [0, 0, 0]
  let accAlpha = 0
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]!
    const srcLin: LinearRgb = [
      srgbEncodedChannelToLinear(layer.encodedRgb[0]),
      srgbEncodedChannelToLinear(layer.encodedRgb[1]),
      srgbEncodedChannelToLinear(layer.encodedRgb[2]),
    ]
    const comp = compositeLinearRgb(srcLin, layer.alpha, accLin, accAlpha)
    accLin = comp.linearRgb
    accAlpha = comp.alpha
  }

  return {
    r: accLin[0] * accAlpha,
    g: accLin[1] * accAlpha,
    b: accLin[2] * accAlpha,
    a: accAlpha,
  }
}

function buildDomProbeLattice(
  hostEl: HTMLElement,
  hostRect: RectLike,
  sheetEl: Element,
  fgLum: number,
): PremulLinearSample[] {
  const lattice: PremulLinearSample[] = new Array<PremulLinearSample>(
    PROBE_COLS * PROBE_ROWS,
  )
  for (let pr = 0; pr < PROBE_ROWS; pr++) {
    const pv = pr / (PROBE_ROWS - 1)
    const py = hostRect.top + hostRect.height * pv
    for (let pc = 0; pc < PROBE_COLS; pc++) {
      const pu = pc / (PROBE_COLS - 1)
      const px = hostRect.left + hostRect.width * pu
      lattice[pr * PROBE_COLS + pc] = sampleDomStackPremulLinearAtPoint(
        px,
        py,
        hostEl,
        sheetEl,
        fgLum,
      )
    }
  }
  return lattice
}

function bilinearSampleProbeLattice(
  lattice: readonly PremulLinearSample[],
  uSurface: number,
  vSurface: number,
): PremulLinearSample {
  const gx = clamp01(uSurface) * (PROBE_COLS - 1)
  const gy = clamp01(vSurface) * (PROBE_ROWS - 1)
  const x0 = Math.floor(gx)
  const y0 = Math.floor(gy)
  const x1 = Math.min(PROBE_COLS - 1, x0 + 1)
  const y1 = Math.min(PROBE_ROWS - 1, y0 + 1)
  const tx = gx - x0
  const ty = gy - y0

  const p00 = lattice[y0 * PROBE_COLS + x0]!
  const p10 = lattice[y0 * PROBE_COLS + x1]!
  const p01 = lattice[y1 * PROBE_COLS + x0]!
  const p11 = lattice[y1 * PROBE_COLS + x1]!

  const w00 = (1 - tx) * (1 - ty)
  const w10 = tx * (1 - ty)
  const w01 = (1 - tx) * ty
  const w11 = tx * ty

  return {
    r: p00.r * w00 + p10.r * w10 + p01.r * w01 + p11.r * w11,
    g: p00.g * w00 + p10.g * w10 + p01.g * w01 + p11.g * w11,
    b: p00.b * w00 + p10.b * w10 + p01.b * w01 + p11.b * w11,
    a: p00.a * w00 + p10.a * w10 + p01.a * w01 + p11.a * w11,
  }
}

function applyObstaclesAtPoint(
  baseEncoded: EncodedRgb,
  px: number,
  py: number,
  obstacles: readonly BackdropObstacle[] | undefined,
): EncodedRgb {
  if (!obstacles || obstacles.length === 0) return baseEncoded
  let current = baseEncoded
  for (const ob of obstacles) {
    if (
      px >= ob.left &&
      px <= ob.left + ob.width &&
      py >= ob.top &&
      py <= ob.top + ob.height
    ) {
      const a = ob.alpha === undefined ? 1 : clamp01(ob.alpha)
      if (a > 0.001) {
        current = compositeLinearPremultiplied(
          ob.encodedRgb,
          a,
          current,
          1,
        ).encodedSrgb
      }
    }
  }
  return current
}

/**
 * Samples the physical composite backdrop RGB directly underneath `hostEl` at normalized surface
 * coordinates `(uSurface, vSurface)` by combining the shared `ThemeFieldDescription`, any active
 * DOM layers hit by `document.elementsFromPoint`, and optional synthetic `backdropObstacles`.
 */
export function samplePhysicalBackdropRgb(params: {
  hostEl: HTMLElement
  hostRect: RectLike
  sheetEl: Element
  sheetRect: RectLike
  field: ThemeFieldDescription
  fromRgb: EncodedRgb
  shadeRgb: EncodedRgb
  uSurface: number
  vSurface: number
  foregroundLuminance?: number
  backdropObstacles?: readonly BackdropObstacle[]
}): EncodedRgb {
  const {
    hostEl,
    hostRect,
    sheetEl,
    sheetRect,
    field,
    fromRgb,
    shadeRgb,
    uSurface,
    vSurface,
    foregroundLuminance = 0.05,
    backdropObstacles,
  } = params
  const sw = Math.max(1, sheetRect.width)
  const sh = Math.max(1, sheetRect.height)
  const px = hostRect.left + hostRect.width * clamp01(uSurface)
  const py = hostRect.top + hostRect.height * clamp01(vSurface)
  const uSheet = clamp01((px - sheetRect.left) / sw)
  const vSheet = clamp01((py - sheetRect.top) / sh)

  let encoded = sampleThemeFieldAt(field, uSheet, vSheet, {
    fromRgb,
    shadeRgb,
  }).encodedRgb

  const domOverlay = sampleDomStackPremulLinearAtPoint(
    px,
    py,
    hostEl,
    sheetEl,
    foregroundLuminance,
  )
  if (domOverlay.a > 0.005) {
    const baseLin: LinearRgb = [
      srgbEncodedChannelToLinear(encoded[0]),
      srgbEncodedChannelToLinear(encoded[1]),
      srgbEncodedChannelToLinear(encoded[2]),
    ]
    const domLin: LinearRgb = [
      clamp01(domOverlay.r / domOverlay.a),
      clamp01(domOverlay.g / domOverlay.a),
      clamp01(domOverlay.b / domOverlay.a),
    ]
    const comp = compositeLinearRgb(domLin, domOverlay.a, baseLin, 1)
    encoded = [
      linearChannelToSrgbEncoded(comp.linearRgb[0]),
      linearChannelToSrgbEncoded(comp.linearRgb[1]),
      linearChannelToSrgbEncoded(comp.linearRgb[2]),
    ]
  }

  return applyObstaclesAtPoint(encoded, px, py, backdropObstacles)
}

function buildCss2dFallbackBackground(
  result: ContrastVeil2DResult,
  veilRgb: EncodedRgb,
): string {
  const vr = Math.round(clamp01(veilRgb[0]) * 255)
  const vg = Math.round(clamp01(veilRgb[1]) * 255)
  const vb = Math.round(clamp01(veilRgb[2]) * 255)
  const cssBase = `${vr} ${vg} ${vb}`

  if (result.isUniform) {
    return `rgb(${cssBase} / ${result.minAppliedAlpha.toFixed(3)})`
  }

  // Divide the 2D field into 3×2 zones and emit localized radial gradients for regional peaks
  // over the uniform base tint so canvas-less fallbacks preserve true 2D spatial locality.
  const layers: string[] = []
  const zCols = 3
  const zRows = 2
  const baseAlpha = result.minAppliedAlpha

  for (let zr = 0; zr < zRows; zr++) {
    const r0 = Math.floor((zr * result.rows) / zRows)
    const r1 = Math.max(r0 + 1, Math.floor(((zr + 1) * result.rows) / zRows))
    for (let zc = 0; zc < zCols; zc++) {
      const c0 = Math.floor((zc * result.cols) / zCols)
      const c1 = Math.max(c0 + 1, Math.floor(((zc + 1) * result.cols) / zCols))
      let peak = baseAlpha
      let peakCol = (c0 + c1 - 1) * 0.5
      let peakRow = (r0 + r1 - 1) * 0.5
      for (let r = r0; r < r1; r++) {
        for (let c = c0; c < c1; c++) {
          const a = result.appliedAlphas[r * result.cols + c] ?? baseAlpha
          if (a > peak) {
            peak = a
            peakCol = c
            peakRow = r
          }
        }
      }
      const excess = peak - baseAlpha
      if (excess > 0.015) {
        const xPct = Number(
          ((peakCol / Math.max(1, result.cols - 1)) * 100).toFixed(1),
        )
        const yPct = Number(
          ((peakRow / Math.max(1, result.rows - 1)) * 100).toFixed(1),
        )
        const radialAlpha = clamp01(excess / Math.max(0.05, 1 - baseAlpha))
        layers.push(
          `radial-gradient(ellipse 52% 62% at ${xPct}% ${yPct}%, rgb(${cssBase} / ${radialAlpha.toFixed(3)}) 0%, rgb(${cssBase} / 0) 74%)`,
        )
      }
    }
  }

  layers.push(
    `linear-gradient(to bottom, rgb(${cssBase} / ${baseAlpha.toFixed(3)}), rgb(${cssBase} / ${baseAlpha.toFixed(3)}))`,
  )
  return layers.join(', ')
}

/**
 * Converts a linear-light veil weight `a_lin` (solved such that `(1 - a_lin)*L_bg + a_lin*L_veil`
 * meets the contrast target) into the exact gamma-encoded sRGB `<canvas>` alpha `a_srgb` required
 * by web browsers' sRGB DOM compositor (`C_out = (1 - a_srgb)*C_bg + a_srgb*C_veil`).
 */
function linearVeilWeightToBrowserSrgbAlpha(
  linearWeight: number,
  bgEncoded: EncodedRgb,
  veilEncoded: EncodedRgb,
): number {
  const aLin = clamp01(linearWeight)
  if (aLin <= 1e-4) return 0
  if (aLin >= 0.9999) return 1

  let bestSrgbAlpha = aLin
  let hasActiveChannel = false

  for (let ch = 0; ch < 3; ch++) {
    const bgEnc = clamp01(bgEncoded[ch]!)
    const veilEnc = clamp01(veilEncoded[ch]!)
    const denom = veilEnc - bgEnc
    if (Math.abs(denom) <= 1e-4) continue

    const bgLin = srgbEncodedChannelToLinear(bgEnc)
    const veilLin = srgbEncodedChannelToLinear(veilEnc)
    const targetLin = clamp01((1 - aLin) * bgLin + aLin * veilLin)
    const targetEnc = linearChannelToSrgbEncoded(targetLin)
    const chAlpha = clamp01((targetEnc - bgEnc) / denom)

    if (!hasActiveChannel || chAlpha > bestSrgbAlpha) {
      bestSrgbAlpha = chAlpha
      hasActiveChannel = true
    }
  }

  return clamp01(bestSrgbAlpha)
}

function paint2dSurfaceVeil(params: {
  hostEl: HTMLElement
  canvas: HTMLCanvasElement
  material: Material
  field: ThemeFieldDescription
  mode: 'light' | 'dark'
  targetContrast: number
  baseTintAlpha: number
  previousAlphasRef: RefObject<Float32Array | null>
  lifeCanvasRef: RefObject<HTMLCanvasElement | null>
  backdropObstacles?: readonly BackdropObstacle[]
}): {
  result: ContrastVeil2DResult
  fallbackBackground: string | undefined
} | null {
  const {
    hostEl,
    canvas,
    material,
    field,
    mode,
    targetContrast,
    baseTintAlpha,
    previousAlphasRef,
    lifeCanvasRef,
    backdropObstacles,
  } = params

  const rect = hostEl.getBoundingClientRect()
  if (rect.width < 2 || rect.height < 2) return null

  const sheetEl =
    hostEl.closest('.sheet') ?? document.querySelector('.sheet') ?? document.body
  const sheetRect = sheetEl.getBoundingClientRect()
  const sw = Math.max(1, sheetRect.width)
  const sh = Math.max(1, sheetRect.height)

  const cs = window.getComputedStyle(hostEl)
  const sheetCs = window.getComputedStyle(sheetEl)
  const fgRgb = readComputedEncodedRgb(
    cs.color,
    mode === 'dark' ? [0.95, 0.96, 0.98] : [0.1, 0.12, 0.15],
  )
  const fromRgb = readComputedEncodedRgb(
    sheetCs.getPropertyValue('--sheet-top').trim(),
    mode === 'dark' ? [0.11, 0.12, 0.14] : [0.99, 0.99, 1],
  )
  const shadeRgb = readComputedEncodedRgb(
    sheetCs.getPropertyValue('--sheet-shade').trim(),
    mode === 'dark' ? [0.05, 0.06, 0.08] : [0.94, 0.95, 0.97],
  )

  // Match `computeLocalContrastRepair`'s exact linear relative luminance polarity (`F <= 0.18`).
  // Use pure neutral achromatic veils so local contrast repair never introduces chromatic tinting.
  const fgLum = relativeLuminanceSrgb(fgRgb)
  const veilRgb: EncodedRgb = fgLum <= 0.18 ? [1, 1, 1] : [0.07, 0.07, 0.07]

  // When WebGL `liquid` glass is active, account for the glass body (`--lg-body` * (1 - `--lg-show`))
  // already composited by `GlassRenderer` so we never double-veil regions that already pass contrast.
  const isLiveLiquid =
    material === 'liquid' && hostEl.getAttribute('data-liquid') === 'live'
  const surfaceRoleAttr =
    hostEl.getAttribute('data-surface-role') || 'composer'
  const liquidToneRgb = isLiveLiquid
    ? readComputedEncodedRgb(
        cs.getPropertyValue('--lg-tone') || cs.getPropertyValue('--surface-composer'),
        mode === 'dark' ? [0.1, 0.11, 0.12] : [0.96, 0.96, 0.97],
      )
    : null
  const liquidBodyRaw = isLiveLiquid
    ? Number.parseFloat(
        cs.getPropertyValue(`--cdf-${surfaceRoleAttr}-tint-alpha`) ||
          cs.getPropertyValue('--lg-body'),
      ) || (mode === 'dark' ? 0.42 : 0.36)
    : 0
  const liquidShowRaw = isLiveLiquid
    ? Number.parseFloat(
        cs.getPropertyValue(`--cdf-${surfaceRoleAttr}-transmission`) ||
          cs.getPropertyValue('--lg-show'),
      ) || (mode === 'dark' ? 0.5 : 0.55)
    : 0
  const effectiveLiquidBodyAlpha = isLiveLiquid
    ? clamp01(liquidBodyRaw * (1 - clamp01(liquidShowRaw) * 0.5))
    : 0

  const { cols, rows } = resolveVeilGridDimensions(rect.width, rect.height)

  // Sample optional Life canvas crop once per recompute (fast single readback, taint-safe).
  const activeLifeCanvas =
    lifeCanvasRef.current &&
    lifeCanvasRef.current.isConnected &&
    isVisible(lifeCanvasRef.current)
      ? lifeCanvasRef.current
      : null
  const lifeGridData = sampleCanvasCropToRgbaGrid(
    activeLifeCanvas,
    rect,
    cols,
    rows,
  )

  // Sample optional ThemeFieldBackdrop canvas crop only if ThemeFieldBackdrop is mounted
  // and readable; `sampleThemeFieldAt` always provides the authoritative analytical baseline.
  const domLattice = buildDomProbeLattice(hostEl, rect, sheetEl, fgLum)

  const prevAlphas =
    previousAlphasRef.current &&
    previousAlphasRef.current.length === cols * rows
      ? previousAlphasRef.current
      : undefined

  const sampledBackdrops: EncodedRgb[] = new Array(cols * rows)

  const result = compute2dContrastVeilGrid({
    cols,
    rows,
    foregroundEncodedSrgb: fgRgb,
    veilEncodedSrgb: veilRgb,
    targetContrast,
    minimumContrast: 4.5,
    minAlpha: isLiveLiquid ? 0 : baseTintAlpha,
    maxAlpha: 0.94,
    previousAlphas: prevAlphas,
    smoothingSigmaCells: 1.15,
    dilationRadiusCells: 1,
    sampleBackdropAt: (uSurface, vSurface, col, row) => {
      const px = rect.left + rect.width * uSurface
      const py = rect.top + rect.height * vSurface
      const uSheet = clamp01((px - sheetRect.left) / sw)
      const vSheet = clamp01((py - sheetRect.top) / sh)

      let encoded = sampleThemeFieldAt(field, uSheet, vSheet, {
        fromRgb,
        shadeRgb,
      }).encodedRgb

      if (lifeGridData) {
        const offset = (row * cols + col) * 4
        const la = (lifeGridData[offset + 3] ?? 0) / 255
        if (la > 0.02) {
          const lifeRgb: EncodedRgb = [
            (lifeGridData[offset] ?? 0) / 255,
            (lifeGridData[offset + 1] ?? 0) / 255,
            (lifeGridData[offset + 2] ?? 0) / 255,
          ]
          encoded = compositeLinearPremultiplied(
            lifeRgb,
            la,
            encoded,
            1,
          ).encodedSrgb
        }
      }

      const domOverlay = bilinearSampleProbeLattice(
        domLattice,
        uSurface,
        vSurface,
      )
      if (domOverlay.a > 0.005) {
        const baseLin: LinearRgb = [
          srgbEncodedChannelToLinear(encoded[0]),
          srgbEncodedChannelToLinear(encoded[1]),
          srgbEncodedChannelToLinear(encoded[2]),
        ]
        const domLin: LinearRgb = [
          clamp01(domOverlay.r / domOverlay.a),
          clamp01(domOverlay.g / domOverlay.a),
          clamp01(domOverlay.b / domOverlay.a),
        ]
        const comp = compositeLinearRgb(domLin, domOverlay.a, baseLin, 1)
        encoded = [
          linearChannelToSrgbEncoded(comp.linearRgb[0]),
          linearChannelToSrgbEncoded(comp.linearRgb[1]),
          linearChannelToSrgbEncoded(comp.linearRgb[2]),
        ]
      }

      let withObstacles = applyObstaclesAtPoint(
        encoded,
        px,
        py,
        backdropObstacles,
      )
      if (isLiveLiquid && liquidToneRgb && effectiveLiquidBodyAlpha > 0.005) {
        withObstacles = compositeLinearPremultiplied(
          liquidToneRgb,
          effectiveLiquidBodyAlpha,
          withObstacles,
          1,
        ).encodedSrgb
      }
      sampledBackdrops[row * cols + col] = withObstacles
      return withObstacles
    },
  })

  previousAlphasRef.current = result.appliedAlphas

  if (canvas.width !== result.cols) canvas.width = result.cols
  if (canvas.height !== result.rows) canvas.height = result.rows

  canvas.dataset.surfaceContrastVeil = material
  canvas.dataset.surfaceContrastVeil2d = `${result.cols}x${result.rows}`
  canvas.dataset.veilCols = String(result.cols)
  canvas.dataset.veilRows = String(result.rows)
  canvas.dataset.veilMinAlpha = result.minAppliedAlpha.toFixed(3)
  canvas.dataset.veilMaxAlpha = result.maxAppliedAlpha.toFixed(3)
  canvas.dataset.veilPostContrast = result.worstPostRepairContrast.toFixed(2)

  let fallbackBackground: string | undefined
  let paintedCanvas = false
  try {
    const ctx = canvas.getContext('2d')
    if (ctx) {
      const imgData = ctx.createImageData(result.cols, result.rows)
      const vr = Math.round(clamp01(veilRgb[0]) * 255)
      const vg = Math.round(clamp01(veilRgb[1]) * 255)
      const vb = Math.round(clamp01(veilRgb[2]) * 255)
      const count = result.cols * result.rows
      for (let i = 0; i < count; i++) {
        const p = i * 4
        const linearAlpha = clamp01(result.appliedAlphas[i] ?? baseTintAlpha)
        const bgCell = sampledBackdrops[i] ?? fromRgb
        const browserSrgbAlpha = linearVeilWeightToBrowserSrgbAlpha(
          linearAlpha,
          bgCell,
          veilRgb,
        )
        imgData.data[p] = vr
        imgData.data[p + 1] = vg
        imgData.data[p + 2] = vb
        imgData.data[p + 3] = Math.round(browserSrgbAlpha * 255)
      }
      ctx.putImageData(imgData, 0, 0)
      paintedCanvas = true
    }
  } catch {
    paintedCanvas = false
  }

  if (!paintedCanvas) {
    fallbackBackground = buildCss2dFallbackBackground(result, veilRgb)
    canvas.style.background = fallbackBackground
  } else if (canvas.style.background) {
    canvas.style.background = ''
  }

  return { result, fallbackBackground }
}

export function isPointerInsideSurfaceContour(
  clientX: number,
  clientY: number,
  element: HTMLElement,
  recipe: CornerRecipe,
): boolean {
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return true
  const localX = clientX - rect.left
  const localY = clientY - rect.top
  return pointInCornerContour(localX, localY, rect.width, rect.height, recipe)
}

/**
 * Headless DOM controller hook for portaled popups and menus (`useMenuGlass`) that hold a ref
 * to the popup host without wrapping its JSX children. Mounts a managed `aria-hidden="true"`
 * 2D `<canvas>` veil as the first child (`z-index: 0`, `pointer-events: none`), ensures sibling
 * popup content stays above `z-index: 0`, and cleans up completely when switching to flat/paper
 * or unmounting.
 */
export function useSurfaceOpticalVeil(
  hostRef: RefObject<HTMLElement | null>,
  material: Material,
  options?: {
    surfaceRole?: SurfaceRole
    cornerRecipe?: CornerRecipe
    baseTintAlpha?: number
    backdropObstacles?: readonly BackdropObstacle[]
  },
) {
  const { resolvedTheme } = useTheme()
  const appearance = useScopedAppearance()
  const nativeCornerShape = useAppearance(
    (s) => s.environment.nativeCornerShapeSupported,
  )

  const prevAlphasRef = useRef<Float32Array | null>(null)
  const lifeCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const mode = useEffectiveColorMode(resolvedTheme)
  const surfaceRole: SurfaceRole = options?.surfaceRole ?? 'popover'
  const field = appearance.backgroundFields[mode]
  const roleTuning = appearance.materialTuning[surfaceRole]
  const targetContrast =
    roleTuning?.readabilityTarget ?? appearance.cdfProfile.proseTargetContrast
  const effectiveBaseTintAlpha =
    options?.baseTintAlpha ?? roleTuning?.tintAlpha ?? 0.08
  const cornerRecipe = options?.cornerRecipe
  const backdropObstacles = options?.backdropObstacles

  useEffect(() => {
    const el = hostRef.current
    if (
      !el ||
      typeof window === 'undefined' ||
      (material !== 'glass' && material !== 'liquid')
    ) {
      prevAlphasRef.current = null
      return
    }

    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    canvas.dataset.surfaceContrastVeil = material
    canvas.dataset.surfaceContrastVeil2d = '12x6'
    canvas.className = 'pointer-events-none absolute inset-0 h-full w-full'
    Object.assign(canvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      zIndex: '0',
      pointerEvents: 'none',
      borderRadius: 'inherit',
      imageRendering: 'auto',
    })

    el.prepend(canvas)

    // Ensure sibling popup children paint above the z-index: 0 veil canvas and restore on cleanup.
    const lifted = new Map<HTMLElement, { position: string; zIndex: string }>()
    const liftChildrenAboveVeil = () => {
      if (el.firstElementChild !== canvas) {
        el.prepend(canvas)
      }
      for (const child of Array.from(el.children)) {
        if (!(child instanceof HTMLElement)) continue
        if (
          child === canvas ||
          child.hasAttribute('data-surface-contrast-veil') ||
          child.hasAttribute('data-squircle-contour') ||
          child.hasAttribute('data-liquid-canvas')
        ) {
          continue
        }
        if (lifted.has(child)) continue
        const prev = {
          position: child.style.position,
          zIndex: child.style.zIndex,
        }
        const childCs = window.getComputedStyle(child)
        let changed = false
        if (!childCs.position || childCs.position === 'static') {
          child.style.position = 'relative'
          changed = true
        }
        const zNum = Number.parseInt(childCs.zIndex, 10)
        if (!Number.isFinite(zNum) || zNum <= 0) {
          child.style.zIndex = '1'
          changed = true
        }
        if (changed) {
          lifted.set(child, prev)
        }
      }
    }

    liftChildrenAboveVeil()

    // Reset temporal hysteresis across static theme/field/material switches so a single
    // on-demand paint snaps to the exact analytical veil (preserving hysteresis across scroll/Life frames).
    prevAlphasRef.current = null

    let raf = 0
    let lastLifePaint = 0

    const updateClipPath = () => {
      if (
        cornerRecipe &&
        cornerRecipe.shape === 'squircle' &&
        cornerRecipe.radiusPx > 0 &&
        !nativeCornerShape
      ) {
        const rect = el.getBoundingClientRect()
        if (rect.width > 2 && rect.height > 2) {
          const path = buildSuperellipseBoxSvgPath(
            rect.width,
            rect.height,
            cornerRecipe,
            0,
            24,
          )
          canvas.style.clipPath = `path("${path}")`
          return
        }
      }
      canvas.style.clipPath = ''
    }

    const computeVeil = () => {
      raf = 0
      updateClipPath()
      paint2dSurfaceVeil({
        hostEl: el,
        canvas,
        material,
        field,
        mode,
        targetContrast,
        baseTintAlpha: effectiveBaseTintAlpha,
        previousAlphasRef: prevAlphasRef,
        lifeCanvasRef,
        backdropObstacles,
      })
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(computeVeil)
    }

    computeVeil()

    const ro = new ResizeObserver(schedule)
    ro.observe(el)

    const mo = new MutationObserver(() => {
      liftChildrenAboveVeil()
    })
    mo.observe(el, { childList: true })

    const stopLife = onLifeFrame((lifeCanvas) => {
      lifeCanvasRef.current = lifeCanvas
      const now = performance.now()
      if (now - lastLifePaint >= LIFE_THROTTLE_MS) {
        lastLifePaint = now
        schedule()
      }
    })

    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', schedule, { passive: true })

    return () => {
      if (raf) cancelAnimationFrame(raf)
      ro.disconnect()
      mo.disconnect()
      stopLife()
      window.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
      canvas.remove()
      for (const [child, prev] of lifted) {
        child.style.position = prev.position
        child.style.zIndex = prev.zIndex
      }
      lifted.clear()
    }
  }, [
    hostRef,
    material,
    field,
    mode,
    targetContrast,
    effectiveBaseTintAlpha,
    cornerRecipe,
    nativeCornerShape,
    backdropObstacles,
  ])
}

type OuterBoxShadow = {
  x: number
  y: number
  blur: number
  spread: number
  color: string
}

/** The outer (non-inset) entries of a computed box-shadow, in list order. */
export function parseOuterBoxShadows(value: string): OuterBoxShadow[] {
  if (!value || value === 'none') return []
  const entries: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      entries.push(value.slice(start, i))
      start = i + 1
    }
  }
  entries.push(value.slice(start))
  const shadows: OuterBoxShadow[] = []
  for (const raw of entries) {
    const entry = raw.trim()
    if (!entry || /\binset\b/.test(entry)) continue
    const color =
      /(?:rgba?|hsla?|oklab|oklch|lab|lch|color)\([^)]*\)|#[0-9a-f]{3,8}\b|\btransparent\b/i.exec(
        entry,
      )?.[0] ?? 'rgb(0 0 0)'
    const lengths = entry
      .replace(color, ' ')
      .trim()
      .split(/\s+/)
      .map((t) => Number.parseFloat(t))
      .filter((n) => Number.isFinite(n))
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths
    if (color === 'transparent' || /\/\s*0\)|,\s*0\)$/.test(color)) continue
    shadows.push({ x, y, blur: Math.max(0, blur), spread, color })
  }
  return shadows
}

export function SurfaceOpticalLayer({
  hostRef,
  material,
  cornerRecipe,
  borderPx = 1,
  baseTintAlpha,
  surfaceRole = 'composer',
  backdropObstacles,
}: {
  hostRef: RefObject<HTMLElement | null>
  material: Material
  cornerRecipe: CornerRecipe
  borderPx?: number
  baseTintAlpha?: number
  surfaceRole?: SurfaceRole
  backdropObstacles?: readonly BackdropObstacle[]
}) {
  const { resolvedTheme } = useTheme()
  const appearance = useScopedAppearance()
  const nativeCornerShape = useAppearance(
    (s) => s.environment.nativeCornerShapeSupported,
  )
  const opticalDiagnostic = useCustomizeUi((s) => s.opticalDiagnostic)

  // The host's border box, and its top and left border widths: the veil and
  // the contour are drawn in border-box coordinates (as the clip path is), so
  // they sit at minus the border from the padding box their absolute
  // positioning starts at.
  const [size, setSize] = useState<{
    width: number
    height: number
    borderLeft: number
    borderTop: number
  }>({
    width: 0,
    height: 0,
    borderLeft: 0,
    borderTop: 0,
  })
  const veilCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const selfAnchorRef = useRef<HTMLSpanElement | null>(null)
  const prevAlphasRef = useRef<Float32Array | null>(null)
  const lifeCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const resolveHostElement = (): HTMLElement | null =>
    hostRef.current ?? selfAnchorRef.current?.parentElement ?? null

  const mode = useEffectiveColorMode(resolvedTheme)
  const field = appearance.backgroundFields[mode]
  const roleTuning = appearance.materialTuning[surfaceRole]
  const targetContrast =
    roleTuning?.readabilityTarget ?? appearance.cdfProfile.proseTargetContrast
  const effectiveBaseTintAlpha =
    baseTintAlpha ?? roleTuning?.tintAlpha ?? 0.08

  // Measure host geometry for proportional radius clamping & exact superellipse SVG path.
  // Fall back to `selfAnchorRef.current?.parentElement` when a slot/render-prop wrapper
  // (e.g. `ComposerPrimitive.AttachmentDropzone`) populates `hostRef.current` after child layout effects.
  useLayoutEffect(() => {
    const el = resolveHostElement()
    if (!el || typeof window === 'undefined') return
    const update = () => {
      const target = resolveHostElement() ?? el
      const rect = target.getBoundingClientRect()
      const cs = window.getComputedStyle(target)
      const borderLeft = Number.parseFloat(cs.borderLeftWidth) || 0
      const borderTop = Number.parseFloat(cs.borderTopWidth) || 0
      setSize((cur) =>
        Math.abs(cur.width - rect.width) < 0.25 &&
        Math.abs(cur.height - rect.height) < 0.25 &&
        cur.borderLeft === borderLeft &&
        cur.borderTop === borderTop
          ? cur
          : { width: rect.width, height: rect.height, borderLeft, borderTop },
      )
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hostRef, material, cornerRecipe.shape, cornerRecipe.radiusPx])

  const cornerGeom = useMemo(
    () => resolveEffectiveCornerGeometry(size.width, size.height, cornerRecipe),
    [size.width, size.height, cornerRecipe],
  )

  // Write requested/effective radius & corner-shape diagnostics onto host element.
  // Never write `data-effective-radius="0"` before initial geometry is measured (`size.width <= 0`)
  // unless `square` or `radiusPx === 0` was explicitly requested, so WebGL liquid glass never
  // locks a 0px radius on mount.
  useLayoutEffect(() => {
    const el = resolveHostElement()
    if (!el) return
    el.dataset.cornerShape = cornerRecipe.shape
    const requested =
      cornerRecipe.shape === 'square' ? 0 : cornerRecipe.radiusPx
    el.dataset.requestedRadius = `${requested}`
    if (size.width > 0 && size.height > 0) {
      el.dataset.effectiveRadius = `${Number(cornerGeom.effectiveRadiiPx.topLeft.toFixed(2))}`
      if (cornerGeom.clampedBySize) el.dataset.cornerClamped = 'true'
      else delete el.dataset.cornerClamped
    } else if (requested === 0) {
      el.dataset.effectiveRadius = '0'
      delete el.dataset.cornerClamped
    } else {
      el.dataset.effectiveRadius = `${Number(requested.toFixed(2))}`
      delete el.dataset.cornerClamped
    }
  }, [hostRef, cornerRecipe.shape, cornerRecipe.radiusPx, size.width, size.height, cornerGeom])

  const showVeil = material === 'glass' || material === 'liquid'

  // Compute & paint 2D local linear-light contrast veil onto the bilinearly upscaled <canvas>
  useEffect(() => {
    const el = resolveHostElement()
    const canvas = veilCanvasRef.current
    if (!el || !canvas || typeof window === 'undefined' || !showVeil) {
      prevAlphasRef.current = null
      return
    }

    // Reset temporal hysteresis across static theme/field/material switches so a single
    // on-demand paint snaps to the exact analytical veil (preserving hysteresis across scroll/Life frames).
    prevAlphasRef.current = null

    let raf = 0
    let lastLifePaint = 0

    const computeVeil = () => {
      raf = 0
      paint2dSurfaceVeil({
        hostEl: el,
        canvas,
        material,
        field,
        mode,
        targetContrast,
        baseTintAlpha: effectiveBaseTintAlpha,
        previousAlphasRef: prevAlphasRef,
        lifeCanvasRef,
        backdropObstacles,
      })
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(computeVeil)
    }

    computeVeil()

    const ro = new ResizeObserver(schedule)
    ro.observe(el)

    const stopLife = onLifeFrame((lifeCanvas) => {
      lifeCanvasRef.current = lifeCanvas
      const now = performance.now()
      if (now - lastLifePaint >= LIFE_THROTTLE_MS) {
        lastLifePaint = now
        schedule()
      }
    })

    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', schedule, { passive: true })
    return () => {
      if (raf) cancelAnimationFrame(raf)
      ro.disconnect()
      stopLife()
      window.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
    }
  }, [
    hostRef,
    material,
    showVeil,
    field,
    mode,
    targetContrast,
    effectiveBaseTintAlpha,
    size.width,
    size.height,
    backdropObstacles,
  ])

  const useSvgSquircleFallback =
    size.width > 2 &&
    size.height > 2 &&
    ((cornerRecipe.shape === 'squircle' &&
      cornerRecipe.radiusPx > 0 &&
      !nativeCornerShape) ||
      opticalDiagnostic === 'silhouette')

  const outerPath = useMemo(() => {
    if (!useSvgSquircleFallback) return ''
    return buildSuperellipseBoxSvgPath(
      size.width,
      size.height,
      cornerRecipe,
      0,
      24,
    )
  }, [useSvgSquircleFallback, size.width, size.height, cornerRecipe])

  const isLiquidSurface =
    material === 'liquid' && opticalDiagnostic !== 'silhouette'

  const strokePath = useMemo(() => {
    // Live WebGL liquid glass owns its own beveled superellipse contour (unstroked per Theorem's
    // material grammar); never layer a second SVG hairline stroke over it.
    if (!useSvgSquircleFallback || borderPx <= 0 || isLiquidSurface) return ''
    return buildSuperellipseBoxSvgPath(
      size.width,
      size.height,
      cornerRecipe,
      borderPx * 0.5,
      24,
    )
  }, [
    useSvgSquircleFallback,
    size.width,
    size.height,
    cornerRecipe,
    borderPx,
    isLiquidSurface,
  ])

  // C13-09: In browsers without native `corner-shape: squircle` (Firefox, Safari),
  // CSS `border-radius: R` draws an n=2 circular arc (0.2929*R diagonal inset) that
  // chops off the fuller n=4 superellipse corners (0.1591*R diagonal inset) on
  // non-WebGL surfaces (`flat`, `paper`, `glass`, and `silhouette` diagnostics).
  // Project the exact `outerPath` contour onto `hostRef` and render an unclipped sibling
  // shadow silhouette behind `hostRef` (zero `filter` on text ancestors) so elevation is
  // preserved at every shadow depth and transparency level.
  const clipHostToSuperellipse =
    useSvgSquircleFallback && Boolean(outerPath) && !isLiquidSurface

  const shadowScale = roleTuning?.shadowScale ?? 1
  const needsExternalClippedBackdrop =
    useSvgSquircleFallback &&
    Boolean(outerPath) &&
    (material === 'glass' || material === 'liquid')

  useLayoutEffect(() => {
    const el = resolveHostElement()
    if (!el || (!clipHostToSuperellipse && !needsExternalClippedBackdrop)) return
    const prevClipPath = el.style.clipPath
    const prevBorderRadius = el.style.borderRadius
    const prevBorderColor = el.style.borderColor
    const prevBackdropFilter = el.style.backdropFilter
    const computedShadow = window.getComputedStyle(el).boxShadow
    const hadVisibleShadow =
      clipHostToSuperellipse &&
      Boolean(computedShadow) &&
      computedShadow !== 'none' &&
      shadowScale > 0.01 &&
      (material === 'glass' || material === 'paper' || material === 'flat')

    if (clipHostToSuperellipse) {
      el.style.clipPath = `path("${outerPath}")`
      el.style.borderRadius = '0px'
      el.style.borderColor = 'transparent'
    }

    let shadowUnderlay: SVGSVGElement | null = null
    let backdropUnderlay: HTMLDivElement | null = null
    const parent = el.parentElement
    if (hadVisibleShadow && parent) {
      // The clip removes the host's own outer box-shadows, so each one is
      // drawn again around the superellipse: the same colour, offset, blur
      // and spread (a spread scales the contour by that many pixels a side),
      // and the area inside the contour masked away so nothing darkens a
      // translucent body. The host's shadows are the single source; inset
      // shadows still paint inside the clip.
      const outerShadows = parseOuterBoxShadows(computedShadow)
      const svgNs = 'http://www.w3.org/2000/svg'
      const maskId = `cdf-squircle-shadow-mask-${Math.random().toString(36).slice(2)}`
      const pad = outerShadows.reduce(
        (m, sh) =>
          Math.max(
            m,
            Math.abs(sh.x) + Math.abs(sh.y) + sh.blur * 1.5 + Math.max(0, sh.spread),
          ),
        2,
      )
      shadowUnderlay = document.createElementNS(svgNs, 'svg')
      shadowUnderlay.setAttribute('aria-hidden', 'true')
      shadowUnderlay.setAttribute('data-squircle-shadow-underlay', '')
      shadowUnderlay.setAttribute('width', `${size.width}`)
      shadowUnderlay.setAttribute('height', `${size.height}`)
      shadowUnderlay.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`)
      Object.assign(shadowUnderlay.style, {
        position: 'absolute',
        left: `${el.offsetLeft}px`,
        top: `${el.offsetTop}px`,
        width: `${size.width}px`,
        height: `${size.height}px`,
        overflow: 'visible',
        pointerEvents: 'none',
        zIndex: '-1',
      })
      const mask = document.createElementNS(svgNs, 'mask')
      mask.setAttribute('id', maskId)
      mask.setAttribute('maskUnits', 'userSpaceOnUse')
      for (const [k, v] of Object.entries({
        x: -pad,
        y: -pad,
        width: size.width + 2 * pad,
        height: size.height + 2 * pad,
      }))
        mask.setAttribute(k, `${v}`)
      const maskRect = document.createElementNS(svgNs, 'rect')
      for (const [k, v] of Object.entries({
        x: -pad,
        y: -pad,
        width: size.width + 2 * pad,
        height: size.height + 2 * pad,
        fill: '#fff',
      }))
        maskRect.setAttribute(k, `${v}`)
      const maskHole = document.createElementNS(svgNs, 'path')
      maskHole.setAttribute('d', outerPath)
      maskHole.setAttribute('fill', '#000')
      mask.append(maskRect, maskHole)
      const group = document.createElementNS(svgNs, 'g')
      group.setAttribute('mask', `url(#${maskId})`)
      const cx = size.width / 2
      const cy = size.height / 2
      // Painted back to front, as box-shadow lists them front to back.
      for (const sh of [...outerShadows].reverse()) {
        const p = document.createElementNS(svgNs, 'path')
        p.setAttribute('d', outerPath)
        p.setAttribute('fill', sh.color)
        const sx = (size.width + 2 * sh.spread) / Math.max(1, size.width)
        const sy = (size.height + 2 * sh.spread) / Math.max(1, size.height)
        p.setAttribute(
          'transform',
          `translate(${sh.x + cx} ${sh.y + cy}) scale(${Math.max(0, sx)} ${Math.max(0, sy)}) translate(${-cx} ${-cy})`,
        )
        if (sh.blur > 0) p.style.filter = `blur(${sh.blur / 2}px)`
        group.appendChild(p)
      }
      shadowUnderlay.append(mask, group)
      parent.insertBefore(shadowUnderlay, el)
    }

    if (needsExternalClippedBackdrop && parent) {
      // Mount backdrop-filter OUTSIDE `el`'s `isolation: isolate` Backdrop Root
      // (W3C Filter Effects L2). Use `borderRadius: R` rather than `clip-path: path(...)`
      // on the backdrop-filter element itself because Gecko WebRender skips backdrop
      // blur when an SVG `path()` clip-path is attached directly to the blur node, and
      // on [0, 1]^2 `u^2 + v^2 <= 1 => u^4 + v^4 <= 1` so circular radius R sits strictly
      // inside the n=4 superellipse contour without leaking outside the corners.
      backdropUnderlay = document.createElement('div')
      backdropUnderlay.setAttribute('aria-hidden', 'true')
      backdropUnderlay.setAttribute('data-squircle-liquid-backdrop', '')
      const effectiveRadiusPx = Math.max(
        0,
        Number(cornerGeom.effectiveRadiiPx.topLeft.toFixed(2)),
      )
      const blurExpr =
        material === 'liquid'
          ? 'blur(var(--liquid-see-blur, 18px)) saturate(1.2)'
          : 'blur(var(--glass-blur, 18px)) saturate(var(--glass-saturate, 1.25))'
      Object.assign(backdropUnderlay.style, {
        position: 'absolute',
        left: `${el.offsetLeft}px`,
        top: `${el.offsetTop}px`,
        width: `${size.width}px`,
        height: `${size.height}px`,
        pointerEvents: 'none',
        zIndex: '0',
        borderRadius: `${effectiveRadiusPx}px`,
        backdropFilter: blurExpr,
        WebkitBackdropFilter: blurExpr,
      })
      el.style.backdropFilter = 'none'
      parent.insertBefore(backdropUnderlay, el)
    }

    return () => {
      el.style.clipPath = prevClipPath
      el.style.borderRadius = prevBorderRadius
      el.style.borderColor = prevBorderColor
      el.style.backdropFilter = prevBackdropFilter
      shadowUnderlay?.remove()
      backdropUnderlay?.remove()
    }
  }, [
    hostRef,
    clipHostToSuperellipse,
    needsExternalClippedBackdrop,
    outerPath,
    cornerGeom.effectiveRadiiPx.topLeft,
    size.width,
    size.height,
    material,
    mode,
    shadowScale,
  ])

  const initialGridDims = useMemo(
    () => resolveVeilGridDimensions(size.width, size.height),
    [size.width, size.height],
  )

  if (!showVeil && !useSvgSquircleFallback) {
    return (
      <span
        ref={selfAnchorRef}
        hidden
        aria-hidden="true"
        style={{ display: 'none' }}
      />
    )
  }

  return (
    <>
      <span
        ref={selfAnchorRef}
        hidden
        aria-hidden="true"
        style={{ display: 'none' }}
      />
      {showVeil ? (
        <canvas
          ref={veilCanvasRef}
          aria-hidden="true"
          width={initialGridDims.cols}
          height={initialGridDims.rows}
          data-surface-contrast-veil={material}
          data-surface-contrast-veil-2d={`${initialGridDims.cols}x${initialGridDims.rows}`}
          className="pointer-events-none absolute"
          style={{
            left: -size.borderLeft,
            top: -size.borderTop,
            width: size.width,
            height: size.height,
            zIndex: 0,
            borderRadius: 'inherit',
            imageRendering: 'auto',
            clipPath: outerPath ? `path("${outerPath}")` : undefined,
          }}
        />
      ) : null}
      {useSvgSquircleFallback ? (
        <svg
          aria-hidden="true"
          data-squircle-contour={cornerRecipe.shape}
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
          className="pointer-events-none absolute overflow-visible"
          style={{
            left: -size.borderLeft,
            top: -size.borderTop,
            width: size.width,
            height: size.height,
            zIndex: 0,
          }}
        >
          {opticalDiagnostic === 'silhouette' ? (
            <path d={outerPath} fill="var(--surface-composer)" />
          ) : null}
          {strokePath ? (
            <path
              data-squircle-contour-stroke=""
              d={strokePath}
              fill="none"
              strokeWidth={borderPx}
            />
          ) : null}
        </svg>
      ) : null}
    </>
  )
}
