// SOURCING: bun:test over the story the reference construction is seen in: the
// real Thread told the scene covers it, the real composer float host, and the
// landscape drawn in the column. What this proves is that the story mounts, that
// the scene is drawn and reachable, and that the composer is floated over it —
// not what its pixels look like (that needs a browser).
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../test/blocks/render'
import { ReferenceGradientDescentStory } from './reference-gradient-descent-story'

let measured: ReturnType<typeof spyOn> | undefined
// Restored after each test: a canvas stub left on the prototype breaks every
// later file in the same `bun test` process that draws or measures text.
let drawn: ReturnType<typeof spyOn> | undefined

function layout() {
  measured ??= spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(() => new DOMRect(0, 0, 900, 700))
  drawn ??= spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() =>
      ({
        setTransform: () => {},
        clearRect: () => {},
        fillRect: () => {},
        beginPath: () => {},
        closePath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        arc: () => {},
        ellipse: () => {},
        fill: () => {},
        stroke: () => {},
        save: () => {},
        restore: () => {},
        setLineDash: () => {},
        fillText: () => {},
        measureText: () => ({ width: 10 }),
        globalAlpha: 1,
        lineWidth: 1,
        fillStyle: '',
        strokeStyle: '',
        font: '',
      }) as unknown) as HTMLCanvasElement['getContext'],
  )
}

afterEach(async () => {
  await cleanup()
  measured?.mockRestore()
  measured = undefined
  drawn?.mockRestore()
  drawn = undefined
})

describe('the gradient-descent reference story (TR-05/TR-20)', () => {
  test('mounts the landscape as the workspace, with the composer over its foot', async () => {
    layout()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <ReferenceGradientDescentStory />
      </QueryClientProvider>,
    )
    await waitFor(
      () =>
        container.querySelector('[data-descent-surface]') ??
        document.querySelector('[data-descent-surface]'),
    )
    expect(
      container.querySelector('[data-reference="gradient-descent"]') ??
        document.querySelector('[data-reference="gradient-descent"]'),
    ).toBeTruthy()
    // The workspace column is the shell's own area, not a new one.
    expect(
      container.querySelector('[data-workspace-area]') ??
        document.querySelector('[data-workspace-area]'),
    ).toBeTruthy()
    // The real composer is here, and it floated: the same element the shell
    // moves, standing in the float host over the scene's foot.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    const floated = document.querySelector(
      '[data-composer-float] [data-appearance-part="composer"]',
    )
    expect(floated).toBeTruthy()
  })
})
