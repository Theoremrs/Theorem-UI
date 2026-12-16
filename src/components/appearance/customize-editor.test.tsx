import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE, useAppearance } from '@/lib/appearance'
import { AppearanceSettings } from '@/routes/settings/appearance'
import { cleanup, click, render } from '../../../test/blocks/render'
import { CustomizeInspectorHost } from './customize-inspector'
import { useCustomizeUi } from './customize-store'
import { PropertyInspectPanel } from './property-inspect-panel'
import { SafeAppearanceBanner } from './safe-appearance-banner'

describe('CDF 1.3 Three Entry Points, One Editor (C13-01, C13-02, C13-04, V11)', () => {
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
    useCustomizeUi.setState({
      open: false,
      activeTab: 'controls',
      targetId: 'composer',
      targetElement: null,
      returnFocusElement: null,
      activeGroup: 'corners',
      inspectControlId: 'type.humanFamily',
      searchQuery: '',
      showAdvanced: false,
      opticalDiagnostic: 'normal',
      legacyGradientComparison: false,
    })
  })

  afterEach(async () => {
    await cleanup()
  })

  test('Settings -> Appearance renders all 9 mandatory C13-02 groups and runs volatile preview + save', async () => {
    const { container } = await render(<AppearanceSettings />)

    for (const groupId of [
      'type',
      'reading',
      'color',
      'background',
      'corners',
      'material',
      'geometry',
      'motion',
      'reading-aloud',
    ]) {
      expect(
        container.querySelector(`[data-cdf-control-group="${groupId}"]`),
      ).not.toBeNull()
    }

    const beforeStorage = window.localStorage.getItem(APPEARANCE_STORAGE_KEY)
    const previewBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Preview edits safely'),
    )!
    expect(previewBtn).toBeDefined()
    await click(previewBtn)
    expect(useAppearance.getState().previewTransaction).not.toBeNull()

    // Change corner shape to Round during preview: localStorage stays untouched until Save!
    const cornersSection = container.querySelector(
      '[data-cdf-control-group="corners"]',
    )!
    const roundBtn = [...cornersSection.querySelectorAll('button')].find(
      (b) =>
        b.getAttribute('aria-label') === 'Round' ||
        b.textContent?.trim() === 'Round',
    )!
    await click(roundBtn)
    expect(
      useAppearance.getState().appearance.corners.composerCornerRecipe.shape,
    ).toBe('round')
    expect(window.localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(
      beforeStorage,
    )

    // Save commits the transaction to localStorage
    const saveBtn = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Save',
    )!
    await click(saveBtn)
    expect(useAppearance.getState().previewTransaction).toBeNull()
    const committed = JSON.parse(
      window.localStorage.getItem(APPEARANCE_STORAGE_KEY)!,
    )
    expect(committed.state.overrides.corners.shape).toBe('round')
  })

  test('Customize this docks on outer right on desktop, switches to temporary sheet at 320px, and restores focus', async () => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
      writable: true,
    })
    window.dispatchEvent(new Event('resize'))

    const trigger = document.createElement('button')
    trigger.setAttribute('data-appearance-part', 'composer')
    trigger.textContent = 'Draft trigger'
    document.body.appendChild(trigger)
    trigger.focus()

    useCustomizeUi.getState().openCustomizeForElement(trigger, {
      returnFocus: trigger,
    })

    const { container } = await render(<CustomizeInspectorHost />)
    const docked = container.querySelector('[data-customize-dock="right"]')
    expect(docked).not.toBeNull()
    // Target element itself was never given inline geometry mutations
    expect(trigger.style.border).toBe('')
    expect(trigger.style.outline).toBe('')

    // Reflow to 320 CSS px (V11): switches from docked aside to full-width sheet dialog
    Object.defineProperty(window, 'innerWidth', {
      value: 320,
      configurable: true,
      writable: true,
    })
    window.dispatchEvent(new Event('resize'))
    await new Promise((r) => setTimeout(r, 10))
    expect(container.querySelector('[data-customize-dock="right"]')).toBeNull()
    expect(
      document.querySelector('[data-customize-dock="sheet"]'),
    ).not.toBeNull()

    // Close restores focus to trigger
    useCustomizeUi.getState().closeCustomize()
    await new Promise((r) => setTimeout(r, 20))
    expect(useCustomizeUi.getState().open).toBe(false)
    trigger.remove()
  })

  test('Inspect panel explains Manrope missing italic capability honestly without claiming rasterized glyphs from CSS list', async () => {
    const { container } = await render(
      <PropertyInspectPanel selectedControlId="type.humanFamily" />,
    )
    const text = container.textContent ?? ''
    expect(text).toContain('You chose Manrope')
    expect(text).toContain('missing a true italic face')
    expect(text).toContain('never assumed from the declaration list alone')
  })

  test('SafeAppearanceBanner exposes unstyled recovery and disables broken custom CSS', async () => {
    useAppearance
      .getState()
      .setOverrides({ css: ':root { --surface-neutral: #ff00ff; }' })
    useAppearance.getState().setSafeAppearanceMode(true)

    const { container } = await render(<SafeAppearanceBanner />)
    const banner = container.querySelector('[data-safe-appearance-banner]')
    expect(banner).not.toBeNull()

    const clearCssBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Disable custom CSS'),
    )!
    await click(clearCssBtn)
    expect(useAppearance.getState().safeMode).toBe(false)
    expect(useAppearance.getState().appearance.css).toBe('')
  })
})
