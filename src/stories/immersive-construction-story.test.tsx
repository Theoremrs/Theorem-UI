// SOURCING: bun:test over the story the workspace is seen in: the real Thread
// told the scene covers it, the real composer float host, and the construction
// fixture drawn in the column. What this proves is that the story mounts, that
// the scene is drawn and reachable, and that the composer float host is present
// with it — not what its pixels look like (that needs a browser).
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../test/blocks/render'
import { ImmersiveConstructionStory } from './immersive-construction-story'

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
        beginPath: () => {},
        arc: () => {},
        fill: () => {},
        fillText: () => {},
        fillStyle: '',
        font: '',
        save: () => {},
        restore: () => {},
        scale: () => {},
        translate: () => {},
        measureText: () => ({ width: 10 }),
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

describe('the construction story (TR-05)', () => {
  test('mounts the scene in the workspace with the composer over its foot', async () => {
    layout()
    // The story route renders inside the app's own providers; a test supplies
    // the one the transcript's header asks for.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <ImmersiveConstructionStory />
      </QueryClientProvider>,
    )
    // The scene is drawn, and its objects are reachable.
    await waitFor(
      () =>
        container.querySelector('[data-construction-surface]') ??
        document.querySelector('[data-construction-surface]'),
    )
    const scene = container.querySelector('[data-construction]')
    expect(scene).toBeTruthy()
    expect(
      scene?.querySelector('[data-object-id="mass/a"]') ??
        document.querySelector('[data-object-id="mass/a"]'),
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
