/**
 * Exclusion-aware overlay placement, screen-sized control tokens, and framing
 * geometry helpers for `@theorem/scenery`.
 *
 * Ensures Scenery overlays, action bars, probes, and comparison cards keep
 * crisp screen-sized typography and hit targets (never shrinking via scale
 * transforms) while staying clear of the active subject, neighboring tools,
 * and the floating shell composer.
 */

export interface SceneryRect {
  x: number
  y: number
  width: number
  height: number
}

export type SceneryBreakpoint = 'phone' | 'tablet' | 'desktop'

export interface SceneryControlTokens {
  readonly primaryFontPx: number
  readonly secondaryFontPx: number
  readonly readoutFontPx: number
  readonly metaFontPx: number
  readonly desktopHeightPx: number
  readonly touchHeightPx: number
  readonly gapPx: number
  readonly edgeInsetPx: number
}

export const SCENERY_CONTROL_TOKENS: SceneryControlTokens = {
  primaryFontPx: 14,
  secondaryFontPx: 13,
  readoutFontPx: 14,
  metaFontPx: 12,
  desktopHeightPx: 38,
  touchHeightPx: 44,
  gapPx: 10,
  edgeInsetPx: 14,
} as const

export function sceneryBreakpoint(width: number): SceneryBreakpoint {
  if (width < 600) return 'phone'
  if (width < 1024) return 'tablet'
  return 'desktop'
}

export function controlTargetHeight(viewportWidth: number): number {
  return viewportWidth < 600
    ? SCENERY_CONTROL_TOKENS.touchHeightPx
    : SCENERY_CONTROL_TOKENS.desktopHeightPx
}

function parseRgbColor(value: string): [number, number, number, number] | null {
  const m = value.match(
    /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i,
  )
  if (!m) return null
  return [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    m[4] !== undefined ? Number(m[4]) : 1,
  ]
}

function parseHexColor(value: string): [number, number, number] | null {
  const clean = value.trim().replace(/^#/, '')
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0]! + clean[0]!, 16),
      Number.parseInt(clean[1]! + clean[1]!, 16),
      Number.parseInt(clean[2]! + clean[2]!, 16),
    ]
  }
  if (clean.length === 6 || clean.length === 8) {
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16),
    ]
  }
  return null
}

function srgbRelativeLuminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/**
 * Inspects a CSS color string or element computed background to determine if
 * the stage backdrop is dark (WCAG relative luminance < 0.30).
 */
export function isDarkCssColor(value: string | null | undefined): boolean | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed || trimmed === 'transparent') return null
  const hex = parseHexColor(trimmed)
  if (hex) return srgbRelativeLuminance(hex[0], hex[1], hex[2]) < 0.3
  const rgb = parseRgbColor(trimmed)
  if (rgb && rgb[3] > 0.2) {
    return srgbRelativeLuminance(rgb[0], rgb[1], rgb[2]) < 0.3
  }
  return null
}

/**
 * Shared dark-surface theme detector across all Scenery UI components.
 * Checks actual rendered surface/stage background luminance first (so a dark
 * underwater or night Scenery scene never renders a glaring bright-white pill
 * even when the host shell is in light mode), then falls back to document theme.
 */
export function detectSurfaceDarkTheme(container?: HTMLElement | null): boolean {
  if (typeof document === 'undefined') return false
  const candidates: Array<Element | null> = [
    container ?? null,
    document.querySelector('[data-theorem-scenery-host]'),
    document.body,
    document.documentElement,
  ]
  for (const el of candidates) {
    if (!el) continue
    if (el instanceof HTMLElement && el.dataset.surfaceTone) {
      return el.dataset.surfaceTone === 'dark'
    }
    const bg =
      (el instanceof HTMLElement ? el.style.backgroundColor : '') ||
      getComputedStyle(el).backgroundColor
    const dark = isDarkCssColor(bg)
    if (dark !== null) return dark
  }
  const root = document.documentElement
  return (
    root.classList.contains('dark') ||
    root.dataset.theme === 'dark' ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      !root.classList.contains('light') &&
      root.dataset.theme !== 'light' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches)
  )
}

export interface SceneryChromeInsets {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
  readonly clearRect: SceneryRect
}

/**
 * Computes host-chrome safe-area insets (top, right, bottom, left) and usable
 * `clearRect` directly from `surface.exclusions` so full-bleed Scenery scenes
 * keep labels and essential controls clear of the sidebar, rail, and composer.
 */
export function computeSceneryChromeInsets(
  viewport: { width: number; height: number },
  exclusions: ReadonlyArray<SceneryRect>,
  padding = SCENERY_CONTROL_TOKENS.edgeInsetPx,
): SceneryChromeInsets {
  const clearRect = computeClearFrameRect(viewport, exclusions, padding)
  return {
    top: clearRect.y,
    left: clearRect.x,
    right: Math.max(padding, Math.round(viewport.width - (clearRect.x + clearRect.width))),
    bottom: Math.max(padding, Math.round(viewport.height - (clearRect.y + clearRect.height))),
    clearRect,
  }
}

export function rectOverlapArea(a: SceneryRect, b: SceneryRect): number {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return 0
  const x0 = Math.max(a.x, b.x)
  const y0 = Math.max(a.y, b.y)
  const x1 = Math.min(a.x + a.width, b.x + b.width)
  const y1 = Math.min(a.y + a.height, b.y + b.height)
  return x1 > x0 && y1 > y0 ? (x1 - x0) * (y1 - y0) : 0
}

export function rectsOverlap(
  a: SceneryRect,
  b: SceneryRect,
  margin = 0,
): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) {
    return false
  }
  const m = Math.max(0, margin)
  return (
    a.x < b.x + b.width + m &&
    a.x + a.width > b.x - m &&
    a.y < b.y + b.height + m &&
    a.y + a.height > b.y - m
  )
}

/**
 * Identifies the primary bottom-half floating exclusion (e.g. the persistent
 * liquid-glass composer) from a list of stage-local exclusion rectangles.
 */
export function findComposerRect(
  viewport: { width: number; height: number },
  exclusions: ReadonlyArray<SceneryRect>,
): SceneryRect | null {
  let best: SceneryRect | null = null
  let bestScore = -1
  for (const ex of exclusions) {
    if (ex.width <= 0 || ex.height <= 0) continue
    const bottom = ex.y + ex.height
    const centerY = ex.y + ex.height / 2
    if (centerY < viewport.height * 0.5 && bottom < viewport.height * 0.65) {
      continue
    }
    const score = bottom * 2 + ex.width
    if (score > bestScore) {
      bestScore = score
      best = ex
    }
  }
  return best
}

/**
 * Computes the usable clear framing area inside `viewport`, respecting actual
 * host exclusions without blindly wasting an entire edge band for small
 * corner overlays.
 */
export function computeClearFrameRect(
  viewport: { width: number; height: number },
  exclusions: ReadonlyArray<SceneryRect>,
  padding = SCENERY_CONTROL_TOKENS.edgeInsetPx,
): SceneryRect {
  const pad = Math.max(0, padding)
  let left = pad
  let top = pad
  let right = Math.max(left + 1, viewport.width - pad)
  let bottom = Math.max(top + 1, viewport.height - pad)
  const clearance = SCENERY_CONTROL_TOKENS.gapPx

  const minClearW = Math.min(right - left, Math.max(120, viewport.width * 0.4))
  const minClearH = Math.min(bottom - top, Math.max(120, viewport.height * 0.35))

  for (const raw of exclusions) {
    if (raw.width <= 0 || raw.height <= 0) continue
    const exLeft = Math.max(0, raw.x)
    const exTop = Math.max(0, raw.y)
    const exRight = Math.min(viewport.width, raw.x + raw.width)
    const exBottom = Math.min(viewport.height, raw.y + raw.height)
    const exW = exRight - exLeft
    const exH = exBottom - exTop
    if (exW <= 0 || exH <= 0) continue

    const widthRatio = exW / Math.max(1, viewport.width)
    const heightRatio = exH / Math.max(1, viewport.height)
    const crossesHorizCenter =
      exLeft < viewport.width * 0.6 && exRight > viewport.width * 0.4
    const crossesVertCenter =
      exTop < viewport.height * 0.6 && exBottom > viewport.height * 0.4

    // Bottom horizontal overlay (such as the centered floating composer):
    // trim bottom framing edge only when it spans substantially across the
    // center or bottom band — never for a tiny corner button.
    if (
      exBottom >= viewport.height * 0.72 &&
      exTop > viewport.height * 0.35 &&
      heightRatio < 0.55 &&
      (widthRatio >= 0.35 || (crossesHorizCenter && widthRatio >= 0.22))
    ) {
      const nextBottom = Math.max(top + minClearH, exTop - clearance)
      bottom = Math.min(bottom, nextBottom)
      continue
    }

    // Top horizontal header/banner spanning substantially across top.
    if (
      exTop <= viewport.height * 0.28 &&
      exBottom < viewport.height * 0.6 &&
      heightRatio < 0.45 &&
      (widthRatio >= 0.4 || (crossesHorizCenter && widthRatio >= 0.28))
    ) {
      const nextTop = Math.min(bottom - minClearH, exBottom + clearance)
      top = Math.max(top, nextTop)
      continue
    }

    // Left vertical sidebar spanning most of the stage height.
    if (
      exLeft <= viewport.width * 0.2 &&
      exRight < viewport.width * 0.55 &&
      (heightRatio >= 0.5 || (crossesVertCenter && heightRatio >= 0.35))
    ) {
      const nextLeft = Math.min(right - minClearW, exRight + clearance)
      left = Math.max(left, nextLeft)
      continue
    }

    // Right vertical sidebar spanning most of the stage height.
    if (
      exRight >= viewport.width * 0.8 &&
      exLeft > viewport.width * 0.45 &&
      (heightRatio >= 0.5 || (crossesVertCenter && heightRatio >= 0.35))
    ) {
      const nextRight = Math.max(left + minClearW, exLeft - clearance)
      right = Math.min(right, nextRight)
    }
  }

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.max(1, Math.round(right - left)),
    height: Math.max(1, Math.round(bottom - top)),
  }
}

export type SceneryOverlayAnchor =
  | 'subject-below'
  | 'subject-above'
  | 'subject-right'
  | 'subject-left'
  | 'composer-above'
  | 'composer-left'
  | 'composer-right'
  | 'top-start'
  | 'top-end'
  | 'bottom-start'
  | 'bottom-end'

export interface PlaceSceneryOverlayOptions {
  viewport: { width: number; height: number }
  size: { width: number; height: number }
  exclusions: ReadonlyArray<SceneryRect>
  obstacles?: ReadonlyArray<SceneryRect>
  subjectRect?: SceneryRect | null
  composerRect?: SceneryRect | null
  preferredAnchor?: SceneryOverlayAnchor
  previous?: { x: number; y: number } | null
  gap?: number
}

export interface PlacedSceneryOverlay {
  x: number
  y: number
  anchor: SceneryOverlayAnchor
  collisionArea: number
}

const SUBJECT_ANCHORS: ReadonlyArray<SceneryOverlayAnchor> = [
  'subject-below',
  'subject-right',
  'subject-left',
  'subject-above',
]

const COMPOSER_ANCHORS: ReadonlyArray<SceneryOverlayAnchor> = [
  'composer-above',
  'composer-right',
  'composer-left',
]

const CORNER_ANCHORS: ReadonlyArray<SceneryOverlayAnchor> = [
  'bottom-start',
  'bottom-end',
  'top-start',
  'top-end',
]

function candidatePositionForAnchor(
  anchor: SceneryOverlayAnchor,
  viewport: { width: number; height: number },
  size: { width: number; height: number },
  gap: number,
  subjectRect: SceneryRect | null,
  composerRect: SceneryRect | null,
): { x: number; y: number } | null {
  switch (anchor) {
    case 'subject-below':
      if (!subjectRect) return null
      return {
        x: subjectRect.x + (subjectRect.width - size.width) / 2,
        y: subjectRect.y + subjectRect.height + gap,
      }
    case 'subject-above':
      if (!subjectRect) return null
      return {
        x: subjectRect.x + (subjectRect.width - size.width) / 2,
        y: subjectRect.y - size.height - gap,
      }
    case 'subject-right':
      if (!subjectRect) return null
      return {
        x: subjectRect.x + subjectRect.width + gap,
        y: subjectRect.y + (subjectRect.height - size.height) / 2,
      }
    case 'subject-left':
      if (!subjectRect) return null
      return {
        x: subjectRect.x - size.width - gap,
        y: subjectRect.y + (subjectRect.height - size.height) / 2,
      }
    case 'composer-above':
      if (!composerRect) return null
      return {
        x: composerRect.x + (composerRect.width - size.width) / 2,
        y: composerRect.y - size.height - gap,
      }
    case 'composer-left':
      if (!composerRect) return null
      return {
        x: composerRect.x - size.width - gap,
        y: composerRect.y + composerRect.height - size.height,
      }
    case 'composer-right':
      if (!composerRect) return null
      return {
        x: composerRect.x + composerRect.width + gap,
        y: composerRect.y + composerRect.height - size.height,
      }
    case 'top-start':
      return { x: gap, y: gap }
    case 'top-end':
      return { x: viewport.width - size.width - gap, y: gap }
    case 'bottom-start':
      return { x: gap, y: viewport.height - size.height - gap }
    case 'bottom-end':
      return {
        x: viewport.width - size.width - gap,
        y: viewport.height - size.height - gap,
      }
  }
}

function totalOverlap(
  rect: SceneryRect,
  boxes: ReadonlyArray<SceneryRect>,
): number {
  let sum = 0
  for (const box of boxes) {
    sum += rectOverlapArea(rect, box)
  }
  return sum
}

/**
 * Places a screen-sized Scenery overlay cleanly inside the viewport while
 * avoiding host exclusions (like the floating composer) and active scene
 * obstacles (such as the subject board or sibling tools).
 */
export function placeSceneryOverlay(
  options: PlaceSceneryOverlayOptions,
): PlacedSceneryOverlay {
  const {
    viewport,
    size,
    exclusions,
    obstacles = [],
    subjectRect = null,
    preferredAnchor,
    previous = null,
    gap = SCENERY_CONTROL_TOKENS.edgeInsetPx,
  } = options

  const w = Math.max(1, size.width)
  const h = Math.max(1, size.height)
  const composerRect =
    options.composerRect !== undefined
      ? options.composerRect
      : findComposerRect(viewport, exclusions)

  const minX = gap
  const maxX = viewport.width - w - gap
  const minY = gap
  const maxY = viewport.height - h - gap

  const clampXY = (x: number, y: number): { x: number; y: number } => ({
    x:
      maxX < minX
        ? Math.max(0, (viewport.width - w) / 2)
        : Math.max(minX, Math.min(maxX, x)),
    y:
      maxY < minY
        ? Math.max(0, (viewport.height - h) / 2)
        : Math.max(minY, Math.min(maxY, y)),
  })

  // Sticky placement: keep previous coordinates when still cleanly inside
  // `[gap, viewport - size - gap]` with zero exclusion or obstacle overlap.
  if (previous) {
    const insideBounds =
      maxX >= minX &&
      maxY >= minY &&
      previous.x >= minX &&
      previous.x <= maxX &&
      previous.y >= minY &&
      previous.y <= maxY
    if (insideBounds) {
      const prevRect: SceneryRect = {
        x: previous.x,
        y: previous.y,
        width: w,
        height: h,
      }
      if (
        totalOverlap(prevRect, exclusions) === 0 &&
        totalOverlap(prevRect, obstacles) === 0
      ) {
        return {
          x: Math.round(previous.x),
          y: Math.round(previous.y),
          anchor: preferredAnchor ?? 'top-start',
          collisionArea: 0,
        }
      }
    }
  }

  const orderedAnchors: Array<SceneryOverlayAnchor> = []
  const pushAnchor = (anchor: SceneryOverlayAnchor | undefined) => {
    if (anchor && !orderedAnchors.includes(anchor)) orderedAnchors.push(anchor)
  }

  pushAnchor(preferredAnchor)
  if (subjectRect) {
    for (const a of SUBJECT_ANCHORS) pushAnchor(a)
  }
  if (composerRect) {
    for (const a of COMPOSER_ANCHORS) pushAnchor(a)
  }
  for (const a of CORNER_ANCHORS) pushAnchor(a)

  const viewportBox: SceneryRect = {
    x: 0,
    y: 0,
    width: Math.max(1, viewport.width),
    height: Math.max(1, viewport.height),
  }

  const bestRef: {
    current: {
      x: number
      y: number
      anchor: SceneryOverlayAnchor
      score: number
      collisionArea: number
    } | null
  } = { current: null }

  const considerCandidate = (
    rawX: number,
    rawY: number,
    anchor: SceneryOverlayAnchor,
    prefIdx: number,
  ) => {
    const clamped = clampXY(rawX, rawY)
    const rect: SceneryRect = {
      x: clamped.x,
      y: clamped.y,
      width: w,
      height: h,
    }
    const exclusionOverlap = totalOverlap(rect, exclusions)
    const obstacleOverlap = totalOverlap(rect, obstacles)
    const visibleArea = rectOverlapArea(rect, viewportBox)
    const clipArea = Math.max(0, w * h - visibleArea)
    const score =
      exclusionOverlap * 120 +
      obstacleOverlap * 70 +
      clipArea * 400 +
      prefIdx * 0.5

    if (!bestRef.current || score < bestRef.current.score) {
      bestRef.current = {
        x: clamped.x,
        y: clamped.y,
        anchor,
        score,
        collisionArea: exclusionOverlap + obstacleOverlap,
      }
    }
  }

  let preferenceIndex = 0
  for (const anchor of orderedAnchors) {
    const raw = candidatePositionForAnchor(
      anchor,
      viewport,
      { width: w, height: h },
      gap,
      subjectRect,
      composerRect,
    )
    if (!raw) continue
    considerCandidate(raw.x, raw.y, anchor, preferenceIndex)
    preferenceIndex += 1
  }

  // If every standard anchor collides (common on narrow phones when two tools open),
  // try stacking cleanly right below or above existing obstacles so tools never overlap.
  if (bestRef.current && bestRef.current.collisionArea > 0) {
    const fallbackAnchor = preferredAnchor ?? 'top-end'
    const xAligns = [gap, Math.round((viewport.width - w) / 2), viewport.width - gap - w]
    for (const obs of [...obstacles, ...exclusions]) {
      if (obs.width <= 0 || obs.height <= 0) continue
      const yCandidates = [obs.y + obs.height + gap, obs.y - h - gap]
      for (const y of yCandidates) {
        for (const x of xAligns) {
          considerCandidate(x, y, fallbackAnchor, preferenceIndex)
          preferenceIndex += 1
        }
      }
    }
  }

  const best = bestRef.current
  if (!best) {
    const fallback = clampXY(gap, gap)
    return {
      x: Math.round(fallback.x),
      y: Math.round(fallback.y),
      anchor: preferredAnchor ?? 'top-start',
      collisionArea: 0,
    }
  }

  return {
    x: Math.round(best.x),
    y: Math.round(best.y),
    anchor: best.anchor,
    collisionArea: best.collisionArea,
  }
}
