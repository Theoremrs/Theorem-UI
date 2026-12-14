import { afterEach, describe, expect, test } from 'bun:test'
import { isCadFile } from './part-item'
import { withNewSketch } from './part-sketch'
import {
  StudioLoadError,
  currentDocument,
  editText,
  loadStudio,
  studioPath,
} from './studio'
import type {
  StudioBody,
  StudioFeature,
  StudioFiles,
  StudioModule,
} from './studio'
import {
  choicesOf,
  nearestEdge,
  numberText,
  pickedRef,
  picksOf,
  switchesOf,
} from './studio-form'

// A 10 mm cube's top face and two of its edges, as studio/ gives them. CADrs's names carry
// 64-bit numbers, which must reach a reference exactly as written.
const BIG = '18446744073709551615'
const cube = {
  positions: [],
  normals: [],
  indices: [],
  triangleFaces: [],
  edges: [],
  faces: [
    {
      index: 0,
      surface: 'plane',
      area: 100,
      center: [5, 5, 10],
      normal: [0, 0, 1],
      name: `{"Generated":${BIG}}`,
    },
  ],
  aliases: [],
  volume: 1000,
  surfaceArea: 600,
  min: [0, 0, 0],
  max: [10, 10, 10],
  part: `{"id":${BIG}}`,
  partName: 'Part 1',
  edgeList: [
    { name: `{"Edge":${BIG}}`, points: [0, 0, 10, 10, 0, 10] },
    { name: '{"Edge":2}', points: [0, 10, 10, 10, 10, 10] },
  ],
} as unknown as StudioBody

const fillet: StudioFeature = {
  id: 'f1',
  name: 'Fillet 1',
  label: 'Fillet',
  kind: 'Fillet',
  params: {
    entities: [],
    size: 1,
    tangent: true,
    shape: 'Circular',
    seed: { at: false },
  },
  error: null,
  warning: null,
  suppressed: false,
  rolledBack: false,
  hints: [
    {
      type: 'pick',
      path: ['entities'],
      single: false,
      takes: [
        { what: 'edge', wrap: 'Edge' },
        { what: 'face', wrap: 'Face' },
      ],
    },
    {
      type: 'choice',
      path: ['shape'],
      current: 'Circular',
      options: ['Circular', 'Conic'],
    },
  ],
  numbers: [],
}

describe('editing a Part Studio', () => {
  test('a picked value reaches the module as JSON, its big numbers whole', () => {
    const value = `{"Edge":{"part":${cube.part},"edge":${cube.edgeList[0]!.name},"seed":[1,0,10]}}`
    const text = editText({ op: 'push', id: 'f1', path: ['entities'], value })
    expect(text).toContain(BIG)
    expect(text).toBe(
      `{"op":"push","id":"f1","path":["entities"],"value":${value}}`,
    )
    expect(
      editText({ op: 'set', id: 'f1', sets: [[['shape'], '"Conic"']] }),
    ).toBe('{"op":"set","id":"f1","sets":[[["shape"],"Conic"]]}')
  })

  test('a press near an edge picks the edge; in the middle of a face, the face', () => {
    const takes = picksOf(fillet)[0]!.takes
    const nearEdge = pickedRef(cube, 0, [5, 0.2, 10], takes)!
    expect(nearEdge.startsWith('{"Edge":{')).toBe(true)
    expect(nearEdge).toContain(`"edge":{"Edge":${BIG}}`)
    expect(nearEdge).toContain('"seed":[5,0,10]')
    const middle = pickedRef(cube, 0, [5, 5, 10], takes)!
    expect(middle.startsWith('{"Face":{')).toBe(true)
    expect(middle).toContain(`"face":{"Generated":${BIG}}`)
  })

  test('a parameter that takes only edges takes the nearest one anywhere on the face', () => {
    const edge = pickedRef(cube, 0, [5, 7, 10], [{ what: 'edge', wrap: null }])!
    expect(edge).toContain('"edge":{"Edge":2}')
    expect(nearestEdge(cube, [5, 7, 10])!.index).toBe(1)
  })

  test("a feature's switches, choices and picks come from what it is", () => {
    expect(switchesOf(fillet).map((s) => s.path)).toEqual([
      ['tangent'],
      ['seed', 'at'],
    ])
    expect(choicesOf(fillet)[0]!.options).toEqual(['Circular', 'Conic'])
    expect(picksOf(fillet)[0]!.single).toBe(false)
  })

  test('a number is written as CADrs reads it', () => {
    expect(numberText(2.5, 'length')).toBe('2.5 mm')
    expect(numberText(45, 'angle')).toBe('45 deg')
    expect(numberText(3.4, 'count')).toBe('3')
  })
})

describe("a part's document", () => {
  const made: Array<string> = []
  const studio = {
    new_document: (name: string) => (
      made.push(`new ${name}`),
      files('scripted')
    ),
    blank_document: (name: string) => (
      made.push(`blank ${name}`),
      files('blank')
    ),
    rebase: (document: string) => (
      made.push(`rebase ${document}`),
      files('rebased')
    ),
  } as unknown as StudioModule
  const files = (document: string): StudioFiles => ({
    id: 'd',
    document,
    blobs: [],
  })
  const step = () => new Uint8Array([1])

  test('starts empty for a part with no script, and imports the script once it has one', () => {
    made.length = 0
    const blank = currentDocument(studio, step, { script: '', parameters: [] })
    expect(blank).toMatchObject({ document: 'blank', base: '' })
    const cadrs = { document: 'blank', blobs: [], base: '' }
    const drawn = withNewSketch({ script: '', parameters: [], cadrs })
    expect(drawn.script).toContain('newSketchOnPlane')
    const rebased = currentDocument(studio, step, drawn)
    expect(rebased.document).toBe('rebased')
    expect(rebased.base).not.toBe('')
    expect(made).toEqual(['blank Part', 'rebase blank'])
  })

  test('is left alone while the script has not changed', () => {
    made.length = 0
    const part = {
      script: 'function(context is Context, definition) {}',
      parameters: [],
    }
    const first = currentDocument(studio, step, part)
    const again = currentDocument(studio, step, {
      ...part,
      cadrs: { document: first.document, blobs: [], base: first.base },
    })
    expect(again.document).toBe('scripted')
    expect(made).toEqual(['new Part'])
  })
})

test('CAD files become parts; meshes stay models', () => {
  expect(isCadFile('bracket.STEP')).toBe(true)
  expect(isCadFile('housing.x_t')).toBe(true)
  expect(isCadFile('mesh.stl')).toBe(false)
  expect(isCadFile('notes')).toBe(false)
})

describe('loading the Part Studio release', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })
  const RELEASE = '0123456789abcdef0123456789abcdef'
  const failure = (load: Promise<unknown>) =>
    load.then(
      () => {
        throw new Error('loaded')
      },
      (error: unknown) => error as StudioLoadError,
    )

  test('a build that selects no release refuses by name', async () => {
    const error = await failure(loadStudio('https://theorem.test/', ''))
    expect(error).toBeInstanceOf(StudioLoadError)
    expect(error.code).toBe('studio_not_selected')
  })

  test('asks for the selected release by its path and passes on a typed refusal', async () => {
    const asked: Array<string> = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      asked.push(String(input))
      return Response.json(
        { error: 'studio_release_missing', release: RELEASE },
        { status: 404 },
      )
    }) as typeof fetch
    const error = await failure(
      loadStudio('https://theorem.test/spaces', RELEASE),
    )
    expect(error.code).toBe('studio_release_missing')
    expect(asked).toEqual([
      `https://theorem.test${studioPath(RELEASE)}theorem_studio.js`,
    ])
  })

  test('an HTML answer or a network failure is unavailable, with its cause', async () => {
    globalThis.fetch = (async () =>
      new Response('<!doctype html>', {
        status: 404,
      })) as unknown as typeof fetch
    expect(
      (await failure(loadStudio('https://theorem.test/', RELEASE))).code,
    ).toBe('studio_unavailable')
    const offline = new TypeError('Failed to fetch')
    globalThis.fetch = (async () => {
      throw offline
    }) as unknown as typeof fetch
    const error = await failure(loadStudio('https://theorem.test/', RELEASE))
    expect(error.code).toBe('studio_unavailable')
    expect(error.cause).toBe(offline)
  })
})
