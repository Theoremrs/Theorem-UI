// What a Phaser scene does for a construction (TR-11/13, DR-02): the same
// interface as the three renderer, on a second engine — the model's state
// projected, the scene kept across a resize, the semantic anchors projected
// through its own camera, and the model only ever read.
//
// The game is real: Phaser boots here, with its `HEADLESS` renderer, because
// happy-dom has no WebGL context. What that leaves unproven is the rasteriser,
// not the scene, the camera or the projection — `scripts/e2e/immersive-adapters.mjs`
// draws the same scene in Chrome.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mockCanvas } from '../../../../../test/canvas'
import { Construction } from '../construction'
import { MASS_DEFINITION, massMove } from '../mass'
import { modelView, objectAnchor } from './contract'
import { PHASER_CAPABILITIES, phaserMass, phaserRenderer } from './phaser'
import type { RendererAdapter } from './contract'

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

const source = {
  kind: 'document' as const,
  documentId: 'phaser',
  position: '1',
  contentDigest: 'sha256:phaser',
}

let undoCanvas: () => void = () => {}
beforeAll(() => {
  undoCanvas = mockCanvas()
})
afterAll(() => undoCanvas())

function scene(
  places: Record<string, { x: number; y: number }> = {
    'mass/a': { x: 0, y: 0 },
  },
) {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  for (const [id, args] of Object.entries(places))
    construction.instantiate({ id, definition: MASS, args })
  return construction
}

const renderer = () =>
  phaserRenderer({
    shapes: { [MASS_DEFINITION.id]: phaserMass },
    height: 24,
    renderer: 'HEADLESS',
  })

const anchorOf = (adapter: RendererAdapter, id: string) => {
  const anchor = adapter.anchors.get(objectAnchor(id))
  if (!anchor) throw new Error(`${id} has no anchor`)
  return anchor
}

describe('a Phaser renderer as a renderer adapter', () => {
  test('resizes its viewport and keeps the scene it already had', async () => {
    const construction = scene({
      'mass/a': { x: 5, y: 0 },
      'mass/b': { x: -5, y: 0 },
    })
    const view = modelView(construction)
    const adapter = await renderer()
    const host = document.createElement('div')
    adapter.mount(host)
    adapter.resize(300, 200)
    adapter.present(view)

    const sceneId = adapter.id
    const canvas = host.querySelector('canvas')
    const drawn = adapter.drawn().map((one) => one.id)
    const narrow = anchorOf(adapter, 'mass/a').box.x

    adapter.resize(600, 200)

    // The same canvas, the same scene, the same objects: nothing reloaded.
    expect(host.querySelector('canvas')).toBe(canvas)
    expect(adapter.id).toBe(sceneId)
    expect(adapter.drawn().map((one) => one.id)).toEqual(drawn)
    // Wider and no taller: the workspace is as tall in metres, so the surface
    // shows more of it and the same metre is the same pixels.
    expect(anchorOf(adapter, 'mass/a').box.x).toBeCloseTo(
      300 + (5 * 200) / 24 - (0.25 * 200) / 24,
      4,
    )
    expect(anchorOf(adapter, 'mass/a').box.x).toBeGreaterThan(narrow)
  })

  test('projects semantic anchors through its own camera', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 0 } })
    const adapter = await renderer()
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    adapter.present(modelView(construction))

    const anchor = anchorOf(adapter, 'mass/a')
    expect(anchor.visible).toBe(true)
    expect(anchor.box.width / 2).toBeCloseTo((0.25 * 200) / 24, 4)
    expect(anchor.box.x + anchor.box.width / 2).toBeCloseTo(150, 4)
    expect(anchor.box.y + anchor.box.height / 2).toBeCloseTo(100, 4)
  })

  test('reads the model and never sets it', async () => {
    const construction = scene({ 'mass/a': { x: 1, y: 2 } })
    let writes = 0
    const dispatch = construction.dispatch.bind(construction)
    construction.dispatch = async (...args: Parameters<typeof dispatch>) => {
      writes++
      return dispatch(...args)
    }
    const view = modelView(construction)
    const adapter = await renderer()
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    adapter.present(view)
    adapter.resize(400, 200)
    adapter.pick(150, 100)
    expect(writes).toBe(0)
    expect(
      (construction.state('mass/a') as { position: unknown }).position,
    ).toEqual({
      x: 1,
      y: 2,
    })
    for (const writing of ['dispatch', 'preview', 'undo', 'relate', 'retire'])
      expect(writing in adapter).toBe(false)
  })

  test('draws each object once, by identity, and takes it out with the model', async () => {
    const construction = scene({
      'mass/a': { x: 2, y: 0 },
      'mass/b': { x: -2, y: 0 },
    })
    const adapter = await renderer()
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    adapter.present(modelView(construction))
    expect(adapter.drawn().map((one) => one.id)).toEqual(['mass/a', 'mass/b'])
    adapter.present(modelView(construction))
    expect(adapter.drawn()).toHaveLength(2)
    construction.retire('mass/b')
    adapter.present(modelView(construction))
    expect(adapter.drawn().map((one) => one.id)).toEqual(['mass/a'])
    expect(adapter.anchors.get(objectAnchor('mass/b'))).toBeUndefined()
  })

  test('picks the object under a point, and nothing where there is none', async () => {
    const construction = scene({ 'mass/a': { x: 3, y: 0 } })
    const adapter = await renderer()
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    adapter.present(modelView(construction))
    const box = anchorOf(adapter, 'mass/a').box
    expect(
      adapter.pick(box.x + box.width / 2, box.y + box.height / 2)?.id,
    ).toBe('mass/a')
    expect(adapter.pick(2, 2)).toBeUndefined()
  })

  test('advertises the same capabilities three does, and keeps no checkpoint', async () => {
    const adapter = await renderer()
    expect([...adapter.engine.capabilities].sort()).toEqual(
      [...PHASER_CAPABILITIES].sort(),
    )
    expect(adapter.engine.kind).toBe('theorem.phaser')
    expect(adapter.engine.checkpoint).toBeUndefined()
    expect(adapter.engine.capabilities).not.toContain('checkpoint')
    expect(adapter.limits.staticExport).toContain('camera')
  })

  test('disposes its game and leaves the model as it found it', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 1 } })
    const adapter = await renderer()
    const host = document.createElement('div')
    adapter.mount(host)
    adapter.resize(300, 200)
    adapter.present(modelView(construction))
    adapter.dispose()
    // Phaser tears its game down on the next frame: nothing it destroys may
    // throw, which is what waiting here lets the runner see.
    await new Promise((done) => setTimeout(done, 120))
    expect(host.querySelector('canvas')).toBeNull()
    expect(adapter.drawn()).toEqual([])
    expect(adapter.anchors.get(objectAnchor('mass/a'))).toBeUndefined()
    expect(
      (construction.state('mass/a') as { position: { y: number } }).position.y,
    ).toBe(1)
    // A second disposal is not a second teardown.
    adapter.dispose()
  })
})
