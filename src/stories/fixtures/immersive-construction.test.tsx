// SOURCING: bun:test over the rendered fixture (SPEC 5.1/5.2, TR-05/TR-22): the
// construction as the workspace draws it — a Stage and its canvas, the object
// dragged on it through `attachDrag`, the arrow keys while its node has focus,
// the semantic nodes the projection derives with their roles and words, the acts
// a person reaches without a pointer, and one live announcement per edit.
//
// happy-dom has no layout, so the stage's box and the canvas's are stubbed the
// way `stage.test.tsx` stubs them; a real browser is what a screenshot needs.
import { afterEach, describe, expect, test, spyOn } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { ConstructionScene, startConstruction } from './immersive-construction'
import type { RunningConstruction } from './immersive-construction'

const FRAME = new DOMRect(0, 0, 400, 400)

let measured: ReturnType<typeof spyOn> | undefined
// Restored after each test: a canvas stub left on the prototype breaks every
// later file in the same `bun test` process that draws or measures text.
let drawn: ReturnType<typeof spyOn> | undefined
let painted: Array<string> = []

/** Every element measures as the frame, and the canvas records what it drew. */
function surfaces() {
  measured ??= spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(() => FRAME)
  const context = {
    canvas: undefined,
    setTransform: () => {},
    clearRect: () => {},
    beginPath: () => {},
    arc: () => {},
    fill: () => {},
    fillText: (text: string) => void painted.push(text),
    fillStyle: '',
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
  painted = []
})

const pointer = (type: string, at: { x: number; y: number }, pointerId = 1) =>
  new PointerEvent(type, {
    clientX: at.x,
    clientY: at.y,
    pointerId,
    button: 0,
    bubbles: true,
    cancelable: true,
  })

const nodeIn = (container: ParentNode, id: string) =>
  container.querySelector<HTMLElement>(`[data-object-id="${id}"]`)!

/** The canvas the Stage drew the scene into. */
const canvasIn = (container: ParentNode) =>
  container.querySelector<HTMLCanvasElement>('[data-construction-surface]')!

describe('the rendered construction (TR-05, TR-22)', () => {
  test('mounts the scene: a stage, a canvas that drew the objects, and their nodes', async () => {
    surfaces()
    const scene = startConstruction()
    const { container } = await render(<ConstructionScene scene={scene} />)
    const canvas = canvasIn(container)
    expect(canvas).toBeTruthy()
    // The picture is the objects, named where they are drawn.
    await waitFor(() => painted.includes('mass/a'))
    expect(painted).toContain('mass/b')
    // And the accessible nodes are the projection's, with its own words.
    const node = nodeIn(container, 'mass/b')
    expect(node.getAttribute('role')).toBe('figure')
    expect(node.getAttribute('aria-roledescription')).toBe('mass')
    expect(node.getAttribute('aria-label')).toBe('Mass')
    expect(node.getAttribute('aria-valuetext')).toBe('at 2 m right, 1 m up')
    expect(node.tabIndex).toBe(0)
    expect(node.dataset.motion).toBe('kept')
    // The scene's own node names the workspace.
    expect(container.querySelector('ul[aria-label="Two masses"]')).toBeTruthy()
  })

  test('a pointer drag on the canvas moves the object it grabbed', async () => {
    surfaces()
    const scene = startConstruction()
    const { container } = await render(<ConstructionScene scene={scene} />)
    const canvas = canvasIn(container)
    // `mass/a` is at -2 m: 200 px left of the middle of a 400 px stage.
    // `mass/a` is drawn at -2 m, the 0 px column of a 400 px stage; the middle
    // is the origin, so letting go 100 px right of it is +1 m.
    canvas.dispatchEvent(pointer('pointerdown', { x: 0, y: 200 }))
    // A drag is its sampled updates: what it commits is the last one applied.
    canvas.dispatchEvent(pointer('pointermove', { x: 250, y: 200 }))
    canvas.dispatchEvent(pointer('pointermove', { x: 300, y: 200 }))
    canvas.dispatchEvent(pointer('pointerup', { x: 300, y: 200 }))
    await waitFor(
      () =>
        (scene.construction.state('mass/a') as { position: { x: number } })
          .position.x === 1,
    )
    expect(scene.construction.state('mass/a')).toEqual({
      position: { x: 1, y: 0 },
    })
    // The other mass did not move: a press grabs one object, not the surface.
    expect(scene.construction.state('mass/b')).toEqual({
      position: { x: 2, y: 1 },
    })
    // One edit, one announcement, with the words the projection produced.
    await waitFor(
      () =>
        container.querySelector('[data-construction-live]')?.textContent ===
        'Mass: at 1 m right, 0 m up',
    )
  })

  test('the arrow keys reach the object whose node has focus, and stop when it loses it', async () => {
    surfaces()
    const scene = startConstruction()
    const { container } = await render(<ConstructionScene scene={scene} />)
    const node = nodeIn(container, 'mass/b')
    await act(async () => node.focus())
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await waitFor(
      () =>
        (scene.construction.state('mass/b') as { position: { x: number } })
          .position.x === 2.1,
    )
    // Nothing typed outside the scene's own focus is a move.
    await act(async () => node.blur())
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(
      (scene.construction.state('mass/b') as { position: { x: number } })
        .position.x,
    ).toBe(2.1)
  })

  test('the acts are reachable without a pointer, as the same operations', async () => {
    surfaces()
    const scene: RunningConstruction = startConstruction()
    const { container } = await render(<ConstructionScene scene={scene} />)
    const button = (name: string) =>
      [...container.querySelectorAll('button')].find(
        (each) => each.textContent === name,
      )!
    // Add: a construction act, through the same path a drag takes.
    await act(async () => button('Add a mass').click())
    await waitFor(() => nodeIn(container, 'mass/3'))
    expect(scene.construction.object('mass/3')).toBeTruthy()
    await waitFor(
      () =>
        container.querySelector('[data-construction-live]')?.textContent ===
        'Mass was added',
    )
    // Delete the one that was picked, which was mass/a.
    await act(async () =>
      nodeIn(container, 'mass/a').dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true }),
      ),
    )
    await act(async () => button('Delete').click())
    await waitFor(() => !nodeIn(container, 'mass/a'))
    expect(scene.construction.resolve('mass/a').status).toBe('deleted')
    // One undo brings it back at a new revision.
    await act(async () => button('Undo').click())
    await waitFor(() => nodeIn(container, 'mass/a'))
    expect(scene.construction.resolve('mass/a').status).toBe('held')
  })
})
