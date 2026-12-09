// SOURCING: bun:test over panel-float.tsx — the navigation card's element
// moving between its column and the fixed layer above the runtime stage, over
// the box it left, and back; and the layer marked as the host overlay a frame
// keeps clear of.
import { afterEach, expect, spyOn, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { hostOverlays } from '@/lib/blocks/presentation'
import { FloatingCard } from './floating-card'
import { PanelFloatHost, placePanel } from './panel-float'

afterEach(cleanup)

test('the card floats over the box it left while a scene owns the workspace, and returns', async () => {
  await render(
    <div>
      <div data-column="" />
      <PanelFloatHost />
    </div>,
  )
  const host = await waitFor(() =>
    document.querySelector<HTMLElement>('[data-panel-float-host]'),
  )
  const slot = document.querySelector<HTMLElement>('[data-column]')!
  const layer = document.createElement('div')
  slot.append(layer)
  const sizes = spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      if (this.hasAttribute('data-column')) return new DOMRect(3, 3, 280, 694)
      return new DOMRect(0, 0, 0, 0)
    },
  )
  try {
    expect(placePanel({ floating: true, layer, slot, float: host })).toBe(true)
    expect(layer.parentElement).toBe(host)
    expect(host.style.left).toBe('3px')
    expect(host.style.top).toBe('3px')
    expect(host.style.width).toBe('280px')
    expect(host.style.height).toBe('694px')
    // The host is a host overlay: a frame keeps clear of it.
    const frame = document.createElement('div')
    document.body.append(frame)
    expect(hostOverlays(frame)).toContain(host)
    frame.remove()

    expect(placePanel({ floating: false, layer, slot, float: host })).toBe(false)
    expect(layer.parentElement).toBe(slot)
  } finally {
    sizes.mockRestore()
  }
})

test('a card with no box stays in its column', () => {
  const slot = document.createElement('div')
  const host = document.createElement('div')
  const layer = document.createElement('div')
  slot.append(layer)
  expect(placePanel({ floating: true, layer, slot, float: host })).toBe(false)
  expect(layer.parentElement).toBe(slot)
})

test('a floated card that unmounts leaves the float host empty, so nothing is left over the page', async () => {
  const sizes = spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(3, 3, 280, 694),
  )
  try {
    const view = await render(
      <div>
        <FloatingCard floatOver>
          <nav data-nav="" />
        </FloatingCard>
        <PanelFloatHost />
      </div>,
    )
    const host = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-panel-float-host]')
      return element?.querySelector('[data-nav]') ? element : null
    })
    expect(host.childElementCount).toBe(1)
    await view.unmount()
    expect(host.childElementCount).toBe(0)
  } finally {
    sizes.mockRestore()
  }
})
