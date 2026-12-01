// SOURCING: bun:test over the rendered pendulum (TR-05/TR-10/TR-20/TR-22): the
// Rapier world behind the picture, the bob as a semantic node a pointer drag
// swings, the rod as a length a person sets, and a checkpoint that puts the world
// back where it was. happy-dom has no layout and no canvas, so both are stubbed;
// the browser run is what a screenshot needs.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { PendulumScene } from './reference-pendulum'
import { releasedAt, startPendulum } from './reference/pendulum-scene'
import { pendulumMapper } from './reference/pendulum-draw'

const FRAME = new DOMRect(0, 0, 600, 600)

let measured: ReturnType<typeof spyOn> | undefined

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
  spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => context) as unknown as HTMLCanvasElement['getContext'],
  )
}

afterEach(async () => {
  await cleanup()
  measured?.mockRestore()
  measured = undefined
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

const button = (container: ParentNode, label: string) =>
  [...container.querySelectorAll('button')].find(
    (one) => one.textContent === label,
  )

/** The scene, its story's layout stubbed, mounted and waiting for its world. */
async function mount() {
  surfaces()
  const scene = startPendulum()
  const { container } = await render(<PendulumScene scene={scene} />)
  await waitFor(() => container.querySelector('[data-pendulum-surface]'))
  await settle()
  return { scene, container }
}

describe('the pendulum reference construction', () => {
  test('hangs a bob and a rod as semantic nodes, with the dock over the foot', async () => {
    const { container } = await mount()
    const bob = container.querySelector<HTMLElement>(
      '[data-object-id="pendulum/bob"]',
    )
    expect(bob?.getAttribute('role')).toBe('figure')
    expect(bob?.getAttribute('aria-roledescription')).toBe('pendulum bob')
    expect(bob?.getAttribute('aria-valuetext')).toContain('m right')
    expect(bob?.tabIndex).toBe(0)

    const rod = container.querySelector<HTMLElement>(
      '[data-object-id="pendulum/rod"]',
    )
    expect(rod?.getAttribute('role')).toBe('slider')
    expect(rod?.getAttribute('aria-valuetext')).toBe('1.60 metres')

    const bar = container.querySelector('[data-slot="dock-bar"]')
    for (const label of ['Play', 'Keep', 'Reset', 'Checkpoint', 'Restore'])
      expect(bar?.textContent).toContain(label)
  })

  test('Play steps the world, and a checkpoint restores the moment it names', async () => {
    const { container } = await mount()
    const root = () =>
      container.querySelector<HTMLElement>('[data-reference="pendulum"]')
    expect(root()?.dataset.sample).toBeTruthy()

    await act(async () => button(container, 'Play')?.click())
    await settle(260)
    await act(async () => button(container, 'Pause')?.click())
    await settle(60)
    const swung = root()?.dataset.sample
    expect(swung).not.toBe('')

    await act(async () => button(container, 'Checkpoint')?.click())
    await settle(120)
    const checkpoint = root()?.dataset.checkpoint
    expect(checkpoint).toBeTruthy()
    const atCheckpoint = root()?.dataset.sample

    // The world moves on, and goes back: what it shows is the moment named.
    await act(async () => button(container, 'Play')?.click())
    await settle(260)
    await act(async () => button(container, 'Pause')?.click())
    await settle(60)
    expect(root()?.dataset.sample).not.toBe(atCheckpoint)

    await act(async () => button(container, 'Restore')?.click())
    await settle(120)
    expect(root()?.dataset.sample).toBe(atCheckpoint)
  })

  test('a drag swings the bob through the one path, and the rod is a control', async () => {
    const { scene, container } = await mount()
    const canvas = container.querySelector<HTMLElement>(
      '[data-pendulum-surface]',
    )
    const before = scene.construction.state(scene.id) as {
      position: { x: number; y: number }
    }
    // The bob hangs a metre and a half below the pivot: press on it where the
    // picture actually draws it (the real mapper), and let go a hundred pixels
    // to the left. Using the mapper keeps the press on the bob if the framing changes.
    const start = releasedAt(1.6)
    const screen = pendulumMapper(600, 600).toScreen(start)
    const bx = screen.x
    const by = screen.y
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', { x: bx, y: by }))
      canvas?.dispatchEvent(pointer('pointermove', { x: bx - 90, y: by + 40 }))
      canvas?.dispatchEvent(pointer('pointerup', { x: bx - 90, y: by + 40 }))
    })
    await settle(160)
    const after = scene.construction.state(scene.id) as {
      position: { x: number; y: number }
    }
    expect(after.position.x).toBeLessThan(before.position.x)
    // The rod kept its length: a drag swings the bob, it does not stretch it.
    expect(Math.hypot(after.position.x, 2.2 - after.position.y)).toBeCloseTo(
      1.6,
      2,
    )

    // The rod's length is a construction edit, through its own control.
    const instance = scene.construction.object(scene.rod)!
    await act(async () =>
      scene.construction.dispatch('rod.length', {
        target: { id: scene.rod, definition: instance.definition },
        args: { length: 2 },
        entry: 'precision',
      }),
    )
    expect(scene.construction.state(scene.rod)).toEqual({ length: 2 })
  })
})
