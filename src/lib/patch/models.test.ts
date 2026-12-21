import { invalidateCanvasViewportOwner } from '@/lib/canvas/scoped-views'
import { describe, expect, test } from 'bun:test'
import { kindForName, kindLabel, previewKind } from './kinds'
import {
  HOME_TURN,
  TURN_PER_PIXEL,
  drawableModel,
  layerResources,
  offerLayer,
  layerRenderer,
  pickFenced,
  readTurn,
  sameTurn,
  turned,
} from './models'
import type { Turn } from './models'
import type { Item } from './types'

const ref = (kind: string, uri: string, name?: string): Item => ({
  kind,
  body: { at: 'ref', uri },
  ...(name ? { meta: { name } } : {}),
})

/** Where `turn` puts the point `p`. */
function carry(turn: Turn, p: [number, number, number]) {
  const [x, y, z, w] = turn
  const [px, py, pz] = p
  // v' = v + 2w(q x v) + 2 q x (q x v)
  const cx = y * pz - z * py
  const cy = z * px - x * pz
  const cz = x * py - y * px
  return [
    px + 2 * (w * cx + y * cz - z * cy),
    py + 2 * (w * cy + z * cx - x * cz),
    pz + 2 * (w * cz + x * cy - y * cx),
  ]
}

describe('which items are drawn as 3D models', () => {
  test('a stored model in a format the canvas reads is drawn', () => {
    expect(drawableModel(ref('model/gltf-binary', 'asset:sha256:abc'))).toEqual({
      url: '/api/media/v1/assets/asset%3Asha256%3Aabc',
      format: 'gltf',
    })
    expect(drawableModel(ref('model/stl', 'https://example.test/a.stl'))?.format).toBe('stl')
    expect(drawableModel(ref('MODEL/OBJ', 'blob:x'))?.format).toBe('obj')
    expect(drawableModel(ref('model/ply', 'blob:x'))?.format).toBe('ply')
  })

  test('a kind that says nothing is read from the file name', () => {
    expect(
      drawableModel(ref('application/octet-stream', 'blob:x', 'bracket.STL'))?.format,
    ).toBe('stl')
    // A kind that does say something is believed over the name.
    expect(drawableModel(ref('image/png', 'blob:x', 'bracket.stl'))).toBeUndefined()
  })

  test('what cannot be drawn is not a model here', () => {
    // No reader for the format: it stays a named file.
    expect(drawableModel(ref('model/step', 'asset:sha256:abc', 'part.step'))).toBeUndefined()
    // Nothing the browser can load.
    expect(drawableModel(ref('model/stl', 'file:///part.stl'))).toBeUndefined()
    // Not a reference at all.
    expect(
      drawableModel({ kind: 'model/obj', body: { at: 'inline', value: 'v 0 0 0' } }),
    ).toBeUndefined()
    expect(drawableModel(ref('image/png', 'asset:sha256:abc'))).toBeUndefined()
  })

  test('3D files are named and previewed as models', () => {
    expect(kindForName('Spool.GLB')).toBe('model/gltf-binary')
    expect(kindForName('part.stp')).toBe('model/step')
    expect(kindForName('notes')).toBeUndefined()
    expect(kindForName('archive.zip')).toBeUndefined()
    expect(previewKind(ref('model/stl', 'asset:sha256:abc'))).toBe('model')
    expect(kindLabel('model/stl')).toBe('3D model')
  })
})

describe('turning a model', () => {
  test('the first view shows the front, the right side and the top', () => {
    // Toward the viewer is +z. Each of the three faces leans toward the viewer.
    expect(carry(HOME_TURN, [0, 0, 1])[2]).toBeGreaterThan(0)
    expect(carry(HOME_TURN, [1, 0, 0])[2]).toBeGreaterThan(0)
    expect(carry(HOME_TURN, [0, 1, 0])[2]).toBeGreaterThan(0)
  })

  test('the model follows the pointer', () => {
    const still: Turn = [0, 0, 0, 1]
    // Dragged right, the point facing the viewer goes right; dragged down, it goes down.
    expect(carry(turned(still, 40, 0), [0, 0, 1])[0]).toBeGreaterThan(0)
    expect(carry(turned(still, 0, 40), [0, 0, 1])[1]).toBeLessThan(0)
    // A drag of a quarter turn's length is a quarter turn.
    const quarter = turned(still, Math.PI / 2 / TURN_PER_PIXEL, 0)
    const [x, , z] = carry(quarter, [0, 0, 1])
    expect(x).toBeCloseTo(1, 2)
    expect(z).toBeCloseTo(0, 2)
  })

  test('a turn stays a turn however long it is dragged', () => {
    let turn: Turn = HOME_TURN
    for (let step = 0; step < 500; step++) turn = turned(turn, 7, -3)
    expect(Math.hypot(...turn)).toBeCloseTo(1, 3)
    // No drag is no turn.
    expect(sameTurn(turned(HOME_TURN, 0, 0), HOME_TURN)).toBe(true)
  })

  test('a kept turn is read back, and anything else is the first view', () => {
    const kept = turned(HOME_TURN, 30, 12)
    expect(sameTurn(readTurn([...kept]), kept)).toBe(true)
    expect(readTurn(undefined)).toBe(HOME_TURN)
    expect(readTurn([0, 0, 0, 0])).toBe(HOME_TURN)
    expect(readTurn([1, 2, 3])).toBe(HOME_TURN)
    expect(readTurn(['a', 0, 0, 1])).toBe(HOME_TURN)
    expect(readTurn([0, 0, 0, Number.NaN])).toBe(HOME_TURN)
    // A turn that is not of unit length is made one.
    expect(readTurn([0, 0, 0, 4])).toEqual([0, 0, 0, 1])
  })
})

describe('the layers a page holds', () => {
  test('what a layer still holds when it goes is counted, not forgotten', () => {
    const before = layerResources()
    let held = { renderers: 1, geometries: 6, textures: 3, programs: 9 }
    const withdraw = offerLayer({
      frame: () => undefined,
      pick: () => ({ outcome: 'refused', code: 'no_frame' }),
      renderer: () => 'webgl2',
      resources: () => held,
      pending: () => [],
    })
    expect(layerResources().geometries).toBe(before.geometries + 6)
    // It let go of everything but one texture before it went.
    held = { renderers: 0, geometries: 0, textures: 1, programs: 0 }
    withdraw()
    withdraw()
    expect(layerResources()).toEqual({ ...before, textures: before.textures + 1 })
  })
})

test('a previous epoch cannot expose a cached world layer or answer a pick', () => {
  const viewId = 'patch-view:shared'
  const withdraw = offerLayer({
    viewId,
    frame: () => undefined,
    pick: () => ({ outcome: 'refused', code: 'no_frame' }),
    renderer: () => 'webgl2',
    resources: () => ({ renderers: 0, geometries: 0, textures: 0, programs: 0 }),
    pending: () => [],
  })
  try {
    expect(layerRenderer(viewId)).toBe('webgl2')
    invalidateCanvasViewportOwner()
    expect(layerRenderer(viewId)).toBeUndefined()
    expect(pickFenced(viewId, 0, 0, { frameId: 'old' })).toEqual({
      outcome: 'refused',
      code: 'no_frame',
    })
  } finally {
    withdraw()
  }
})
