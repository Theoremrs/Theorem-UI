// SOURCING: bun:test over the rendered reference construction (TR-05/TR-20/
// TR-22): the landscape fills the column, the iterate is a semantic node a
// pointer drag moves and a key can reach, the dock's few controls are there, and
// a drag is recorded in the run as an input rather than as an edit. happy-dom
// has no layout, so the stage's box and the canvas's context are stubbed the way
// `stage.test.tsx` stubs them; the browser run is what a screenshot needs.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { GradientDescentScene } from './reference-gradient-descent'
import { DESCENT_PLACE, startDescent } from './reference/descent-scene'

const FRAME = new DOMRect(0, 0, 400, 400)

let measured: ReturnType<typeof spyOn> | undefined
// Restored after each test: a canvas stub left on the prototype breaks every
// later file in the same `bun test` process that draws or measures text.
let drawn: ReturnType<typeof spyOn> | undefined

/** Every element measures as the frame, and the canvas answers a context. */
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

const pointer = (type: string, at: { x: number; y: number }, pointerId = 1) =>
  new PointerEvent(type, {
    clientX: at.x,
    clientY: at.y,
    pointerId,
    button: 0,
    bubbles: true,
    cancelable: true,
  })

const settle = async () =>
  act(async () => new Promise((resolve) => setTimeout(resolve, 30)))

describe('the gradient-descent reference construction', () => {
  test('draws the landscape as the column, with its iterate as a semantic node', async () => {
    surfaces()
    const scene = startDescent()
    const { container } = await render(<GradientDescentScene scene={scene} />)
    await waitFor(() => container.querySelector('[data-descent-surface]'))
    await settle()

    const surface = container.querySelector<HTMLElement>(
      '[data-descent-surface]',
    )
    expect(surface).toBeTruthy()
    // The picture is the stage's whole box: no card, no inset frame.
    expect(surface?.style.width).toBe('100%')
    expect(surface?.style.height).toBe('100%')

    const node = container.querySelector<HTMLElement>(
      '[data-object-id="descent/point"]',
    )
    expect(node?.getAttribute('role')).toBe('figure')
    expect(node?.getAttribute('aria-roledescription')).toBe('step point')
    expect(node?.getAttribute('aria-label')).toBe('Step point')
    expect(node?.getAttribute('aria-valuetext')).toContain('\u03b8\u2081')
    expect(node?.tabIndex).toBe(0)

    // The run's first moment is a record, not a guess.
    expect(scene.run.observations().length).toBe(1)
  })

  test('a drag moves the iterate and is recorded as an input of the run', async () => {
    surfaces()
    const scene = startDescent()
    const { container } = await render(<GradientDescentScene scene={scene} />)
    await waitFor(() => container.querySelector('[data-descent-surface]'))
    await settle()

    const canvas = container.querySelector<HTMLElement>(
      '[data-descent-surface]',
    )
    // The iterate starts up and to the left of the minimum; the mapper puts it
    // at 63.7 px a unit from the middle of a 400 px stage.
    const before = scene.construction.state('descent/point') as {
      x: number
      y: number
    }
    await act(async () => {
      canvas?.dispatchEvent(pointer('pointerdown', { x: 92, y: 114 }))
      canvas?.dispatchEvent(pointer('pointermove', { x: 200, y: 200 }))
      canvas?.dispatchEvent(pointer('pointerup', { x: 200, y: 200 }))
    })
    await settle()

    const after = scene.construction.state('descent/point') as {
      x: number
      y: number
    }
    expect(after.x).not.toBe(before.x)
    // The press was on the iterate, so it was a drag of it, not a new point.
    expect(Math.abs(after.x)).toBeLessThan(Math.abs(before.x) + 0.2)
    expect(scene.run.interventions().length).toBe(1)
    expect(scene.run.interventions()[0]!.point).toEqual([after.x, after.y])

    // What changed is said once, in the scene's own words.
    const live = container.querySelector('[data-reference-live]')
    await waitFor(() => {
      if (!live?.textContent) throw new Error('nothing was announced')
      return live
    })
    expect(live?.textContent).toContain('Step point')
  })

  test('the dock holds the few controls, and a step is written to the model', async () => {
    surfaces()
    const scene = startDescent()
    const { container } = await render(<GradientDescentScene scene={scene} />)
    await waitFor(() => container.querySelector('[data-descent-surface]'))
    await settle()

    const bar = container.querySelector('[data-slot="dock-bar"]')
    expect(bar?.textContent).toContain('Play')
    expect(bar?.textContent).toContain('Reset')
    expect(bar?.textContent).toContain('Loss chart')
    expect(bar?.textContent).toContain('Parameters')

    const before = scene.construction.object('descent/point')!.revision
    const step = [...(bar?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Step',
    )
    await act(async () => step?.click())
    await settle()

    expect(scene.construction.object('descent/point')!.revision).not.toBe(
      before,
    )
    expect(scene.run.observations().length).toBe(2)
    // The step went through the scene's one operation, as a drag does.
    expect(scene.construction.describe(DESCENT_PLACE)?.effect).toBe(
      'intervention',
    )
  })
})
