// SOURCING: bun:test over workspace-surface.tsx, measuring the composer the
// shell draws the way workbench-dock.tsx measures it for its drawer.
import { afterEach, expect, spyOn, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { useWorkspaceSurface, WorkspaceSurface } from './workspace-surface'

afterEach(cleanup)

/** The shell's workspace column: the surface, and what the column draws in it. */
function Column({ composer }: { composer: boolean }) {
  return (
    <div data-workspace-area="" style={{ position: 'relative' }}>
      <WorkspaceSurface />
      {composer && <div data-appearance-part="composer" />}
    </div>
  )
}

/** The column's own boxes, as the browser reports them. */
const sized = (boxes: Map<string, DOMRect>) =>
  spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return (
        boxes.get(
          this.hasAttribute('data-workspace-area')
            ? 'area'
            : this.hasAttribute('data-appearance-part')
              ? 'composer'
              : '',
        ) ?? new DOMRect(0, 0, 0, 0)
      )
    },
  )

test('the workspace a focused artifact takes is the whole column (D3, WP8)', async () => {
  const rect = sized(
    new Map<string, DOMRect>([
      ['area', new DOMRect(0, 0, 1000, 700)],
      ['composer', new DOMRect(300, 560, 400, 140)],
    ]),
  )
  try {
    const { container } = await render(<Column composer />)
    const surface = container.querySelector<HTMLElement>(
      '[data-workspace-surface]',
    )!
    // The composer floats over the scene's foot in its own layer above the
    // stage (composer-float.test.tsx), so nothing measures a band for it and
    // the scene is the whole column.
    expect(surface.className).toContain('inset-0')
    expect(surface.style.getPropertyValue('--composer-band')).toBe('')
  } finally {
    rect.mockRestore()
  }
})

test('a column with no composer in it gives the focused artifact all of it (D3)', async () => {
  const { container } = await render(<Column composer={false} />)
  const surface = container.querySelector<HTMLElement>(
    '[data-workspace-surface]',
  )!
  expect(surface.className).toContain('inset-0')
})

test('the host is told which element the shell keeps for it (D1)', async () => {
  const seen: Array<HTMLElement | null> = []
  function Probe() {
    seen.push(useWorkspaceSurface())
    return null
  }
  const { container } = await render(
    <>
      <Probe />
      <Column composer={false} />
    </>,
  )
  const surface = container.querySelector<HTMLElement>(
    '[data-workspace-surface]',
  )
  await waitFor(() => seen.at(-1) === surface)
})
