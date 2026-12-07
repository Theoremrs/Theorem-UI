// What a three scene does for a construction (TR-11/13, DR-02): it projects the
// model's state, it resizes without reloading its scene, it projects the
// semantic anchors annotations point at, and it reads the model — the renderer is
// handed a `ModelView` and has no state setter to call.
//
// The pixels are the one thing a headless host replaces (`ThreeSurface`): the
// scene graph, the camera, the frustum and the projection below are three's own.
import { describe, expect, test } from 'bun:test'
import { Construction } from '../construction'
import { MASS_DEFINITION, massMove } from '../mass'
import { Refused } from '../refusal'
import { modelView, objectAnchor } from './contract'
import type { ModelView } from './contract'
import { THREE_CAPABILITIES, threeMass, threeRenderer } from './three'
import type { ThreeSurface } from './three'

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

const source = {
  kind: 'document' as const,
  documentId: 'three',
  position: '1',
  contentDigest: 'sha256:three',
}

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

/** The pixels, recorded: what the surface was asked to do, and with what. */
function surface() {
  const canvas = document.createElement('canvas')
  const sizes: Array<[number, number]> = []
  let renders = 0
  let disposed = false
  const made: ThreeSurface = {
    domElement: canvas,
    setSize: (width, height) => {
      sizes.push([width, height])
      canvas.width = width
      canvas.height = height
    },
    setPixelRatio: () => {},
    render: () => {
      renders++
    },
    dispose: () => {
      disposed = true
    },
  }
  return {
    made,
    canvas,
    sizes,
    renders: () => renders,
    disposed: () => disposed,
  }
}

function renderer() {
  const pixels = surface()
  let made = 0
  const adapter = threeRenderer({
    shapes: { [MASS_DEFINITION.id]: threeMass },
    // 24 m tall, the workspace the mass moves in with room around it.
    height: 24,
    surface: () => {
      made++
      return pixels.made
    },
  })
  return { adapter, pixels, surfaces: () => made }
}

const centred = (anchor: ReturnType<typeof bestAnchor>) =>
  anchor.box.x + anchor.box.width / 2

function bestAnchor(
  adapter: ReturnType<typeof renderer>['adapter'],
  id: string,
) {
  const anchor = adapter.anchors.get(objectAnchor(id))
  if (!anchor) throw new Error(`${id} has no anchor`)
  return anchor
}

describe('a three renderer as a renderer adapter', () => {
  test('resizes its viewport and keeps the scene it already had', () => {
    const construction = scene({
      'mass/a': { x: 5, y: 0 },
      'mass/b': { x: -5, y: 0 },
    })
    const view = modelView(construction)
    const { adapter, pixels, surfaces } = renderer()
    const host = document.createElement('div')
    adapter.mount(host)
    adapter.resize(300, 200)
    adapter.present(view)

    const sceneId = adapter.id
    const drawn = adapter.drawn().map((one) => one.id)
    const canvas = pixels.canvas
    const narrow = centred(bestAnchor(adapter, 'mass/a'))
    // 24 m tall over 200 px is 8.333 px a metre: x = 5 m stands at 300/2 + 5 * 8.333.
    expect(narrow).toBeCloseTo(150 + (5 * 200) / 24, 4)
    const drawnOnce = pixels.renders()

    // Wider and no taller: the workspace is as tall in metres, so the surface
    // shows more of it, and the same metre is the same pixels.
    adapter.resize(600, 200)

    // The same surface, the same scene, the same objects: nothing reloaded.
    expect(pixels.canvas).toBe(canvas)
    expect(surfaces()).toBe(1)
    expect(adapter.id).toBe(sceneId)
    expect(adapter.drawn().map((one) => one.id)).toEqual(drawn)
    expect(pixels.sizes).toEqual([
      [300, 200],
      [600, 200],
    ])
    // A resized surface is a cleared one, so what it was drawing is drawn again —
    // from the scene it kept, not from a rebuilt one.
    expect(pixels.renders()).toBeGreaterThan(drawnOnce)
    // What changed is the frustum: the wider surface reaches further out, so the
    // same metre stands further right.
    expect(centred(bestAnchor(adapter, 'mass/a'))).toBeCloseTo(
      300 + (5 * 200) / 24,
      4,
    )
    expect(centred(bestAnchor(adapter, 'mass/a'))).toBeGreaterThan(narrow)
    // The scene is still drawn from the same model, so its anchors stand where
    // the model puts them, at the new size.
    expect(bestAnchor(adapter, 'mass/b').box.x).toBeLessThan(300)
  })

  test("projects semantic anchors through its camera, in the model's own metres", () => {
    const construction = scene({ 'mass/a': { x: 0, y: 0 } })
    const { adapter } = renderer()
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    adapter.present(modelView(construction))

    // 200 px over 24 m is 8.333 px a metre; the mass's 0.25 m radius is 2.08 px.
    const anchor = bestAnchor(adapter, 'mass/a')
    expect(anchor.visible).toBe(true)
    expect(anchor.box.width / 2).toBeCloseTo((0.25 * 200) / 24, 4)
    expect(anchor.box.x + anchor.box.width / 2).toBeCloseTo(150, 4)
    expect(anchor.box.y + anchor.box.height / 2).toBeCloseTo(100, 4)
    // The anchor's name is the object's identity: an annotation written here
    // points at that object, not at a node in this scene.
    expect(objectAnchor('mass/a')).toBe('object:mass/a')
  })

  test('reads the model and never sets it', () => {
    const construction = scene({ 'mass/a': { x: 1, y: 2 } })
    let writes = 0
    const dispatch = construction.dispatch.bind(construction)
    construction.dispatch = async (...args: Parameters<typeof dispatch>) => {
      writes++
      return dispatch(...args)
    }
    const view = modelView(construction)
    const { adapter } = renderer()
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    adapter.present(view)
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
    // The view an adapter is given carries no way to write, not merely no
    // convention of writing.
    expect(Object.keys(view).sort()).toEqual([
      'definition',
      'object',
      'objects',
      'revision',
      'state',
      'subscribe',
    ])
    for (const writing of ['dispatch', 'preview', 'undo', 'relate', 'retire'])
      expect(writing in adapter).toBe(false)
  })

  test('draws each object once, by identity, and takes it out with the model', () => {
    const construction = scene({
      'mass/a': { x: 2, y: 0 },
      'mass/b': { x: -2, y: 0 },
    })
    const { adapter } = renderer()
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    adapter.present(modelView(construction))
    const before = adapter.drawn()
    expect(before.map((one) => one.id)).toEqual(['mass/a', 'mass/b'])

    adapter.present(modelView(construction))
    expect(adapter.drawn()).toHaveLength(2)

    construction.retire('mass/b')
    adapter.present(modelView(construction))
    expect(adapter.drawn().map((one) => one.id)).toEqual(['mass/a'])
    expect(adapter.anchors.get(objectAnchor('mass/b'))).toBeUndefined()
  })

  test('picks the object under a point, and nothing where there is none', () => {
    const construction = scene({ 'mass/a': { x: 3, y: 0 } })
    const { adapter } = renderer()
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    adapter.present(modelView(construction))
    const box = bestAnchor(adapter, 'mass/a').box
    expect(
      adapter.pick(box.x + box.width / 2, box.y + box.height / 2)?.id,
    ).toBe('mass/a')
    expect(adapter.pick(2, 2)).toBeUndefined()
  })

  test('advertises the capabilities it keeps, and refuses the ones it does not', () => {
    const { adapter } = renderer()
    expect([...adapter.engine.capabilities].sort()).toEqual(
      [...THREE_CAPABILITIES].sort(),
    )
    // A renderer keeps no engine state to resume from, and says so by claiming
    // neither capability and naming no checkpoint codec.
    expect(adapter.engine.capabilities).not.toContain('checkpoint')
    expect(adapter.engine.capabilities).not.toContain('restore')
    expect(adapter.engine.checkpoint).toBeUndefined()
    // What a static export loses is declared, not implied.
    expect(adapter.limits.sessionOnly).toEqual([
      'x-resize',
      'x-anchors',
      'x-pick',
    ])
    expect(adapter.limits.staticExport).toContain('camera')
    // Resizing before it is mounted is a refusal, not a silent no-op.
    expect(() => adapter.resize(10, 10)).toThrow(Refused)
  })

  test('disposes its surface and leaves the model as it found it', () => {
    const construction = scene({ 'mass/a': { x: 0, y: 1 } })
    const { adapter, pixels } = renderer()
    const host = document.createElement('div')
    adapter.mount(host)
    adapter.resize(300, 200)
    adapter.present(modelView(construction))
    adapter.dispose()
    expect(pixels.disposed()).toBe(true)
    expect(host.querySelector('canvas')).toBeNull()
    expect(adapter.drawn()).toEqual([])
    expect(adapter.anchors.get(objectAnchor('mass/a'))).toBeUndefined()
    // Disposal never destroys the only domain state: the model still holds it.
    expect(
      (construction.state('mass/a') as { position: { y: number } }).position.y,
    ).toBe(1)
  })

  test('refuses a definition it has no shape for, rather than drawing it as something else', () => {
    const construction = scene()
    const adapter = threeRenderer({ shapes: {}, surface: () => surface().made })
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    expect(() => adapter.present(modelView(construction))).toThrow(/no shape/)
  })

  test("a view that is one object is not a place to hang two renderers' state", () => {
    const construction = scene()
    const view: ModelView = modelView(construction)
    const { adapter } = renderer()
    adapter.mount(document.createElement('div'))
    adapter.resize(300, 200)
    adapter.present(view)
    // The adapter holds the projection, never the model: what it reads twice is
    // read from the view, and the view is the construction's own read.
    expect(view.revision).toBe(construction.revision)
  })
})
