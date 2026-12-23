// SOURCING: none — bun:test over Settings, Appearance, rendered into happy-dom through test/blocks/render with the real shell state
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { WORKBENCH_LABEL } from '@/components/workbench/label'
import { AppearanceSettings } from './appearance'
import { cleanup, click, render } from '../../../test/blocks/render'

const initial = useShell.getState()
afterEach(async () => {
  await cleanup()
  useShell.setState(initial, true)
  localStorage.removeItem('theorem-ui:shell')
})

test('Settings, Appearance opens the workbench as a drawer until the person makes it part of the screen, kept on this device', async () => {
  const { container } = await render(<AppearanceSettings />)
  const group = container.querySelector(
    `[aria-label="${WORKBENCH_LABEL} opens as"]`,
  )!
  const choice = (label: string) =>
    [...group.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === label,
    )!
  expect(choice('Drawer').getAttribute('aria-pressed')).toBe('true')
  expect(choice('Part of the screen').getAttribute('aria-pressed')).toBe(
    'false',
  )

  await click(choice('Part of the screen'))
  expect(useShell.getState().workbenchAttachment).toBe('docked')
  expect(choice('Part of the screen').getAttribute('aria-pressed')).toBe('true')
  const saved = JSON.parse(localStorage.getItem('theorem-ui:shell')!)
  expect(saved.state.workbenchAttachment).toBe('docked')

  await click(choice('Drawer'))
  expect(useShell.getState().workbenchAttachment).toBe('drawer')
})

test('Settings, Appearance previews a design change and cancel restores the prior appearance', async () => {
  const { useAppearance } = await import('@/lib/appearance')
  useAppearance.getState().resetOverrides()
  useAppearance.getState().selectPreset('calm')

  const { container } = await render(<AppearanceSettings />)
  expect(useAppearance.getState().appearance.cdfProfile.profileId).toBe(
    'theorem-calm-v12',
  )
  expect(
    container.querySelector('[aria-label="Design profile"]'),
  ).not.toBeNull()

  const startBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === 'Start preview',
  )!
  await click(startBtn)

  // Mutate density during preview, then cancel preview and confirm restoration
  await act(async () => {
    useAppearance.getState().setOverrides({
      density: 'compact',
      materials: { popover: 'glass' },
      motion: 'reduced',
    })
  })
  expect(useAppearance.getState().appearance.density).toBe('comfortable')
  expect(
    container.querySelector('[data-cdf-scope]')?.getAttribute('data-density'),
  ).toBe('compact')
  const scope = container.querySelector<HTMLElement>('[data-cdf-scope]')!
  expect(scope.dataset.materialPopover).toBe('glass')
  expect(scope.dataset.appearanceMotion).toBe('reduced')
  expect(document.documentElement.dataset.materialPopover).not.toBe('glass')
  expect(document.documentElement.dataset.appearanceMotion).not.toBe('reduced')
  expect(
    JSON.parse(localStorage.getItem('theorem-ui:appearance')!).state.overrides
      .density,
  ).toBeUndefined()

  const choice = (group: string, label: string) =>
    [
      ...container.querySelectorAll<HTMLButtonElement>(
        `[aria-label="${group}"] button`,
      ),
    ].find((button) => button.textContent.trim() === label)!
  expect(choice('Theme', 'Dark').disabled).toBe(true)
  expect(
    choice(`${WORKBENCH_LABEL} opens as`, 'Part of the screen').disabled,
  ).toBe(true)
  await click(choice('Cursor shape', 'Block'))
  await click(choice('Cursor blink', 'Steady'))
  expect(
    useAppearance.getState().previewSelection?.overrides.terminal,
  ).toMatchObject({
    cursorShape: 'block',
    cursorBlink: false,
  })
  expect(useAppearance.getState().overrides.terminal).toBeUndefined()

  const cancelBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === 'Cancel preview',
  )!
  await click(cancelBtn)
  expect(useAppearance.getState().appearance.density).toBe('comfortable')
  expect(useAppearance.getState().previewSelection).toBeNull()
})

test('appearance imports restore pinned ancestry and keep the prior selection on errors', async () => {
  const {
    useAppearance,
    readSavedAppearance,
    resolveAppearance,
    APPEARANCE_STORAGE_KEY,
  } = await import('@/lib/appearance')
  const { CDF_PROFILE_SCHEMA } = await import('@/lib/cdf/profiles')
  const initialAppearance = useAppearance.getState()
  const before = localStorage.getItem(APPEARANCE_STORAGE_KEY)
  const parent = {
    schema: CDF_PROFILE_SCHEMA,
    id: 'test-local-parent',
    revision: '2',
    values: { density: 'compact', scales: { ui: 1.5 } },
  }
  const child = {
    ...parent,
    id: 'test-local-child',
    parentId: parent.id,
    parentRevision: parent.revision,
    values: {},
  }
  try {
    useAppearance.getState().resetOverrides()
    const first = useAppearance
      .getState()
      .importCdfProfile(JSON.stringify(parent))
    expect(first.accepted).toBe(true)
    expect(
      useAppearance.getState().importCdfProfile(JSON.stringify(child)).accepted,
    ).toBe(true)
    expect(useAppearance.getState().appearance.density).toBe('compact')
    expect(useAppearance.getState().appearance.scales.ui).toBe(1.5)
    const rootState = () =>
      JSON.parse(document.documentElement.dataset.appearanceState!)
    expect(rootState().cdfProfileId).toBe(child.id)
    expect(rootState().density).toBe('compact')
    const committed = useAppearance.getState()
    committed.beginPreview({
      preset: committed.preset,
      overrides: committed.overrides,
    })
    useAppearance.getState().setOverrides({ density: 'touch' })
    expect(rootState().density).toBe('compact')
    useAppearance.getState().commitPreview()
    expect(rootState().density).toBe('touch')
    useAppearance.getState().resetOverrideKey('density')
    expect(useAppearance.getState().appearance.density).toBe('compact')
    const restored = readSavedAppearance(localStorage)
    expect(restored.profileImports[0]).toEqual(first)
    expect(restored.customProfiles[child.id]?.parentRevision).toBe('2')
    expect(restored.selection.overrides.cdfProfileId).toBe(child.id)
    expect(restored.selection.overrides.density).toBeUndefined()
    const future = readSavedAppearance({
      getItem: (key) =>
        key === APPEARANCE_STORAGE_KEY
          ? JSON.stringify({
              ...JSON.parse(localStorage.getItem(key)!),
              version: 999,
            })
          : key === 'theorem-ui:palette'
            ? JSON.stringify({ state: { palette: 'ember' } })
            : null,
    })
    expect(future.selection.overrides).toEqual({ palette: 'ember' })
    expect(future.profileImports).toEqual([])
    expect(future.customProfiles).toEqual({})
    const saved = localStorage.getItem(APPEARANCE_STORAGE_KEY)
    const malformedPins = [
      { parentId: '', parentRevision: parent.revision },
      { parentId: '   ', parentRevision: parent.revision },
      { parentRevision: parent.revision },
      { parentId: parent.id },
      { parentId: parent.id, parentRevision: '' },
      { parentId: parent.id, parentRevision: '   ' },
      { parentId: parent.id, parentRevision: 'wrong' },
      { parentId: 'missing-parent', parentRevision: parent.revision },
    ]
    for (const ancestry of malformedPins) {
      const originalPayloadJson = JSON.stringify({
        schema: CDF_PROFILE_SCHEMA,
        id: 'invalid-ancestry',
        revision: '1',
        ...ancestry,
      })
      const result = useAppearance
        .getState()
        .importCdfProfile(originalPayloadJson)
      expect({ ancestry, accepted: result.accepted }).toEqual({
        ancestry,
        accepted: false,
      })
      expect(useAppearance.getState().appearance.cdfProfileId).toBe(child.id)
      expect(useAppearance.getState().previewSelection).toBeNull()
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(saved)
      const injected = JSON.parse(saved!)
      injected.state.profileImports.push({
        originalPayloadJson,
        importedAtIso: first.importedAtIso,
      })
      injected.state.overrides.cdfProfileId = 'invalid-ancestry'
      const replay = readSavedAppearance({
        getItem: () => JSON.stringify(injected),
      })
      expect(Object.keys(replay.customProfiles)).toEqual([parent.id, child.id])
      expect(replay.profileImports).toHaveLength(2)
      expect(
        resolveAppearance(replay.selection, replay.customProfiles)
          .cdfProfileSelected,
      ).toBe(false)
    }
    const rejected = useAppearance
      .getState()
      .importCdfProfile(JSON.stringify({ ...parent, id: 'compat-current' }))
    expect(rejected.accepted).toBe(false)
    expect(
      useAppearance.getState().importCdfProfile(
        JSON.stringify({
          ...parent,
          id: 'invalid-values',
          values: { density: 'unknown' },
        }),
      ).accepted,
    ).toBe(false)
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(saved)

    const storageDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'localStorage',
    )
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        setItem() {
          throw new Error('Synthetic storage failure')
        },
      },
    })
    try {
      expect(
        useAppearance
          .getState()
          .importCdfProfile(
            JSON.stringify({ ...parent, id: 'test-write-failure' }),
          ).accepted,
      ).toBe(false)
      expect(
        useAppearance.getState().customProfiles['test-write-failure'],
      ).toBeUndefined()
      const { preset, overrides } = useAppearance.getState()
      useAppearance.getState().beginPreview({ preset, overrides })
      useAppearance.getState().setOverrides({ density: 'touch' })
      useAppearance.getState().commitPreview()
      expect(useAppearance.getState().appearance.density).toBe('compact')
      expect(useAppearance.getState().previewSelection?.overrides.density).toBe(
        'touch',
      )
      expect(useAppearance.getState().saveError).toBeTruthy()
    } finally {
      if (storageDescriptor)
        Object.defineProperty(window, 'localStorage', storageDescriptor)
      else Reflect.deleteProperty(window, 'localStorage')
    }
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(saved)
  } finally {
    useAppearance.setState(initialAppearance, true)
    if (before === null) localStorage.removeItem(APPEARANCE_STORAGE_KEY)
    else localStorage.setItem(APPEARANCE_STORAGE_KEY, before)
  }
})

test('pointer changes explain root and scoped density without writing or committing Settings preview', async () => {
  const { observeAppearancePointer, useAppearance } = await import('@/lib/appearance')
  const { CdfProfileScope, useScopedCdfProfile } = await import('@/components/ui/cdf-profile-scope')
  const original = useAppearance.getState()
  const key = 'theorem-ui:appearance'
  const savedBefore = localStorage.getItem(key)
  const media = Object.assign(new EventTarget(), { matches: false })
  const stop = observeAppearancePointer(media)
  const selection = {
    preset: 'calm',
    overrides: { cdfProfileId: 'cdf12-fixture-v1', density: 'comfortable', scales: { content: 1.5 } },
  } as const
  const root = () => JSON.parse(document.documentElement.dataset.appearanceState!)
  function ScopeReceipt() {
    const profile = useScopedCdfProfile()
    return <output>{String(profile.origins.density?.effectiveValue)}</output>
  }
  try {
    expect(useAppearance.getState().loadSelection(selection)).toEqual({ ok: true })
    const saved = localStorage.getItem(key)
    const { container } = await render(
      <>
        <AppearanceSettings />
        <CdfProfileScope profileId="cdf12-fixture-v1"><ScopeReceipt /></CdfProfileScope>
      </>,
    )
    await act(async () => {
      media.matches = true
      media.dispatchEvent(new Event('change'))
    })
    expect(root().cdfProfile.origins.density.effectiveValue).toBe('touch')
    expect(document.documentElement.dataset.density).toBe('comfortable')
    expect(container.querySelector('output')?.textContent).toBe('touch')
    expect(container.textContent).toContain('Coarse pointer detected')
    await act(async () => {
      useAppearance.getState().beginPreview({
        ...selection, overrides: { ...selection.overrides, density: 'compact' },
      })
    })
    expect(container.querySelector('[data-cdf-scope][data-density="compact"]')).not.toBeNull()
    expect(container.textContent).not.toContain('Coarse pointer detected')
    expect(root().cdfProfile.origins.density.effectiveValue).toBe('touch')
    expect(localStorage.getItem(key)).toBe(saved)
    await click([...container.querySelectorAll('button')].find(button => button.textContent === 'Cancel preview')!)
    expect(container.textContent).toContain('Coarse pointer detected')
    expect(useAppearance.getState().overrides).toEqual(selection.overrides)
    await act(async () => {
      media.matches = false
      media.dispatchEvent(new Event('change'))
    })
    expect(root().cdfProfile.origins.density.effectiveValue).toBe('comfortable')
    expect(container.querySelector('output')?.textContent).toBe('comfortable')
    expect(container.textContent).not.toContain('Coarse pointer detected')
    expect(localStorage.getItem(key)).toBe(saved)
  } finally {
    stop()
    await cleanup()
    useAppearance.setState(original, true)
    if (savedBefore === null) localStorage.removeItem(key)
    else localStorage.setItem(key, savedBefore)
  }
})
