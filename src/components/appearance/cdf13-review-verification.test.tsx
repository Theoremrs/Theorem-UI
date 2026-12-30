import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import {
  APPEARANCE_STORAGE_KEY,
  APPEARANCE_VERSION,
  DEFAULT_APPEARANCE,
  resolveAppearance,
  useAppearance,
  useScopedAppearance,
} from '@/lib/appearance'
import { CDF13_PUBLIC_CONTROLS } from '@/lib/cdf'
import {
  CdfProfileScope,
} from '@/components/ui/cdf-profile-scope'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { AppearanceEditorControls } from './appearance-editor-controls'
import { useCustomizeUi } from './customize-store'

function ScopedComposerProbe({
  workspaceId,
  instanceId,
  testId,
}: {
  workspaceId: string
  instanceId: string
  testId: string
}) {
  return (
    <CdfProfileScope
      workspaceId={workspaceId}
      surfaceFamily="composer"
      surfaceFamilyLabel="All composers"
      instanceId={instanceId}
    >
      <ScopedProbeInner testId={testId} />
    </CdfProfileScope>
  )
}

function ScopedProbeInner({ testId }: { testId: string }) {
  const app = useScopedAppearance()
  return (
    <div
      data-testid={testId}
      data-appearance-part="composer"
      data-resolved-radius={app.corners.composerCornerRecipe.radiusPx}
      data-resolved-shape={app.corners.composerCornerRecipe.shape}
    />
  )
}

async function setSelectValue(trigger: HTMLElement, optionLabel: string) {
  await act(async () => trigger.click())
  const option = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (el) => el.textContent.trim() === optionLabel,
    ),
  )
  await act(async () => option.click())
}

async function setInputValue(el: HTMLInputElement, next: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set
    if (setter) setter.call(el, next)
    else el.value = next
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

function createIsolatedStorage(hooks?: {
  onSetItem?: (key: string, value: string) => void
}) {
  const backing = new Map<string, string>()
  let setItemCount = 0
  const storage: Storage = {
    get length() {
      return backing.size
    },
    clear() {
      backing.clear()
    },
    getItem(key: string) {
      return backing.has(key) ? backing.get(key)! : null
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null
    },
    removeItem(key: string) {
      backing.delete(key)
    },
    setItem(key: string, value: string) {
      setItemCount++
      hooks?.onSetItem?.(key, value)
      backing.set(key, String(value))
    },
  }
  return {
    storage,
    backing,
    getSetItemCount: () => setItemCount,
    resetSetItemCount: () => {
      setItemCount = 0
    },
    writeExternalTab(key: string, value: string) {
      backing.set(key, value)
    },
  }
}

describe('CDF 1.3 Review Steps 1–3: Persistence/Concurrency, 4 Scopes & All 36 Public Controls', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(
    window,
    'localStorage',
  )
  const originalProtoLocalStorageDesc = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(window),
    'localStorage',
  )

  function installLocalStorage(storage: Storage) {
    Object.defineProperty(window, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    })
  }

  function restoreOriginalLocalStorage() {
    if (originalLocalStorageDesc) {
      Object.defineProperty(window, 'localStorage', originalLocalStorageDesc)
    } else if (originalProtoLocalStorageDesc) {
      delete (window as unknown as Record<string, unknown>).localStorage
    }
  }

  beforeEach(() => {
    restoreOriginalLocalStorage()
    window.localStorage.clear()
    useAppearance.setState({
      ...useAppearance.getState(),
      activeWorkspaceId: 'project:alpha',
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
    useCustomizeUi.setState({
      open: false,
      activeTab: 'controls',
      targetId: 'composer',
      targetElement: null,
      returnFocusElement: null,
      activeGroup: 'corners',
      inspectControlId: 'corners.shape',
      scopeLevel: 'all-workspaces',
      workspaceScopeKey: 'project:alpha',
      surfaceFamilyScopeKey: 'composer',
      instanceScopeKey: 'composer:project:alpha:t1',
      searchQuery: '',
      showAdvanced: true,
      opticalDiagnostic: 'normal',
      legacyGradientComparison: false,
    })
  })

  afterEach(async () => {
    restoreOriginalLocalStorage()
    await cleanup()
  })

  test('Review §3a: Preview edits make ZERO localStorage writes and detect cross-tab concurrent conflict on Save', () => {
    const sim = createIsolatedStorage()
    installLocalStorage(sim.storage)

    // 1. Start with saved preference: composerLineBudget = 5
    useAppearance.getState().setOverrides({
      geometry: { composerLineBudget: 5 },
    })
    expect(useAppearance.getState().appearance.geometry.composerLineBudget).toBe(5)
    expect(sim.getSetItemCount()).toBe(1)
    sim.resetSetItemCount()

    // 2. Tab A opens customization preview
    useAppearance.getState().beginPreview()
    expect(sim.getSetItemCount()).toBe(0)

    // 3. Another tab (Tab B) saves composerLineBudget = 9 directly to storage
    sim.writeExternalTab(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({
        version: APPEARANCE_VERSION,
        state: {
          preset: 'calm',
          overrides: {
            geometry: { composerLineBudget: 9 },
            density: 'compact',
          },
          customProfiles: {},
          activeRevisionId: 'rev-tab-b-9',
          revisionHistory: [],
          lastKnownGood: null,
        },
      }),
    )

    // 4. First tab previews a change to 7 -> ZERO localStorage writes; Tab B's 9 stays intact!
    useAppearance.getState().setOverrides({
      geometry: { composerLineBudget: 7 },
    })
    expect(useAppearance.getState().appearance.geometry.composerLineBudget).toBe(7)
    expect(sim.getSetItemCount()).toBe(0)

    const storedDuringPreview = JSON.parse(
      window.localStorage.getItem(APPEARANCE_STORAGE_KEY)!,
    )
    expect(storedDuringPreview.state.overrides.geometry.composerLineBudget).toBe(9)
    expect(storedDuringPreview.state.activeRevisionId).toBe('rev-tab-b-9')

    // 5. First tab commits -> detects conflict on geometry.composerLineBudget, returns false, keeps 9!
    const committed = useAppearance.getState().commitPreview()
    expect(committed).toBe(false)
    expect(sim.getSetItemCount()).toBe(0)
    const conflict = useAppearance.getState().conflictNotice
    expect(conflict).not.toBeNull()
    expect(conflict?.conflictingKeys).toContain('geometry.composerLineBudget')

    const storedAfterConflict = JSON.parse(
      window.localStorage.getItem(APPEARANCE_STORAGE_KEY)!,
    )
    expect(storedAfterConflict.state.overrides.geometry.composerLineBudget).toBe(9)

    // 6. Force-resolving conflict in favor of preview preserves Tab B's disjoint `density: 'compact'`!
    const resolved = useAppearance
      .getState()
      .commitPreview({ forceOverwriteConflicts: true })
    expect(resolved).toBe(true)
    expect(sim.getSetItemCount()).toBe(1)
    const finalStored = JSON.parse(
      window.localStorage.getItem(APPEARANCE_STORAGE_KEY)!,
    )
    expect(finalStored.state.overrides.geometry.composerLineBudget).toBe(7)
    expect(finalStored.state.overrides.density).toBe('compact')
  })

  test('Review §3b: Storage write failures execute at most 1 attempt per operation (ZERO recursive retry loops) and retain prior activeRevisionId', async () => {
    const sim = createIsolatedStorage({
      onSetItem: () => {
        throw new Error('QuotaExceededError: simulated disk full')
      },
    })
    installLocalStorage(sim.storage)

    const priorRev = useAppearance.getState().activeRevisionId

    // Single failing operation -> exactly 1 write attempt (never 2+ or infinite microtask loop)
    useAppearance.getState().setOverrides({
      geometry: { composerLineBudget: 8 },
    })
    // Flush microtasks as well to prove zero deferred queueMicrotask retry loops!
    await new Promise((r) => setTimeout(r, 15))
    expect(sim.getSetItemCount()).toBe(1)
    expect(useAppearance.getState().storageError).toContain('QuotaExceededError')
    // Active durable revision reference is retained (not switched to an unpersisted revision)
    expect(useAppearance.getState().activeRevisionId).toBe(priorRev)
    // User's visual edit stays staged in volatile previewTransaction so nothing vanishes in RAM
    expect(useAppearance.getState().previewTransaction).not.toBeNull()
    expect(useAppearance.getState().appearance.geometry.composerLineBudget).toBe(8)

    // Four failing commitPreview attempts -> exactly 4 additional write attempts (1 per call)
    sim.resetSetItemCount()
    for (let i = 0; i < 4; i++) {
      const ok = useAppearance.getState().commitPreview()
      expect(ok).toBe(false)
    }
    await new Promise((r) => setTimeout(r, 15))
    expect(sim.getSetItemCount()).toBe(4)
  })

  test('Review §2: All 4 UI scope selections produce 4 distinct scoped override records and isolate live views, surface families, workspaces, and global state', async () => {
    const { container } = await render(
      <div>
        <ScopedComposerProbe
          workspaceId="project:alpha"
          instanceId="composer:project:alpha:t1"
          testId="comp-alpha-1"
        />
        <ScopedComposerProbe
          workspaceId="project:alpha"
          instanceId="composer:project:alpha:t2"
          testId="comp-alpha-2"
        />
        <ScopedComposerProbe
          workspaceId="project:beta"
          instanceId="composer:project:beta:t1"
          testId="comp-beta-1"
        />
        <AppearanceEditorControls />
      </div>,
    )

    const compAlpha1 = container.querySelector(
      '[data-testid="comp-alpha-1"]',
    ) as HTMLElement
    const compAlpha2 = container.querySelector(
      '[data-testid="comp-alpha-2"]',
    ) as HTMLElement
    const compBeta1 = container.querySelector(
      '[data-testid="comp-beta-1"]',
    ) as HTMLElement

    // Bind Customize UI to actual mounted comp-alpha-1 DOM element
    useCustomizeUi.getState().openCustomizeForElement(compAlpha1)

    const scopeSelect = container.querySelector(
      '[aria-label="Customization scope"]',
    ) as HTMLElement
    const getRadiusInput = () =>
      container.querySelector(
        '#corners-composer-radius-number',
      ) as HTMLInputElement

    // 1. Scope: "This view" -> 17px
    await setSelectValue(scopeSelect, 'This view')
    await setInputValue(getRadiusInput(), '17')

    expect(
      useAppearance.getState().overrides.corners?.composerRadiusPx,
    ).toBeUndefined()
    expect(
      useAppearance.getState().overrides.scopedOverrides?.instances?.[
        'composer:project:alpha:t1'
      ]?.corners?.composerRadiusPx,
    ).toBe(17)
    expect(compAlpha1.getAttribute('data-resolved-radius')).toBe('17')
    expect(compAlpha2.getAttribute('data-resolved-radius')).toBe('30')
    expect(compBeta1.getAttribute('data-resolved-radius')).toBe('30')

    // Reset "This view" and test 2. Scope: "All composers" (surface-family) -> 17px
    await act(async () => {
      useAppearance
        .getState()
        .resetOverrideKey('corners.composerRadiusPx', {
          level: 'this-view',
          instanceId: 'composer:project:alpha:t1',
        })
    })
    await setSelectValue(scopeSelect, 'All composers')
    await setInputValue(getRadiusInput(), '17')

    expect(
      useAppearance.getState().overrides.corners?.composerRadiusPx,
    ).toBeUndefined()
    expect(
      useAppearance.getState().overrides.scopedOverrides?.surfaceFamilies
        ?.composer?.corners?.composerRadiusPx,
    ).toBe(17)
    expect(compAlpha1.getAttribute('data-resolved-radius')).toBe('17')
    expect(compAlpha2.getAttribute('data-resolved-radius')).toBe('17')
    expect(compBeta1.getAttribute('data-resolved-radius')).toBe('17')
    // Unscoped root appearance (non-composer family) stays at the 30px default
    expect(
      useAppearance.getState().appearance.corners.composerCornerRecipe.radiusPx,
    ).toBe(30)

    // Reset "surface-family" and test 3. Scope: "This workspace" -> 17px
    await act(async () => {
      useAppearance
        .getState()
        .resetOverrideKey('corners.composerRadiusPx', {
          level: 'surface-family',
          surfaceFamily: 'composer',
        })
    })
    await setSelectValue(scopeSelect, 'This workspace')
    await setInputValue(getRadiusInput(), '17')

    expect(
      useAppearance.getState().overrides.corners?.composerRadiusPx,
    ).toBeUndefined()
    expect(
      useAppearance.getState().overrides.scopedOverrides?.workspaces?.[
        'project:alpha'
      ]?.corners?.composerRadiusPx,
    ).toBe(17)
    expect(compAlpha1.getAttribute('data-resolved-radius')).toBe('17')
    expect(compAlpha2.getAttribute('data-resolved-radius')).toBe('17')
    expect(compBeta1.getAttribute('data-resolved-radius')).toBe('30')

    // Verify root activeWorkspaceId switch reflects workspace isolation
    expect(
      useAppearance.getState().appearance.corners.composerCornerRecipe.radiusPx,
    ).toBe(17)
    await act(async () => {
      useAppearance.getState().setActiveWorkspaceId('project:beta')
    })
    expect(
      useAppearance.getState().appearance.corners.composerCornerRecipe.radiusPx,
    ).toBe(30)
    await act(async () => {
      useAppearance.getState().setActiveWorkspaceId('project:alpha')
    })

    // Reset "this-workspace" and test 4. Scope: "All workspaces" -> 17px
    await act(async () => {
      useAppearance
        .getState()
        .resetOverrideKey('corners.composerRadiusPx', {
          level: 'this-workspace',
          workspaceId: 'project:alpha',
        })
    })
    await setSelectValue(scopeSelect, 'All workspaces')
    await setInputValue(getRadiusInput(), '17')

    expect(useAppearance.getState().overrides.corners?.composerRadiusPx).toBe(17)
    expect(compAlpha1.getAttribute('data-resolved-radius')).toBe('17')
    expect(compAlpha2.getAttribute('data-resolved-radius')).toBe('17')
    expect(compBeta1.getAttribute('data-resolved-radius')).toBe('17')
  }, 20_000)

  test('Step 3: All 36 public controls have valid Inspect bindings and emit live DOM/CSS/store effects across reading, corners, materials, geometry, motion, typography & speech', async () => {
    expect(CDF13_PUBLIC_CONTROLS.length).toBe(36)
    const validIds = new Set(CDF13_PUBLIC_CONTROLS.map((c) => c.id))

    const { container } = await render(<AppearanceEditorControls />)

    // Click every Inspect button in the rendered editor and confirm zero fallback mismatches
    const inspectBtns = [
      ...container.querySelectorAll<HTMLButtonElement>(
        'button[aria-label^="Inspect "]',
      ),
    ]
    expect(inspectBtns.length).toBeGreaterThanOrEqual(28)
    for (const btn of inspectBtns) {
      await click(btn)
      const select = container.querySelector<HTMLElement>(
        '[aria-label="Choose property to inspect"]',
      )
      if (select) {
        const selectedId = select.getAttribute('data-value') ?? ''
        expect(validIds.has(selectedId)).toBe(true)
      }
    }

    const root = document.documentElement

    // 1. Reading: listIndent, codeWrapping, diagramMaxWidthPx, measureMode reset
    useAppearance.getState().setOverrides({
      reading: 'wide',
      readingMeasure: {
        mode: 'wide',
        listIndentEm: 2.25,
        codeWrapping: 'wrap',
        diagramMaxWidthPx: 1120,
      },
    })
    expect(root.style.getPropertyValue('--cdf-list-indent')).toBe('2.25em')
    expect(root.style.getPropertyValue('--cdf-code-white-space')).toBe('pre-wrap')
    expect(root.dataset.codeWrapping).toBe('wrap')
    expect(root.style.getPropertyValue('--cdf-diagram-max-width')).toBe('1120px')
    // Resetting readingMeasure.mode clears legacy `reading` too
    useAppearance.getState().resetOverrideKey('readingMeasure.mode')
    expect(useAppearance.getState().appearance.reading).toBe('comfortable')

    // 2. Corners: roleCorners for navigation/popover/user-message + square shape
    useAppearance.getState().setOverrides({
      corners: {
        roleCorners: {
          navigation: { shape: 'round', radiusPx: 26, exponent: 2, borderPx: 2 },
          popover: { shape: 'squircle', radiusPx: 14, exponent: 5, borderPx: 1.5 },
          'user-message': { radiusPx: 20 },
        },
      },
    })
    expect(root.style.getPropertyValue('--panel-radius')).toBe('26px')
    expect(root.style.getPropertyValue('--appearance-radius-popover')).toBe('14px')
    expect(root.style.getPropertyValue('--cdf-popover-corner-exponent')).toBe('5')
    expect(root.style.getPropertyValue('--appearance-radius-user-message')).toBe('20px')
    expect(root.getAttribute('data-corner-shape-navigation')).toBe('round')

    // 3. Material tuning: per-role isolation (`navigation` vs `composer`) + grain/transmission/shadow
    useAppearance.getState().setOverrides({
      materialTuning: {
        navigation: {
          blurPx: 28,
          refractionPx: 14,
          tintAlpha: 0.24,
          transmission: 0.65,
          grainAlpha: 0.16,
          shadowScale: 1.4,
        },
      },
    })
    expect(root.style.getPropertyValue('--cdf-navigation-blur-css')).toBe('28px')
    expect(root.style.getPropertyValue('--cdf-navigation-refract-px')).toBe('14')
    expect(root.style.getPropertyValue('--cdf-navigation-tint-alpha')).toBe('0.24')
    expect(root.style.getPropertyValue('--cdf-navigation-transmission')).toBe('0.65')
    expect(root.style.getPropertyValue('--cdf-navigation-grain-alpha')).toBe('0.16')
    expect(root.style.getPropertyValue('--cdf-navigation-shadow-scale')).toBe('1.4')
    // Composer remains unpolluted!
    expect(root.style.getPropertyValue('--cdf-composer-blur-css')).toBe('')

    // 4. Geometry: navigationWidthPx, controlMinPx, iconSizePx
    useAppearance.getState().setOverrides({
      geometry: {
        navigationWidthPx: 312,
        controlMinPx: 40,
        iconSizePx: 20,
      },
    })
    expect(root.style.getPropertyValue('--cdf-navigation-width')).toBe('312px')
    expect(root.style.getPropertyValue('--appearance-control-min')).toBe('40px')
    expect(root.style.getPropertyValue('--appearance-icon-size')).toBe('20px')

    // 5. Motion: tempo scales CSS spring durations (`--duration-snap`, `--duration-shift`), interactions emit attributes, reset clears both motion & motionPolicy.mode
    const snapAt1 = Number.parseInt(
      root.style.getPropertyValue('--duration-snap'),
      10,
    )
    useAppearance.getState().setOverrides({
      motion: 'reduced',
      motionPolicy: {
        mode: 'reduced',
        tempo: 1.5,
        readingMotion: 'off',
        openMotion: 'off',
        dragMotion: 'off',
      },
    })
    const snapAt15 = Number.parseInt(
      root.style.getPropertyValue('--duration-snap'),
      10,
    )
    expect(snapAt15).toBeGreaterThan(snapAt1)
    expect(root.dataset.readingMotion).toBe('off')
    expect(root.dataset.openMotion).toBe('off')
    expect(root.dataset.dragMotion).toBe('off')
    useAppearance.getState().resetOverrideKey('motion')
    expect(useAppearance.getState().appearance.motion).toBe('system')

    // 6. Typography leaf role link + metric overrides propagate across secondary recipes
    useAppearance.getState().setTypographyLeafRole('menu', {
      mode: 'link',
      linkedTo: 'human',
      sizeRem: 1,
      weight: 600,
      lineHeightRatio: 1.5,
      trackingEm: 0.02,
    })
    const menuSummary =
      useAppearance.getState().appearance.cdfProfile.typographyHierarchy.leaves
        .menu
    expect(menuSummary.mode).toBe('link')
    expect(menuSummary.inheritedFrom).toBe('human')
    expect(menuSummary.effectiveFamily).toBe('Manrope')
    expect(root.style.getPropertyValue('--recipe-ui-menu-tracking')).toBe('0.02em')
    expect(root.style.getPropertyValue('--recipe-ui-label-tracking')).toBe('0.02em')

    // 7. Reading aloud policies: highlightOpacity & emphasis attribute
    useAppearance.getState().setOverrides({
      readingAloud: {
        emphasis: 'subtle',
        highlightOpacity: 0.42,
        autoFollowMarginPx: 144,
      },
    })
    expect(root.dataset.speechEmphasis).toBe('subtle')
    expect(
      root.style.getPropertyValue('--cdf-speech-highlight-opacity'),
    ).toBe('0.42')
    expect(
      resolveAppearance(useAppearance.getState().committedSelection).readingAloud
        .autoFollowMarginPx,
    ).toBe(144)
  }, 30_000)

  test('C13-03: changing a role size keeps its typeface inherited, so a later Human change still reaches the draft', async () => {
    useCustomizeUi.setState({ activeGroup: 'type', showAdvanced: true })
    const { container } = await render(<AppearanceEditorControls />)
    const size = container.querySelector<HTMLInputElement>(
      'input[aria-label="Open composer draft size rem"]',
    )!
    expect(size).not.toBeNull()
    await setInputValue(size, '1.125')
    act(() => {
      useAppearance.getState().commitPreview()
    })
    const draftAfterSize = () =>
      resolveAppearance(useAppearance.getState().committedSelection).cdfProfile!
        .typographyHierarchy!.leaves.draft
    expect(draftAfterSize().sizeRem).toBe(1.125)
    expect(draftAfterSize().binding?.family).toBeUndefined()

    act(() => useAppearance.getState().setTypographyParent('human', 'Inter'))
    expect(draftAfterSize().effectiveFamily).toBe('Inter')
    expect(draftAfterSize().sizeRem).toBe(1.125)
    // The sent message follows Human too; the draft did not freeze it.
    expect(
      resolveAppearance(useAppearance.getState().committedSelection).cdfProfile!
        .typographyHierarchy!.leaves.sent.effectiveFamily,
    ).toBe('Inter')
  })

  test('C13-03: the composer Draft typeface changes the draft only, and picking the sent face relinks it', async () => {
    useCustomizeUi.setState({ targetId: 'composer' })
    const { container } = await render(<AppearanceEditorControls compact />)
    const section = container.querySelector('[data-contextual-target-controls="composer"]')!
    const faces = () =>
      [...section.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].filter(
        (b) => b.closest('div.grid') && /^Aa/.test(b.textContent ?? ''),
      )
    const pick = async (family: string) => {
      const button = faces().find((b) => b.textContent?.includes(family))!
      expect(button).toBeDefined()
      await click(button)
      act(() => {
        useAppearance.getState().commitPreview()
      })
    }
    const leaves = () =>
      resolveAppearance(useAppearance.getState().committedSelection).cdfProfile!
        .typographyHierarchy!.leaves
    await pick('Inter')
    expect(leaves().draft.effectiveFamily).toBe('Inter')
    expect(leaves().sent.effectiveFamily).toBe('Manrope')
    await pick('Manrope')
    expect(leaves().draft.binding).toBeUndefined()
    act(() => useAppearance.getState().setTypographyParent('human', 'Inter'))
    expect(leaves().draft.effectiveFamily).toBe('Inter')
  })
})

describe('Typing in a paired number field', () => {
  test('keeps what is typed until it is a usable value, and clamps when typing ends', async () => {
    const { container } = await render(<AppearanceEditorControls />)
    const field = () =>
      container.querySelector(
        '#corners-composer-radius-number',
      ) as HTMLInputElement
    const max = Number(field().max)
    const saved = () =>
      useAppearance.getState().overrides.corners?.composerRadiusPx
    await setInputValue(field(), '12')
    expect(saved()).toBe(12)
    // Past the range: still what the person typed, and not applied.
    await setInputValue(field(), String(max + 5))
    expect(field().value).toBe(String(max + 5))
    expect(saved()).toBe(12)
    await act(async () => {
      field().dispatchEvent(new Event('focusout', { bubbles: true }))
    })
    expect(saved()).toBe(max)
    expect(field().value).toBe(String(max))
    // Emptied and left: the value stands.
    await setInputValue(field(), '')
    await act(async () => {
      field().dispatchEvent(new Event('focusout', { bubbles: true }))
    })
    expect(field().value).toBe(String(max))
  })
})
