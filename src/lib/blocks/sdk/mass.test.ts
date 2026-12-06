// SOURCING: bun:test over the reference object's whole loop, through REAL
// pointer and keyboard events on a happy-dom surface (TR-01/02/03, AC-02): a
// drag, an arrow key and an agent call reach the same semantic operation and
// give the same domain value; one drag is one undo; Escape, a lost focus and a
// removed surface leave nothing behind.
import { afterEach, describe, expect, test } from 'bun:test'
import { startScene } from '../../../stories/fixtures/immersive-artifact'
import type { RunningScene } from '../../../stories/fixtures/immersive-artifact'
import { MASS_BOUNDS } from './mass'

const surfaces: Array<HTMLElement> = []

afterEach(() => {
  for (const surface of surfaces.splice(0)) surface.remove()
})

/** A surface on the page, with the capture a real element has. */
function aSurface() {
  const element = document.createElement('div')
  const held = { captured: 0, released: 0 }
  element.setPointerCapture = () => void (held.captured += 1)
  element.releasePointerCapture = () => void (held.released += 1)
  document.body.append(element)
  surfaces.push(element)
  return { element, held }
}

const pointer = (type: string, at: { x: number; y: number }, pointerId = 1) =>
  new PointerEvent(type, {
    clientX: at.x,
    clientY: at.y,
    pointerId,
    button: 0,
    bubbles: true,
    cancelable: true,
  })

const mass = (scene: RunningScene) => scene.state().position

describe('a mass reached three ways (TR-01, TR-02)', () => {
  test('a pointer drag, an arrow key and an agent call make the same move', async () => {
    // The same move, from the same place, by each entry.
    const byPointer = startScene()
    const { element, held } = aSurface()
    const drag = byPointer.drag(element)
    element.dispatchEvent(pointer('pointerdown', { x: 0, y: 0 }))
    element.dispatchEvent(pointer('pointermove', { x: 100, y: 0 }))
    element.dispatchEvent(pointer('pointerup', { x: 100, y: 0 }))
    await drag.settled()
    expect(held).toEqual({ captured: 1, released: 1 })
    expect(mass(byPointer)).toEqual({ x: 1, y: 0 })

    const byKey = startScene()
    const keys = byKey.keys()
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }),
    )
    await keys.settled()
    expect(mass(byKey)).toEqual({ x: 1, y: 0 })

    const byAgent = startScene()
    const receipt = await byAgent.construction.dispatch('mass.move', {
      target: {
        id: byAgent.id,
        definition: byAgent.construction.object(byAgent.id)!.definition,
      },
      args: { x: 1, y: 0 },
      entry: 'agent',
    })
    expect(receipt.outcome).toBe('accepted')
    expect(mass(byAgent)).toEqual({ x: 1, y: 0 })

    // One operation, one meaning, three entries: equal domain values and equal
    // digests of what changed.
    for (const scene of [byPointer, byKey, byAgent])
      expect(await scene.construction.objectDigest(scene.id)).toBe(
        await byPointer.construction.objectDigest(byPointer.id),
      )
    expect(mass(byPointer)).toEqual(mass(byKey))
    expect(mass(byKey)).toEqual(mass(byAgent))
    drag.stop()
    keys.stop()
  })

  test('out of range is refused through the pointer and the key alike, and nothing moves', async () => {
    const scene = startScene()
    const { element } = aSurface()
    const drag = scene.drag(element)
    element.dispatchEvent(pointer('pointerdown', { x: 0, y: 0 }))
    // A drag far outside the workspace: the preview is refused…
    element.dispatchEvent(pointer('pointermove', { x: 5000, y: 0 }))
    await drag.settled()
    expect(mass(scene)).toEqual({ x: 0, y: 0 })
    element.dispatchEvent(pointer('pointerup', { x: 5000, y: 0 }))
    await drag.settled()
    // …and letting go there commits the place that was allowed: where it was.
    expect(mass(scene)).toEqual({ x: 0, y: 0 })
    drag.stop()

    const keys = scene.keys()
    for (let press = 0; press < 11; press += 1)
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }),
      )
    await keys.settled()
    // Ten metres is the bound: the eleventh press moves nothing.
    expect(mass(scene)).toEqual({ x: MASS_BOUNDS, y: 0 })
    keys.stop()
  })

  test('one drag is one undoable edit, and undo gives the prior place back', async () => {
    const scene = startScene()
    const { element } = aSurface()
    const drag = scene.drag(element)
    element.dispatchEvent(pointer('pointerdown', { x: 0, y: 0 }))
    for (const x of [10, 40, 70, 100])
      element.dispatchEvent(pointer('pointermove', { x, y: 0 }))
    element.dispatchEvent(pointer('pointerup', { x: 100, y: 0 }))
    await drag.settled()
    expect(mass(scene)).toEqual({ x: 1, y: 0 })
    expect((await scene.construction.revisions()).construction).toBe('1')
    // One undo brings the whole drag back; there is no second step to take.
    expect(scene.construction.undo()).toMatchObject({
      operation: { name: 'mass.move' },
    })
    expect(mass(scene)).toEqual({ x: 0, y: 0 })
    expect(scene.construction.undo()).toBeUndefined()
    drag.stop()
  })

  test('Escape, a lost focus and a removed surface each end the drag with no capture kept', async () => {
    const ways = [
      {
        name: 'escape',
        end: (_element: HTMLElement) =>
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      },
      {
        name: 'focus-lost',
        end: () => window.dispatchEvent(new Event('blur')),
      },
      {
        name: 'surface-removed',
        end: (element: HTMLElement) => {
          element.remove()
          element.dispatchEvent(pointer('pointermove', { x: 80, y: 0 }))
        },
      },
    ] as const
    for (const way of ways) {
      const scene = startScene()
      const { element, held } = aSurface()
      const drag = scene.drag(element)
      element.dispatchEvent(pointer('pointerdown', { x: 0, y: 0 }))
      element.dispatchEvent(pointer('pointermove', { x: 80, y: 0 }))
      await drag.settled()
      way.end(element)
      await drag.settled()
      // Letting go after the cancellation commits nothing at all.
      element.dispatchEvent(pointer('pointerup', { x: 80, y: 0 }))
      await drag.settled()
      expect([way.name, held.captured, held.released]).toEqual([way.name, 1, 1])
      expect([way.name, mass(scene)]).toEqual([way.name, { x: 0, y: 0 }])
      expect([way.name, scene.construction.undo()]).toEqual([
        way.name,
        undefined,
      ])
      drag.stop()
    }
  })

  test('a press that is not on the mass starts no gesture', async () => {
    const scene = startScene()
    const { element, held } = aSurface()
    const drag = scene.drag(element)
    // The mass is at the origin; a pointer 3 m away is not on it.
    element.dispatchEvent(pointer('pointerdown', { x: 300, y: 0 }))
    element.dispatchEvent(pointer('pointermove', { x: 400, y: 0 }))
    element.dispatchEvent(pointer('pointerup', { x: 400, y: 0 }))
    await drag.settled()
    expect(held).toEqual({ captured: 0, released: 0 })
    expect(mass(scene)).toEqual({ x: 0, y: 0 })
    drag.stop()
  })

  test('an agent call during a drag supersedes the drag, not the person', async () => {
    const scene = startScene()
    const { element } = aSurface()
    const drag = scene.drag(element)
    element.dispatchEvent(pointer('pointerdown', { x: 0, y: 0 }))
    element.dispatchEvent(pointer('pointermove', { x: 200, y: 0 }))
    await drag.settled()
    await scene.construction.dispatch('mass.move', {
      target: {
        id: scene.id,
        definition: scene.construction.object(scene.id)!.definition,
      },
      args: { x: -3, y: 2 },
      entry: 'agent',
    })
    element.dispatchEvent(pointer('pointerup', { x: 200, y: 0 }))
    await drag.settled()
    expect(mass(scene)).toEqual({ x: -3, y: 2 })
    drag.stop()
  })

  test('a drag stopped by its owner leaves no listener behind', async () => {
    const scene = startScene()
    const { element, held } = aSurface()
    const drag = scene.drag(element)
    element.dispatchEvent(pointer('pointerdown', { x: 0, y: 0 }))
    element.dispatchEvent(pointer('pointermove', { x: 50, y: 0 }))
    await drag.settled()
    drag.stop()
    await drag.settled()
    expect(held.released).toBe(1)
    element.dispatchEvent(pointer('pointerup', { x: 50, y: 0 }))
    element.dispatchEvent(pointer('pointermove', { x: 90, y: 0 }))
    await drag.settled()
    expect(mass(scene)).toEqual({ x: 0, y: 0 })
  })
})
