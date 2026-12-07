// SOURCING: bun:test over the rendered pendulum experience (TR-01/TR-10/TR-20):
// the bob a hand takes, the gate it crosses, the period measured there beside the
// small-angle prediction with its assumption, the support that offers a point,
// the rod that shows its ends and undoes in words. happy-dom has no layout and no
// canvas, so both are stubbed; the browser run is what a screenshot needs.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { PendulumScene } from './reference-pendulum'
import {
  PIVOT,
  hangArm,
  periodOf,
  startPendulum,
} from './reference/pendulum-scene'
import { pendulumMapper } from './reference/pendulum-draw'

const FRAME = new DOMRect(0, 0, 600, 600)

let measured: ReturnType<typeof spyOn> | undefined
// Restored after each test: a canvas stub left on the prototype breaks every
// later file in the same `bun test` process that draws or measures text.
let drawn: ReturnType<typeof spyOn> | undefined

function surfaces() {
  measured ??= spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(() => FRAME)
  const context = {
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
  }
  drawn ??= spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => context) as unknown as HTMLCanvasElement['getContext'],
  )
}

afterEach(async () => {
  await cleanup()
  measured?.mockRestore()
  measured = undefined
  drawn?.mockRestore()
  drawn = undefined
})

const settle = async (ms = 60) =>
  act(async () => new Promise((resolve) => setTimeout(resolve, ms)))

const pointer = (type: string, at: { x: number; y: number }, pointerId = 1) =>
  new PointerEvent(type, {
    clientX: at.x,
    clientY: at.y,
    pointerId,
    button: 0,
    bubbles: true,
    cancelable: true,
  })

async function mount(given: Parameters<typeof startPendulum>[0] = {}) {
  surfaces()
  const scene = startPendulum(given)
  const { container } = await render(<PendulumScene scene={scene} />)
  await waitFor(() => container.querySelector('[data-pendulum-surface]'))
  await settle(200)
  const canvas = container.querySelector<HTMLElement>('[data-pendulum-surface]')
  const root = () =>
    container.querySelector<HTMLElement>('[data-reference="pendulum"]')!
  return { scene, container, canvas, root }
}

/** Where the bob is drawn, through the scene's own mapper. */
const bobScreen = (at: { x: number; y: number }) =>
  pendulumMapper(600, 600).toScreen(at)

describe('the pendulum experience', () => {
  test('a construction built from outside — an agent’s acts — runs by itself', async () => {
    // The promise the bench makes: an agent builds, the person watches it run.
    // Nothing is pressed here; the acts are dispatched as an agent's entry.
    surfaces()
    const scene = startPendulum({ empty: true })
    const { container } = await render(<PendulumScene scene={scene} />)
    await waitFor(() => container.querySelector('[data-pendulum-surface]'))
    const root = () =>
      container.querySelector<HTMLElement>('[data-reference="pendulum"]')!
    expect(root().dataset.arms).toBe('0')

    await act(async () => {
      await hangArm({
        construction: scene.construction,
        id: 'pendulum',
        length: 1.6,
        angle: 0.6,
        entry: 'agent',
      })
    })
    await settle(400)
    expect(root().dataset.arms).toBe('1')
    // The world opened on its own: it has a moment, and it is moving.
    expect(root().dataset.problem).toBe('')
    expect(root().dataset.sample).not.toBe('')
    const first = root().dataset.bob
    await settle(500)
    expect(root().dataset.bob).not.toBe(first)
    expect(Number(root().dataset.tick)).toBeGreaterThan(10)

    // And it can be TAKEN: the drags are bound per bob, so a bob an agent hung
    // after the page loaded has to be bindable too. Paused first, because a hand
    // takes what it can see.
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((one) => one.textContent === 'Pause')
        ?.click(),
    )
    await settle(120)
    const canvas = container.querySelector<HTMLElement>(
      '[data-pendulum-surface]',
    )
    const drawn = await (async () => {
      const [x, y] = (root().dataset.bob ?? '').split(',').map(Number)
      return bobScreen({ x: x ?? 0, y: y ?? 0 })
    })()
    const before = scene.construction.state('pendulum/bob') as {
      position: { x: number; y: number }
    }
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', drawn))
    })
    await settle(100)
    expect(root().dataset.phase).toBe('constrained')
    await act(async () => {
      canvas?.dispatchEvent(
        pointer('pointermove', { x: drawn.x - 80, y: drawn.y + 30 }),
      )
    })
    await settle(150)
    await act(async () => {
      canvas?.dispatchEvent(
        pointer('pointerup', { x: drawn.x - 80, y: drawn.y + 30 }),
      )
    })
    await settle(200)
    const after = scene.construction.state('pendulum/bob') as {
      position: { x: number; y: number }
    }
    expect(after.position).not.toEqual(before.position)
  })

  test('hangs a support, a rod and a bob with no toolbar, and says what it predicts', async () => {
    const { container, root } = await mount()
    const bob = container.querySelector<HTMLElement>(
      '[data-object-id="pendulum/bob"]',
    )
    expect(bob?.getAttribute('role')).toBe('figure')
    expect(bob?.tabIndex).toBe(0)
    // The support is an object too: the thing a second rod hangs from.
    const support = container.querySelector<HTMLElement>(
      '[data-object-id="pendulum/support"]',
    )
    expect(support?.getAttribute('aria-label')).toBe('Support')
    // The prediction and its assumption are on the screen, not in a legend.
    const prediction = container.querySelector('[data-prediction]')
    expect(prediction?.textContent).toContain('2π√(L/g)')
    expect(prediction?.textContent).toContain(periodOf(1.6).toFixed(2))
    expect(root().dataset.assumption).toContain('small angle')
    // A nicer-than-button surface: no dock, and nothing that looks like one.
    expect(container.querySelector('[data-slot="dock-bar"]')).toBeNull()
    expect(root().dataset.arms).toBe('1')
  })

  test('the moving bob invites a hand, and a press takes it', async () => {
    const { scene, canvas, root, container } = await mount()
    const at = bobScreen(
      (
        scene.construction.state('pendulum/bob') as {
          position: { x: number; y: number }
        }
      ).position,
    )
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointermove', at))
    })
    await settle(40)
    expect(root().dataset.phase).toBe('invited')
    expect(container.querySelector('[data-invitation]')?.textContent).toContain(
      'Pull and release',
    )

    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', at))
    })
    await settle(80)
    // Held, and the rod still constrains it: both true, and the phase says the
    // more specific one.
    expect(root().dataset.phase).toBe('constrained')
  })

  test('a drag swings the bob through the one path, and letting go starts the run', async () => {
    const { scene, canvas, root } = await mount()
    const before = (
      scene.construction.state('pendulum/bob') as {
        position: { x: number; y: number }
      }
    ).position
    const start = bobScreen(before)
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', start))
    })
    await settle(40)
    await act(async () => {
      canvas?.dispatchEvent(
        pointer('pointermove', { x: start.x - 90, y: start.y + 40 }),
      )
    })
    await settle(120)
    await act(async () => {
      canvas?.dispatchEvent(
        pointer('pointerup', { x: start.x - 90, y: start.y + 40 }),
      )
    })
    await settle(200)
    const after = (
      scene.construction.state('pendulum/bob') as {
        position: { x: number; y: number }
      }
    ).position
    expect(after.x).toBeLessThan(before.x)
    // The rod kept its length: a drag swings the bob along its arc.
    expect(Math.hypot(after.x - PIVOT.x, 2.2 - after.y)).toBeCloseTo(1.6, 2)
    // And the swing goes on by itself: the run is not waiting for a button.
    const first = root().dataset.sample
    await settle(240)
    expect(root().dataset.sample).not.toBe(first)
  })

  test('the gate measures a period, and it is not the small-angle prediction', async () => {
    const { root } = await mount()
    // Two seconds of the scene's own clock: a swing at 0.9 rad is slow enough
    // that the second pass the same way takes a little longer than this.
    await settle(2200)
    const crossings = Number(root().dataset.crossings)
    expect(crossings).toBeGreaterThanOrEqual(2)
    await settle(1600)
    const measuredPeriod = Number(root().dataset.measured)
    expect(measuredPeriod).toBeGreaterThan(2.4)
    expect(measuredPeriod).toBeLessThan(3)
    const predicted = Number(root().dataset.predicted)
    expect(predicted).toBeCloseTo(periodOf(1.6), 2)
    // The run is NOT doing what the formula assumes, and the scene says both.
    expect(measuredPeriod).toBeGreaterThan(predicted * 1.02)
  })

  test('a picked rod shows its ends, edits its length, and undoes in words', async () => {
    const { scene, canvas, root, container } = await mount()
    const bob = (
      scene.construction.state('pendulum/bob') as {
        position: { x: number; y: number }
      }
    ).position
    const mapper = pendulumMapper(600, 600)
    const pivot = mapper.toScreen(PIVOT)
    const end = mapper.toScreen(bob)
    // A press on the rod, half way down it: it is picked out, and its ends show.
    await act(async () => {
      canvas?.dispatchEvent(
        pointer('pointerdown', {
          x: (pivot.x + end.x) / 2,
          y: (pivot.y + end.y) / 2,
        }),
      )
    })
    await settle(80)
    expect(root().dataset.picked).toBe('pendulum/rod')

    // Its lower end is a handle: a drag outward lengthens the rod, once. The
    // handle is where the picture draws the bob NOW, not where it was.
    const revision = scene.construction.revision
    const [bx, by] = (root().dataset.bob ?? '').split(',').map(Number)
    const handle = bobScreen({ x: bx ?? 0, y: by ?? 0 })
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', handle))
    })
    await settle(40)
    await act(async () => {
      canvas?.dispatchEvent(
        pointer('pointermove', { x: handle.x + 60, y: handle.y }),
      )
    })
    await settle(120)
    await act(async () => {
      canvas?.dispatchEvent(
        pointer('pointerup', { x: handle.x + 60, y: handle.y }),
      )
    })
    await settle(200)
    const length = (
      scene.construction.state('pendulum/rod') as { length: number }
    ).length
    expect(length).toBeGreaterThan(1.6)
    expect(scene.construction.revision).not.toBe(revision)
    expect(root().dataset.undoWords).toContain('Undo the length')

    // The undo says what it put back, as a new revision.
    const undo = container.querySelector<HTMLElement>('[data-undo]')
    await act(async () => undo?.click())
    await settle(120)
    expect(
      (scene.construction.state('pendulum/rod') as { length: number }).length,
    ).toBeCloseTo(1.6, 6)
    expect(container.querySelector('[data-said]')?.textContent).toContain(
      'rod.length undone',
    )
  })

  test('the discrete commands stay reachable: pause, checkpoint, restore, reset', async () => {
    const { container, root } = await mount()
    const button = (label: string) =>
      [...container.querySelectorAll('button')].find(
        (one) => one.textContent === label,
      )
    // Pause: the run holds still, which is what a person looking at a number
    // wants; play and it moves again.
    await act(async () => button('Pause')?.click())
    await settle(120)
    const paused = root().dataset.sample
    expect(root().dataset.playing).toBe('no')
    await settle(240)
    expect(root().dataset.sample).toBe(paused)
    await act(async () => button('Play')?.click())
    await settle(240)
    expect(root().dataset.sample).not.toBe(paused)

    // Checkpoint keeps the moment the run stands at, so it is taken while the
    // run holds still; then it moves on, and restore is that moment again.
    await act(async () => button('Pause')?.click())
    await act(async () => button('Checkpoint')?.click())
    await settle(160)
    expect(root().dataset.checkpoint).toBeTruthy()
    const atKept = root().dataset.sample
    await act(async () => button('Play')?.click())
    await settle(320)
    expect(root().dataset.sample).not.toBe(atKept)
    await act(async () => button('Pause')?.click())
    await act(async () => button('Restore')?.click())
    await settle(120)
    expect(root().dataset.sample).toBe(atKept)

    // Reset starts again from what the scene holds.
    await act(async () => button('Reset')?.click())
    await settle(200)
    expect(root().dataset.crossings).toBe('0')
    expect(root().dataset.checkpoint).toBe('')
  })

  test('a spare arm lands on a free point, and a taken one is refused by name', async () => {
    const { scene, canvas, root, container } = await mount()
    const support = container.querySelector<HTMLElement>('[data-spare]')
    const mapper = pendulumMapper(600, 600)
    // The free point of the support: pivot/b, one span to the right.
    const free = mapper.toScreen({ x: PIVOT.x + 2.2, y: PIVOT.y })
    await act(async () => {
      support?.dispatchEvent(pointer('pointerdown', { x: 60, y: 540 }))
    })
    await settle(40)
    await act(async () => {
      container
        .querySelector('[data-pendulum-surface]')
        ?.dispatchEvent(pointer('pointermove', free))
    })
    await act(async () => {
      support?.dispatchEvent(pointer('pointermove', { x: free.x, y: free.y }))
    })
    await settle(60)
    await act(async () => {
      support?.dispatchEvent(pointer('pointerup', { x: free.x, y: free.y }))
    })
    await settle(400)
    expect(root().dataset.arms).toBe('2')
    expect(scene.construction.objects().length).toBe(5)
    // A second pendulum is a second run: its own gate measures its own swing.
    await settle(3200)
    expect(root().dataset.problem).toBe('')
    expect(Number(root().dataset.measured)).toBeGreaterThan(1.5)
    // The same point again is taken, and the scene says by whom.
    await act(async () => {
      support?.dispatchEvent(pointer('pointerdown', { x: 60, y: 540 }))
    })
    await settle(30)
    await act(async () => {
      support?.dispatchEvent(pointer('pointermove', { x: free.x, y: free.y }))
    })
    await settle(30)
    await act(async () => {
      support?.dispatchEvent(pointer('pointerup', { x: free.x, y: free.y }))
    })
    await settle(200)
    expect(root().dataset.arms).toBe('2')
    expect(root().dataset.refusal).toContain('already holds')
    void canvas
  })
})
