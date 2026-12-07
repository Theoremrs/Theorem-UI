// SOURCING: bun:test over the rendered trust toy (TR-04/TR-20/TR-22): the four
// construction acts reached from the scene's own controls, the knots as semantic
// nodes, and a drag that moves one through the same validated path. happy-dom has
// no layout and no canvas, so both are stubbed; the browser run is the picture.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { TrustToyScene } from './reference-trust-toy'
import { TOY_LAYOUT, startTrustToy } from './reference/trust-scene'
import { trustMapper } from './reference/trust-draw'

const FRAME = new DOMRect(0, 0, 400, 400)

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

const settle = async () =>
  act(async () => new Promise((resolve) => setTimeout(resolve, 30)))

const pointer = (
  type: string,
  at: { x: number; y: number },
  shiftKey = false,
  pointerId = 1,
) =>
  new PointerEvent(type, {
    clientX: at.x,
    clientY: at.y,
    pointerId,
    button: 0,
    shiftKey,
    bubbles: true,
    cancelable: true,
  })

const button = (container: ParentNode, label: string) =>
  [...container.querySelectorAll('button')].find(
    (one) => one.textContent === label,
  )

/** Where a knot is on the stubbed 400 px stage. */
const screenOf = (id: string) => {
  const knot = TOY_LAYOUT.find((one) => one.id === id)!
  return trustMapper(400, 400).toScreen(knot.at)
}

async function mount() {
  surfaces()
  const scene = startTrustToy()
  const { container } = await render(<TrustToyScene scene={scene} />)
  await waitFor(() => container.querySelector('[data-trust-surface]'))
  await settle()
  return { scene, container }
}

const root = (container: ParentNode) =>
  container.querySelector<HTMLElement>('[data-reference="trust-toy"]')

describe('the trust toy reference construction', () => {
  test('draws the network with every knot as a semantic node', async () => {
    const { container } = await mount()
    const nodes = [
      ...container.querySelectorAll<HTMLElement>('[data-object-id]'),
    ]
    expect(nodes).toHaveLength(4)
    for (const node of nodes) {
      expect(node.getAttribute('role')).toBe('figure')
      expect(node.getAttribute('aria-roledescription')).toBe('knot')
      expect(node.getAttribute('aria-valuetext')).toContain('m right')
      expect(node.tabIndex).toBe(0)
    }
    expect(root(container)?.dataset.springs).toBe('3')
    const bar = container.querySelector('[data-slot="dock-bar"]')
    for (const label of ['Add', 'Duplicate', 'Delete', 'Extract', 'Undo'])
      expect(bar?.textContent).toContain(label)
  })

  test('Add creates a knot and Duplicate copies the one picked, with its spring', async () => {
    const { scene, container } = await mount()
    await act(async () => button(container, 'Add')?.click())
    await settle()
    expect(scene.construction.objects()).toHaveLength(5)
    expect(root(container)?.dataset.selection).toBe('knot/5')

    // Pick knot/b by pressing where it is drawn, then copy it.
    const canvas = container.querySelector<HTMLElement>('[data-trust-surface]')
    const at = screenOf('knot/b')
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', at))
      canvas?.dispatchEvent(pointer('pointerup', at))
    })
    await settle()
    expect(root(container)?.dataset.selection).toBe('knot/b')

    await act(async () => button(container, 'Duplicate')?.click())
    await settle()
    expect(scene.construction.objects()).toHaveLength(6)
    // The copy reads what the source read: one spring, into the copy.
    const copied = scene.construction
      .connections()
      .filter((wire) => wire.to.object.id === 'knot/6')
    expect(copied).toHaveLength(1)
    expect(copied[0]!.from.object.id).toBe('knot/a')
  })

  test('Delete takes the picked knot out for good, and says so', async () => {
    const { scene, container } = await mount()
    const canvas = container.querySelector<HTMLElement>('[data-trust-surface]')
    const at = screenOf('knot/c')
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', at))
      canvas?.dispatchEvent(pointer('pointerup', at))
    })
    await settle()
    await act(async () => button(container, 'Delete')?.click())
    await settle()
    expect(scene.construction.object('knot/c')).toBeUndefined()
    expect(scene.construction.resolve('knot/c').status).toBe('deleted')
    expect(root(container)?.dataset.springs).toBe('1')
    // What changed is said once, in the projection's own words.
    const live = container.querySelector('[data-reference-live]')
    expect(live?.textContent).toContain('removed')
  })

  test('Extract saves the selection as a definition, and the scene lists it', async () => {
    const { scene, container } = await mount()
    const canvas = container.querySelector<HTMLElement>('[data-trust-surface]')
    const a = screenOf('knot/a')
    const b = screenOf('knot/b')
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', a))
      canvas?.dispatchEvent(pointer('pointerup', a))
      // Shift adds: a set is what an extract is cut from.
      canvas?.dispatchEvent(pointer('pointerdown', b, true, 2))
      canvas?.dispatchEvent(pointer('pointerup', b, true, 2))
    })
    await settle()
    expect(root(container)?.dataset.selection).toBe('knot/a,knot/b')

    await act(async () => button(container, 'Extract')?.click())
    await settle()
    expect(root(container)?.dataset.extracted).toBe('1')
    const saved = scene.construction.extracted()
    expect(saved[0]!.id).toBe('assembly/1')
    expect(saved[0]!.members.map((one) => one.id).sort()).toEqual([
      'knot/a',
      'knot/b',
    ])
    // The scene says what it saved, where the person can read it.
    const network = [...container.querySelectorAll('button')].find((one) =>
      one.textContent.startsWith('Network'),
    )
    await act(async () => network?.click())
    await settle()
    const listed = container.querySelector('[data-extracted-list]')
    expect(listed).toBeTruthy()
    expect(listed?.textContent ?? '').toContain('assembly/1')
  })

  test('a drag moves the knot it grabbed, and its springs follow', async () => {
    const { scene, container } = await mount()
    const canvas = container.querySelector<HTMLElement>('[data-trust-surface]')
    const at = screenOf('knot/b')
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', at))
      canvas?.dispatchEvent(
        pointer('pointermove', { x: at.x + 40, y: at.y + 20 }),
      )
      canvas?.dispatchEvent(
        pointer('pointerup', { x: at.x + 40, y: at.y + 20 }),
      )
    })
    await settle()
    const moved = scene.construction.state('knot/b') as {
      position: { x: number; y: number }
    }
    const before = TOY_LAYOUT.find((one) => one.id === 'knot/b')!.at
    expect(moved.position.x).toBeGreaterThan(before.x)
    // The spring that joins it is the model's own reading, not a redraw.
    const spring = scene.construction
      .connections()
      .find((wire) => wire.id === 'spring/1')!
    expect(spring.from.object.id).toBe('knot/a')
    expect(root(container)?.dataset.springs).toBe('3')
  })
})
