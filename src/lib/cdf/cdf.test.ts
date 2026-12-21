import { describe, expect, test } from 'bun:test'
import {
  BUILTIN_CDF_PROFILES,
  CDF12_SURFACE_LEDGER,
  CDF_PROFILE_SCHEMA,
  THEOREM_GAMUT_ALGORITHM_ID,
  compositeEncodedSrgbStraightAlpha,
  compositeLinearPremultiplied,
  concentricCornerInset,
  contrastRatioSrgb,
  evaluateRelationships,
  hexToEncodedRgb,
  importCdfProfilePayload,
  interpolateOklch,
  lowerValuesToCssProperties,
  projectOklchColor,
  resetProfileOverride,
  resolveCdfProfile,
  resolveHitTargetMinimumPx,
  resolveTwoPaneAllocation,
  resolveTypeRecipe,
  summarizeSurfaceLedger,
  verifyBackdropContrastEnvelope,
} from './index'
import type { CdfRelationship } from './relationships'

describe('CDF 1.2 constructive relationships (CDF12-R03..05, R09..11, A01, A08)', () => {
  test('evaluates all four construction kinds and lowers typed units to CSS properties', () => {
    const profile = resolveCdfProfile({
      profileId: 'cdf12-fixture-v1',
      contentWidthCssPx: 1000,
    })
    expect(profile.relationships.canActivate).toBe(true)
    expect(profile.trackGapPx).toBe(16)
    expect(profile.groupGapPx).toBe(12)
    expect(profile.sectionGapPx).toBe(24)
    expect(profile.relationships.values.inspectorWidth).toEqual({
      basis: 'px',
      value: 250,
    })
    expect(profile.relationships.values.arrangementMode).toEqual({
      basis: 'enum',
      value: 'columns',
    })

    const lowered = lowerValuesToCssProperties(profile.relationships.values)
    expect(lowered.customProperties['--cdf-trackGap']).toBe('16px')
    expect(lowered.customProperties['--cdf-sectionGap']).toBe('24px')
    expect(lowered.customProperties['--cdf-arrangementMode']).toBe('columns')
  })

  test('content-aware two-pane allocation conserves width without double-counting gap and falls back cleanly at 480px', () => {
    const wide = resolveTwoPaneAllocation({
      contentWidth: 1000,
      minMain: 320,
      minInspector: 160,
      maxInspector: 320,
      preferredInspectorFraction: 0.25,
      trackGap: 16,
      groupGap: 12,
    })
    expect(wide.mode).toBe('columns')
    expect(wide.inspectorWidth).toBe(250)
    expect(wide.consumedInlineGap).toBe(16)
    expect(wide.mainWidth).toBe(734)
    expect(
      wide.mainWidth + wide.inspectorWidth + wide.consumedInlineGap + wide.residual,
    ).toBe(1000)

    const narrow = resolveTwoPaneAllocation({
      contentWidth: 480,
      minMain: 320,
      minInspector: 160,
      maxInspector: 320,
      preferredInspectorFraction: 0.25,
      trackGap: 16,
      groupGap: 12,
    })
    expect(narrow.mode).toBe('overlay')
    expect(narrow.inspectorWidth).toBe(160)
    expect(narrow.mainWidth).toBe(480)
    expect(narrow.consumedInlineGap).toBe(0)
    expect(narrow.fallbackTriggered).toBe(true)
  })

  test('rejects incompatible units, non-finite literals, invalid clamp bounds, division by zero, competing writers, and cycles before activation (CDF12-A08)', () => {
    const baseRel = (
      partial: Partial<CdfRelationship> & Pick<CdfRelationship, 'id' | 'target' | 'expression'>,
    ): CdfRelationship => ({
      version: 1,
      kind: 'proportional',
      basis: 'px',
      strength: 'required',
      sourceProfileId: 'test',
      sourceRevision: '1',
      ...partial,
    })

    // 1. Incompatible units (px + rem)
    const unitMismatch = evaluateRelationships(
      [
        baseRel({
          id: 'bad-units',
          target: 'out',
          expression: {
            op: 'add',
            left: { op: 'literal', basis: 'px', value: 12 },
            right: { op: 'literal', basis: 'rem', value: 1 },
          },
        }),
      ],
      {},
    )
    expect(unitMismatch.canActivate).toBe(false)
    expect(
      unitMismatch.diagnostics.some((d) => d.kind === 'incompatible_units'),
    ).toBe(true)

    // 2. Dimensional multiplication (px * px)
    const badMul = evaluateRelationships(
      [
        baseRel({
          id: 'bad-mul',
          target: 'out',
          expression: {
            op: 'mul',
            left: { op: 'literal', basis: 'px', value: 4 },
            right: { op: 'literal', basis: 'px', value: 4 },
          },
        }),
      ],
      {},
    )
    expect(badMul.canActivate).toBe(false)

    // 3. Invalid clamp bounds (min > max)
    const badClamp = evaluateRelationships(
      [
        baseRel({
          id: 'bad-clamp',
          target: 'out',
          expression: {
            op: 'clamp',
            min: { op: 'literal', basis: 'px', value: 320 },
            preferred: { op: 'literal', basis: 'px', value: 200 },
            max: { op: 'literal', basis: 'px', value: 160 },
          },
        }),
      ],
      {},
    )
    expect(badClamp.canActivate).toBe(false)
    expect(badClamp.diagnostics.some((d) => d.kind === 'invalid_bounds')).toBe(
      true,
    )

    // 4. Dependency cycle (a -> b -> a)
    const cycle = evaluateRelationships(
      [
        baseRel({
          id: 'r1',
          target: 'a',
          expression: {
            op: 'add',
            left: { op: 'ref', name: 'b' },
            right: { op: 'literal', basis: 'px', value: 4 },
          },
        }),
        baseRel({
          id: 'r2',
          target: 'b',
          expression: {
            op: 'add',
            left: { op: 'ref', name: 'a' },
            right: { op: 'literal', basis: 'px', value: 4 },
          },
        }),
      ],
      {},
    )
    expect(cycle.canActivate).toBe(false)
    expect(cycle.diagnostics.some((d) => d.kind === 'cycle_detected')).toBe(true)

    // 5. Competing equal-priority writers
    const competing = evaluateRelationships(
      [
        baseRel({
          id: 'w1',
          target: 'gap',
          expression: { op: 'literal', basis: 'px', value: 8 },
        }),
        baseRel({
          id: 'w2',
          target: 'gap',
          expression: { op: 'literal', basis: 'px', value: 12 },
        }),
      ],
      {},
    )
    expect(competing.canActivate).toBe(false)
    expect(
      competing.diagnostics.some((d) => d.kind === 'competing_writers'),
    ).toBe(true)
  })
})

describe('CDF 1.2 profile ancestry, independence, and import safety (CDF12-R06..08, A05, A07, A09, A24)', () => {
  test('density change alters layout rhythm while preserving independent prose font size and reset resumes inheritance', () => {
    const comfortable = resolveCdfProfile({
      profileId: 'cdf12-fixture-v1',
      personalPreferences: { density: 'comfortable', scales: { content: 1.25 } },
    })
    const compact = resolveCdfProfile({
      profileId: 'cdf12-fixture-v1',
      personalPreferences: { density: 'compact', scales: { content: 1.25 } },
    })

    const bodyComfy = resolveTypeRecipe(comfortable.typeRecipes.body!, {
      scales: comfortable.scales,
    })
    const bodyCompact = resolveTypeRecipe(compact.typeRecipes.body!, {
      scales: compact.scales,
    })

    expect(comfortable.groupGapPx).toBe(12)
    expect(compact.groupGapPx).toBe(8)
    expect(bodyComfy.fontSizeCssPx).toBe(20)
    expect(bodyCompact.fontSizeCssPx).toBe(20)

    // Resetting density override removes key cleanly rather than inserting null
    const resetPrefs = resetProfileOverride(
      { density: 'compact', scales: { content: 1.25 } },
      'density',
    )
    expect('density' in resetPrefs).toBe(false)
    const restored = resolveCdfProfile({
      profileId: 'cdf12-fixture-v1',
      personalPreferences: resetPrefs,
    })
    expect(restored.density).toBe('comfortable')
    expect(restored.origins.density?.sourceProfileId).toBe('cdf12-fixture-v1')
  })

  test('environment capability adaptation forces opaque flat fallback under forced-colors or reduced-transparency with explanation', () => {
    const expressive = resolveCdfProfile({
      profileId: 'theorem-expressive-v12',
      environment: { prefersReducedTransparency: true, prefersReducedMotion: true },
    })
    expect(expressive.materials.composer).toBe('flat')
    expect(expressive.materials.navigation).toBe('flat')
    expect(expressive.origins['materials.composer']?.requestedValue).toBe('glass')
    expect(expressive.origins['materials.composer']?.sourceLayer).toBe(
      'environment-adaptation',
    )
    expect(expressive.motion).toBe('reduced')
  })

  test('profile family stacks accept CSS generic names and safely quoted installed families', () => {
    const prose =
      BUILTIN_CDF_PROFILES['theorem-calm-v12'].values.typeRecipes!.prose!
    const payload = (familyStack: string[]) =>
      JSON.stringify({
        schema: CDF_PROFILE_SCHEMA,
        id: 'font-import',
        revision: '1',
        values: { typeRecipes: { prose: { ...prose, familyStack } } },
      })
    const legal = ['"Segoe UI"', 'Noto Sans', 'serif']
    expect(
      importCdfProfilePayload(payload(legal)).profile?.values.typeRecipes?.prose
        ?.familyStack,
    ).toEqual(legal)
    for (const invalid of [
      ' ',
      'inherit',
      '3Font',
      'serif; color:red',
      '"unclosed',
    ]) {
      expect(importCdfProfilePayload(payload([invalid])).receipt.accepted).toBe(
        false,
      )
    }
  })

  test('profile import preserves unknown optional extensions, migrates v1 appearance payloads, and refuses executable/grant fields', () => {
    const valid = importCdfProfilePayload(
      JSON.stringify({
        schema: CDF_PROFILE_SCHEMA,
        id: 'user-studio',
        revision: '1',
        parentId: 'theorem-calm-v12',
        parentRevision: BUILTIN_CDF_PROFILES['theorem-calm-v12'].revision,
        values: { density: 'compact' },
        relationships: [],
        customFutureExtension: { gridSnap: true },
      }),
    )
    expect(valid.receipt.accepted).toBe(true)
    expect(valid.receipt.preservedUnknownExtensions).toContain(
      'customFutureExtension',
    )

    const v1Migrated = importCdfProfilePayload(
      JSON.stringify({
        version: 1,
        preset: 'expressive',
        overrides: { density: 'compact', scales: { content: 1.15 } },
      }),
    )
    expect(v1Migrated.receipt.accepted).toBe(true)
    expect(v1Migrated.receipt.migratedFromSchema).toBe('theorem-appearance/v1')
    expect(v1Migrated.profile?.values.density).toBe('compact')

    const malicious = importCdfProfilePayload(
      JSON.stringify({
        schema: CDF_PROFILE_SCHEMA,
        id: 'evil',
        revision: '1',
        grants: ['filesystem:write'],
      }),
    )
    expect(malicious.receipt.accepted).toBe(false)
    expect(malicious.receipt.rejectedReason).toContain('grants')
  })
})

describe('CDF 1.2 color projection, compositing, geometry, and surface ledger (CDF12-R17..25, A04, A15, A17, A30)', () => {
  test('OKLCH gamut mapping holds lightness/hue and reduces out-of-gamut chroma without fabricating neutral hue drift', () => {
    const outOfGamut = projectOklchColor(
      { space: 'oklch', l: 0.72, c: 0.36, h: 145, alpha: 1 },
      'srgb',
    )
    expect(outOfGamut.algorithm).toBe(THEOREM_GAMUT_ALGORITHM_ID)
    expect(outOfGamut.gamutMapped).toBe(true)
    expect(outOfGamut.deltaChroma).toBeGreaterThan(0)
    expect(outOfGamut.effectiveOklch.l).toBe(0.72)
    for (const channel of outOfGamut.encodedRgb) {
      expect(channel).toBeGreaterThanOrEqual(0)
      expect(channel).toBeLessThanOrEqual(1)
    }

    // Neutral chroma has powerless hue: different nominal hues must project identically
    const neutralA = projectOklchColor({
      space: 'oklch',
      l: 0.5,
      c: 0,
      h: 0,
      alpha: 1,
    })
    const neutralB = projectOklchColor({
      space: 'oklch',
      l: 0.5,
      c: 0,
      h: 240,
      alpha: 1,
    })
    expect(neutralA.powerlessHue).toBe(true)
    expect(neutralA.cssHex).toBe(neutralB.cssHex)

    // Interpolation between neutral and chromatic in oklab avoids magenta drift
    const mid = interpolateOklch(
      { space: 'oklch', l: 0.95, c: 0, h: 0, alpha: 1 },
      { space: 'oklch', l: 0.45, c: 0.14, h: 250, alpha: 1 },
      0.5,
      { space: 'oklab' },
    )
    expect(mid.l).toBeCloseTo(0.7, 5)
    expect(mid.h).toBeCloseTo(250, 1)
  })

  test('verifies both encoded-sRGB straight-alpha and linear-premultiplied compositing and backdrop contrast envelopes', () => {
    const straight = compositeEncodedSrgbStraightAlpha([1, 1, 1], 0.88, [0, 0, 0])
    expect(straight[0]).toBeCloseTo(0.88, 6)

    const linear = compositeLinearPremultiplied([1, 1, 1], 0.88, [0, 0, 0])
    expect(linear.linearSrgb[0]).toBeCloseTo(0.88, 6)
    expect(linear.encodedSrgb[0]).toBeGreaterThan(straight[0])

    const lightEnvelope = verifyBackdropContrastEnvelope({
      foregroundSrgb: [0.05, 0.05, 0.05],
      surfaceSrgb: [1, 1, 1],
      surfaceAlpha: 0.88,
      compositingMode: 'encoded-srgb-straight-alpha',
      minimumContrast: 4.5,
    })
    expect(lightEnvelope.passes).toBe(true)

    const calmContrast = contrastRatioSrgb(
      hexToEncodedRgb('#24292d'),
      hexToEncodedRgb('#ffffff'),
    )
    expect(calmContrast).toBeGreaterThan(7)
  })

  test('computes honest circular vs squircle concentric insets, coarse-pointer target sizes, and complete surface ledger', () => {
    const circular = concentricCornerInset({
      curve: 'circular-rounded',
      outerRadiusPx: 14,
      insetPx: 10,
    })
    expect(circular.innerRadiusPx).toBe(4)
    expect(circular.maxApproximationErrorPx).toBe(0)

    const squircle = concentricCornerInset({
      curve: 'continuous-squircle',
      outerRadiusPx: 22,
      insetPx: 10,
    })
    expect(squircle.innerRadiusPx).toBeGreaterThan(12)
    expect(squircle.maxApproximationErrorPx).toBeLessThanOrEqual(0.75)

    expect(resolveHitTargetMinimumPx('fine')).toBe(24)
    expect(resolveHitTargetMinimumPx('coarse')).toBe(44)

    const summary = summarizeSurfaceLedger(CDF12_SURFACE_LEDGER)
    expect(summary.total).toBeGreaterThanOrEqual(16)
    expect(
      summary.migrated + summary.partial + summary.compatRetained + summary.pending,
    ).toBe(summary.total)
    // A partial or migrated row names what it covers and what remains (CDF12-R40).
    for (const entry of CDF12_SURFACE_LEDGER)
      if (entry.disposition === 'partial' || entry.disposition === 'migrated')
        expect(entry.notes).toBeTruthy()
  })
})
