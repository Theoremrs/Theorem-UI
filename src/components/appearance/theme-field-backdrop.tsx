// SOURCING: SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §5 (C13-07: One description of the theme field).
// Renders the active resolved `ThemeFieldDescription` onto the `.sheet` backdrop using the exact
// same `paintThemeFieldToCanvas` / `themeFieldToCssProjection` math consumed by WebGL liquid glass
// and local contrast compensation. Redraws strictly on-demand (resize, mode, palette, or field edit)
// with zero idle animation loop (V16).

import { useTheme } from 'next-themes'
import { useEffect, useRef, useState } from 'react'
import { useAppearance } from '@/lib/appearance'
import { paintThemeFieldToCanvas } from '@/lib/cdf'
import type { Rgb } from '@/components/glass/liquid-glass/renderer'

function useDocumentColorMode(resolvedTheme: string | undefined): 'light' | 'dark' {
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

const colorProbe =
  typeof document === 'undefined' ? null : document.createElement('canvas')

function resolveCssColorToRgb255(cssValue: string): Rgb | undefined {
  const ctx = colorProbe?.getContext('2d', { willReadFrequently: true })
  if (!ctx || !cssValue) return undefined
  ctx.clearRect(0, 0, 1, 1)
  ctx.fillStyle = cssValue
  ctx.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data
  return [r, g, b]
}

export function ThemeFieldBackdrop() {
  const { resolvedTheme } = useTheme()
  const backgroundFields = useAppearance((s) => s.appearance.backgroundFields)
  const palette = useAppearance((s) => s.appearance.palette)
  const preset = useAppearance((s) => s.appearance.preset)
  const safeMode = useAppearance((s) => s.appearance.safeMode)
  const canvasMaterial = useAppearance((s) => s.appearance.materials.canvas)
  const hasExplicitBgOverride = useAppearance(
    (s) => s.overrides.backgroundField !== undefined,
  )
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const mode = useDocumentColorMode(resolvedTheme)
  const field = backgroundFields[mode]

  // Paint canvas when not in safe mode, respecting flat Calm and custom palette defaults unless
  // the user explicitly configured `overrides.backgroundField`, and whenever the field uses
  // OKLab multistop, radial glow lobes, solid fills, non-default presets, or non-1 depth.
  const needsCanvasPaint =
    !safeMode &&
    !(canvasMaterial === 'flat' && !hasExplicitBgOverride) &&
    !(palette === 'custom' && !hasExplicitBgOverride) &&
    (hasExplicitBgOverride ||
      field.kind === 'layered' ||
      field.kind === 'multistop-linear' ||
      field.kind === 'solid' ||
      backgroundFields.presetId !== 'deep-vertical' ||
      Math.abs(field.depth - 1) > 0.001)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !needsCanvasPaint || typeof window === 'undefined') return
    const host = canvas.parentElement
    if (!host) return

    let raf = 0
    const draw = () => {
      raf = 0
      const rect = host.getBoundingClientRect()
      if (rect.width < 1 || rect.height < 1) return
      // Downsampled internal backing resolution (smooth gradients need no 4K per-pixel CPU fill, keeping resize < 2ms!)
      const scale = 0.35
      const outW = Math.max(64, Math.min(960, Math.round(rect.width * scale)))
      const outH = Math.max(64, Math.min(720, Math.round(rect.height * scale)))
      if (canvas.width !== outW) canvas.width = outW
      if (canvas.height !== outH) canvas.height = outH
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const cs = window.getComputedStyle(host)
      const fromRgb = resolveCssColorToRgb255(
        cs.getPropertyValue('--sheet-top').trim(),
      )
      const shadeRgb = resolveCssColorToRgb255(
        cs.getPropertyValue('--sheet-shade').trim(),
      )
      const sheetOverrides =
        fromRgb && shadeRgb
          ? {
              fromRgb: [
                fromRgb[0] / 255,
                fromRgb[1] / 255,
                fromRgb[2] / 255,
              ] as [number, number, number],
              shadeRgb: [
                shadeRgb[0] / 255,
                shadeRgb[1] / 255,
                shadeRgb[2] / 255,
              ] as [number, number, number],
            }
          : undefined

      paintThemeFieldToCanvas({
        context: ctx,
        field,
        cropLeft: 0,
        cropTop: 0,
        cropWidth: outW,
        cropHeight: outH,
        sheetLeft: 0,
        sheetTop: 0,
        sheetWidth: outW,
        sheetHeight: outH,
        sheetOverrides,
      })
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(draw)
    }

    draw()
    const ro = new ResizeObserver(schedule)
    ro.observe(host)
    return () => {
      ro.disconnect()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [field, needsCanvasPaint, palette, preset, mode])

  if (!needsCanvasPaint) return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-theme-field-canvas={backgroundFields.presetId}
      className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      style={{ zIndex: 0 }}
    />
  )
}
