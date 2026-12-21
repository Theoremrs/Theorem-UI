// SOURCING: the real appearance store and palette generator; exercises the
// editor's visible fields and Apply behavior through React's DOM test harness.
import { act } from 'react'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  APPEARANCE_STORAGE_KEY,
  appearanceOverridesSchema,
  DEFAULT_APPEARANCE,
  EDITABLE_COLOR_ROLES,
  useAppearance,
} from '@/lib/appearance'
import { COLOR_PAIRS, COLOR_ROLES } from '@/lib/appearance-policy'
import {
  appearanceTokens,
  generatePalette,
  modes,
  paletteTokens,
} from '../../../scripts/palettes'
import {
  buttonNamed,
  cleanup,
  click,
  render,
} from '../../../test/blocks/render'
import { PaletteColors } from './palette-colors'

const initial = useAppearance.getState()
const field = (container: ParentNode, label: string, mode = 'light') =>
  container.querySelector<HTMLInputElement>(
    `input[aria-label="${label}, ${mode}"]`,
  )!
const rowToken = (token: string) =>
  token === 'surface-raised' ? 'popover' : token

beforeEach(() => useAppearance.getState().loadSelection(DEFAULT_APPEARANCE))
afterEach(async () => {
  await cleanup()
  useAppearance.setState(initial, true)
  localStorage.removeItem(APPEARANCE_STORAGE_KEY)
})

const enter = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

const expressive = {
  light: appearanceTokens(modes.find((mode) => mode.selector === ':root')!),
  dark: appearanceTokens(modes.find((mode) => mode.selector === '.dark')!),
}

test('editing Expressive GitHub Sharp preserves every untouched displayed color', async () => {
  useAppearance.getState().selectPreset('expressive')
  const { container } = await render(<PaletteColors />)
  for (const mode of ['light', 'dark'] as const)
    for (const { token, label } of EDITABLE_COLOR_ROLES)
      expect(field(container, label, mode).value).toBe(
        expressive[mode][rowToken(token)]!,
      )

  await enter(field(container, 'Primary ink'), '#000000')
  await click(buttonNamed(container, 'Apply colors')!)
  const { appearance, overrides } = useAppearance.getState()
  expect(appearance.preset).toBe('expressive')
  expect(appearance.palette).toBe('custom')
  for (const mode of ['light', 'dark'] as const)
    for (const token of new Set(Object.values(COLOR_ROLES)))
      expect(overrides.customPalette?.[mode][token]).toBe(
        mode === 'light' && token === 'ink'
          ? '#000000'
          : expressive[mode][token]!,
      )
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    'Custom palette applied.',
  )
})

test('a draft follows its palette and does not return after switching away and back', async () => {
  const { container } = await render(<PaletteColors />)
  await enter(field(container, 'Primary ink'), '#000000')
  await act(async () =>
    useAppearance.getState().setOverrides({ palette: 'ember' }),
  )
  expect(field(container, 'Primary ink').value).toBe(
    paletteTokens('ember')!.light.ink!,
  )

  await act(async () =>
    useAppearance.getState().setOverrides({ palette: 'github-sharp' }),
  )
  expect(field(container, 'Primary ink').value).toBe(
    paletteTokens('github-sharp')!.light.ink!,
  )

  await act(async () =>
    useAppearance.getState().setOverrides({ palette: 'ember' }),
  )
  await click(buttonNamed(container, 'Apply colors')!)
  expect(useAppearance.getState().appearance.palette).toBe('custom')
  const saved = useAppearance.getState().overrides.customPalette!
  for (const mode of ['light', 'dark'] as const)
    for (const token of new Set(Object.values(COLOR_ROLES)))
      expect(saved[mode][token]).toBe(paletteTokens('ember')![mode][token])
})

test('changing expression refreshes the draft to the selected expression', async () => {
  const { container } = await render(<PaletteColors />)
  await enter(field(container, 'Primary ink'), '#000000')
  await act(async () => useAppearance.getState().selectPreset('expressive'))
  expect(field(container, 'Primary ink').value).toBe(expressive.light.ink!)
  expect(field(container, 'Canvas').value).toBe(
    expressive.light['surface-neutral']!,
  )
  await click(buttonNamed(container, 'Apply colors')!)
  expect(useAppearance.getState().appearance.preset).toBe('expressive')
  expect(useAppearance.getState().overrides.customPalette!.light.ink).toBe(
    expressive.light.ink,
  )
})

test('density and scale changes preserve the current palette draft', async () => {
  const { container } = await render(<PaletteColors />)
  await enter(field(container, 'Primary ink'), '#000000')
  await act(async () =>
    useAppearance
      .getState()
      .setOverrides({ density: 'touch', scales: { ui: 1.25 } }),
  )
  expect(field(container, 'Primary ink').value).toBe('#000000')
  await click(buttonNamed(container, 'Apply colors')!)
  const { appearance, overrides } = useAppearance.getState()
  expect(appearance.density).toBe('touch')
  expect(appearance.scales.ui).toBe(1.25)
  expect(overrides.customPalette!.light.ink).toBe('#000000')
})

test('legacy custom palettes edit their completed displayed colors', async () => {
  const colors = Object.fromEntries(
    Object.values(COLOR_ROLES)
      .filter((token) => !/^(action-|insight-|series-)/.test(token))
      .map((token) => [token, paletteTokens('ember')!.light[token]!]),
  )
  useAppearance.getState().loadSelection({
    preset: 'expressive',
    overrides: {
      palette: 'custom',
      customPalette: { name: 'Legacy ember', light: colors, dark: colors },
    },
  })
  const resolved = useAppearance.getState().appearance.customPalette!
  const { container } = await render(<PaletteColors />)
  for (const mode of ['light', 'dark'] as const)
    for (const { token, label } of EDITABLE_COLOR_ROLES)
      expect(field(container, label, mode).value).toBe(
        resolved[mode][rowToken(token)]!,
      )
})

test('accent hover and pressed fills can be repaired after changing their text color', async () => {
  const { container } = await render(<PaletteColors />)
  await enter(field(container, 'Accent'), '#ffffff')
  await enter(field(container, 'On accent'), '#000000')
  await click(buttonNamed(container, 'Apply colors')!)
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'accent-hover',
  )
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'accent-pressed',
  )
  expect(useAppearance.getState().appearance.palette).toBe('github-sharp')

  const hover = field(container, 'Accent hover')
  const pressed = field(container, 'Accent pressed')
  expect(hover).not.toBeNull()
  expect(pressed).not.toBeNull()
  await enter(hover, '#f0f0f0')
  await enter(pressed, '#e0e0e0')
  await click(buttonNamed(container, 'Apply colors')!)
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    'Custom palette applied.',
  )
  const { appearance, overrides } = useAppearance.getState()
  expect(appearance.palette).toBe('custom')
  expect(appearance.preset).toBe('calm')
  expect(overrides.customPalette!.light).toMatchObject({
    redwood: '#ffffff',
    'on-redwood': '#000000',
    'redwood-hover': '#f0f0f0',
    'redwood-pressed': '#e0e0e0',
  })
})

test('every validated foreground and background has an editable control in both modes', async () => {
  const editable = new Map<string, (typeof EDITABLE_COLOR_ROLES)[number]>(
    EDITABLE_COLOR_ROLES.map((role) => [rowToken(role.token), role]),
  )
  const validated = new Set(
    COLOR_PAIRS.flatMap(({ foreground, background }) => [
      COLOR_ROLES[foreground],
      COLOR_ROLES[background],
    ]),
  )
  expect([...editable.keys()]).toEqual(expect.arrayContaining([...validated]))
  const { container } = await render(<PaletteColors />)
  for (const token of validated)
    for (const mode of ['light', 'dark'])
      expect(field(container, editable.get(token)!.label, mode)).not.toBeNull()
})

const thumb = (container: ParentNode, key: string) =>
  container.querySelector<HTMLInputElement>(
    `[data-palette-control="${key}"] input[type="range"]`,
  )!
/** Moves a slider as its range input reports a move: by value. */
const slide = (input: HTMLInputElement, value: number) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, String(value))
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })

test('an untouched recipe makes exactly the built-in palette, with Calm or without', () => {
  for (const base of ['github-sharp', 'ember', 'stone', 'vitesse'] as const)
    for (const calm of [false, true]) {
      expect(paletteTokens(base, calm)).toBeDefined()
      expect(generatePalette({ base }, calm)).toEqual(paletteTokens(base, calm))
    }
})

test('a pinned colour survives a moved control, and the rest follow it', () => {
  const pins = { light: { ink: '#101820' } }
  const made = generatePalette({ base: 'github-sharp', accent: 150, pins })!
  const plain = generatePalette({ base: 'github-sharp', accent: 150 })!
  expect(made.light.ink).toBe('#101820')
  expect(made.light.redwood).toBe(plain.light.redwood)
  expect(plain.light.redwood).not.toBe(
    paletteTokens('github-sharp')!.light.redwood,
  )
})

test('every made palette keeps every registered readable pair', () => {
  const recipes = [
    { accent: 150, colour: 1.5 },
    { hue: 30, tint: 3, depth: 2 },
    { contrast: 0.85, depth: 0.4 },
    { contrast: 1.3, colour: 0.4, error: 300, success: 200 },
  ]
  for (const base of ['github-sharp', 'ember', 'stone', 'vitesse'] as const)
    for (const recipe of recipes) {
      const made = generatePalette({ base, ...recipe }, true)!
      const roles = (colors: Record<string, string>) =>
        Object.fromEntries(
          [...new Set(Object.values(COLOR_ROLES))].map((token) => [
            token,
            colors[token]!,
          ]),
        )
      const parsed = appearanceOverridesSchema.safeParse({
        palette: 'custom',
        customPalette: {
          name: 'Made',
          light: roles(made.light),
          dark: roles(made.dark),
          recipe: { base, ...recipe },
        },
      })
      expect(parsed.error?.issues.map(({ message }) => message) ?? []).toEqual(
        [],
      )
    }
})

test('moving a control applies a palette made from the built-in, and resetting it returns the built-in', async () => {
  const { container } = await render(<PaletteColors />)
  const before = paletteTokens('github-sharp')!.light.redwood
  await slide(thumb(container, 'accent'), 150)
  const { appearance, overrides } = useAppearance.getState()
  expect(appearance.palette).toBe('custom')
  expect(overrides.customPalette?.recipe?.base).toBe('github-sharp')
  expect(overrides.customPalette?.recipe?.accent).toBe(150)
  expect(overrides.customPalette?.name).toBe('Your GitHub Sharp')
  expect(overrides.customPalette?.light.redwood).not.toBe(before)

  await click(container.querySelector('button[aria-label="Reset Accent hue"]')!)
  expect(useAppearance.getState().appearance.palette).toBe('github-sharp')
  expect(useAppearance.getState().overrides.customPalette).toBeUndefined()
})

test('a colour set by hand is kept as a pin when a control moves afterwards', async () => {
  const { container } = await render(<PaletteColors />)
  await slide(thumb(container, 'depth'), 1.4)
  await enter(field(container, 'Primary ink'), '#000000')
  await click(buttonNamed(container, 'Apply colors')!)
  expect(
    useAppearance.getState().overrides.customPalette?.recipe?.pins?.light,
  ).toEqual({ ink: '#000000' })
  await slide(thumb(container, 'accent'), 150)
  const saved = useAppearance.getState().overrides.customPalette!
  expect(saved.light.ink).toBe('#000000')
  expect(saved.recipe?.accent).toBe(150)
  expect(saved.recipe?.depth).toBe(1.4)
})

test('a palette set colour by colour says how to make one, and its controls are still', async () => {
  const roles = (colors: Record<string, string>) =>
    Object.fromEntries(
      [...new Set(Object.values(COLOR_ROLES))].map((token) => [
        token,
        colors[token]!,
      ]),
    )
  const { light, dark } = paletteTokens('github-sharp')!
  useAppearance.getState().setOverrides({
    palette: 'custom',
    customPalette: { name: 'Legacy', light: roles(light), dark: roles(dark) },
  })
  const { container } = await render(<PaletteColors />)
  expect(container.textContent).toContain(
    'This palette was set colour by colour',
  )
  expect(thumb(container, 'accent').disabled).toBe(true)
})

test('repeated palette edits preserve staged density and commit together', async () => {
  const { setOverrides, beginPreview } = useAppearance.getState()
  setOverrides({ density: 'touch' })
  beginPreview({ preset: 'calm', overrides: { density: 'compact' } })
  const { container } = await render(<PaletteColors />)
  await enter(field(container, 'Primary ink'), '#000000')
  await click(buttonNamed(container, 'Apply colors')!)
  await enter(field(container, 'Primary ink'), '#080808')
  await click(buttonNamed(container, 'Apply colors')!)
  const state = useAppearance.getState()
  expect(state.overrides).toEqual({ density: 'touch' })
  expect(state.previewSelection?.overrides.density).toBe('compact')
  expect(state.previewSelection?.overrides.customPalette?.light.ink).toBe(
    '#080808',
  )
  await act(async () => state.commitPreview())
  expect(useAppearance.getState().appearance.density).toBe('compact')
})
