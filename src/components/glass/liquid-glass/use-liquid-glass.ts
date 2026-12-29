// SOURCING: native ResizeObserver, IntersectionObserver and MutationObserver signal the shared on-demand redraw frame; scroll and visibility signals cover movement and hiding. Life frames arrive through life/frames.ts. Materials are CSS custom properties (styles.css --lg-*), read with getComputedStyle; colours resolve to sRGB through a 1px canvas, as mount-life.ts resolves its palette. Where WebGL is missing, the context is lost, or the person asks for less transparency, the element keeps its CSS frost.
import { useEffect, useState } from 'react'
import type { RefObject } from 'react'
import {
  isVisible,
  observeVisibility,
  onLifeFrame,
} from '@/components/life/frames'
import { contrastBoundary, relativeLuminanceSrgb } from '@/lib/cdf/color-material'
import { GlassRenderer } from './renderer'
import type { Material, Rgb, Scene } from './renderer'
import { resolveAppearance, useAppearance } from '@/lib/appearance'
import type { ResolvedAppearance } from '@/lib/appearance'

export interface LiquidEdges {
  top: boolean
  right: boolean
  bottom: boolean
  left: boolean
}

/**
 * A surface the pane runs on into past its right side: a selector for that
 * pane, whose box spreads the light so the highlight runs on from one into
 * the other, and whether a concave fillet (--lg-fillet) joins them above and
 * below. The fillets are drawn inside the pane's own box.
 */
export interface LiquidJoin {
  pane: string
  top: boolean
  bottom: boolean
}

const ALL_EDGES: LiquidEdges = {
  top: true,
  right: true,
  bottom: true,
  left: true,
}

/** A side left out runs on past the element, so nothing bends there. */
const RUN_ON = 4096
/** A fresh Life frame is sampled at most thirty times a second. */
const FIELD_INTERVAL = 1000 / 30

interface Entry {
  canvas: HTMLCanvasElement
  edges: LiquidEdges
  join?: LiquidJoin
  /** --lg-fillet, the radius of a join's fillets. */
  fillet: number
  material: Material
  radii: number[]
  cornerExponent: number
  /** The sheet's gradient ends, --sheet-top and --sheet-shade. */
  from: Rgb
  shade: Rgb
  key: string
  drawn: number
  visible: boolean
  stopGeometry: (() => void) | null
  /**
   * The pane's own background fields, resolved for the workspace, surface family and view
   * it sits in. Read once and kept until a material refresh, an appearance change or a
   * change of its identity attributes clears it, never once per drawn frame.
   */
  backgrounds?: ResolvedAppearance['backgroundFields']
}

/** The attributes `<CdfProfileScope>` puts on its wrapper to say where a pane lives. */
const IDENTITY_ATTRIBUTES = [
  'data-cdf-workspace-id',
  'data-cdf-surface-family',
  'data-cdf-instance-id',
] as const

function identityOf(element: Element, attribute: string) {
  return element.closest(`[${attribute}]`)?.getAttribute(attribute) || undefined
}

/**
 * The background fields a pane draws on: the root's, unless the pane sits under a
 * workspace, surface family or view of its own (each read from its own attribute, which an
 * identity-only wrapper carries as well as a full scope).
 */
function resolveBackgrounds(
  element: Element,
): ResolvedAppearance['backgroundFields'] {
  const state = useAppearance.getState()
  const workspaceId = identityOf(element, 'data-cdf-workspace-id')
  const surfaceFamily = identityOf(element, 'data-cdf-surface-family')
  const instanceId = identityOf(element, 'data-cdf-instance-id')
  if (!workspaceId && !surfaceFamily && !instanceId)
    return state.appearance.backgroundFields
  return resolveAppearance(
    { preset: state.preset, overrides: state.overrides },
    state.customProfiles,
    {
      environment: state.environment,
      coarsePointer: state.coarsePointer,
      safeMode: state.safeMode,
      workspaceId: workspaceId || state.activeWorkspaceId || undefined,
      surfaceFamily,
      instanceId,
    },
  ).backgroundFields
}

const probe =
  typeof document === 'undefined' ? undefined : document.createElement('canvas')

function rgb(value: string): Rgb {
  const context = probe?.getContext('2d', { willReadFrequently: true })
  if (!context || !value) return [128, 128, 128]
  context.clearRect(0, 0, 1, 1)
  context.fillStyle = value
  context.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data
  return [r, g, b]
}

function readMaterial(element: Element) {
  const style = getComputedStyle(element)
  const value = (name: string) => style.getPropertyValue(name).trim()
  const number = (name: string, fallback: number) => {
    const parsed = Number.parseFloat(value(name))
    return Number.isFinite(parsed) ? parsed : fallback
  }
  const surfaceRole =
    element.getAttribute('data-surface-role') ||
    element.getAttribute('data-cdf-contour') ||
    'composer'
  const seen = number(
    `--cdf-${surfaceRole}-transmission`,
    number('--lg-show', 0),
  )
  // Transmit the shared scene inside WebGL. An alpha hole would expose
  // unfiltered DOM text after the shader has already checked contrast.
  const thin = 1 - Math.min(1, Math.max(0, seen))
  const [r, g, b] = rgb(value('--glass-ink') || style.color)
  const ink = relativeLuminanceSrgb([r / 255, g / 255, b / 255])
  const rawBody = number(
    `--cdf-${surfaceRole}-tint-alpha`,
    number('--lg-body-override', number('--lg-body', 0.7)),
  )
  const body = rawBody * thin
  const shapeAttr =
    element.getAttribute('data-corner-shape') ||
    (typeof document !== 'undefined'
      ? document.documentElement.getAttribute(
          `data-corner-shape-${surfaceRole}`,
        ) || document.documentElement.dataset.cornerShape
      : '') ||
    'squircle'
  const defaultExp = shapeAttr === 'round' ? 2 : 4
  const effectiveRadiusAttr = Number.parseFloat(
    element.getAttribute('data-effective-radius') || '',
  )
  const requestedZero =
    element.getAttribute('data-requested-radius') === '0'
  const cssRadius = Math.max(
    Number.parseFloat(style.borderTopLeftRadius) || 0,
    Number.parseFloat(style.borderTopRightRadius) || 0,
  )
  const radius =
    Number.isFinite(effectiveRadiusAttr) &&
    (effectiveRadiusAttr > 0 || requestedZero)
      ? effectiveRadiusAttr
      : cssRadius
  const corners = element
    .getAttribute('data-effective-radii')
    ?.split(' ')
    .map(Number)
  return {
    radii:
      shapeAttr === 'square'
        ? [0, 0, 0, 0]
        : corners?.length === 4 && corners.every(Number.isFinite)
          ? corners
          : [radius, radius, radius, radius],
    cornerExponent: number(
      `--cdf-${surfaceRole}-corner-exponent`,
      number('--cdf-composer-corner-exponent', defaultExp),
    ),
    from: rgb(value('--sheet-top')),
    shade: rgb(value('--sheet-shade')),
    material: {
      blur: number(
        `--cdf-${surfaceRole}-blur-px`,
        number('--lg-blur-override', number('--lg-blur', 12)),
      ),
      bevel: number('--lg-bevel', 14),
      refract: number(
        `--cdf-${surfaceRole}-refract-px`,
        number('--lg-refract-override', number('--lg-refract', 8)),
      ),
      clarity: number('--lg-clarity', 0.8),
      tone: rgb(value('--lg-tone')),
      body,
      bodyLow: number('--lg-body-low', rawBody) * thin,
      split: number('--lg-body-split', 1),
      rimBody: number('--lg-rim-body', 0.4),
      lift: number('--lg-lift', 0),
      saturate: number('--lg-saturate', 1.2),
      light: number('--lg-light', 0.3),
      sheen: number('--lg-sheen', 0),
      stroke: number('--lg-stroke', 0.1),
      shade: number('--lg-shade', 0.2),
      lighten: ink <= 0.18,
      boundary: contrastBoundary(ink, number('--cdf-contrast-target', 4.5)),
    },
    fillet: number('--lg-fillet', 0),
  }
}

/** WebGL, and a person who has not asked for less transparency or forced system colors. */
function available() {
  if (typeof window === 'undefined') return false
  if (window.matchMedia('(prefers-reduced-transparency: reduce)').matches)
    return false
  if (window.matchMedia('(forced-colors: active)').matches) return false
  const diag = document.documentElement.dataset.cdfOpticalDiagnostic
  if (diag === 'neither' || diag === 'css-only' || diag === 'silhouette')
    return false
  return true
}

/** Whether the person currently asks for less transparency or forced colors, live:
 *  a change while a pane is mounted must take effect immediately, tearing down the
 *  WebGL canvas and falling back to solid/system CSS without remounting the editor. */
function useReducedTransparency(): boolean {
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      (window.matchMedia('(prefers-reduced-transparency: reduce)').matches ||
        window.matchMedia('(forced-colors: active)').matches),
  )
  useEffect(() => {
    if (typeof window === 'undefined') return
    const reducedQuery = window.matchMedia(
      '(prefers-reduced-transparency: reduce)',
    )
    const forcedQuery = window.matchMedia('(forced-colors: active)')
    const onChange = () =>
      setReduced(reducedQuery.matches || forcedQuery.matches)
    onChange()
    reducedQuery.addEventListener('change', onChange)
    forcedQuery.addEventListener('change', onChange)
    return () => {
      reducedQuery.removeEventListener('change', onChange)
      forcedQuery.removeEventListener('change', onChange)
    }
  }, [])
  return reduced
}

class Glass {
  private renderer: GlassRenderer | null = null
  private readonly entries = new Map<HTMLElement, Entry>()
  private field: HTMLCanvasElement | null = null
  private fieldFresh = false
  private frame = 0
  private stopField: (() => void) | null = null
  private themeObserver: MutationObserver | null = null
  private theme = 0
  private themeFrame = 0
  private fieldTimer: ReturnType<typeof setTimeout> | null = null
  private scrollFrame = 0
  private stopScroll: (() => void) | null = null
  private started = false
  private stopDocument: (() => void) | null = null

  /** False where the element should keep its CSS frost. */
  add(element: HTMLElement, edges: LiquidEdges): boolean {
    if (!this.renderer) {
      try {
        this.renderer = new GlassRenderer((lost) => this.onLost(lost))
      } catch {
        return false
      }
    }
    const canvas = document.createElement('canvas')
    canvas.dataset.liquidCanvas = ''
    canvas.setAttribute('aria-hidden', 'true')
    // Over the border box, under the content.
    const border = getComputedStyle(element).borderTopWidth
    Object.assign(canvas.style, {
      position: 'absolute',
      inset: `calc(-1 * ${border})`,
      width: `calc(100% + 2 * ${border})`,
      height: `calc(100% + 2 * ${border})`,
      zIndex: '-1',
      pointerEvents: 'none',
    })
    element.append(canvas)
    this.entries.set(element, {
      canvas,
      edges,
      ...readMaterial(element),
      key: '',
      drawn: 0,
      visible: true,
      stopGeometry: null,
    })
    this.observe(element)
    this.start()
    return true
  }

  setJoin(element: HTMLElement, join: LiquidJoin | undefined) {
    const entry = this.entries.get(element)
    if (!entry) return
    entry.join = join
    entry.key = ''
  }

  refreshMaterials() {
    this.theme++
    for (const [element, entry] of this.entries)
      Object.assign(entry, readMaterial(element), {
        key: '',
        backgrounds: undefined,
      })
    this.wake()
  }

  remove(element: HTMLElement) {
    const entry = this.entries.get(element)
    if (!entry) return
    entry.canvas.remove()
    delete element.dataset.liquid
    delete element.dataset.liquidSee
    entry.stopGeometry?.()
    this.entries.delete(element)
    if (!this.entries.size) this.stop()
  }

  private start() {
    if (this.started) return
    this.started = true
    this.stopField = onLifeFrame((canvas) => {
      const changed = this.field !== canvas
      this.field = canvas
      this.fieldFresh = isVisible(canvas)
      if (changed) this.watchField(canvas)
      if (changed || this.fieldFresh) this.wake()
    })
    this.themeObserver = new MutationObserver(() => {
      if (this.themeFrame) return
      this.themeFrame = requestAnimationFrame(() => {
        this.themeFrame = 0
        this.theme++
        for (const [element, entry] of this.entries)
          Object.assign(entry, readMaterial(element), {
            key: '',
            backgrounds: undefined,
          })
        this.wake()
      })
    })
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        'class',
        'style',
        'data-palette',
        'data-appearance-preset',
        'data-glass-study',
        'data-corner-shape',
        'data-composer-corner-shape',
        'data-background-field-preset',
        'data-cdf-optical-diagnostic',
        'data-cdf-legacy-gradient',
      ],
    })
    const scroll = () => {
      if (this.scrollFrame) return
      this.scrollFrame = requestAnimationFrame(() => {
        this.scrollFrame = 0
        this.wake()
      })
    }
    document.addEventListener('scroll', scroll, {
      capture: true,
      passive: true,
    })
    window.addEventListener('resize', scroll)
    const visibility = () => this.wake()
    document.addEventListener('visibilitychange', visibility)
    if (this.field) this.watchField(this.field)
    this.stopScroll = () => {
      document.removeEventListener('scroll', scroll, { capture: true })
      window.removeEventListener('resize', scroll)
      document.removeEventListener('visibilitychange', visibility)
    }
    this.wake()
  }

  private watchField(canvas: HTMLCanvasElement) {
    this.stopDocument?.()
    this.stopDocument = observeVisibility(canvas, () => {
      this.fieldFresh = isVisible(canvas)
      this.wake()
    })
  }

  private observe(element: HTMLElement) {
    const entry = this.entries.get(element)
    if (!entry) return
    const changed = () => {
      Object.assign(entry, readMaterial(element), { key: '' })
      this.wake()
    }
    const intersection = new IntersectionObserver(changed)
    intersection.observe(element)
    const mutation = new MutationObserver((records) => {
      // Only a change of where the pane lives can change its backgrounds.
      if (
        records.some(
          (record) =>
            record.attributeName &&
            (IDENTITY_ATTRIBUTES as readonly string[]).includes(
              record.attributeName,
            ),
        )
      )
        entry.backgrounds = undefined
      changed()
    })
    // A pane also moves when the layout around it changes without resizing
    // it: a message expanding above the edit composer pushes the form down
    // while it stays fully visible and nothing scrolls. The pane is nested
    // inside its own wrappers, so that message is a sibling of an ancestor,
    // not of the pane; every ancestor's own child list carries the change.
    // Watch each ancestor's direct children rather than one subtree, so the
    // cost stays proportional to the containers and not to the whole thread.
    // Character data is excluded: typing changes no layout here and must not
    // cost a redraw per keystroke.
    const targets = new Set<Element>()
    for (let node: Element | null = element; node; node = node.parentElement)
      targets.add(node)
    // One registration per target: observing a target again replaces its
    // options rather than adding to them, so each target's whole interest is
    // stated at once. The pane's own subtree is not watched for structure;
    // its content is the composer's text, which does not move the pane.
    for (const target of targets)
      mutation.observe(target, {
        attributes: true,
        attributeFilter:
          target === element
            ? [
                'class',
                'style',
                'hidden',
                'data-effective-radius',
                'data-effective-radii',
                'data-requested-radius',
                'data-corner-shape',
              ]
            : ['class', 'style', 'hidden', 'data-cdf-scope', ...IDENTITY_ATTRIBUTES],
        ...(target === element ? {} : { childList: true }),
      })
    // Structure and attributes alone miss a container that grows in place:
    // a message streaming text, an image resolving its height, a
    // content-visibility row settling, or an ancestor's margin/height
    // transition. Each changes an ancestor's box without inserting a node or
    // touching an attribute, so watch the boxes too. The pane's own box is
    // included, which is what a resized pane needs.
    const resize = new ResizeObserver(changed)
    for (const target of targets) resize.observe(target)
    entry.stopGeometry = () => {
      resize.disconnect()
      intersection.disconnect()
      mutation.disconnect()
    }
  }

  private wake() {
    if (!this.started || this.frame || this.renderer?.lost) return
    if (document.visibilityState === 'hidden') return
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0
      this.draw(now)
    })
  }

  private stop() {
    cancelAnimationFrame(this.frame)
    cancelAnimationFrame(this.themeFrame)
    cancelAnimationFrame(this.scrollFrame)
    this.frame = 0
    this.themeFrame = 0
    if (this.fieldTimer) clearTimeout(this.fieldTimer)
    this.fieldTimer = null
    this.scrollFrame = 0
    this.started = false
    this.stopField?.()
    this.stopField = null
    this.stopDocument?.()
    this.stopDocument = null
    this.stopScroll?.()
    this.stopScroll = null
    this.themeObserver?.disconnect()
    this.themeObserver = null
    // The field's canvas belongs to a Life mount that may already be gone.
    // Keeping it would watch a detached element until the next field publish.
    this.field = null
    this.fieldFresh = false
  }

  private onLost(lost: boolean) {
    if (lost) {
      cancelAnimationFrame(this.frame)
      this.frame = 0
      if (this.fieldTimer) clearTimeout(this.fieldTimer)
      this.fieldTimer = null
    }
    for (const [element, entry] of this.entries) {
      if (lost) delete element.dataset.liquid
      entry.key = ''
    }
    if (!lost) this.wake()
  }

  private draw(now: number) {
    const renderer = this.renderer
    if (!renderer || renderer.lost || document.visibilityState === 'hidden')
      return
    // isVisible already covers the visibility property, computed or inline.
    const field = this.field && isVisible(this.field) ? this.field : null
    const fieldRect = field?.getBoundingClientRect() ?? null
    const fresh = this.fieldFresh
    this.fieldFresh = false
    const dpr = window.devicePixelRatio || 1
    let sampled = false
    for (const [element, entry] of this.entries) {
      entry.visible = isVisible(element)
      if (!entry.visible) {
        entry.key = ''
        continue
      }
      const rect = element.getBoundingClientRect()
      if (rect.width < 1 || rect.height < 1) {
        entry.visible = false
        entry.key = ''
        continue
      }
      const { join } = entry
      const light = join
        ? document.querySelector(join.pane)?.getBoundingClientRect()
        : undefined
      // The fillets need the room the live pane's box makes for them; until
      // it draws, the box is the frost's, so it draws without them.
      const fillet: [number, number] =
        join && element.dataset.liquid === 'live'
          ? [join.top ? entry.fillet : 0, join.bottom ? entry.fillet : 0]
          : [0, 0]
      const key = [
        rect.left,
        rect.top,
        rect.width,
        rect.height,
        light?.left,
        light?.top,
        light?.width,
        light?.height,
        ...fillet,
        dpr,
        this.theme,
        fieldRect?.left,
        fieldRect?.top,
        fieldRect?.width,
        fieldRect?.height,
      ].join()
      const moved = key !== entry.key
      if (!moved && !(fresh && field && now - entry.drawn >= FIELD_INTERVAL))
        continue
      entry.key = key
      entry.drawn = now
      sampled ||= fresh && field !== null
      // A pane outside the sheet (the rail's tab) still sits on its field.
      const sheet =
        (
          element.closest('.sheet') ?? document.querySelector('.sheet')
        )?.getBoundingClientRect() ??
        fieldRect ??
        new DOMRect(0, 0, window.innerWidth, window.innerHeight)
      const isDark = document.documentElement.classList.contains('dark')
      const appBg = (entry.backgrounds ??= resolveBackgrounds(element))
      const activeThemeField = isDark ? appBg.dark : appBg.light
      const legacyGradientComparison =
        document.documentElement.dataset.cdfLegacyGradient === 'true'
      const scene: Scene = {
        field,
        fieldRect,
        sheetLeft: sheet.left,
        sheetTop: sheet.top,
        sheetWidth: sheet.width,
        sheetHeight: sheet.height,
        from: entry.from,
        shade: entry.shade,
        themeField: activeThemeField,
        legacyGradientComparison,
      }
      const { edges } = entry
      renderer.render(
        {
          rect,
          radii: entry.radii,
          cornerExponent: entry.cornerExponent,
          extend: [
            edges.left ? 0 : RUN_ON,
            edges.top ? 0 : RUN_ON,
            edges.right ? 0 : RUN_ON,
            edges.bottom ? 0 : RUN_ON,
          ],
          light,
          fillet,
          dpr,
          material: entry.material,
          target: entry.canvas,
        },
        scene,
      )
      // The frost stays until the pane has drawn, so it never shows empty.
      element.dataset.liquid = 'live'
      element.dataset.liquidSee = 'none'
    }
    if (fresh && field && !sampled) {
      const delay = Math.max(
        0,
        ...[...this.entries.values()]
          .filter((entry) => entry.visible)
          .map((entry) => FIELD_INTERVAL - (now - entry.drawn)),
      )
      if (delay && !this.fieldTimer) {
        this.fieldTimer = setTimeout(() => {
          this.fieldTimer = null
          this.fieldFresh = true
          this.wake()
        }, delay)
      }
    }
  }
}

let glass: Glass | undefined

/** Re-read computed CSS material tokens for every live liquid glass pane. */
export function refreshLiquidGlass() {
  glass?.refreshMaterials()
}

if (typeof window !== 'undefined') {
  useAppearance.subscribe((state, prev) => {
    if (state.appearance !== prev.appearance) {
      refreshLiquidGlass()
    }
  })
}

/**
 * Makes `ref`'s element liquid glass: the Life field and the sheet behind
 * it, blurred and settled toward the pane's tone in the body, bent and
 * clearer at a curved rim, lit from the top left. The element is marked
 * data-liquid="live" once it draws; until then, and wherever it cannot
 * (no WebGL, reduced transparency), its own CSS frost shows. A pane that
 * runs on into another (`join`) is lit across that pane's box and can meet it
 * through concave fillets, so the two read as one surface.
 */
export function useLiquidGlass(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  edges: LiquidEdges = ALL_EDGES,
  join?: LiquidJoin,
) {
  const { top, right, bottom, left } = edges
  const reduced = useReducedTransparency()
  useEffect(() => {
    const element = ref.current
    if (!enabled || !element || reduced || !available()) return
    glass ??= new Glass()
    const active = glass
    if (!active.add(element, { top, right, bottom, left })) return
    return () => active.remove(element)
  }, [ref, enabled, top, right, bottom, left, reduced])
  const pane = join?.pane
  const joinTop = join?.top ?? false
  const joinBottom = join?.bottom ?? false
  // Activation recreates the entry when edges or transparency change, so
  // restore its join even when the join's own values stayed the same.
  useEffect(() => {
    const element = ref.current
    if (!enabled || !element) return
    glass?.setJoin(
      element,
      pane ? { pane, top: joinTop, bottom: joinBottom } : undefined,
    )
  }, [
    ref,
    enabled,
    top,
    right,
    bottom,
    left,
    reduced,
    pane,
    joinTop,
    joinBottom,
  ])
}
