import { beforeAll, describe, expect, test } from 'bun:test'
import { ensureCadrsWasm } from '@/lib/spatial-xanadu/cadrs-wasm'
import * as wasm from '@/spatial-wasm/theorem_spatial_cadrs'
import { PART_KIND, partKey, partWithValue, readPart, scriptKey, withPart } from './part'
import type { Part, PartCadrs } from './part'
import { cadrsBlobs, cadrsOf, cadrsSolidWith } from './part-cadrs'
import type { CadrsBridge } from './part-cadrs'
import type { Item } from './types'

const BLOCK: Part = {
  script: `function(context is Context, definition) {
    fCuboid(context, makeId("block"), {
      "corner1" : vector(0, 0, 0) * meter,
      "corner2" : vector(definition.width, definition.depth, definition.height)
    });
  }`,
  parameters: [
    { name: 'width', kind: 'length', value: 40 },
    { name: 'depth', kind: 'length', value: 20 },
    { name: 'height', kind: 'length', value: 10 },
  ],
}

const kernel = () => ({ step: wasm.cadrs_featurescript_step, read: wasm.cadrs_read_step_json })

/**
 * The bridge as the CADrs app's document code answers it, standing in for the module
 * cadrs-app/build.sh makes: a document that only imports, whose parts are the import.
 */
function importingBridge(): CadrsBridge & { rebased: number } {
  const made: CadrsBridge & { rebased: number } = {
    rebased: 0,
    new_document: (_name, step) => ({ id: 'doc', document: 'imports', blobs: [['a.step', step]] }),
    rebase: (document, _blobs, step) => {
      made.rebased += 1
      return { id: 'doc', document, blobs: [['b.step', step]] }
    },
    export_step: (_document, blobs) => blobs[0]![1],
  }
  return made
}

beforeAll(async () => {
  expect(await ensureCadrsWasm()).toBe(true)
})

describe('a part opened in CADrs', () => {
  test('keeps its document on the item, and its key follows the document', () => {
    const cadrs: PartCadrs = {
      document: '(version: 5)',
      blobs: [{ name: 'abc.step', data: 'AQID' }],
      step: 'BAUG',
      base: scriptKey(BLOCK),
    }
    const item: Item = withPart({ kind: PART_KIND, body: { at: 'inline', value: '' } }, { ...BLOCK, cadrs })
    const read = readPart(item)
    expect(read?.cadrs).toEqual(cadrs)
    expect(cadrsBlobs(cadrs)).toEqual([['abc.step', new Uint8Array([1, 2, 3])]])
    expect(scriptKey(read!)).toBe(scriptKey(BLOCK))
    expect(partKey(read!)).not.toBe(partKey(BLOCK))
    expect(partKey({ ...read!, cadrs: { ...cadrs, step: 'BAUH' } })).not.toBe(partKey(read!))
    // Not every field is a document: a broken one is no CADrs part.
    const broken = withPart(item, BLOCK)
    broken.body = { at: 'inline', value: { script: BLOCK.script, parameters: [], cadrs: { blobs: [] } } }
    expect(readPart(broken)?.cadrs).toBeUndefined()
  })

  test('a save becomes the part kept, with the base it was made from', () => {
    const saved = cadrsOf(
      { document: 'doc', blobs: [['h.step', new Uint8Array([9])]], step: new Uint8Array([7, 7]), problem: null },
      'part:x',
    )
    expect(saved).toEqual({ document: 'doc', blobs: [{ name: 'h.step', data: 'CQ==' }], step: 'Bwc=', base: 'part:x' })
    expect(cadrsOf({ document: 'doc', blobs: [], step: null, problem: 'no parts' }, 'b').problem).toBe('no parts')
  })

  test('shows the parts the app saved while its parameters are the ones it was made from', async () => {
    const step = wasm.cadrs_featurescript_step(JSON.stringify({ script: BLOCK.script, parameters: BLOCK.parameters }))
    const bridge = importingBridge()
    const part = { ...BLOCK, cadrs: cadrsOf({ document: 'imports', blobs: [], step }, scriptKey(BLOCK)) }
    const solid = await cadrsSolidWith(kernel(), part, undefined, async () => bridge)
    expect(solid.problem).toBeNull()
    expect(solid.bodies).toHaveLength(1)
    expect(solid.bodies[0]!.volume).toBeCloseTo(8000, 3)
    expect(solid.handles).toEqual([])
    expect(bridge.rebased).toBe(0)
  })

  test('rebuilds its document on the script run again when a parameter changes', async () => {
    const step = wasm.cadrs_featurescript_step(JSON.stringify({ script: BLOCK.script, parameters: BLOCK.parameters }))
    const bridge = importingBridge()
    const part = { ...BLOCK, cadrs: cadrsOf({ document: 'imports', blobs: [], step }, scriptKey(BLOCK)) }
    const wider = { ...partWithValue(part, 'width', 50), cadrs: part.cadrs }
    const solid = await cadrsSolidWith(kernel(), wider, undefined, async () => bridge)
    expect(bridge.rebased).toBe(1)
    expect(solid.bodies[0]!.volume).toBeCloseTo(10000, 3)
  })

  test('a document with no parts says why', async () => {
    const part = { ...BLOCK, cadrs: cadrsOf({ document: 'd', blobs: [], problem: 'the Part Studio has no parts' }, scriptKey(BLOCK)) }
    const solid = await cadrsSolidWith(kernel(), part, undefined, async () => importingBridge())
    expect(solid.bodies).toEqual([])
    expect(solid.problem?.message).toBe('the Part Studio has no parts')
  })
})
