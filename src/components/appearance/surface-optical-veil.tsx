// SOURCING: SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §5 (C13-08: Local surface compensation; C13-09: Shape
// is not radius and is not material).
// 1. Samples the shared `ThemeFieldDescription` across horizontal columns of a translucent surface's
//    actual occupied sheet coordinates, computes linear-light contrast repair (`computeLocalContrastRepair`)
//    with hysteresis (`stepAdaptiveVeilHysteresis`), and paints a 2D adaptive veil so wide panes over
//    uneven dark/bright fields protect readability locally without opaque slab flattening.
// 2. Renders an exact superellipse (`|x/r|^n + |y/r|^n = 1`) background clip + SVG hairline border &
//    unclipped outer `:focus-within` contour when native CSS `corner-shape: squircle` is absent
//    (Firefox, Safari) or during silhouette diagnostics, while leaving foreground DOM text untouched!

import { useTheme } from 'next-themes'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useAppearance } from '@/lib/appearance'
import type { Material } from '@/lib/appearance-policy'
import {
  buildSuperellipseBoxSvgPath,
  computeLocalContrastRepair,
  hexToEncodedRgb,
  pointInCornerContour,
  resolveEffectiveCornerGeometry,
  sampleThemeFieldAt,
  stepAdaptiveVeilHysteresis,
} from '@/lib/cdf'
import type { CornerRecipe, EncodedRgb } from '@/lib/cdf'
import { useCustomizeUi } from './customize-store'

const inkProbe =
  typeof document === 'undefined' ? null : document.createElement('canvas')

function readComputedEncodedRgb(
  cssColor: string,
  fallback: EncodedRgb,
): EncodedRgb {
  if (cssColor.startsWith('#') && cssColor.length === 7) {
    return hexToEncodedRgb(cssColor)
  }
  const ctx = inkProbe?.getContext('2d', { willReadFrequently: true })
  if (!ctx || !cssColor) return fallback
  ctx.clearRect(0, 0, 1, 1)
  ctx.fillStyle = cssColor
  ctx.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data
  return [r / 255, g / 255, b / 255]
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

const BAND_COUNT = 9

export function SurfaceOpticalLayer({
  hostRef,
  material,
  cornerRecipe,
  borderPx = 1,
  baseTintAlpha = 0.08,
}: {
  hostRef: RefObject<HTMLElement | null>
  material: Material
  cornerRecipe: CornerRecipe
  borderPx?: number
  baseTintAlpha?: number
}) {
  const { resolvedTheme } = useTheme()
  const appearance = useAppearance((s) => s.appearance)
  const nativeCornerShape = useAppearance(
    (s) => s.environment.nativeCornerShapeSupported,
  )
  const opticalDiagnostic = useCustomizeUi((s) => s.opticalDiagnostic)

  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  })
  const [veilGradient, setVeilGradient] = useState<string>('transparent')
  const prevAlphasRef = useRef<number[]>(Array(BAND_COUNT).fill(baseTintAlpha))

  const mode = resolvedTheme === 'dark' ? 'dark' : 'light'
  const field = appearance.backgroundFields[mode]
  const targetContrast =
    appearance.materialTuning.composer?.readabilityTarget ??
    appearance.cdfProfile.proseTargetContrast ??
    7

  // Measure host geometry for proportional radius clamping & exact superellipse SVG path
  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el || typeof window === 'undefined') return
    const update = () => {
      const rect = el.getBoundingClientRect()
      setSize((cur) =>
        Math.abs(cur.width - rect.width) < 0.25 &&
        Math.abs(cur.height - rect.height) < 0.25
          ? cur
          : { width: rect.width, height: rect.height },
      )
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hostRef])

  const cornerGeom = useMemo(
    () => resolveEffectiveCornerGeometry(size.width, size.height, cornerRecipe),
    [size.width, size.height, cornerRecipe],
  )

  // Write requested/effective radius & corner-shape diagnostics onto host element
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    el.dataset.cornerShape = cornerRecipe.shape
    el.dataset.requestedRadius = `${cornerGeom.requestedRadiiPx.topLeft}`
    el.dataset.effectiveRadius = `${Number(cornerGeom.effectiveRadiiPx.topLeft.toFixed(2))}`
    if (cornerGeom.clampedBySize) el.dataset.cornerClamped = 'true'
    else delete el.dataset.cornerClamped
  }, [hostRef, cornerRecipe.shape, cornerGeom])

  // Compute 2D local linear-light contrast veil across horizontal bands of the pane!
  useEffect(() => {
    const el = hostRef.current
    if (
      !el ||
      typeof window === 'undefined' ||
      (material !== 'glass' && material !== 'liquid')
    ) {
      setVeilGradient('transparent')
      return
    }

    let raf = 0
    const computeVeil = () => {
      raf = 0
      const rect = el.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return
      const sheetEl =
        el.closest('.sheet') ?? document.querySelector('.sheet') ?? document.body
      const sheetRect = sheetEl.getBoundingClientRect()
      const sw = Math.max(1, sheetRect.width)
      const sh = Math.max(1, sheetRect.height)

      const cs = window.getComputedStyle(el)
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

      // Dark ink repairs toward white veil; light ink repairs toward dark obsidian veil.
      const fgLum = 0.2126 * fgRgb[0] + 0.7152 * fgRgb[1] + 0.0722 * fgRgb[2]
      const veilRgb: EncodedRgb =
        fgLum <= 0.35 ? [1, 1, 1] : [0.06, 0.07, 0.09]
      const veilCssBase =
        fgLum <= 0.35 ? '255 255 255' : '15 18 23'

      const nextAlphas: number[] = []
      const stops: string[] = []

      for (let i = 0; i < BAND_COUNT; i++) {
        const tx = i / (BAND_COUNT - 1)
        const px = rect.left + rect.width * tx
        const u = Math.min(1, Math.max(0, (px - sheetRect.left) / sw))

        // Sample top, middle, bottom at this horizontal column and pick worst-case alpha
        let worstRequired = baseTintAlpha
        for (const ty of [0.2, 0.5, 0.8]) {
          const py = rect.top + rect.height * ty
          const v = Math.min(1, Math.max(0, (py - sheetRect.top) / sh))
          const sample = sampleThemeFieldAt(field, u, v, {
            fromRgb,
            shadeRgb,
          })
          const repair = computeLocalContrastRepair({
            foregroundEncodedSrgb: fgRgb,
            backdropEncodedSrgb: sample.encodedRgb,
            veilEncodedSrgb: veilRgb,
            targetContrast,
            minimumContrast: 4.5,
            minAlpha: baseTintAlpha,
          })
          if (repair.appliedAlpha > worstRequired) {
            worstRequired = repair.appliedAlpha
          }
        }

        const prev = prevAlphasRef.current[i] ?? baseTintAlpha
        const smoothed = stepAdaptiveVeilHysteresis({
          previousAlpha: prev,
          targetAlpha: worstRequired,
          hardMinimumAlpha: baseTintAlpha,
        })
        nextAlphas.push(smoothed)
        const pct = Number((tx * 100).toFixed(1))
        stops.push(`rgb(${veilCssBase} / ${smoothed.toFixed(3)}) ${pct}%`)
      }

      prevAlphasRef.current = nextAlphas
      setVeilGradient(`linear-gradient(to right, ${stops.join(', ')})`)
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(computeVeil)
    }

    computeVeil()
    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', schedule, { passive: true })
    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
    }
  }, [
    hostRef,
    material,
    field,
    mode,
    targetContrast,
    baseTintAlpha,
    size.width,
    size.height,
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

  const strokePath = useMemo(() => {
    if (!useSvgSquircleFallback || borderPx <= 0) return ''
    return buildSuperellipseBoxSvgPath(
      size.width,
      size.height,
      cornerRecipe,
      borderPx * 0.5,
      24,
    )
  }, [useSvgSquircleFallback, size.width, size.height, cornerRecipe, borderPx])

  // Apply superellipse clip-path ONLY on the background/canvas layer or host when not clipping outer focus,
  // or render the exact squircle veil + hairline SVG contour inside the host beneath foreground content!
  const showVeil =
    (material === 'glass' || material === 'liquid') &&
    veilGradient !== 'transparent'

  if (!showVeil && !useSvgSquircleFallback) return null

  return (
    <>
      {showVeil ? (
        <div
          aria-hidden="true"
          data-surface-contrast-veil={material}
          className="pointer-events-none absolute inset-0"
          style={{
            zIndex: 0,
            borderRadius: 'inherit',
            background: veilGradient,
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
          className="pointer-events-none absolute inset-0 overflow-visible"
          style={{ zIndex: 0 }}
        >
          {opticalDiagnostic === 'silhouette' ? (
            <path d={outerPath} fill="var(--surface-composer)" />
          ) : null}
          {strokePath ? (
            <path
              d={strokePath}
              fill="none"
              stroke="var(--cdf-squircle-stroke, var(--line-control))"
              strokeWidth={borderPx}
            />
          ) : null}
        </svg>
      ) : null}
    </>
  )
}
