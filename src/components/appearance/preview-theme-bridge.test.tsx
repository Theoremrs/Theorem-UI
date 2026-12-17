// SOURCING: bun:test with the blocks render harness (test/blocks/render) mounting the real next-themes ThemeProvider as routes/__root does, and the appearance store (lib/appearance). CDF 1.3 C13-04: a previewed light/dark mode shows live but is written only on Save; Cancel and a crash leave the saved mode.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act } from 'react'
import { ThemeProvider, useTheme } from 'next-themes'
import { DEFAULT_APPEARANCE, useAppearance } from '@/lib/appearance'
import { cleanup, render } from '../../../test/blocks/render'
import { PreviewThemeBridge, THEME_STORAGE_KEY } from './preview-theme-bridge'

function Probe() {
  const { resolvedTheme } = useTheme()
  return <output data-resolved={resolvedTheme} />
}

async function mount() {
  return render(
    <ThemeProvider
      storageKey={THEME_STORAGE_KEY}
      attribute="class"
      defaultTheme="system"
      enableSystem
    >
      <PreviewThemeBridge />
      <Probe />
    </ThemeProvider>,
  )
}

const resolved = (c: Element) =>
  c.querySelector('output')!.getAttribute('data-resolved')

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem(THEME_STORAGE_KEY, 'light')
  useAppearance.setState({ previewTransaction: null, committedThemeMode: null })
  useAppearance.getState().loadSelection(DEFAULT_APPEARANCE)
})

afterEach(async () => {
  act(() => useAppearance.getState().cancelPreview())
  await cleanup()
})

test('a previewed mode shows live without being saved, and Cancel returns to the saved mode', async () => {
  const { container } = await mount()
  expect(resolved(container)).toBe('light')
  await act(async () => {
    useAppearance.getState().beginPreview()
    useAppearance.getState().setPreviewThemeMode('dark')
  })
  expect(resolved(container)).toBe('dark')
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  // A crash now, or another tab, reads the saved mode.
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')

  await act(async () => useAppearance.getState().setCompareWithSaved(true))
  expect(resolved(container)).toBe('light')
  await act(async () => useAppearance.getState().setCompareWithSaved(false))
  expect(resolved(container)).toBe('dark')

  await act(async () => useAppearance.getState().cancelPreview())
  expect(resolved(container)).toBe('light')
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
})

test('Save writes the previewed mode, and undo inside the preview goes back to the saved one', async () => {
  const { container } = await mount()
  await act(async () => {
    useAppearance.getState().beginPreview()
    useAppearance.getState().setPreviewThemeMode('dark')
  })
  await act(async () => useAppearance.getState().undoPreview())
  expect(resolved(container)).toBe('light')
  await act(async () => useAppearance.getState().redoPreview())
  expect(resolved(container)).toBe('dark')

  await act(async () => {
    expect(useAppearance.getState().commitPreview()).toBe(true)
  })
  expect(resolved(container)).toBe('dark')
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
  expect(useAppearance.getState().committedThemeMode).toBeNull()
})
