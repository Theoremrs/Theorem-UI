import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, createElement, useRef } from 'react'
import {
  SurfaceOpticalLayer,
  samplePhysicalBackdropRgb,
} from '@/components/appearance/surface-optical-veil'
import type { BackdropObstacle } from '@/components/appearance/surface-optical-veil'
import { ThemeFieldBackdrop } from '@/components/appearance/theme-field-backdrop'
import { MenuGlass, useMenuGlass } from '@/components/glass/menu-glass'
import type { MenuGlassSurface } from '@/components/glass/menu-glass'
import { DEFAULT_APPEARANCE, useAppearance } from '@/lib/appearance'
import type { Material } from '@/lib/appearance-policy'
import { cleanup, render } from '../../../test/blocks/render'
import {
  BUILTIN_THEME_FIELD_PRESETS,
  compositeLinearPremultiplied,
  compute2dContrastVeilGrid,
  hexToEncodedRgb,
  linearContrastRatio,
  sampleThemeFieldAt,
  srgbEncodedChannelToLinear,
} from './index'
import type { CornerRecipe, EncodedRgb, LinearRgb } from './index'

function cellAtNormalized(
  grid: Float32Array,
  cols: number,
  rows: number,
  u: number,
  v: number,
): number {
  const col = Math.min(cols - 1, Math.max(0, Math.round(u * (cols - 1))))
  const row = Math.min(rows - 1, Math.max(0, Math.round(v * (rows - 1))))
  return grid[row * cols + col] ?? 0
}

function resetAppearanceStore() {
  window.localStorage.clear()
  useAppearance.setState({
    ...useAppearance.getState(),
    safeMode: false,
    conflictNotice: null,
    storageError: null,
    agentProposals: [],
    committedCustomProfiles: {},
    customProfiles: {},
    previewTransaction: null,
    previewBackup: null,
  })
  useAppearance.getState().loadSelection(DEFAULT_APPEARANCE)
}

describe('CDF 1.3 Continuous 2D Spatial Optical Contrast Compensation (C13-07..09)', () => {
  beforeEach(() => {
    resetAppearanceStore()
  })

  afterEach(async () => {
    await cleanup()
  })

  test('upper-right hotspot repairs locally to >= 7:1 while preserving lower-right, upper-left, and lower-left translucency', () => {
    const lightInk = hexToEncodedRgb('#f2f5f9')
    const darkBg = hexToEncodedRgb('#121418')
    const brightHotspot = hexToEncodedRgb('#f6eadb')
    const darkVeil = hexToEncodedRgb('#0f1217')

    const result = compute2dContrastVeilGrid({
      cols: 20,
      rows: 10,
      foregroundEncodedSrgb: lightInk,
      veilEncodedSrgb: darkVeil,
      targetContrast: 7,
      minimumContrast: 4.5,
      minAlpha: 0.08,
      maxAlpha: 0.94,
      smoothingSigmaCells: 1.15,
      dilationRadiusCells: 1,
      sampleBackdropAt: (u, v) =>
        u >= 0.72 && u <= 1 && v >= 0 && v <= 0.35 ? brightHotspot : darkBg,
    })

    const upperRight = cellAtNormalized(result.appliedAlphas, 20, 10, 0.88, 0.15)
    const lowerRight = cellAtNormalized(result.appliedAlphas, 20, 10, 0.88, 0.85)
    const upperLeft = cellAtNormalized(result.appliedAlphas, 20, 10, 0.12, 0.15)
    const lowerLeft = cellAtNormalized(result.appliedAlphas, 20, 10, 0.12, 0.85)

    // Upper-right hotspot is strongly compensated, guaranteeing >= 7:1 everywhere
    expect(result.worstPostRepairContrast).toBeGreaterThanOrEqual(7)
    expect(upperRight).toBeGreaterThan(0.85)
    expect(result.isUniform).toBe(false)

    // Lower-right (same X column as hotspot!) stays genuinely translucent — proving 2D locality, not 1D column collapse
    expect(lowerRight).toBeLessThan(0.15)
    expect(upperRight - lowerRight).toBeGreaterThan(0.7)

    // Opposite quadrants stay at base tint floor
    expect(upperLeft).toBeCloseTo(0.08, 3)
    expect(lowerLeft).toBeCloseTo(0.08, 3)
    expect(result.minAppliedAlpha).toBeCloseTo(0.08, 3)

    // Symmetric dark-ink on light ground with dark upper-right hotspot
    const darkInk = hexToEncodedRgb('#14171c')
    const lightBg = hexToEncodedRgb('#f5f7fa')
    const darkHotspot = hexToEncodedRgb('#111318')
    const lightVeil = hexToEncodedRgb('#ffffff')

    const lightResult = compute2dContrastVeilGrid({
      cols: 20,
      rows: 10,
      foregroundEncodedSrgb: darkInk,
      veilEncodedSrgb: lightVeil,
      targetContrast: 7,
      minimumContrast: 4.5,
      minAlpha: 0.08,
      maxAlpha: 0.94,
      smoothingSigmaCells: 1.15,
      dilationRadiusCells: 1,
      sampleBackdropAt: (u, v) =>
        u >= 0.72 && u <= 1 && v >= 0 && v <= 0.35 ? darkHotspot : lightBg,
    })

    const lightUR = cellAtNormalized(lightResult.appliedAlphas, 20, 10, 0.88, 0.15)
    const lightLR = cellAtNormalized(lightResult.appliedAlphas, 20, 10, 0.88, 0.85)
    expect(lightResult.worstPostRepairContrast).toBeGreaterThanOrEqual(7)
    // In linear light, ~35.5% white veil over #111318 yields L >= 0.3595 (7:1 against #14171c)
    expect(lightUR).toBeGreaterThan(0.34)
    expect(lightLR).toBeLessThan(0.12)
    expect(lightUR - lightLR).toBeGreaterThan(0.25)
  })

  test('monotone contrast preservation holds across checkerboard, diagonal gradient, dual radial lobes, and pinpoint obstacles', () => {
    const lightInk = hexToEncodedRgb('#f2f5f9')
    const darkVeil = hexToEncodedRgb('#0f1217')
    const darkInk = hexToEncodedRgb('#14171c')
    const lightVeil = hexToEncodedRgb('#ffffff')
    const darkBg = hexToEncodedRgb('#121418')
    const brightBg = hexToEncodedRgb('#f6eadb')

    const dualLobeField = BUILTIN_THEME_FIELD_PRESETS['obsidian-dual-lobe'].dark

    const cases: Array<{
      name: string
      fg: EncodedRgb
      veil: EncodedRgb
      sample: (u: number, v: number, col: number, row: number) => EncodedRgb
    }> = [
      {
        name: 'checkerboard',
        fg: lightInk,
        veil: darkVeil,
        sample: (_u, _v, col, row) => ((col + row) % 2 === 0 ? brightBg : darkBg),
      },
      {
        name: 'diagonal-gradient',
        fg: lightInk,
        veil: darkVeil,
        sample: (u, v) => {
          const t = (u + v) * 0.5
          return [0.07 + 0.88 * t, 0.08 + 0.84 * t, 0.1 + 0.76 * t]
        },
      },
      {
        name: 'dual-radial-lobes',
        fg: lightInk,
        veil: darkVeil,
        sample: (u, v) => sampleThemeFieldAt(dualLobeField, u, v).encodedRgb,
      },
      {
        name: 'pinpoint-bright-obstacle',
        fg: lightInk,
        veil: darkVeil,
        sample: (_u, _v, col, row) =>
          col === 11 && row === 4 ? brightBg : darkBg,
      },
      {
        name: 'pinpoint-dark-obstacle',
        fg: darkInk,
        veil: lightVeil,
        sample: (_u, _v, col, row) =>
          col === 6 && row === 5 ? darkBg : brightBg,
      },
    ]

    for (const scenario of cases) {
      const result = compute2dContrastVeilGrid({
        cols: 20,
        rows: 10,
        foregroundEncodedSrgb: scenario.fg,
        veilEncodedSrgb: scenario.veil,
        targetContrast: 7,
        minimumContrast: 4.5,
        minAlpha: 0.08,
        maxAlpha: 0.94,
        smoothingSigmaCells: 1.15,
        dilationRadiusCells: 1,
        sampleBackdropAt: scenario.sample,
      })

      expect(result.smoothedAlphas.length).toBe(200)
      for (let i = 0; i < result.smoothedAlphas.length; i++) {
        expect(result.smoothedAlphas[i]!).toBeGreaterThanOrEqual(
          result.requiredAlphas[i]!,
        )
        expect(result.appliedAlphas[i]!).toBeGreaterThanOrEqual(
          result.requiredAlphas[i]!,
        )
      }
      expect(result.worstPostRepairContrast).toBeGreaterThanOrEqual(7 - 0.05)

      // Independently verify worst contrast directly in linear light
      const fgLin: LinearRgb = [
        srgbEncodedChannelToLinear(scenario.fg[0]),
        srgbEncodedChannelToLinear(scenario.fg[1]),
        srgbEncodedChannelToLinear(scenario.fg[2]),
      ]
      for (let row = 0; row < result.rows; row++) {
        for (let col = 0; col < result.cols; col++) {
          const u = col / (result.cols - 1)
          const v = row / (result.rows - 1)
          const bg = scenario.sample(u, v, col, row)
          const a = result.appliedAlphas[row * result.cols + col]!
          const comp = compositeLinearPremultiplied(scenario.veil, a, bg)
          const cr = linearContrastRatio(fgLin, comp.linearSrgb)
          expect(cr).toBeGreaterThanOrEqual(7 - 0.05)
        }
      }
    }
  })

  test('per-cell temporal hysteresis engages immediately on rising hazard and relaxes smoothly when cleared', () => {
    const lightInk = hexToEncodedRgb('#f2f5f9')
    const darkBg = hexToEncodedRgb('#121418')
    const brightHotspot = hexToEncodedRgb('#f6eadb')
    const darkVeil = hexToEncodedRgb('#0f1217')

    // Frame 0: uniform dark ground
    const frame0 = compute2dContrastVeilGrid({
      cols: 12,
      rows: 6,
      foregroundEncodedSrgb: lightInk,
      veilEncodedSrgb: darkVeil,
      targetContrast: 7,
      minAlpha: 0.08,
      sampleBackdropAt: () => darkBg,
    })
    expect(frame0.isUniform).toBe(true)

    // Frame 1: sudden upper-right bright hotspot -> 0ms immediate rise
    const frame1 = compute2dContrastVeilGrid({
      cols: 12,
      rows: 6,
      foregroundEncodedSrgb: lightInk,
      veilEncodedSrgb: darkVeil,
      targetContrast: 7,
      minAlpha: 0.08,
      previousAlphas: frame0.appliedAlphas,
      sampleBackdropAt: (u, v) =>
        u >= 0.7 && v <= 0.35 ? brightHotspot : darkBg,
    })
    const f1UR = cellAtNormalized(frame1.appliedAlphas, 12, 6, 0.9, 0.1)
    const f1LL = cellAtNormalized(frame1.appliedAlphas, 12, 6, 0.1, 0.9)
    expect(frame1.worstPostRepairContrast).toBeGreaterThanOrEqual(7)
    expect(f1UR).toBeGreaterThan(0.85)
    expect(f1LL).toBeCloseTo(0.08, 3)

    // Frame 2: hazard clears -> relaxes gradually instead of snapping immediately to 0.08
    const frame2 = compute2dContrastVeilGrid({
      cols: 12,
      rows: 6,
      foregroundEncodedSrgb: lightInk,
      veilEncodedSrgb: darkVeil,
      targetContrast: 7,
      minAlpha: 0.08,
      previousAlphas: frame1.appliedAlphas,
      sampleBackdropAt: () => darkBg,
    })
    const f2UR = cellAtNormalized(frame2.appliedAlphas, 12, 6, 0.9, 0.1)
    expect(f2UR).toBeLessThan(f1UR)
    expect(f2UR).toBeGreaterThan(0.08)
  })

  test('SurfaceOpticalLayer compensates a localized physical backdrop obstacle in 2D and emits 2D canvas diagnostics', async () => {
    const recipe: CornerRecipe = {
      shape: 'squircle',
      radiusPx: 20,
      exponent: 4,
    }
    const obstacles: BackdropObstacle[] = [
      {
        left: 280,
        top: 0,
        width: 120,
        height: 45,
        encodedRgb: hexToEncodedRgb('#f6eadb'),
        alpha: 1,
      },
    ]

    function OpticalHostHarness({
      material,
      obs,
    }: {
      material: Material
      obs?: readonly BackdropObstacle[]
    }) {
      const hostRef = useRef<HTMLDivElement | null>(null)
      return createElement(
        'div',
        {
          className: 'sheet',
          style: { width: '800px', height: '600px' },
          ref: (node: HTMLDivElement | null) => {
            if (node) {
              node.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
              node.style.setProperty('--sheet-top', '#121418')
              node.style.setProperty('--sheet-shade', '#0b0d11')
            }
          },
        },
        createElement(
          'div',
          {
            ref: (node: HTMLDivElement | null) => {
              hostRef.current = node
              if (node) {
                node.getBoundingClientRect = () => new DOMRect(0, 0, 400, 140)
              }
            },
            style: { color: '#f2f5f9', position: 'relative' },
          },
          createElement(SurfaceOpticalLayer, {
            hostRef,
            material,
            cornerRecipe: recipe,
            surfaceRole: 'composer',
            baseTintAlpha: 0.08,
            backdropObstacles: obs,
          }),
          createElement('span', { className: 'relative z-10' }, 'Draft text'),
        ),
      )
    }

    const { container } = await render(
      createElement(OpticalHostHarness, {
        material: 'glass',
        obs: obstacles,
      }),
    )

    const canvas = container.querySelector<HTMLCanvasElement>(
      'canvas[data-surface-contrast-veil="glass"]',
    )
    expect(canvas).not.toBeNull()
    expect(canvas?.dataset.surfaceContrastVeil2d).toBe('20x10')
    expect(canvas?.dataset.veilCols).toBe('20')
    expect(canvas?.dataset.veilRows).toBe('10')

    const minAlpha = Number.parseFloat(canvas?.dataset.veilMinAlpha ?? 'NaN')
    const maxAlpha = Number.parseFloat(canvas?.dataset.veilMaxAlpha ?? 'NaN')
    const postContrast = Number.parseFloat(
      canvas?.dataset.veilPostContrast ?? 'NaN',
    )

    // Non-overlapping cells stay light near base tint; obstacle corner elevates locally to repair contrast >= 7:1
    expect(minAlpha).toBeLessThan(0.12)
    expect(maxAlpha).toBeGreaterThan(0.8)
    expect(postContrast).toBeGreaterThanOrEqual(7)
  })

  test('samplePhysicalBackdropRgb reads underlying DOM elements via elementsFromPoint only where hit', () => {
    const sheet = document.createElement('div')
    sheet.className = 'sheet'
    const underlyingCode = document.createElement('pre')
    underlyingCode.style.backgroundColor = 'rgb(246, 234, 219)'
    const host = document.createElement('div')
    sheet.append(underlyingCode, host)
    document.body.append(sheet)

    const origElementsFromPoint = document.elementsFromPoint
    document.elementsFromPoint = (x: number, y: number) =>
      x >= 280 && y <= 50 ? [host, underlyingCode, sheet] : [host, sheet]

    try {
      const darkField = BUILTIN_THEME_FIELD_PRESETS['flat-calm'].dark
      const hostRect = new DOMRect(0, 0, 400, 140)
      const sheetRect = new DOMRect(0, 0, 800, 600)
      const fromRgb = hexToEncodedRgb('#121418')
      const shadeRgb = hexToEncodedRgb('#0b0d11')

      const sampleUR = samplePhysicalBackdropRgb({
        hostEl: host,
        hostRect,
        sheetEl: sheet,
        sheetRect,
        field: darkField,
        fromRgb,
        shadeRgb,
        uSurface: 0.9,
        vSurface: 0.15,
        foregroundLuminance: 0.9,
      })
      const sampleLR = samplePhysicalBackdropRgb({
        hostEl: host,
        hostRect,
        sheetEl: sheet,
        sheetRect,
        field: darkField,
        fromRgb,
        shadeRgb,
        uSurface: 0.9,
        vSurface: 0.85,
        foregroundLuminance: 0.9,
      })

      // Upper-right sees the bright underlying <pre>; lower-right sees the dark theme field
      expect(sampleUR[0]).toBeGreaterThan(0.9)
      expect(sampleLR[0]).toBeLessThan(0.18)
    } finally {
      document.elementsFromPoint = origElementsFromPoint
      sheet.remove()
    }
  })

  test('useMenuGlass honors unowned popover glass/liquid/paper materials, mounts 2D veil canvas, lifts children above z-index 0, and cleans up', async () => {
    useAppearance.getState().setOverrides({
      materials: { popover: 'glass' },
    })

    function MenuHarness({ surface }: { surface?: MenuGlassSurface }) {
      const glass = useMenuGlass(surface)
      return createElement(
        'div',
        {
          ref: (node: HTMLDivElement | null) => {
            if (node) {
              node.getBoundingClientRect = () => new DOMRect(0, 0, 220, 180)
            }
            glass.attach(node)
          },
          'data-testid': 'menu-popup',
          'data-resolved-material': glass.material,
          className: glass.className,
          style: { position: 'relative' },
        },
        createElement('div', { 'data-testid': 'menu-content' }, 'Menu Item'),
      )
    }

    const { container, rerender } = await render(
      createElement(MenuHarness, {}),
    )

    const popup = container.querySelector<HTMLElement>('[data-testid="menu-popup"]')!
    const content = container.querySelector<HTMLElement>('[data-testid="menu-content"]')!
    expect(popup.dataset.resolvedMaterial).toBe('glass')
    expect(popup.className).toContain('surface-glass')
    expect(popup.className).toContain('glass-menu')

    // Managed 2D optical veil canvas is mounted as first child at z-index 0
    const veilCanvas = popup.firstElementChild as HTMLCanvasElement | null
    expect(veilCanvas?.tagName).toBe('CANVAS')
    expect(veilCanvas?.dataset.surfaceContrastVeil).toBe('glass')
    expect(veilCanvas?.dataset.surfaceContrastVeil2d).toBe('12x6')
    expect(veilCanvas?.style.zIndex).toBe('0')
    expect(veilCanvas?.style.pointerEvents).toBe('none')

    // Sibling content child is lifted above z-index 0 so menu items stay legible
    expect(content.style.position).toBe('relative')
    expect(content.style.zIndex).toBe('1')

    // Unowned popover with 'liquid' material also gets surface-liquid glass-menu and managed 2D veil canvas
    await act(async () => {
      useAppearance.getState().setOverrides({
        materials: { popover: 'liquid' },
      })
    })
    const popupLiquid = container.querySelector<HTMLElement>('[data-testid="menu-popup"]')!
    expect(popupLiquid.dataset.resolvedMaterial).toBe('liquid')
    expect(popupLiquid.className).toBe('surface-liquid glass-menu')
    expect(
      popupLiquid.querySelector('canvas[data-surface-contrast-veil="liquid"]'),
    ).not.toBeNull()

    // Explicit popover override wins even inside a MenuGlass owner, and switching to 'paper' removes veil + restores child styles
    await act(async () => {
      useAppearance.getState().setOverrides({
        materials: { composer: 'liquid', popover: 'paper' },
      })
    })
    await rerender(
      createElement(
        MenuGlass,
        { surface: 'composer', children: createElement(MenuHarness, {}) },
      ),
    )

    const popupAfter = container.querySelector<HTMLElement>('[data-testid="menu-popup"]')!
    const contentAfter = container.querySelector<HTMLElement>('[data-testid="menu-content"]')!
    expect(popupAfter.dataset.resolvedMaterial).toBe('paper')
    expect(popupAfter.className).toBe('surface-paper')
    expect(
      popupAfter.querySelector('canvas[data-surface-contrast-veil]'),
    ).toBeNull()
    expect(contentAfter.style.position).toBe('')
    expect(contentAfter.style.zIndex).toBe('')
  })

  test('ThemeFieldBackdrop respects flat Calm and custom palette defaults unless overrides.backgroundField is explicitly set', async () => {
    // 1. Calm default (materials.canvas === 'flat', no overrides.backgroundField) -> no canvas paint
    useAppearance.getState().selectPreset('calm')
    const { container } = await render(
      createElement('div', { className: 'sheet' }, createElement(ThemeFieldBackdrop)),
    )
    expect(container.querySelector('[data-theme-field-canvas]')).toBeNull()

    // 2. Calm WITH explicit overrides.backgroundField -> DOES paint canvas
    await act(async () => {
      useAppearance.getState().setOverrides({
        backgroundField: { presetId: 'obsidian-dual-lobe' },
      })
    })
    expect(
      container.querySelector('[data-theme-field-canvas="obsidian-dual-lobe"]'),
    ).not.toBeNull()

    // 3. Custom palette WITHOUT explicit backgroundField -> does NOT paint canvas
    await act(async () => {
      resetAppearanceStore()
      useAppearance.getState().selectPreset('expressive')
      useAppearance.getState().setOverrides({
        palette: 'custom',
        customPalette: {
          name: 'Custom Neutral',
          light: { 'surface-neutral': '#f7f8fa', ink: '#14171c' },
          dark: { 'surface-neutral': '#111418', ink: '#f2f5f9' },
        },
      })
    })
    expect(container.querySelector('[data-theme-field-canvas]')).toBeNull()

    // 4. Custom palette WITH explicit backgroundField -> DOES paint canvas
    await act(async () => {
      useAppearance.getState().setOverrides({
        backgroundField: { presetId: 'porcelain-warm-field' },
      })
    })
    expect(
      container.querySelector('[data-theme-field-canvas="porcelain-warm-field"]'),
    ).not.toBeNull()

    // 5. Safe mode disables canvas painting even with explicit backgroundField
    await act(async () => {
      useAppearance.getState().setSafeAppearanceMode(true)
    })
    expect(container.querySelector('[data-theme-field-canvas]')).toBeNull()
  })
})
