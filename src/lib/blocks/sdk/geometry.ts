// SOURCING: none: Slice C native geometry & scientific provenance module
// (THEOREM-LIVE-COMPUTATION 1.0, LC-AC-12).
//
// Preserves an editable native model source (e.g. `.blend` / parametric CAD
// specification) alongside its derived binary glTF 2.0 (`.glb`) asset as
// distinct referenced representations with stable anatomical/semantic landmark
// IDs, explicit units (`mm` / `m`), coordinate frames, independent Euclidean
// geometric measurement oracles, and strict separation between generated
// appearance assets and scientific measurement evidence.
import { digestBytes } from '@theorem/runtime'
import { refuse } from './refusal'

export const GEOMETRY_SCHEMA = 'theorem.native-geometry/1'

export type LengthUnit = 'mm' | 'cm' | 'm'

export interface Vec3 {
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface GeometricLandmark {
  readonly id: string
  readonly label: string
  readonly region: string
  readonly position: Vec3
  readonly uncertaintyMm?: number
}

export interface NativeGeometrySpecimen {
  readonly schema: typeof GEOMETRY_SCHEMA
  readonly specimenId: string
  readonly title: string
  readonly license: string
  readonly rightsNote: string
  readonly unit: LengthUnit
  readonly coordinateFrame: string
  readonly nativeFormat: 'blend-parametric' | 'blend'
  readonly vertices: ReadonlyArray<Vec3>
  readonly indices: ReadonlyArray<number>
  readonly landmarks: ReadonlyArray<GeometricLandmark>
  /** Appearance assets (e.g. generated surface textures) kept separate from measurements. */
  readonly appearanceAssets: ReadonlyArray<{
    readonly id: string
    readonly sha256: string
    readonly category: 'appearance'
    readonly note: string
  }>
}

export interface GeometricMeasurementReceipt {
  readonly kind: 'distance' | 'extent' | 'angle'
  readonly specimenId: string
  readonly subjectIds: ReadonlyArray<string>
  readonly value: number
  readonly unit: LengthUnit | 'deg'
  readonly coordinateFrame: string
  readonly category: 'scientific-evidence'
  readonly nativeSourceSha256: string
  readonly derivedGlbSha256: string
  readonly provenanceNote: string
}

/** Converts length between mm, cm, and m without implicit unit loss. */
export function convertLength(value: number, from: LengthUnit, to: LengthUnit): number {
  const toMeters: Record<LengthUnit, number> = { mm: 0.001, cm: 0.01, m: 1 }
  return (value * toMeters[from]) / toMeters[to]
}

/** Independent Euclidean 3D distance oracle between two named landmarks. */
export function measureLandmarkDistance(
  specimen: NativeGeometrySpecimen,
  fromLandmarkId: string,
  toLandmarkId: string,
  provenance: { nativeSourceSha256: string; derivedGlbSha256: string },
): GeometricMeasurementReceipt {
  const a = specimen.landmarks.find((l) => l.id === fromLandmarkId)
  const b = specimen.landmarks.find((l) => l.id === toLandmarkId)
  if (!a || !b) {
    throw refuse(
      'unknown-landmark',
      `Landmark not found in specimen "${specimen.specimenId}": ${fromLandmarkId}, ${toLandmarkId}.`,
    )
  }
  const dx = b.position.x - a.position.x
  const dy = b.position.y - a.position.y
  const dz = b.position.z - a.position.z
  const dist = Math.hypot(dx, dy, dz)
  return {
    kind: 'distance',
    specimenId: specimen.specimenId,
    subjectIds: [a.id, b.id],
    value: dist,
    unit: specimen.unit,
    coordinateFrame: specimen.coordinateFrame,
    category: 'scientific-evidence',
    nativeSourceSha256: provenance.nativeSourceSha256,
    derivedGlbSha256: provenance.derivedGlbSha256,
    provenanceNote:
      'Computed directly from canonical specimen landmark coordinates; appearance assets excluded from scientific measurement.',
  }
}

/** Independent axis-aligned bounding extent oracle over specimen vertices. */
export function measureBoundingExtent(
  specimen: NativeGeometrySpecimen,
  provenance: { nativeSourceSha256: string; derivedGlbSha256: string },
): {
  min: Vec3
  max: Vec3
  extent: Vec3
  diagonal: GeometricMeasurementReceipt
} {
  if (specimen.vertices.length === 0) {
    throw refuse('empty-geometry', `Specimen "${specimen.specimenId}" has zero vertices.`)
  }
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (const v of specimen.vertices) {
    if (v.x < minX) minX = v.x
    if (v.y < minY) minY = v.y
    if (v.z < minZ) minZ = v.z
    if (v.x > maxX) maxX = v.x
    if (v.y > maxY) maxY = v.y
    if (v.z > maxZ) maxZ = v.z
  }
  const extent = { x: maxX - minX, y: maxY - minY, z: maxZ - minZ }
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    extent,
    diagonal: {
      kind: 'extent',
      specimenId: specimen.specimenId,
      subjectIds: [specimen.specimenId],
      value: Math.hypot(extent.x, extent.y, extent.z),
      unit: specimen.unit,
      coordinateFrame: specimen.coordinateFrame,
      category: 'scientific-evidence',
      nativeSourceSha256: provenance.nativeSourceSha256,
      derivedGlbSha256: provenance.derivedGlbSha256,
      provenanceNote: 'Axis-aligned bounding diagonal computed from canonical mesh vertices.',
    },
  }
}

/** Independent 3-point angle oracle (in degrees) at vertex `vertexId` formed by `aId` and `cId`. */
export function measureThreePointAngle(
  specimen: NativeGeometrySpecimen,
  aId: string,
  vertexId: string,
  cId: string,
  provenance: { nativeSourceSha256: string; derivedGlbSha256: string },
): GeometricMeasurementReceipt {
  const a = specimen.landmarks.find((l) => l.id === aId)
  const v = specimen.landmarks.find((l) => l.id === vertexId)
  const c = specimen.landmarks.find((l) => l.id === cId)
  if (!a || !v || !c) {
    throw refuse('unknown-landmark', `Missing landmark for angle (${aId}, ${vertexId}, ${cId}).`)
  }
  const u = { x: a.position.x - v.position.x, y: a.position.y - v.position.y, z: a.position.z - v.position.z }
  const w = { x: c.position.x - v.position.x, y: c.position.y - v.position.y, z: c.position.z - v.position.z }
  const magU = Math.hypot(u.x, u.y, u.z)
  const magW = Math.hypot(w.x, w.y, w.z)
  if (magU === 0 || magW === 0) {
    throw refuse('degenerate-angle', 'Zero-length arm cannot define an anatomical angle.')
  }
  const cosTheta = Math.max(-1, Math.min(1, (u.x * w.x + u.y * w.y + u.z * w.z) / (magU * magW)))
  const degrees = (Math.acos(cosTheta) * 180) / Math.PI
  return {
    kind: 'angle',
    specimenId: specimen.specimenId,
    subjectIds: [a.id, v.id, c.id],
    value: degrees,
    unit: 'deg',
    coordinateFrame: specimen.coordinateFrame,
    category: 'scientific-evidence',
    nativeSourceSha256: provenance.nativeSourceSha256,
    derivedGlbSha256: provenance.derivedGlbSha256,
    provenanceNote: 'Computed via exact 3D dot-product angle at canonical landmark vertex.',
  }
}

/**
 * Encodes a `NativeGeometrySpecimen` into a valid, spec-compliant binary glTF 2.0
 * (`.glb`) buffer with real JSON + BIN chunks and embedded specimen metadata.
 * The derived `.glb` is always a projection of the native source, never a replacement.
 */
export function deriveBinaryGlb(specimen: NativeGeometrySpecimen): Uint8Array {
  const posFloat = new Float32Array(specimen.vertices.length * 3)
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < specimen.vertices.length; i++) {
    const v = specimen.vertices[i]!
    posFloat[i * 3] = v.x
    posFloat[i * 3 + 1] = v.y
    posFloat[i * 3 + 2] = v.z
    if (v.x < minX) minX = v.x
    if (v.y < minY) minY = v.y
    if (v.z < minZ) minZ = v.z
    if (v.x > maxX) maxX = v.x
    if (v.y > maxY) maxY = v.y
    if (v.z > maxZ) maxZ = v.z
  }
  const idxUint = new Uint16Array(specimen.indices)
  const posBytes = new Uint8Array(posFloat.buffer)
  const idxBytes = new Uint8Array(idxUint.buffer)
  const pad4 = (n: number) => (n + 3) & ~3
  const idxOffset = pad4(posBytes.byteLength)
  const binLength = pad4(idxOffset + idxBytes.byteLength)
  const binBuf = new Uint8Array(binLength)
  binBuf.set(posBytes, 0)
  binBuf.set(idxBytes, idxOffset)

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'Theorem NativeGeometry Derive 1.0',
      copyright: specimen.license,
      extras: {
        specimenId: specimen.specimenId,
        unit: specimen.unit,
        coordinateFrame: specimen.coordinateFrame,
        landmarks: specimen.landmarks.map((l) => l.id),
      },
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: specimen.specimenId }],
    meshes: [
      {
        name: specimen.title,
        primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }],
      },
    ],
    buffers: [{ byteLength: binLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: idxOffset, byteLength: idxBytes.byteLength, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: specimen.vertices.length,
        type: 'VEC3',
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
      },
      {
        bufferView: 1,
        componentType: 5123,
        count: specimen.indices.length,
        type: 'SCALAR',
      },
    ],
  }

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltfJson))
  const jsonPaddedLen = pad4(jsonRaw.byteLength)
  const jsonChunk = new Uint8Array(jsonPaddedLen)
  jsonChunk.fill(0x20) // glTF 2.0 JSON chunk padding is ASCII space (0x20)
  jsonChunk.set(jsonRaw, 0)

  const totalLength = 12 + 8 + jsonPaddedLen + 8 + binLength
  const out = new Uint8Array(totalLength)
  const view = new DataView(out.buffer)
  // GLB Header: magic "glTF", version 2, totalLength
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, totalLength, true)
  // Chunk 0: JSON
  view.setUint32(12, jsonPaddedLen, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.set(jsonChunk, 20)
  // Chunk 1: BIN
  const binHeaderOffset = 20 + jsonPaddedLen
  view.setUint32(binHeaderOffset, binLength, true)
  view.setUint32(binHeaderOffset + 4, 0x004e4942, true)
  out.set(binBuf, binHeaderOffset + 8)
  return out
}

/**
 * Original, CC0/MIT-authored parametric Smilodon upper-canine & mandible study
 * specimen for Slice C native geometry & provenance qualification (LC-AC-12).
 * Explicitly labelled as an original geometric study fixture — NOT validated biomechanics.
 */
export function createSmilodonStudySpecimen(canineLengthMm = 180): NativeGeometrySpecimen {
  const tipY = -canineLengthMm
  return {
    schema: GEOMETRY_SCHEMA,
    specimenId: 'specimen:smilodon-canine-study-v1',
    title: 'Smilodon fatalis upper canine & cranial jaw study (original parametric fixture)',
    license: 'MIT / CC0-1.0 (original Theorem study fixture)',
    rightsNote:
      'Original geometric reference fixture authored for Theorem Live Computation 1.0 provenance testing; not a validated paleobiomechanical claim.',
    unit: 'mm',
    coordinateFrame: 'anatomical-cranial-right-handed',
    nativeFormat: 'blend-parametric',
    vertices: [
      { x: 0, y: 0, z: 0 }, // 0: alveolar socket anterior
      { x: 24, y: 0, z: 0 }, // 1: alveolar socket posterior
      { x: 12, y: 0, z: 14 }, // 2: buccal crest
      { x: 12, y: 0, z: -14 }, // 3: lingual crest
      { x: 8, y: tipY * 0.55, z: 6 }, // 4: mid-crown buccal
      { x: 8, y: tipY * 0.55, z: -6 }, // 5: mid-crown lingual
      { x: 2, y: tipY, z: 0 }, // 6: canine apex tip
      { x: 145, y: 22, z: 0 }, // 7: glenoid fossa / jaw condyle hinge
      { x: 12, y: -62, z: 0 }, // 8: mandibular symphysis landmark
    ],
    indices: [
      0, 1, 2, 0, 3, 1, 0, 2, 4, 2, 1, 4, 1, 3, 5, 3, 0, 5, 4, 5, 6, 0, 4, 6, 1, 5, 6,
    ],
    landmarks: [
      {
        id: 'landmark:canine-alveolus',
        label: 'Maxillary canine alveolar margin',
        region: 'maxilla',
        position: { x: 12, y: 0, z: 0 },
        uncertaintyMm: 0.5,
      },
      {
        id: 'landmark:canine-apex',
        label: 'Maxillary canine crown apex',
        region: 'maxilla',
        position: { x: 2, y: tipY, z: 0 },
        uncertaintyMm: 0.5,
      },
      {
        id: 'landmark:glenoid-fossa',
        label: 'Mandibular condyle / glenoid articulation',
        region: 'cranium',
        position: { x: 145, y: 22, z: 0 },
        uncertaintyMm: 1.0,
      },
      {
        id: 'landmark:mandibular-symphysis',
        label: 'Mandibular symphysis anterior tip',
        region: 'mandible',
        position: { x: 12, y: -62, z: 0 },
        uncertaintyMm: 1.0,
      },
    ],
    appearanceAssets: [],
  }
}

/**
 * Second distinct geometric specimen for Slice C reusable instrument testing (LC-AC-12).
 */
export function createCantileverBeamSpecimen(lengthMm = 250): NativeGeometrySpecimen {
  return {
    schema: GEOMETRY_SCHEMA,
    specimenId: 'specimen:cantilever-calibration-v1',
    title: 'Calibration cantilever beam (original parametric fixture)',
    license: 'MIT / CC0-1.0 (original Theorem study fixture)',
    rightsNote: 'Original geometric fixture for cross-specimen measurement reuse.',
    unit: 'mm',
    coordinateFrame: 'engineering-right-handed',
    nativeFormat: 'blend-parametric',
    vertices: [
      { x: 0, y: 0, z: 0 },
      { x: lengthMm, y: 0, z: 0 },
      { x: lengthMm, y: 30, z: 0 },
      { x: 0, y: 30, z: 0 },
      { x: 0, y: 0, z: 20 },
      { x: lengthMm, y: 0, z: 20 },
      { x: lengthMm, y: 30, z: 20 },
      { x: 0, y: 30, z: 20 },
    ],
    indices: [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6],
    landmarks: [
      { id: 'landmark:root-origin', label: 'Clamped root', region: 'root', position: { x: 0, y: 15, z: 10 } },
      { id: 'landmark:free-tip', label: 'Free tip', region: 'tip', position: { x: lengthMm, y: 15, z: 10 } },
      { id: 'landmark:upper-root', label: 'Upper root flange', region: 'root', position: { x: 0, y: 30, z: 10 } },
    ],
    appearanceAssets: [],
  }
}

/** Package native source + derived GLB with verifiable SHA-256 digests. */
export async function packageNativeGeometry(specimen: NativeGeometrySpecimen): Promise<{
  nativeBytes: Uint8Array
  nativeSha256: string
  glbBytes: Uint8Array
  glbSha256: string
}> {
  const nativeBytes = new TextEncoder().encode(JSON.stringify(specimen, null, 2) + '\n')
  const glbBytes = deriveBinaryGlb(specimen)
  const nativeSha256 = (await digestBytes(nativeBytes)).replace(/^sha256:/, '')
  const glbSha256 = (await digestBytes(glbBytes)).replace(/^sha256:/, '')
  return { nativeBytes, nativeSha256, glbBytes, glbSha256 }
}
