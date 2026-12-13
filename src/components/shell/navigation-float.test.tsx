import { afterEach, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { observeSizes } from '../../../test/layout'
import { useArtifactComposerSlot } from '@/components/artifacts/artifact-composer-slot'
import { useAppearance } from '@/lib/appearance'
import { keepClearRegions } from '@/lib/blocks/ui/obstacles'
import {
  NavigationFloatHost,
  followNavigationBox,
  placeNavigation,
  useNavigationFloat,
} from './navigation-float'
import type { NavigationFloat } from './navigation-float'

afterEach(() => {
  useArtifactComposerSlot.getState().clearArtifactSlot()
  cleanup()
})

function Shell({ inert = false }: { inert?: boolean }) {
  return (
    <div className="sheet">
      <div data-panel-column="" inert={inert || undefined}>
        <div data-navigation-slot="" />
      </div>
      <NavigationFloatHost />
    </div>
  )
}

test('the desktop sidebar floats above the expanded artifact stage and returns cleanly on restore', async () => {
  const rect = spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-navigation-slot'))
      return new DOMRect(55, 3, 270, 894)
    return new DOMRect(0, 0, 0, 0)
  })
  try {
    const seen: Array<NavigationFloat | null> = []
    function Probe() {
      seen.push(useNavigationFloat())
      return null
    }
    const { container } = await render(
      <>
        <Probe />
        <Shell />
      </>,
    )
    const float = await waitFor(() => seen.at(-1))
    const slot = container.querySelector<HTMLElement>('[data-navigation-slot]')!
    const layer = document.createElement('div')
    const button = document.createElement('button')
    button.textContent = 'New chat'
    layer.append(button)
    slot.append(layer)
    button.focus()

    expect(
      placeNavigation({ floating: true, layer, slot, float }),
    ).toBe(true)
    expect(layer.parentElement).toBe(float.card)
    expect(document.activeElement).toBe(button)
    expect(float.host.style.left).toBe('55px')
    expect(float.host.style.top).toBe('3px')
    expect(float.host.style.width).toBe('270px')
    expect(float.host.style.height).toBe('894px')
    expect(float.host.style.visibility).toBe('visible')
    expect(float.host.dataset.navigationFloating).toBe('true')
    expect(float.card.hasAttribute('data-runtime-exclusion')).toBe(true)
    await waitFor(() => keepClearRegions().includes(float.card))

    // Restore puts the exact same DOM node back into its Splitview slot.
    expect(
      placeNavigation({ floating: false, layer, slot, float }),
    ).toBe(false)
    expect(layer.parentElement).toBe(slot)
    expect(document.activeElement).toBe(button)
    expect(float.host.style.visibility).toBe('hidden')
    expect(float.host.dataset.navigationFloating).toBeUndefined()
    expect(float.card.hasAttribute('data-runtime-exclusion')).toBe(false)
    await waitFor(() => !keepClearRegions().includes(float.card))
  } finally {
    rect.mockRestore()
  }
})

test('an inert or zero-width navigation slot does not float over the stage', async () => {
  const rect = spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-navigation-slot'))
      return new DOMRect(55, 3, 270, 894)
    return new DOMRect(0, 0, 0, 0)
  })
  try {
    const seen: Array<NavigationFloat | null> = []
    function Probe() {
      seen.push(useNavigationFloat())
      return null
    }
    const { container } = await render(
      <>
        <Probe />
        <Shell inert />
      </>,
    )
    const float = await waitFor(() => seen.at(-1))
    const slot = container.querySelector<HTMLElement>('[data-navigation-slot]')!
    const layer = document.createElement('div')
    slot.append(layer)

    expect(
      placeNavigation({ floating: true, layer, slot, float }),
    ).toBe(false)
    expect(layer.parentElement).toBe(slot)
    expect(float.card.hasAttribute('data-runtime-exclusion')).toBe(false)
  } finally {
    rect.mockRestore()
  }
})

test('NavigationFloatHost mirrors dark stageTone and follows slot resizes', async () => {
  const sizes = observeSizes()
  let slotWidth = 270
  const rect = spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-navigation-slot'))
      return new DOMRect(55, 3, slotWidth, 894)
    return new DOMRect(0, 0, 0, 0)
  })
  try {
    const seen: Array<NavigationFloat | null> = []
    function Probe() {
      seen.push(useNavigationFloat())
      return null
    }
    const { container } = await render(
      <>
        <Probe />
        <Shell />
      </>,
    )
    const float = await waitFor(() => seen.at(-1))
    const slot = container.querySelector<HTMLElement>('[data-navigation-slot]')!
    const layer = document.createElement('div')
    slot.append(layer)

    await act(() => {
      useArtifactComposerSlot.getState().setArtifactSlot({
        active: true,
        stageTone: 'dark',
      })
    })
    expect(float.host.dataset.stageTone).toBe('dark')
    expect(float.host.classList.contains('dark')).toBe(true)
    // The panel over a stage is a scope of the page's own theme: the tone picks
    // the theme's dark or light ink scheme, the palette and preset stay the
    // person's, and no colour belongs to the stage chrome.
    const { palette, preset } = useAppearance.getState().appearance
    expect(float.host.dataset.themeScope).toBe('dark')
    expect(float.host.dataset.palette).toBe(palette)
    expect(float.host.dataset.appearancePreset).toBe(preset)

    await act(() => {
      useArtifactComposerSlot.getState().setArtifactSlot({ stageTone: 'light' })
    })
    expect(float.host.dataset.stageTone).toBe('light')
    expect(float.host.dataset.themeScope).toBe('light')
    expect(float.host.classList.contains('dark')).toBe(false)

    await act(() => {
      useArtifactComposerSlot.getState().setArtifactSlot({ stageTone: null })
    })
    expect(float.host.dataset.themeScope).toBeUndefined()
    expect(float.host.dataset.palette).toBeUndefined()
    expect(float.host.dataset.appearancePreset).toBeUndefined()
    expect(float.host.classList.contains('dark')).toBe(false)

    const placement = { floating: true, layer, slot, float }
    placeNavigation(placement)
    const stop = followNavigationBox(placement)
    try {
      slotWidth = 310
      sizes.fire(slot)
      await waitFor(() => float.host.style.width === '310px')
      expect(float.host.style.width).toBe('310px')
    } finally {
      stop()
    }
  } finally {
    rect.mockRestore()
    sizes.stop()
  }
})
