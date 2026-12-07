// SOURCING: the read side an adapter is handed (`../adapters/contract.ts`:
// `ModelView`, and `Shape`, whose `at`/`radius`/`make` the runner's SVG drawing
// already reads), the reference network's own scene (`trust-scene.ts`: four
// knots whose state IS a place in metres) and the package this layer writes and
// reads (`./schema.ts`'s `ImportedPackage`). What this file adds is the second
// of TR-13's two views: a glTF 2.0 geometry document — an identity, a transform
// and a drawn shape, and nothing else — and the inventory that says, as data,
// which of the construction's own things a package keeps that the geometry
// cannot.
//
// Neither is a second authority. The geometry is a projection over `ModelView`
// and the definitions' shapes, exactly as a renderer projects them, with the
// pixels replaced by vertices; the inventory is read off a package that a
// reader already holds, so its package column cannot claim what the bytes do not
// contain. Neither keeps a store: the document carries its own buffer, and the
// inventory is derived each time it is asked for.
import type { IntegerText } from '@theorem/runtime'
import type { ModelView, Shape } from '../adapters/contract'
import { place } from '../mass'
import { refuse } from '../refusal'
import type { ImportedPackage } from './schema'

/** The version of the geometry document this file writes, named in its own extras. */
export const GEOMETRY_SCHEMA = 'theorem.geometry/1'

/** The glTF version a reader of a geometry document may expect, and the one written. */
export const GLTF_VERSION = '2.0'

/** How many sides a definition's disc is drawn with unless the caller says otherwise. */
export const DEFAULT_SIDES = 32

/** glTF's own names for the two buffer kinds and the numbers it gives components. */
const ARRAY_BUFFER = 34962
const ELEMENT_ARRAY_BUFFER = 34963
const FLOAT = 5126
const UNSIGNED_SHORT = 5123

/** What a geometry export names about where it came from, and nothing else. */
export interface GeometrySource {
  /** The projection that made this document, so a reader can say which one it has. */
  schema: typeof GEOMETRY_SCHEMA
  /** The artifact whose construction this is. */
  artifact: { id: string; title: string }
  /** The construction revision the objects were read at. */
  revision: IntegerText
}

/**
 * One node: an object's durable identity, where its state put it, and the shape
 * its definition is drawn as. There is no field here for what the object is,
 * because the format has none — `Shape` decides the drawing, and a definition's
 * operations, ports and connections never reach a node.
 */
export interface GeometryNode {
  /** The object's durable identity: the one name geometry keeps. */
  name: string
  /** Which mesh in this document draws it. */
  mesh: number
  /** Where its state put it, in metres, in the workspace frame `y` grows up in. */
  translation: [number, number, number]
}

export interface GeometryPrimitive {
  attributes: { POSITION: number }
  indices: number
  material: number
  /** `TRIANGLES`; a disc is drawn as a fan of them. */
  mode: 4
}

export interface GeometryMesh {
  primitives: Array<GeometryPrimitive>
}

export interface GeometryMaterial {
  pbrMetallicRoughness: {
    /** The definition's ink, converted to the linear space glTF names. */
    baseColorFactor: [number, number, number, number]
    metallicFactor: 0
    roughnessFactor: number
  }
  doubleSided: true
}

export interface GeometryAccessor {
  bufferView: number
  componentType: 5126 | 5123
  count: number
  type: 'VEC3' | 'SCALAR'
  /** The extent of the vertices; glTF requires it of a `POSITION` accessor. */
  min?: [number, number, number]
  max?: [number, number, number]
}

export interface GeometryBufferView {
  buffer: 0
  byteOffset: number
  byteLength: number
  target: 34962 | 34963
}

export interface GeometryBuffer {
  byteLength: number
  /** The bytes themselves, as a `data:` URI: a document carries its own buffer. */
  uri: string
}

/** A glTF 2.0 document of one construction's geometry, with every field it may have. */
export interface GeometryDocument {
  asset: {
    version: typeof GLTF_VERSION
    generator: string
    /** The source: the artifact and the construction revision, and nothing else. */
    extras: { theorem: GeometrySource }
  }
  scene: 0
  scenes: Array<{ nodes: Array<number> }>
  nodes: Array<GeometryNode>
  meshes: Array<GeometryMesh>
  materials: Array<GeometryMaterial>
  accessors: Array<GeometryAccessor>
  bufferViews: Array<GeometryBufferView>
  buffers: Array<GeometryBuffer>
}

/** What a geometry export is given: what it is of, and what each definition looks like. */
export interface GeometryExport {
  /** The artifact whose construction this is. Geometry names it and nothing more. */
  artifact: { id: string; title: string }
  /**
   * What each definition is drawn as, by definition id — the same `Shape` the
   * renderer adapters and the runner's SVG drawing read, with the ink as its
   * `make`: `at` puts it, `radius` sizes it, `make` colours it.
   */
  shapes: Readonly<Record<string, Shape<string>>>
  /** How many sides a disc is drawn with; `DEFAULT_SIDES` when left out. */
  sides?: number
}

const base64Alphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Bytes as base64, so a document carries its own buffer and needs no file beside it. */
function base64(bytes: Uint8Array): string {
  let text = ''
  for (let at = 0; at < bytes.length; at += 3) {
    const first = bytes[at]!
    const second = at + 1 < bytes.length ? bytes[at + 1]! : 0
    const third = at + 2 < bytes.length ? bytes[at + 2]! : 0
    const triple = (first << 16) | (second << 8) | third
    text += base64Alphabet[(triple >> 18) & 63]!
    text += base64Alphabet[(triple >> 12) & 63]!
    text += at + 1 < bytes.length ? base64Alphabet[(triple >> 6) & 63]! : '='
    text += at + 2 < bytes.length ? base64Alphabet[triple & 63]! : '='
  }
  return text
}

/** Numbers as glTF's `float` bytes: little-endian, four to a number. */
function floatBytes(values: ReadonlyArray<number>): Uint8Array {
  const bytes = new Uint8Array(values.length * 4)
  const view = new DataView(bytes.buffer)
  for (const [at, value] of values.entries())
    view.setFloat32(at * 4, value, true)
  return bytes
}

/** Indices as glTF's `unsigned short` bytes: little-endian, two to an index. */
function indexBytes(values: ReadonlyArray<number>): Uint8Array {
  const bytes = new Uint8Array(values.length * 2)
  const view = new DataView(bytes.buffer)
  for (const [at, value] of values.entries())
    view.setUint16(at * 2, value, true)
  return bytes
}

/** A disc at the origin: a centre vertex and `sides` on its edge, fanned into triangles. */
function disc(
  radius: number,
  sides: number,
): { positions: Array<number>; indices: Array<number> } {
  const positions: Array<number> = [0, 0, 0]
  for (let side = 0; side < sides; side += 1) {
    const angle = (side / sides) * Math.PI * 2
    positions.push(
      place(radius * Math.cos(angle)),
      place(radius * Math.sin(angle)),
      0,
    )
  }
  const indices: Array<number> = []
  for (let side = 1; side < sides; side += 1) indices.push(0, side, side + 1)
  indices.push(0, sides, 1)
  return { positions, indices }
}

/** The extent of a run of vertices, which glTF requires a `POSITION` accessor to declare. */
function boundsOf(positions: ReadonlyArray<number>): {
  min: [number, number, number]
  max: [number, number, number]
} {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let at = 0; at < positions.length; at += 3)
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis]!, positions[at + axis]!)
      max[axis] = Math.max(max[axis]!, positions[at + axis]!)
    }
  for (let axis = 0; axis < 3; axis += 1) {
    min[axis] = place(min[axis]!)
    max[axis] = place(max[axis]!)
  }
  return { min, max }
}

/** A channel of an sRGB colour as the linear value glTF's `baseColorFactor` names. */
const linear = (channel: number): number => {
  const value = channel / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

/**
 * A definition's ink as a material's base colour. A `Shape` answers the ink its
 * picture was drawn in — a hex colour — and this converts it rather than
 * passing it through, so the exported material is the colour the picture shows.
 * Anything this cannot read is refused by name, never guessed at.
 */
function inkOf(colour: string, who: string): [number, number, number, number] {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour.trim())
  if (!hex)
    throw refuse(
      'colour-invalid',
      `${who} is drawn in ${colour}, which is not a hex colour; a geometry export takes the ink it was given and refuses what it cannot read.`,
      { colour },
    )
  const digits =
    hex[1]!.length === 3
      ? [...hex[1]!].map((digit) => digit + digit).join('')
      : hex[1]!
  const channels = [0, 2, 4].map((at) =>
    linear(Number.parseInt(digits.slice(at, at + 2), 16)),
  )
  return [channels[0]!, channels[1]!, channels[2]!, 1]
}

/**
 * A place, when a shape's `at` answered one. A shape is authored code and the
 * state it reads is whatever the object's codec wrote, so a place is checked
 * before it becomes a translation rather than exported as a `NaN`.
 */
function placeOf(at: unknown): { x: number; y: number } | undefined {
  const held = at as { x?: unknown; y?: unknown } | undefined
  if (held === undefined) return undefined
  const { x, y } = held
  if (typeof x !== 'number' || typeof y !== 'number') return undefined
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined
  return { x, y }
}

/**
 * One construction's geometry as a glTF 2.0 document: a node per durable
 * identity where its state puts it, a mesh per definition's drawn shape, a
 * material in the definition's ink, and an embedded buffer of the vertices.
 *
 * It is a projection over the same `ModelView` and the same `Shape` a renderer
 * reads — and it is honest about being only that: no operation, port, port
 * value, connection, state beyond the transform, run, observation, checkpoint,
 * seed or guide has a field here to travel in. A definition with no shape is
 * refused by name, not drawn as something else and not quietly left out.
 */
export function geometryExport(
  view: ModelView,
  given: GeometryExport,
): GeometryDocument {
  const sides = given.sides ?? DEFAULT_SIDES
  if (!Number.isInteger(sides) || sides < 3 || sides > 4096)
    throw refuse(
      'geometry-invalid',
      `A disc is drawn with ${sides} sides; it takes a whole number from 3 to 4096.`,
      { sides },
    )

  const nodes: Array<GeometryNode> = []
  const meshes: Array<GeometryMesh> = []
  const materials: Array<GeometryMaterial> = []
  const accessors: Array<GeometryAccessor> = []
  const bufferViews: Array<GeometryBufferView> = []

  // The buffer is laid out as it is written: every view four-byte aligned, so a
  // reader of the bytes needs nothing but the offsets the document gives.
  const chunks: Array<Uint8Array> = []
  let held = 0
  const hold = (bytes: Uint8Array, target: 34962 | 34963): number => {
    const slack = (4 - (held % 4)) % 4
    if (slack > 0) {
      chunks.push(new Uint8Array(slack))
      held += slack
    }
    const byteOffset = held
    chunks.push(bytes)
    held += bytes.byteLength
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: bytes.byteLength,
      target,
    })
    return bufferViews.length - 1
  }

  /** The mesh and material a definition is drawn with, added once and shared. */
  const meshFor = (
    shape: Shape<string>,
    colour: string,
    who: string,
  ): number => {
    if (!Number.isFinite(shape.radius) || shape.radius <= 0)
      throw refuse(
        'geometry-invalid',
        `${who} is drawn with a radius of ${shape.radius}, which is not a positive length in metres.`,
        { radius: shape.radius },
      )
    const { positions, indices } = disc(shape.radius, sides)
    const bounds = boundsOf(positions)
    const positionView = hold(floatBytes(positions), ARRAY_BUFFER)
    const indexView = hold(indexBytes(indices), ELEMENT_ARRAY_BUFFER)
    const positionAccessor = accessors.length
    accessors.push({
      bufferView: positionView,
      componentType: FLOAT,
      count: positions.length / 3,
      type: 'VEC3',
      min: bounds.min,
      max: bounds.max,
    })
    const indexAccessor = accessors.length
    accessors.push({
      bufferView: indexView,
      componentType: UNSIGNED_SHORT,
      count: indices.length,
      type: 'SCALAR',
    })
    const material = materials.length
    materials.push({
      pbrMetallicRoughness: {
        baseColorFactor: inkOf(colour, who),
        metallicFactor: 0,
        roughnessFactor: 0.8,
      },
      doubleSided: true,
    })
    meshes.push({
      primitives: [
        {
          attributes: { POSITION: positionAccessor },
          indices: indexAccessor,
          material,
          mode: 4,
        },
      ],
    })
    return meshes.length - 1
  }

  // A mesh is one definition's drawn shape in one ink: two objects of one
  // definition share it, and a shape whose ink depends on the object does not.
  const meshOf = new Map<string, number>()
  for (const object of view.objects()) {
    const who = `${object.id} (${object.definition.id}@${object.definition.version})`
    const shape = given.shapes[object.definition.id]
    if (shape === undefined)
      throw refuse(
        'unknown-shape',
        `${who} declares no shape, so a geometry export cannot draw it. It is refused by name rather than left out: a document that silently dropped an object would be a picture of a different construction.`,
        { object: object.id, definition: object.definition },
      )
    const at = placeOf(shape.at(view.state(object.id)))
    if (at === undefined)
      throw refuse(
        'state-invalid',
        `${who} has a state that names no place, so a geometry export cannot put it anywhere.`,
        { object: object.id },
      )
    const colour = shape.make({ id: object.id, definition: object.definition })
    const key = `${object.definition.id}\u0000${colour}\u0000${shape.radius}`
    let mesh = meshOf.get(key)
    if (mesh === undefined) {
      mesh = meshFor(shape, colour, who)
      meshOf.set(key, mesh)
    }
    nodes.push({
      name: object.id,
      mesh,
      translation: [place(at.x), place(at.y), 0],
    })
  }

  const buffer = new Uint8Array(held)
  let written = 0
  for (const chunk of chunks) {
    buffer.set(chunk, written)
    written += chunk.byteLength
  }

  return {
    asset: {
      version: GLTF_VERSION,
      generator: `theorem (${GEOMETRY_SCHEMA})`,
      extras: {
        theorem: {
          schema: GEOMETRY_SCHEMA,
          artifact: { ...given.artifact },
          revision: view.revision,
        },
      },
    },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, index) => index) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [
      {
        byteLength: buffer.byteLength,
        uri: `data:application/octet-stream;base64,${base64(buffer)}`,
      },
    ],
  }
}

/**
 * One thing an export of a construction may or may not keep, in the words the
 * contracts already use. The order is the order a reader reads it in: what it
 * is, what it does, how it is joined, what it is now, and how to go on.
 */
export type ExportConcern =
  /** The durable objects, by identity. */
  | 'identity'
  /** The component definitions: id and version. */
  | 'definition'
  /** The behaviours an object offers. */
  | 'operations'
  /** The ports a quantity travels on. */
  | 'ports'
  /** The relationships between objects, such as the springs. */
  | 'connections'
  /** An object's own domain state. */
  | 'state'
  /** How a state is encoded and read. */
  | 'codec'
  /** The runs a package carries. */
  | 'runs'
  /** The moments within them. */
  | 'observations'
  /** Coherent engine states a resume needs. */
  | 'checkpoints'
  /** Recorded random seeds. */
  | 'seeds'
  /** How to continue the artifact outside the app. */
  | 'continuation'

/** Every concern, once, in reading order. */
export const EXPORT_CONCERNS: ReadonlyArray<ExportConcern> = [
  'identity',
  'definition',
  'operations',
  'ports',
  'connections',
  'state',
  'codec',
  'runs',
  'observations',
  'checkpoints',
  'seeds',
  'continuation',
]

/** How much of one thing one export keeps, and how many of the construction's own it names. */
export interface Retained {
  /** `all` of what the construction has, `part` of it, or `none`. */
  amount: 'all' | 'part' | 'none'
  /** How many it keeps: an object, a spring, a run. Zero when it keeps none. */
  count: number
}

/**
 * What a geometry export keeps, by its own vocabulary — the ceiling any document
 * this file writes holds to. glTF has a name for an object and a transform, and
 * no field for what the object is, what it does, what it is joined to, what it
 * was, or how to continue it; a document that carried one of those would have to
 * put it in a key glTF does not define, and `geometry.test.ts` refuses every
 * such key.
 */
export const GEOMETRY_RETAINS: Readonly<
  Record<ExportConcern, 'all' | 'part' | 'none'>
> = {
  identity: 'all',
  definition: 'none',
  operations: 'none',
  ports: 'none',
  connections: 'none',
  // A transform is the one part of a state geometry can hold: where, not what.
  state: 'part',
  codec: 'none',
  runs: 'none',
  observations: 'none',
  checkpoints: 'none',
  seeds: 'none',
  continuation: 'none',
}

/** One concern, and what each of the two exports keeps of it. */
export interface ExportInventoryRow {
  concern: ExportConcern
  geometry: Retained
  package: Retained
}

/** The two exports of one construction, contrasted as a table a reader can act on. */
export interface ExportInventory {
  /** The artifact both exports are of. */
  artifact: { id: string; title: string }
  /** The construction revision the package holds, and the geometry would be read at. */
  revision: IntegerText
  rows: ReadonlyArray<ExportInventoryRow>
}

/** What a package holds of one concern, and each of it by name. */
function heldBy(
  pkg: ImportedPackage,
  concern: ExportConcern,
): { names: Array<string>; amount: 'all' | 'part' | 'none' } {
  const definitions = pkg.definitions.definitions
  const objects = pkg.state.construction.objects
  const observations = pkg.runs.flatMap((run) => run.observations)
  const unique = (values: Array<string>) => [...new Set(values)]
  const names = (): Array<string> => {
    switch (concern) {
      case 'identity':
      case 'state':
        // The snapshot holds each object's state, written by its own codec.
        return objects.map((object) => object.id)
      case 'definition':
        return definitions.map(
          (definition) => `${definition.id}@${definition.version}`,
        )
      case 'operations':
        return unique(
          definitions.flatMap((definition) => definition.operations),
        )
      case 'ports':
        return definitions.flatMap((definition) =>
          definition.ports.map((port) => `${definition.id}.${port.id}`),
        )
      case 'connections':
        return pkg.state.relationships.connections.map(
          (wire) =>
            `${wire.id}: ${wire.from.object.id}.${wire.from.port} → ${wire.to.object.id}.${wire.to.port}`,
        )
      case 'codec':
        return unique(
          definitions.map(
            (definition) =>
              `${definition.state.codec.name}@${definition.state.codec.version}`,
          ),
        )
      case 'runs':
        return pkg.runs.map((run) => run.run.id)
      case 'observations':
        return observations.map(
          (observation) => `${observation.ref.runId}#${observation.ref.index}`,
        )
      case 'checkpoints':
        return [
          ...(pkg.state.checkpoints ?? []),
          ...observations.flatMap((observation) =>
            observation.ref.checkpoint ? [observation.ref.checkpoint] : [],
          ),
        ].map(
          (checkpoint) =>
            `${checkpoint.runId}#${checkpoint.index} ${checkpoint.blob}`,
        )
      case 'seeds':
        // No record in a package carries a seed: a recorded one travels as the
        // input a bind names, which this layer reads as a run's history. The row
        // says so instead of claiming a seed the bytes do not hold.
        return []
      case 'continuation':
        return pkg.continuation.trim().length > 0
          ? [pkg.manifest.continuation]
          : []
    }
  }
  const held = names()
  if (held.length === 0) return { names: held, amount: 'none' }
  // A moment whose state did not travel is half of what a package can keep.
  if (
    concern === 'observations' &&
    observations.some((observation) => observation.state === undefined)
  )
    return { names: held, amount: 'part' }
  return { names: held, amount: 'all' }
}

/**
 * What each of the two exports keeps of one construction, as data: the package
 * column is read off the package a reader holds, and the geometry column is the
 * vocabulary a geometry document may use. Nothing here is prose, so a UI or an
 * agent can read it, and nothing here is a claim the bytes could contradict.
 */
export function exportInventory(pkg: ImportedPackage): ExportInventory {
  const objects = pkg.state.construction.objects.length
  return {
    artifact: { ...pkg.manifest.artifact },
    revision: pkg.state.construction.revision,
    rows: EXPORT_CONCERNS.map((concern) => {
      const held = heldBy(pkg, concern)
      const ceiling = GEOMETRY_RETAINS[concern]
      return {
        concern,
        geometry: {
          amount: ceiling,
          count: ceiling === 'none' ? 0 : objects,
        },
        package: { amount: held.amount, count: held.names.length },
      }
    }),
  }
}

/** One thing a package keeps that a geometry document of the same construction has no field for. */
export interface LostByGeometry {
  concern: ExportConcern
  /** Each of it the package holds, by name, so the loss is a list rather than a claim. */
  held: ReadonlyArray<string>
}

/**
 * What the geometry loses relative to a real package of the same construction,
 * by name: each behaviour, port, spring, codec, run, moment, checkpoint and
 * guide the package holds and a geometry document has nowhere to put.
 */
export function absentFromGeometry(
  pkg: ImportedPackage,
): ReadonlyArray<LostByGeometry> {
  const lost: Array<LostByGeometry> = []
  for (const concern of EXPORT_CONCERNS) {
    if (GEOMETRY_RETAINS[concern] === 'all') continue
    const held = heldBy(pkg, concern)
    if (held.names.length > 0) lost.push({ concern, held: held.names })
  }
  return lost
}
