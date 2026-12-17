// SOURCING: SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §5 C13-09 (Shape is not radius and
// is not material): one superellipse corner (|x/r|^n + |y/r|^n = 1, n = 4 for
// squircle) projected into every layer of a surface. Where the engine draws
// `corner-shape: squircle` natively (Chromium), CSS does it all and this layer
// only records the effective radius the glass renderer reads. Where it does not
// (Firefox, Safari), the surface is clipped to the exact contour, its border
// is stroked along it, its outer shadows are drawn again around it and its
// backdrop blur sits in an underlay outside the clip, so the fill, edge,
// shadow and the liquid renderer's pane share one shape.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useAppearance } from '@/lib/appearance'
import type { Material } from '@/lib/appearance-policy'
import {
  buildSuperellipseBoxSvgPath,
  resolveEffectiveCornerGeometry,
} from '@/lib/cdf'
import type { CornerRecipe } from '@/lib/cdf'
import { useCustomizeUi } from './customize-store'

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
}: {
  hostRef: RefObject<HTMLElement | null>
  material: Material
  cornerRecipe: CornerRecipe
  borderPx?: number
}) {
  const nativeCornerShape = useAppearance(
    (s) => s.environment.nativeCornerShapeSupported,
  )
  const opticalDiagnostic = useCustomizeUi((s) => s.opticalDiagnostic)

  // The host's border box, and its top and left border widths: the contour is
  // drawn in border-box coordinates (as the clip path is), so it sits at minus
  // the border from the padding box its absolute positioning starts at.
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
  const selfAnchorRef = useRef<HTMLSpanElement | null>(null)

  const resolveHostElement = (): HTMLElement | null =>
    hostRef.current ?? selfAnchorRef.current?.parentElement ?? null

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
      const { topLeft, topRight, bottomRight, bottomLeft } =
        cornerGeom.effectiveRadiiPx
      const radii = [topLeft, topRight, bottomRight, bottomLeft]
      el.dataset.effectiveRadii = radii.join(' ')
      if (cornerRecipe.perCorner)
        el.style.setProperty(
          '--cdf-radii',
          radii.map((r) => r + 'px').join(' '),
        )
      else el.style.removeProperty('--cdf-radii')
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

  const useSvgSquircleFallback =
    size.width > 2 &&
    size.height > 2 &&
    ((cornerRecipe.shape === 'squircle' &&
      (cornerRecipe.radiusPx > 0 || Boolean(cornerRecipe.perCorner)) &&
      (!nativeCornerShape || cornerRecipe.exponent !== 4)) ||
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

  // The border, stroked along the contour in the border's own colour
  // (appearance.css --squircle-edge): transparent where the live liquid pane
  // draws its own edge.
  const strokePath = useMemo(() => {
    if (!useSvgSquircleFallback || borderPx <= 0) return ''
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
  ])

  // C13-09: In browsers without native `corner-shape: squircle` (Firefox, Safari),
  // CSS `border-radius: R` draws an n=2 circular arc (0.2929*R diagonal inset)
  // inside the fuller n=4 superellipse corner (0.1591*R diagonal inset). Clip
  // the host to the exact contour, every material alike: the liquid renderer's
  // canvas covers the border box and paints nothing outside its own n=4
  // contour, so the clip only trims the fill, border and ring CSS would have
  // drawn round. An unclipped sibling redraws the outer shadows around it.
  const clipHostToSuperellipse = useSvgSquircleFallback && Boolean(outerPath)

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
      computedShadow !== 'none'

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
      // A spread grows the box by that much a side and each corner's radius
      // by the same amount, as CSS spreads a rounded box-shadow, so a wide
      // ring keeps its width around the corner.
      const spreadPath = (spread: number) => {
        if (spread === 0) return outerPath
        const grow = (r: number) => Math.max(0, r + spread)
        const radii = cornerGeom.effectiveRadiiPx
        return buildSuperellipseBoxSvgPath(
          Math.max(0, size.width + 2 * spread),
          Math.max(0, size.height + 2 * spread),
          {
            ...cornerRecipe,
            radiusPx: grow(radii.topLeft),
            perCorner: {
              topLeft: grow(radii.topLeft),
              topRight: grow(radii.topRight),
              bottomRight: grow(radii.bottomRight),
              bottomLeft: grow(radii.bottomLeft),
            },
          },
          0,
          24,
        )
      }
      // Painted back to front, as box-shadow lists them front to back.
      for (const sh of [...outerShadows].reverse()) {
        const p = document.createElementNS(svgNs, 'path')
        p.setAttribute('d', spreadPath(sh.spread))
        p.setAttribute('fill', sh.color)
        p.setAttribute(
          'transform',
          `translate(${sh.x - sh.spread} ${sh.y - sh.spread})`,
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
          ? 'blur(var(--liquid-see-blur, 16px))'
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
    cornerRecipe,
    cornerGeom,
    size.width,
    size.height,
    material,
  ])

  if (!useSvgSquircleFallback) {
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
    </>
  )
}
