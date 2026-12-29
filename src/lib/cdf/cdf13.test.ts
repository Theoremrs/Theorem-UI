import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
  GROUP_OVERRIDE_PATHS,
  detectPalettePinConflicts,
  resolveAppearance,
  textRecipeProperties,
  useAppearance,
} from '../appearance'
import {
  BUILTIN_THEME_FIELD_PRESETS,
  CDF13_CONTROL_GROUPS,
  CDF13_DEFAULT_TYPE_RECIPES,
  CDF13_PUBLIC_CONTROLS,
  buildSuperellipseBoxSvgPath,
  computeCalibratedMeasureCssPx,
  computeLocalContrastRepair,
  computeProseVerticalRhythm,
  concentricCornerInset,
  exportPortableCdfProfileBundle,
  importCdfProfilePayload,
  linearChannelToSrgbEncoded,
  pointInCornerContour,
  resolveCdfProfile,
  resolveEffectiveCornerGeometry,
  resolveTypographyHierarchy,
  sampleThemeFieldAt,
  sampleThemeFieldEnvelope,
  stepAdaptiveVeilHysteresis,
  superellipseInsetMaxError,
  typographyLinkCycleRoles,
} from './index'

describe('CDF 1.3 Core Math, Resolver & Transactional Store', () => {
  // The appearance store is shared by every file in a bun run: leave it as found, with
  // no imported profile (persisted as its receipt) for a later file to trip over.
  afterAll(() => {
    window.localStorage.clear()
    useAppearance.setState({
      ...useAppearance.getState(),
      agentProposals: [],
      committedCustomProfiles: {},
      customProfiles: {},
      profileImports: [],
      previewSelection: null,
      previewTransaction: null,
      previewBackup: null,
    })
    useAppearance.getState().loadSelection(DEFAULT_APPEARANCE)
  })

  beforeEach(() => {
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
  })

  test('C13-02 registers all 9 mandatory control groups and public controls', () => {
    const groupIds = CDF13_CONTROL_GROUPS.map((g) => g.id)
    expect(groupIds).toEqual([
      'type',
      'reading',
      'color',
      'background',
      'corners',
      'material',
      'geometry',
      'motion',
      'reading-aloud',
    ])
    for (const gid of groupIds) {
      const controls = CDF13_PUBLIC_CONTROLS.filter((c) => c.group === gid)
      expect(controls.length).toBeGreaterThan(0)
      expect(GROUP_OVERRIDE_PATHS[gid].length).toBeGreaterThan(0)
    }
  })

  test('C13-03 & C13-05 6-step typography hierarchy, detach/relink, usage counts, and cycle rejection', () => {
    // Step 1: default starting hierarchy (Plex Main + Notes, Manrope Human, Paper Mono Code)
    const def = useAppearance.getState().appearance
    const defLeaves = def.cdfProfile.typographyHierarchy.leaves
    expect(defLeaves.answer.effectiveFamily).toBe('IBM Plex Sans')
    expect(defLeaves.notes.effectiveFamily).toBe('IBM Plex Sans')
    expect(defLeaves.menu.effectiveFamily).toBe('IBM Plex Sans')
    expect(defLeaves.sent.effectiveFamily).toBe('Manrope')
    expect(defLeaves.draft.effectiveFamily).toBe('Manrope')
    expect(defLeaves.draftHeading.effectiveFamily).toBe('Manrope')
    expect(defLeaves.codeBlock.effectiveFamily).toBe('Paper Mono')

    // Verify CSS recipe emissions do NOT alias --font-human to --font-sans!
    const defProps = textRecipeProperties(def.font, def.cdfProfile)
    expect(defProps['--font-sans']).toContain('IBM Plex Sans Variable')
    expect(defProps['--font-human']).toContain('Manrope Variable')
    expect(defProps['--font-notes-body']).toContain('IBM Plex Sans Variable')

    // Step 2: human -> Inter Variable updates sent, draft, draftHeading together
    useAppearance.getState().setTypographyParent('human', 'Inter Variable')
    const stepHuman =
      useAppearance.getState().appearance.cdfProfile.typographyHierarchy
    expect(stepHuman.leaves.sent.effectiveFamily).toBe('Inter Variable')
    expect(stepHuman.leaves.draft.effectiveFamily).toBe('Inter Variable')
    expect(stepHuman.leaves.draftHeading.effectiveFamily).toBe('Inter Variable')
    expect(stepHuman.leaves.answer.effectiveFamily).toBe('IBM Plex Sans')
    expect(stepHuman.parentUsage.human.usedInCount).toBe(3)
    expect(stepHuman.parentUsage.human.overriddenInCount).toBe(0)

    // Step 3: reopen (persisted payload round-trip)
    const savedRaw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY)
    expect(savedRaw).toBeTruthy()
    const parsedSaved = JSON.parse(savedRaw!)
    expect(parsedSaved.state.overrides.typography.humanFamily).toBe(
      'Inter Variable',
    )

    // Step 4: detach draft -> IBM Plex Sans while sent stays Inter Variable
    useAppearance.getState().setTypographyLeafRole('draft', {
      mode: 'override',
      family: 'IBM Plex Sans',
    })
    const stepDraft =
      useAppearance.getState().appearance.cdfProfile.typographyHierarchy
    expect(stepDraft.leaves.sent.effectiveFamily).toBe('Inter Variable')
    expect(stepDraft.leaves.draft.effectiveFamily).toBe('IBM Plex Sans')
    // 2 remaining active consumers + 1 overridden consumer
    expect(stepDraft.parentUsage.human.usedInCount).toBe(2)
    expect(stepDraft.parentUsage.human.overriddenInCount).toBe(1)
    expect(stepDraft.parentUsage.human.summaryText).toContain('overridden in 1')

    // Step 5: relink draft -> resumes inheriting Human (Inter Variable)
    useAppearance.getState().setTypographyLeafRole('draft', null)
    const stepRelink =
      useAppearance.getState().appearance.cdfProfile.typographyHierarchy
    expect(stepRelink.leaves.draft.effectiveFamily).toBe('Inter Variable')
    expect(stepRelink.parentUsage.human.overriddenInCount).toBe(0)

    // Step 6: reset Type group -> restores Manrope without touching unrelated density
    useAppearance.getState().setOverrides({ density: 'compact' })
    useAppearance.getState().resetControlGroup('type')
    const stepReset = useAppearance.getState().appearance
    expect(
      stepReset.cdfProfile.typographyHierarchy.leaves.sent.effectiveFamily,
    ).toBe('Manrope')
    expect(stepReset.density).toBe('compact')

    // Cycle rejection: draft -> sent and sent -> draft throws deterministically
    expect(() =>
      resolveTypographyHierarchy(CDF13_DEFAULT_TYPE_RECIPES, {
        roles: {
          draft: { mode: 'link', linkedTo: 'sent' },
          sent: { mode: 'link', linkedTo: 'draft' },
        },
      }),
    ).toThrow(/cycle/i)

    // Calibrated measure & line-height rhythm
    expect(
      computeCalibratedMeasureCssPx({
        availableWidthCssPx: 900,
        targetCharacters: 66,
        advancePerGraphemeCssPx: 8.2,
      }),
    ).toBe(540)
    const rhythm = computeProseVerticalRhythm(27)
    expect(rhythm.paragraphSpacePx).toBeCloseTo(20.25, 4)
    expect(rhythm.sectionBeforePx).toBeCloseTo(33.75, 4)
    expect(rhythm.sectionAfterPx).toBeCloseTo(10.8, 4)
    expect(rhythm.listItemGapPx).toBeCloseTo(6.75, 4)
  })

  test('C13-09 squircle geometry, explicit zero radius, clamping, and concentricCornerInset minimax invariants', () => {
    // Minimax Hausdorff error budget <= 0.5px on challenging thick-padding probes
    const r36d5 = concentricCornerInset({
      curve: 'continuous-squircle',
      outerRadiusPx: 36,
      insetPx: 5,
    })
    expect(r36d5.innerRadiusPx).toBeGreaterThan(25)
    expect(r36d5.innerRadiusPx).toBeLessThan(31)
    expect(r36d5.maxApproximationErrorPx).toBeLessThanOrEqual(0.5)
    expect(
      superellipseInsetMaxError(36, 5, r36d5.innerRadiusPx, 4),
    ).toBeLessThanOrEqual(0.5)
    expect(
      concentricCornerInset({
        curve: 'continuous-squircle',
        outerRadiusPx: 8,
        insetPx: 12,
      }).innerRadiusPx,
    ).toBe(0)

    // Explicit zero radius survives without falling back to default 22px
    const zeroResolved = resolveAppearance({
      preset: 'expressive',
      overrides: { corners: { shape: 'squircle', composerRadiusPx: 0 } },
    })
    expect(zeroResolved.corners.composerCornerRecipe.radiusPx).toBe(0)

    // Square shape forces effective radius 0 independently of material
    const squareLiquid = resolveAppearance({
      preset: 'expressive',
      overrides: {
        materials: { composer: 'liquid' },
        corners: { shape: 'square', composerRadiusPx: 24 },
      },
    })
    expect(squareLiquid.materials.composer).toBe('liquid')
    expect(squareLiquid.corners.composerCornerRecipe.shape).toBe('square')
    expect(squareLiquid.corners.composerCornerRecipe.radiusPx).toBe(0)

    // Proportional edge clamping reports requested vs effective radius
    const clamped = resolveEffectiveCornerGeometry(120, 28, {
      shape: 'squircle',
      radiusPx: 22,
      exponent: 4,
    })
    expect(clamped.clampedBySize).toBe(true)
    expect(clamped.requestedRadiiPx.topLeft).toBe(22)
    expect(clamped.effectiveRadiiPx.topLeft).toBe(14)

    // True n=4 squircle contour differs measurably at the corner diagonal from n=2 round
    const squircleRecipe = {
      shape: 'squircle' as const,
      radiusPx: 40,
      exponent: 4,
    }
    const roundRecipe = { shape: 'round' as const, radiusPx: 40, exponent: 2 }
    expect(pointInCornerContour(8, 8, 200, 100, squircleRecipe)).toBe(true)
    expect(pointInCornerContour(8, 8, 200, 100, roundRecipe)).toBe(false)
    expect(buildSuperellipseBoxSvgPath(200, 100, squircleRecipe)).toContain('M ')
  })

  test('C13-07 & C13-08 shared theme fields, interior radial-lobe extrema, and linear-light local contrast veil', () => {
    for (const presetId of [
      'deep-vertical',
      'obsidian-dual-lobe',
      'porcelain-warm-field',
      'flat-calm',
    ] as const) {
      expect(BUILTIN_THEME_FIELD_PRESETS[presetId].light).toBeDefined()
      expect(BUILTIN_THEME_FIELD_PRESETS[presetId].dark).toBeDefined()
    }

    // Interior radial lobe extremum inside a dark field is captured by sampleThemeFieldEnvelope
    const interiorBrightField = {
      ...BUILTIN_THEME_FIELD_PRESETS['obsidian-dual-lobe'].dark,
      solidColor: '#050608',
      radialLobes: [
        {
          id: 'center-hotspot',
          centerX: 0.5,
          centerY: 0.5,
          radiusX: 0.12,
          radiusY: 0.12,
          falloff: 'gaussian' as const,
          color: '#ffffff',
          opacity: 0.9,
        },
      ],
    }
    const cornerSample = sampleThemeFieldAt(interiorBrightField, 0.1, 0.1)
    const env = sampleThemeFieldEnvelope(
      interiorBrightField,
      { u0: 0.1, v0: 0.1, u1: 0.9, v1: 0.9 },
      3,
      3,
    )
    expect(env.maxLuminance).toBeGreaterThan(cornerSample.luminance + 0.3)

    // Local linear-light contrast repair matches check.py's exact 7:1 dark-ink veil formula:
    // Black ink ([0,0,0] -> F=0), target 7.0 -> T = 7*(0+0.05)-0.05 = 0.30.
    // Over dark backdrop B=0.04 with white veil V=1.0: alpha = (0.30 - 0.04)/(1.0 - 0.04) = 0.270833...
    const darkCh = linearChannelToSrgbEncoded(0.04)
    const overDark = computeLocalContrastRepair({
      foregroundEncodedSrgb: [0, 0, 0],
      backdropEncodedSrgb: [darkCh, darkCh, darkCh],
      veilEncodedSrgb: [1, 1, 1],
      targetContrast: 7.0,
      minAlpha: 0.08,
    })
    expect(overDark.targetBackgroundLuminance).toBeCloseTo(0.3, 4)
    expect(overDark.appliedAlpha).toBeCloseTo((0.3 - 0.04) / (1 - 0.04), 4)
    expect(overDark.finalContrastRatio).toBeGreaterThanOrEqual(6.99)

    // Over bright backdrop B=0.82, 7:1 is already satisfied with minAlpha=0.08
    const brightCh = linearChannelToSrgbEncoded(0.82)
    const overBright = computeLocalContrastRepair({
      foregroundEncodedSrgb: [0, 0, 0],
      backdropEncodedSrgb: [brightCh, brightCh, brightCh],
      veilEncodedSrgb: [1, 1, 1],
      targetContrast: 7.0,
      minAlpha: 0.08,
    })
    expect(overBright.appliedAlpha).toBeCloseTo(0.08, 4)
    expect(overBright.finalContrastRatio).toBeGreaterThan(15)

    // Hysteresis: immediate increase on contrast drop, damped decrease when relaxing
    const jumped = stepAdaptiveVeilHysteresis({
      previousAlpha: 0.08,
      targetAlpha: 0.42,
      hardMinimumAlpha: 0.08,
    })
    expect(jumped).toBe(0.42)
    const relaxed = stepAdaptiveVeilHysteresis({
      previousAlpha: 0.42,
      targetAlpha: 0.08,
      hardMinimumAlpha: 0.08,
      releaseHysteresis: 0.015,
      relaxFactor: 0.25,
    })
    expect(relaxed).toBeLessThan(0.42)
    expect(relaxed).toBeGreaterThan(0.08)
  })

  test('C13-04 volatile preview isolation, undo/redo/compare, concurrent rebase/conflict, pin conflicts, customProfiles persistence, and Safe Mode', () => {
    const baselineRaw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY)

    // Begin preview and make two edits: localStorage MUST NOT change while previewing!
    useAppearance.getState().beginPreview()
    useAppearance.getState().setOverrides({ density: 'compact' })
    useAppearance
      .getState()
      .setOverrides({ corners: { shape: 'round', composerRadiusPx: 14 } })

    expect(useAppearance.getState().appearance.density).toBe('compact')
    expect(
      useAppearance.getState().appearance.corners.composerCornerRecipe.radiusPx,
    ).toBe(14)
    expect(window.localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(
      baselineRaw,
    )

    // Compare with saved toggles view without losing preview transaction
    useAppearance.getState().setCompareWithSaved(true)
    expect(useAppearance.getState().appearance.density).toBe('comfortable')
    useAppearance.getState().setCompareWithSaved(false)
    expect(useAppearance.getState().appearance.density).toBe('compact')

    // Undo / redo within preview
    useAppearance.getState().undoPreview()
    expect(
      useAppearance.getState().appearance.corners.composerCornerRecipe.shape,
    ).toBe('squircle')
    useAppearance.getState().redoPreview()
    expect(
      useAppearance.getState().appearance.corners.composerCornerRecipe.shape,
    ).toBe('round')

    // Simulate concurrent disjoint save from Tab B (`motion: 'off'`) before committing Tab A
    const remoteDisjoint = JSON.parse(baselineRaw!)
    remoteDisjoint.state.activeRevisionId = 'rev-remote-tab-b-1'
    remoteDisjoint.state.overrides = { motion: 'off' }
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify(remoteDisjoint),
    )

    expect(useAppearance.getState().commitPreview()).toBe(true)
    expect(useAppearance.getState().conflictNotice).toBeNull()
    expect(useAppearance.getState().appearance.density).toBe('compact')
    expect(useAppearance.getState().appearance.motion).toBe('off')

    // Now simulate concurrent CONFLICTING save on the same key (`density`)
    useAppearance.getState().beginPreview()
    useAppearance.getState().setOverrides({ density: 'touch' })
    const remoteConflict = JSON.parse(
      window.localStorage.getItem(APPEARANCE_STORAGE_KEY)!,
    )
    remoteConflict.state.activeRevisionId = 'rev-remote-tab-b-2'
    remoteConflict.state.overrides.density = 'comfortable'
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify(remoteConflict),
    )

    expect(useAppearance.getState().commitPreview()).toBe(false)
    expect(useAppearance.getState().conflictNotice?.conflictingKeys).toContain(
      'density',
    )
    useAppearance.getState().cancelPreview()
    expect(useAppearance.getState().conflictNotice).toBeNull()

    // Custom profile import persists to localStorage and refuses unsafe/unsupported payloads
    const copy = useAppearance
      .getState()
      .duplicateProfile(
        'theorem-calm-v13',
        'my-personal-v13',
        'My Personal 1.3',
      )
    expect(copy?.id).toBe('my-personal-v13')
    const afterImportStorage = JSON.parse(
      window.localStorage.getItem(APPEARANCE_STORAGE_KEY)!,
    )
    expect(
      afterImportStorage.state.customProfiles['my-personal-v13']?.label,
    ).toBe('My Personal 1.3')

    const bundle = exportPortableCdfProfileBundle({
      profile: copy!,
      resolved: useAppearance.getState().appearance.cdfProfile,
      format: 'profile-only',
    })
    expect(bundle.bundleSchema).toBe('theorem.cdf-export-bundle/1.3')
    expect(bundle.flattenedPortableValues?.cornerShape).toBeDefined()

    // Reject remote font URL, future minEngineVersion, and unknown capability cleanly
    expect(
      importCdfProfilePayload(
        JSON.stringify({
          schema: 'theorem.cdf-profile/1.3',
          id: 'bad-font',
          revision: '1.0.0',
          values: { extFont: 'https://evil.example/track.woff2' },
        }),
      ).receipt.accepted,
    ).toBe(false)
    expect(
      importCdfProfilePayload(
        JSON.stringify({
          schema: 'theorem.cdf-profile/1.3',
          id: 'future-engine',
          revision: '1.0.0',
          minEngineVersion: '9.0.0',
          values: {},
        }),
      ).receipt.accepted,
    ).toBe(false)
    expect(
      importCdfProfilePayload(
        JSON.stringify({
          schema: 'theorem.cdf-profile/1.3',
          id: 'unknown-cap',
          revision: '1.0.0',
          requiredCapabilities: ['quantum-hologram-shader'],
          values: {},
        }),
      ).receipt.accepted,
    ).toBe(false)

    // Pin conflict detection with two conflicting pinned colors
    const pinConflicts = detectPalettePinConflicts({
      dark: { ink: '#26292e', 'surface-neutral': '#1f2226' },
    })
    expect(pinConflicts.length).toBeGreaterThan(0)
    expect(pinConflicts[0]!.oneClickFixes.length).toBe(2)

    // Safe Appearance Mode disables custom CSS while keeping committed overrides inspectable
    useAppearance
      .getState()
      .setOverrides({ css: ':root { --redwood: #ff0055; }' })
    expect(useAppearance.getState().appearance.css).toContain('--redwood')
    useAppearance.getState().setSafeAppearanceMode(true)
    expect(useAppearance.getState().appearance.safeMode).toBe(true)
    expect(useAppearance.getState().appearance.css).toBe('')
    useAppearance.getState().setSafeAppearanceMode(false)
    expect(useAppearance.getState().appearance.css).toContain('--redwood')

    // Reversible factory reset retains pre-reset snapshot in lastKnownGood
    useAppearance.getState().factoryReset()
    expect(useAppearance.getState().appearance.css).toBe('')
    expect(useAppearance.getState().restoreLastKnownGood()).toBe(true)
    expect(useAppearance.getState().appearance.css).toContain('--redwood')
  })

  test('C13-03 a font link loop is refused before it applies, in any scope, and a stored one still renders', () => {
    const view = { level: 'this-view', instanceId: 'composer-1' } as const
    useAppearance.getState().setTypographyLeafRole('sent', { mode: 'link', linkedTo: 'draft' })
    expect(useAppearance.getState().rejectedEdit).toBeNull()
    const before = window.localStorage.getItem(APPEARANCE_STORAGE_KEY)
    // draft -> sent at view scope closes draft -> sent -> draft with the global link.
    useAppearance.getState().setTypographyLeafRole('draft', { mode: 'link', linkedTo: 'sent' }, view)
    expect(useAppearance.getState().rejectedEdit).toMatch(/Not applied/)
    expect(window.localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(before)
    expect(
      useAppearance.getState().committedSelection.overrides.scopedOverrides?.instances,
    ).toBeUndefined()
    // The next accepted edit clears the notice.
    useAppearance.getState().setOverrides({ density: 'compact' })
    expect(useAppearance.getState().rejectedEdit).toBeNull()

    // A loop saved before refusal existed resolves to inherited faces, not a throw.
    expect(typographyLinkCycleRoles({ draft: { mode: 'link', linkedTo: 'sent' }, sent: { mode: 'link', linkedTo: 'draft' } }).sort()).toEqual(['draft', 'sent'])
    expect(() =>
      resolveAppearance({
        preset: 'calm',
        overrides: { typography: { roles: { draft: { mode: 'link', linkedTo: 'sent' }, sent: { mode: 'link', linkedTo: 'draft' } } } },
      } as never),
    ).not.toThrow()
  })

  test('C13-04 last known good is the save before the newest one, so restore really goes back', () => {
    useAppearance.getState().setOverrides({ density: 'compact' })
    useAppearance.getState().setOverrides({ density: 'touch' })
    expect(useAppearance.getState().appearance.density).toBe('touch')
    expect(useAppearance.getState().lastKnownGood?.selection.overrides).toMatchObject({ density: 'compact' })
    expect(useAppearance.getState().restoreLastKnownGood()).toBe(true)
    expect(useAppearance.getState().appearance.density).toBe('compact')
    // Survives history trimming: a long run of saves still restores the one before.
    for (let i = 0; i < 30; i++)
      useAppearance.getState().setOverrides({ density: i % 2 ? 'compact' : 'touch' })
    expect(useAppearance.getState().revisionHistory.length).toBeLessThanOrEqual(20)
    useAppearance.getState().setOverrides({ density: 'comfortable' })
    expect(useAppearance.getState().restoreLastKnownGood()).toBe(true)
    expect(useAppearance.getState().appearance.density).toBe('compact')
  }, 30_000)

  test('C13-12 & V17 authorized agent appearance proposals obey user authority and active revision checks', () => {
    const rev = useAppearance.getState().activeRevisionId

    // Unauthorized edit refused
    const unauth = useAppearance.getState().proposeAgentAppearancePatch({
      actorId: 'agent-helper',
      authorized: false,
      baseRevisionId: rev,
      description: 'Sneaky unauthorized edit',
      patch: { density: 'compact' },
    })
    expect(unauth.status).toBe('rejected')

    // Stale baseRevisionId refused
    const stale = useAppearance.getState().proposeAgentAppearancePatch({
      actorId: 'agent-helper',
      authorized: true,
      baseRevisionId: 'rev-ancient-stale',
      description: 'Outdated patch',
      patch: { density: 'compact' },
    })
    expect(stale.status).toBe('rejected')

    // Authorized current-revision proposal previews and applies cleanly
    const valid = useAppearance.getState().proposeAgentAppearancePatch({
      actorId: 'agent-helper',
      authorized: true,
      baseRevisionId: rev,
      description: 'Switch reading width to wide',
      patch: { reading: 'wide' },
    })
    expect(valid.status).toBe('pending')
    expect(useAppearance.getState().previewAgentProposal(valid.id)).toBe(true)
    expect(useAppearance.getState().appearance.reading).toBe('wide')
    expect(useAppearance.getState().previewTransaction).not.toBeNull()
    expect(useAppearance.getState().applyAgentProposal(valid.id)).toBe(true)
    expect(useAppearance.getState().previewTransaction).toBeNull()
    expect(useAppearance.getState().appearance.reading).toBe('wide')
  })

  test('C13-03 scoped precedence: compat-defaults -> profile -> workspace -> all-workspaces -> surface-family -> instance', () => {
    const resolved = resolveCdfProfile({
      profileId: 'theorem-calm-v13',
      workspaceOverrides: { density: 'compact', composerRadiusPx: 18 },
      personalPreferences: { composerRadiusPx: 20 },
      personalSurfaceFamilyPreferences: { composerRadiusPx: 24 },
      personalInstancePreferences: { composerRadiusPx: 12 },
    })
    expect(resolved.density).toBe('compact')
    expect(resolved.origins.density?.sourceLayer).toBe('workspace-override')
    expect(resolved.composerRadiusPx).toBe(12)
    expect(resolved.origins.composerRadiusPx?.scopeLabel).toBe('This view')
  })
})
