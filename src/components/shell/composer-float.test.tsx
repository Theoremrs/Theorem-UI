// SOURCING: bun:test over composer-float.tsx — the composer's element moving
// between its slot in the conversation and the fixed layer above the runtime
// stage, and the store the slot reads the layer from.
import { afterEach, expect, spyOn, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import {
  ComposerFloatHost,
  placeComposer,
  useComposerFloat,
} from './composer-float'
import type { ComposerFloat } from './composer-float'

afterEach(cleanup)

/**
 * The shell's column: the conversation's track and composer footer, a slot for
 * the composer's element, and the float host the shell draws beside it.
 */
function Shell() {
  return (
    <div data-workspace-area="">
      <div className="appearance-conversation-track">
        <div
          className="aui-thread-viewport-footer appearance-composer-track"
          style={{ paddingBottom: '12px' }}
        >
          <div data-placeholder="" />
          <div data-slot="" />
        </div>
      </div>
      <ComposerFloatHost />
    </div>
  )
}

const sized = () =>
  spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      if (this.hasAttribute('data-workspace-area'))
        return new DOMRect(0, 0, 1000, 700)
      if (this.classList.contains('appearance-conversation-track'))
        return new DOMRect(100, 0, 800, 700)
      if (this.classList.contains('aui-thread-viewport-footer'))
        return new DOMRect(100, 560, 800, 140)
      return new DOMRect(0, 0, 0, 0)
    },
  )

/** The layer the composer renders into, once, for its whole life. */
const composerLayer = () => {
  const layer = document.createElement('div')
  layer.style.display = 'contents'
  return layer
}

test('the composer moves above the stage while a scene is open, and back', async () => {
  const rect = sized()
  try {
    const seen: Array<ComposerFloat | null> = []
    function Probe() {
      seen.push(useComposerFloat())
      return null
    }
    const { container } = await render(
      <>
        <Probe />
        <Shell />
      </>,
    )
    const float = await waitFor(() => seen.at(-1))
    const slot = container.querySelector<HTMLElement>('[data-slot]')!
    const space = container.querySelector<HTMLElement>('[data-placeholder]')!
    const layer = composerLayer()
    slot.append(layer)

    // Open: the element leaves the column for the float host, which takes the
    // track's box (left, width) and stands at the composer's foot.
    expect(
      placeComposer({ floating: true, layer, slot, space, float }),
    ).toBe(true)
    expect(layer.parentElement).toBe(float.track)
    expect(float.host.style.left).toBe('100px')
    expect(float.host.style.width).toBe('800px')
    expect(float.host.style.bottom).toBe('80px')
    // The footer keeps the height the composer took away (its own padding
    // stands outside the box the composer had).
    expect(space.style.height).toBe('128px')

    // Back to the conversation: the same element, in its own place again.
    expect(
      placeComposer({ floating: false, layer, slot, space, float }),
    ).toBe(false)
    expect(layer.parentElement).toBe(slot)
    expect(space.style.height).toBe('')
  } finally {
    rect.mockRestore()
  }
})

test('the float host is published for the composer slot to find (WP8)', async () => {
  const seen: Array<ComposerFloat | null> = []
  function Probe() {
    seen.push(useComposerFloat())
    return null
  }
  await render(
    <>
      <Probe />
      <Shell />
    </>,
  )
  const float = await waitFor(() => seen.at(-1))
  expect(float.host.hasAttribute('data-composer-float')).toBe(true)
  expect(float.host.contains(float.track)).toBe(true)
  expect(float.track.hasAttribute('data-composer-float-track')).toBe(true)
})
