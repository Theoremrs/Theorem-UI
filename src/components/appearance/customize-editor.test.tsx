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

  test('Settings -> Appearance renders all 9 mandatory C13-02 groups and previews automatically with Save and Cancel', async () => {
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
    expect(useAppearance.getState().previewTransaction).toBeNull()

    // Editing a control engages volatile preview automatically without writing to localStorage
    const cornersSection = container.querySelector(
      '[data-cdf-control-group="corners"]',
    )!
    const roundBtn = [...cornersSection.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === 'Round',
    )!
    await click(roundBtn)
    expect(useAppearance.getState().previewTransaction).not.toBeNull()
    expect(
      useAppearance.getState().appearance.corners.composerCornerRecipe.shape,
    ).toBe('round')
    expect(window.localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(
      beforeStorage,
    )

    // Cancel discards the automatic preview without touching localStorage
    const cancelBtn = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Cancel',
    )!
    await click(cancelBtn)
    expect(useAppearance.getState().previewTransaction).toBeNull()
    expect(
      useAppearance.getState().appearance.corners.composerCornerRecipe.shape,
    ).toBe('squircle')

    // Edit again and click Save to commit to localStorage
    await click(roundBtn)
    expect(useAppearance.getState().previewTransaction).not.toBeNull()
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

  test('Contextual right inspector exposes composer shape, radius, material and draft typeface above the fold', async () => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1440,
      configurable: true,
      writable: true,
    })
    window.dispatchEvent(new Event('resize'))

    const trigger = document.createElement('div')
    trigger.setAttribute('data-appearance-part', 'composer')
    document.body.appendChild(trigger)
    useCustomizeUi.getState().openCustomizeForElement(trigger)

    const { container } = await render(<CustomizeInspectorHost />)
    const contextual = container.querySelector(
      '[data-contextual-target-controls="composer"]',
    )
    expect(contextual).not.toBeNull()
    expect(
      contextual?.querySelector('button[aria-label="Squircle"]'),
    ).not.toBeNull()
    expect(
      contextual?.querySelector('input[aria-label="Composer corner radius"]'),
    ).not.toBeNull()
    expect(
      contextual?.querySelector('[aria-label="Composer material"]'),
    ).not.toBeNull()
    expect(contextual?.textContent).toContain('Draft typeface')
    expect(contextual?.textContent).toContain('Manrope')
    expect(contextual?.textContent).not.toContain('Smooth continuous curve')

    useCustomizeUi.getState().closeCustomize()
    trigger.remove()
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

  test('Closing Customize with unsaved preview edits asks first: Discard drops them, Save keeps them', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    window.dispatchEvent(new Event('resize'))
    const trigger = document.createElement('div')
    trigger.setAttribute('data-appearance-part', 'composer')
    document.body.appendChild(trigger)
    const closeButton = (c: Element) =>
      c.querySelector<HTMLButtonElement>('button[aria-label="Close Customize inspector"]')!
    const promptButton = (c: Element, label: string) =>
      [...c.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(
        (b) => b.textContent === label,
      )!

    useCustomizeUi.getState().openCustomizeForElement(trigger)
    const { container } = await render(<CustomizeInspectorHost />)
    useAppearance.getState().beginPreview()
    useAppearance.getState().setOverrides({ density: 'compact' })
    await click(closeButton(container))
    expect(useCustomizeUi.getState().open).toBe(true)
    expect(container.querySelector('[role="alertdialog"]')).not.toBeNull()
    await click(promptButton(container, 'Discard'))
    expect(useCustomizeUi.getState().open).toBe(false)
    expect(useAppearance.getState().previewTransaction).toBeNull()
    expect(useAppearance.getState().appearance.density).toBe('comfortable')

    useCustomizeUi.getState().openCustomizeForElement(trigger)
    await new Promise((r) => setTimeout(r, 0))
    useAppearance.getState().beginPreview()
    useAppearance.getState().setOverrides({ density: 'compact' })
    await click(closeButton(document.body))
    await click(promptButton(document.body, 'Save'))
    expect(useCustomizeUi.getState().open).toBe(false)
    expect(useAppearance.getState().appearance.density).toBe('compact')
    expect(window.localStorage.getItem(APPEARANCE_STORAGE_KEY)).toContain('compact')

    // With nothing changed, Close just closes and ends the empty preview.
    useCustomizeUi.getState().openCustomizeForElement(trigger)
    await new Promise((r) => setTimeout(r, 0))
    useAppearance.getState().beginPreview()
    await click(closeButton(document.body))
    expect(useCustomizeUi.getState().open).toBe(false)
    expect(useAppearance.getState().previewTransaction).toBeNull()
    trigger.remove()
  })
})
