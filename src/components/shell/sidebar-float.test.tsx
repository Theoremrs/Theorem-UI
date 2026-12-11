import { afterEach, expect, spyOn, test } from 'bun:test'
import { cleanup, render } from '../../../test/blocks/render'
import {
  SidebarFloatHost,
  placeSidebar,
  useSidebarFloat,
} from './sidebar-float'

afterEach(async () => {
  await cleanup()
})

test('N-01 / N-07 / AC-14: placeSidebar reparents navigation into SidebarFloatHost without losing focus and restores it cleanly', async () => {
  let currentFloat: ReturnType<typeof useSidebarFloat> = null
  function Probe() {
    currentFloat = useSidebarFloat()
    return <SidebarFloatHost />
  }
  const { container } = await render(<Probe />)
  expect(currentFloat).not.toBeNull()

  const slot = document.createElement('div')
  const layer = document.createElement('div')
  const searchInput = document.createElement('input')
  searchInput.value = 'kelp reef'
  layer.append(searchInput)
  slot.append(layer)
  container.append(slot)

  const rectSpy = spyOn(slot, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(48, 3, 260, 894),
  )

  try {
    searchInput.focus()
    expect(document.activeElement).toBe(searchInput)

    // Activate floating over full-bleed artifact stage
    const floated = placeSidebar({
      floating: true,
      layer,
      slot,
      float: currentFloat,
    })
    expect(floated).toBe(true)
    expect(currentFloat!.content.contains(layer)).toBe(true)
    expect(currentFloat!.host.dataset.active).toBe('true')
    expect(currentFloat!.host.style.left).toBe('48px')
    expect(currentFloat!.host.style.width).toBe('260px')
    expect(currentFloat!.host.style.height).toBe('894px')
    expect(searchInput.value).toBe('kelp reef')
    expect(document.activeElement).toBe(searchInput)

    // Collapse sidebar (0 width): returns layer to slot and hides float host
    rectSpy.mockReturnValue(new DOMRect(48, 3, 0, 894))
    expect(
      placeSidebar({
        floating: true,
        layer,
        slot,
        float: currentFloat,
      }),
    ).toBe(false)
    expect(slot.contains(layer)).toBe(true)
    expect(currentFloat!.host.dataset.active).toBe('false')
  } finally {
    rectSpy.mockRestore()
  }
})
