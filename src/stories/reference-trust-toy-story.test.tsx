// SOURCING: bun:test over the trust toy story: the real Thread told the scene
// covers it, the real composer float host, and the network drawn in the column.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../test/blocks/render'
import { ReferenceTrustToyStory } from './reference-trust-toy-story'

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
        quadraticCurveTo: () => {},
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

describe('the trust toy reference story (TR-05/TR-20)', () => {
  test('mounts the network as the workspace, with the composer over its foot', async () => {
    layout()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <ReferenceTrustToyStory />
      </QueryClientProvider>,
    )
    await waitFor(
      () =>
        container.querySelector('[data-trust-surface]') ??
        document.querySelector('[data-trust-surface]'),
    )
    expect(
      container.querySelector('[data-reference="trust-toy"]') ??
        document.querySelector('[data-reference="trust-toy"]'),
    ).toBeTruthy()
    expect(
      container.querySelector('[data-workspace-area]') ??
        document.querySelector('[data-workspace-area]'),
    ).toBeTruthy()
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    const floated = document.querySelector(
      '[data-composer-float] [data-appearance-part="composer"]',
    )
    expect(floated).toBeTruthy()
  })
})
