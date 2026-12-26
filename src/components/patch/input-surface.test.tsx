import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, render } from '../../../test/blocks/render'
import type { Item } from '@/lib/patch/types'
import type { ZoomTier } from '@/lib/patch/zoom'
import { InputSurface } from './input-surface'

afterEach(cleanup)

const picture: Item = {
  kind: 'image/png',
  body: { at: 'ref', uri: 'asset:sha256:abc' },
}

const field = async (items: Array<Item>, zoomTier: ZoomTier) => {
  const { container } = await render(
    <InputSurface nodeId="n" items={items} zoomTier={zoomTier} onChange={() => {}} />,
  )
  return container.querySelector('textarea[aria-label="Add to this input"]')
}

describe('R4: the typing field of an input that already holds something', () => {
  // A canvas opens fitted to the screen, which is often below 0.72: the overview tier.
  test.each(['overview', 'working', 'focused'] as const)(
    'is there at the %s tier, so a person can add to the input where the canvas opens',
    async (tier) => {
      expect(await field([picture], tier)).not.toBeNull()
    },
  )

  test('is left out only when zoomed so far out that nothing is readable, and an empty input always has it', async () => {
    expect(await field([picture], 'distant')).toBeNull()
    expect(await field([], 'distant')).not.toBeNull()
  })
})
