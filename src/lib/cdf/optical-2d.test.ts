import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, createElement } from 'react'
import { ThemeFieldBackdrop } from '@/components/appearance/theme-field-backdrop'
import { MenuGlass, useMenuGlass } from '@/components/glass/menu-glass'
import type { MenuGlassSurface } from '@/components/glass/menu-glass'
import { DEFAULT_APPEARANCE, useAppearance } from '@/lib/appearance'
import { cleanup, render } from '../../../test/blocks/render'
import {
  BUILTIN_CDF_PROFILES,
  exportPortableCdfProfileBundle,
  importCdfProfilePayload,
  BUILTIN_THEME_FIELD_PRESETS,
  compositeLinearPremultiplied,
  compute2dContrastVeilGrid,
  hexToEncodedRgb,
  linearContrastRatio,
  sampleThemeFieldAt,
  srgbEncodedChannelToLinear,
} from './index'
import type { EncodedRgb, LinearRgb } from './index'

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
    // Custom profiles are persisted as their import receipts, so a store that keeps
    // them would bring a profile back from the storage this reset just cleared.
    profileImports: [],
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
    // Leave the shared store as found for the next file in the run.
    resetAppearanceStore()
  })

  test('full backup round trips personal profiles, overrides and mode through one cancellable preview', () => {
    const store = useAppearance.getState
    const profile = store().duplicateProfile(
      'theorem-calm-v13',
      'personal-test',
      'My profile',
    )!
    expect(profile).toBeTruthy()
    store().setOverrides({
      scales: { content: 1.15 },
      corners: { roleCorners: { composer: { perCorner: { bottomLeft: 8 } } } },
    })
    const { preset, overrides, customProfiles, appearance } = store()
    const bundle = JSON.parse(
      JSON.stringify(
        exportPortableCdfProfileBundle({
          profile,
          resolved: appearance.cdfProfile,
          format: 'full-backup',
          mode: 'dark',
          personal: { preset, overrides, customProfiles },
        }),
      ),
    )
    resetAppearanceStore()
    const before = store().committedSelection
    store().previewFullBackup(bundle)
    expect(store().committedSelection).toEqual(before)
    expect(store().previewTransaction?.currentSnapshot.mode).toBe('dark')
    expect(
      store().appearance.corners.composerCornerRecipe.perCorner?.bottomLeft,
    ).toBe(8)
    store().cancelPreview()
    expect(store().customProfiles).toEqual({})
    expect(store().overrides).toEqual(before.overrides)
    store().previewFullBackup(bundle)
    expect(store().commitPreview()).toBe(true)
    expect(store().committedSelection.overrides).toEqual(overrides)
    expect(store().customProfiles[profile.id]?.label).toBe(profile.label)
    expect(store().committedThemeMode).toBe('dark')
    store().clearCommittedThemeMode()
    expect(() =>
      store().previewFullBackup({ ...bundle, personal: undefined }),
    ).toThrow()
    expect(store().previewTransaction).toBeNull()
  })

  test('imports warn about unbundled faces and refuse an existing id even at the same revision', () => {
    const profile = {
      ...BUILTIN_CDF_PROFILES['theorem-calm-v13']!,
      id: 'new-profile',
      values: { typography: { mainFamily: 'Unavailable Test Face' } },
    }
    const json = JSON.stringify(profile)
    const result = importCdfProfilePayload(json)
    expect(result.receipt.accepted).toBe(true)
    expect(result.receipt.warnings?.join(' ')).toContain(
      'Unavailable Test Face',
    )
    expect(
      importCdfProfilePayload(json, { [profile.id]: profile }).receipt.accepted,
    ).toBe(false)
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

  test('useMenuGlass makes an unowned glass or liquid popover a liquid pane, honors paper, and draws no veil', async () => {
    useAppearance.getState().setOverrides({
      materials: { popover: 'glass' },
    })

    function MenuHarness({ surface }: { surface?: MenuGlassSurface }) {
      const glass = useMenuGlass(surface)
      return createElement(
        'div',
        {
          ref: (node: HTMLDivElement | null) => {
            glass.attach(node)
          },
          'data-testid': 'menu-popup',
          'data-resolved-material': glass.material,
          className: glass.className,
        },
        createElement('div', { 'data-testid': 'menu-content' }, 'Menu Item'),
      )
    }

    const { container, rerender } = await render(
      createElement(MenuHarness, {}),
    )

    // Both glass choices run the liquid renderer, as the composer's do.
    const popup = container.querySelector<HTMLElement>('[data-testid="menu-popup"]')!
    expect(popup.dataset.resolvedMaterial).toBe('glass')
    expect(popup.className).toBe('surface-liquid glass-menu')
    expect(popup.querySelector('canvas[data-surface-contrast-veil]')).toBeNull()

    await act(async () => {
      useAppearance.getState().setOverrides({
        materials: { popover: 'liquid' },
      })
    })
    expect(
      container.querySelector<HTMLElement>('[data-testid="menu-popup"]')!
        .className,
    ).toBe('surface-liquid glass-menu')

    // An explicit popover override wins even inside a MenuGlass owner.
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
    expect(popupAfter.dataset.resolvedMaterial).toBe('paper')
    expect(popupAfter.className).toBe('surface-paper')
  })

  test('ThemeFieldBackdrop keeps Calm light flat and gives custom palettes depth unless explicitly overridden', async () => {
    // 1. Calm default (materials.canvas === 'flat', no overrides.backgroundField) -> no canvas paint
    useAppearance.getState().selectPreset('calm')
    const { container } = await render(
      createElement(
        'div',
        { className: 'sheet' },
        createElement(ThemeFieldBackdrop),
      ),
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

    // 3. Custom palette derives light and dark ramps from its own colors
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
    expect(container.querySelector('[data-theme-field-canvas]')).not.toBeNull()
    for (const mode of ['light', 'dark'] as const) {
      const field = useAppearance.getState().appearance.backgroundFields[mode]
      expect(sampleThemeFieldAt(field, 0.5, 0).cssHex).not.toBe(
        sampleThemeFieldAt(field, 0.5, 1).cssHex,
      )
    }

    // 4. Custom palette WITH explicit backgroundField -> DOES paint canvas
    await act(async () => {
      useAppearance.getState().setOverrides({
        backgroundField: { presetId: 'porcelain-warm-field' },
      })
    })
    expect(
      container.querySelector(
        '[data-theme-field-canvas="porcelain-warm-field"]',
      ),
    ).not.toBeNull()

    // 5. Safe mode disables canvas painting even with explicit backgroundField
    await act(async () => {
      useAppearance.getState().setSafeAppearanceMode(true)
    })
    expect(container.querySelector('[data-theme-field-canvas]')).toBeNull()
  })
})
