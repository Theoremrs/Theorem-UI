// One object, two renderers (TR-11): the same identity, the same anchor and the
// same screen position, because each renderer projects the model through its own
// camera in the model's own metres. Nothing about the object changes when the
// renderer does: its identity, its state and the operations it offers are the
// construction's.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mockCanvas } from '../../../../../test/canvas'
import { Construction } from '../construction'
import { MASS_DEFINITION, massMove } from '../mass'
import { modelView, objectAnchor } from './contract'
import { PHASER_ENGINE, phaserMass, phaserRenderer } from './phaser'
import { THREE_ENGINE, threeMass, threeRenderer } from './three'
import type { RendererAdapter } from './contract'
import type { ThreeSurface } from './three'

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

const source = {
  kind: 'document' as const,
  documentId: 'renderers',
  position: '1',
  contentDigest: 'sha256:renderers',
}

let undoCanvas: () => void = () => {}
beforeAll(() => {
  undoCanvas = mockCanvas()
})
afterAll(() => undoCanvas())

/** Three's pixels, made without a GL context: the scene and camera are three's. */
function surface(): ThreeSurface {
  const canvas = document.createElement('canvas')
  return {
    domElement: canvas,
    setSize: (width, height) => {
      canvas.width = width
      canvas.height = height
    },
    setPixelRatio: () => {},
    render: () => {},
    dispose: () => {},
  }
}

const centre = (adapter: RendererAdapter, id: string) => {
  const anchor = adapter.anchors.get(objectAnchor(id))
  if (!anchor) throw new Error(`${id} has no anchor`)
  return {
    x: anchor.box.x + anchor.box.width / 2,
    y: anchor.box.y + anchor.box.height / 2,
    radius: anchor.box.width / 2,
  }
}

describe('one object, two renderers', () => {
  test('draws the same object at the same place, by the same identity', async () => {
    const construction = new Construction({
      definitions: [MASS_DEFINITION],
      source,
    })
    construction.define(massMove)
    construction.instantiate({
      id: 'mass/a',
      definition: MASS,
      args: { x: 3, y: -2 },
    })
    const view = modelView(construction)

    const withThree = threeRenderer({
      shapes: { [MASS_DEFINITION.id]: threeMass },
      height: 24,
      surface,
    })
    withThree.mount(document.createElement('div'))
    withThree.resize(300, 200)
    withThree.present(view)

    const withPhaser = await phaserRenderer({
      shapes: { [MASS_DEFINITION.id]: phaserMass },
      height: 24,
      renderer: 'HEADLESS',
    })
    withPhaser.mount(document.createElement('div'))
    withPhaser.resize(300, 200)
    withPhaser.present(view)

    // Two engines, two cameras, one answer: the same metre is the same pixel.
    const a = centre(withThree, 'mass/a')
    const b = centre(withPhaser, 'mass/a')
    expect(a.x).toBeCloseTo(150 + (3 * 200) / 24, 4)
    expect(a.y).toBeCloseTo(100 + (2 * 200) / 24, 4)
    expect(b.x).toBeCloseTo(a.x, 6)
    expect(b.y).toBeCloseTo(a.y, 6)
    expect(b.radius).toBeCloseTo(a.radius, 6)

    // The identity is the object's, not the renderer's, in both.
    expect(withThree.drawn().map((one) => one.id)).toEqual(['mass/a'])
    expect(withPhaser.drawn().map((one) => one.id)).toEqual(['mass/a'])
    expect(withThree.engine.kind).not.toBe(withPhaser.engine.kind)
    expect(withThree.engine.kind).toBe(THREE_ENGINE.kind)
    expect(withPhaser.engine.kind).toBe(PHASER_ENGINE.kind)
    // The operations the object offers are the construction's, so neither
    // renderer carries any.
    for (const adapter of [withThree, withPhaser]) {
      expect('dispatch' in adapter).toBe(false)
      expect('present' in adapter).toBe(true)
    }

    withThree.dispose()
    withPhaser.dispose()
    await new Promise((done) => setTimeout(done, 120))
  })
})
