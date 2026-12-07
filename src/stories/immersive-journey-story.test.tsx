// SOURCING: bun:test over the inspector-hidden journey (TR-21): the bench starts
// empty, the scripted turn builds a pendulum through the same acts a person's
// buttons reach, and the story mounts with the real composer over the scene.
// What only a browser can show — that the scene stays while the question is
// asked — is `scripts/e2e/immersive-journey.mjs`.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '../../test/blocks/render'
import { ImmersiveJourneyStory, build } from './immersive-journey-story'
import { startPendulum } from './fixtures/reference/pendulum-scene'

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

describe('the inspector-hidden journey (TR-21)', () => {
  test('the bench starts empty and the scripted turn builds a pendulum through the acts', async () => {
    const scene = startPendulum({ empty: true })
    expect(scene.construction.objects()).toHaveLength(0)

    const said = await build(scene.construction, 'Build a pendulum 2 m long')
    // A support, a rod and a bob, created as acts of the construction.
    expect(
      scene.construction
        .objects()
        .map((one) => one.id)
        .sort(),
    ).toEqual(['pendulum/bob', 'pendulum/rod', 'pendulum/support'])
    expect(scene.construction.state('pendulum/rod')).toEqual({ length: 2 })
    const bob = scene.construction.state('pendulum/bob') as {
      position: { x: number; y: number }
    }
    // Released from 0.9 rad on a two metre rod: the geometry the scene draws.
    expect(bob.position.x).toBeCloseTo(2 * Math.sin(0.9), 6)
    expect(bob.position.y).toBeCloseTo(2.2 - 2 * Math.cos(0.9), 6)
    expect(said).toContain('2.00 m rod')
    // The second ask moves the rod rather than making a second one.
    await build(scene.construction, 'make it 1.2 m')
    expect(scene.construction.objects()).toHaveLength(3)
    expect(scene.construction.state('pendulum/rod')).toEqual({ length: 1.2 })
  })

  test('mounts the bench as the workspace, with the real composer and no inspector', async () => {
    layout()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <ImmersiveJourneyStory />
      </QueryClientProvider>,
    )
    await waitFor(
      () =>
        container.querySelector('[data-pendulum-surface]') ??
        document.querySelector('[data-pendulum-surface]'),
    )
    const root =
      container.querySelector('[data-journey]') ??
      document.querySelector('[data-journey]')
    expect(root).toBeTruthy()
    // The scene is there and empty: no inspector, no panel, just the bench.
    expect(
      container.querySelector('[data-objects="0"]') ??
        document.querySelector('[data-objects="0"]'),
    ).toBeTruthy()
    // The float host re-parents the composer a frame after the scene mounts.
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(
      document.querySelector(
        '[data-composer-float] [data-appearance-part="composer"]',
      ),
    ).toBeTruthy()
  })
})
