// IMP-COR-014: what an agent sees of a presentation (a frame, a stretch of
// audio, a structured view) is evidence about one native revision, drawn by one
// renderer, and it says so; the selected feature resolves to the owner and the
// selector native operations use; a generated view lists what its controls are
// and do; and the actual render or audio is attached to acceptance beside the
// domain check, for the same revision. Every refusal below has a positive
// control: the same flow, with the fault removed, is accepted. The frames are
// PNG bytes and the audio is WAV bytes, written by a stand-in renderer and
// decoded here by code the renderer does not share, so what is claimed about
// them is measured from the bytes.
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { deflateSync, inflateSync } from 'node:zlib'
import { ContextSession, absentPerception, bindEdit, readContextBinding, readRendererRef, resultRef } from './context'
import type { ActorRef, ContextBinding, RendererRef, SelectionRef } from './context'
import { digestOf } from './digest'
import { OwnerConflict, fenceEdit } from './edit-fence'
import type { EditOwner, OwnerCommit, SelectionRebinder } from './edit-fence'
import { criterion, evaluate } from './evaluation'
import type { EvaluationJudged, Evaluator } from './evaluation'
import * as runtime from './index'
import { Operations, settleEdit } from './operations'
import {
  PerceptionRefusal,
  acceptWithPerception,
  acceptanceIdHolds,
  enumerateBindings,
  inspect,
  observe,
  perceptionFreshness,
  perceptionIdHolds,
  readPerceptionObservation,
  refreshPerception,
  resolveViewSelection,
} from './perception'
import type {
  CaptureRequest,
  DomainCheck,
  PerceptionObservation,
  PerceptionModality,
  PerceptionOwner,
  PerceptionRefusalCode,
  PerceptionView,
  PerceptualInspection,
  RenderedCapture,
  ViewBinding,
  ViewRebinder,
} from './perception'
import { sourceLocation } from './session'
import { ARTIFACT_RUNTIME_SCHEMA } from './types'
import type { ArtifactSourceRef, ReferenceLocation, ReferenceResource } from './types'

// ── Recorded bytes: a PNG and a WAV, written and read here ──────────────────

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const joined = (parts: Array<Uint8Array>) => {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
const pngChunk = (type: string, data: Uint8Array) => {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}
const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)

function encodePng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const stride = 1 + width * 3
  const raw = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++)
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * stride + 1)
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8
  header[9] = 2
  return joined([
    SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', new Uint8Array()),
  ])
}

/** Reads a PNG as a person would measure it: the signature, every checksum, then the pixels. */
function decodePng(bytes: Uint8Array) {
  expect(Array.from(bytes.subarray(0, 8))).toEqual(Array.from(SIGNATURE))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const idat: Array<Uint8Array> = []
  let width = 0
  let at = 8
  while (at < bytes.length) {
    const length = view.getUint32(at)
    const type = new TextDecoder().decode(bytes.subarray(at + 4, at + 8))
    const data = bytes.subarray(at + 8, at + 8 + length)
    expect(view.getUint32(at + 8 + length)).toBe(crc32(bytes.subarray(at + 4, at + 8 + length)))
    if (type === 'IHDR') width = new DataView(data.buffer, data.byteOffset).getUint32(0)
    if (type === 'IDAT') idat.push(data)
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = 1 + width * 3
  return {
    width,
    pixel: (x: number, y: number): Array<number> => {
      expect(raw[y * stride]).toBe(0)
      const i = y * stride + 1 + x * 3
      return [raw[i]!, raw[i + 1]!, raw[i + 2]!]
    },
  }
}

const RATE = 8000

function encodeWav(samples: Int16Array): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(out.buffer)
  const tag = (at: number, text: string) => out.set(new TextEncoder().encode(text), at)
  tag(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((sample, i) => view.setInt16(44 + i * 2, sample, true))
  return out
}

function decodeWav(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => new TextDecoder().decode(bytes.subarray(at, at + 4))
  expect([tag(0), tag(8), tag(36)]).toEqual(['RIFF', 'WAVE', 'data'])
  expect(view.getUint16(20, true)).toBe(1)
  const length = view.getUint32(40, true)
  expect(44 + length).toBe(bytes.length)
  const samples = new Int16Array(length / 2)
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(44 + i * 2, true)
  return { rate: view.getUint32(24, true), samples }
}

/** A tone's frequency from its samples alone: sign changes per second, halved. */
function measuredHz(samples: Int16Array, rate: number): number {
  let crossings = 0
  for (let i = 1; i < samples.length; i++)
    if (samples[i - 1]! >= 0 !== samples[i]! >= 0) crossings++
  return crossings / 2 / (samples.length / rate)
}

const sha256 = (bytes: Uint8Array): `sha256:${string}` => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

// ── A stand-in native owner ─────────────────────────────────────────────────
//
// FixtureNativeOwner holds one document of named regions and keeps every
// revision of it, so a frame of an earlier revision can be drawn after the
// document has moved on. It decides a commit by the revision it is given and
// nothing else.

interface FixtureEdit {
  set?: Record<string, string>
  remove?: Array<string>
}

const HUMAN: ActorRef = { id: 'person', origin: 'editor' }
const AGENT: ActorRef = { id: 'agent', origin: 'agent', run: 'run-14' }

class FixtureNativeOwner implements EditOwner<FixtureEdit> {
  readonly document: ReferenceResource
  private revision = 1
  private readonly history = new Map<number, ReadonlyMap<string, string>>()

  constructor(
    readonly id: string,
    objectType: string,
    regions: Record<string, string>,
  ) {
    this.document = { kind: 'graph-object', objectId: id, objectType }
    this.history.set(1, new Map(Object.entries(regions)))
  }

  get currentRevision(): number {
    return this.revision
  }

  snapshot(revision = this.revision): ReadonlyMap<string, string> {
    const held = this.history.get(revision)
    if (!held) throw new Error(`The owner holds no revision ${revision}`)
    return held
  }

  private digestAt(revision: number) {
    return digestOf([...this.snapshot(revision)].sort(([a], [b]) => a.localeCompare(b)))
  }

  async at(revision: number): Promise<ReferenceLocation> {
    return {
      resource: this.document,
      revision,
      revisionKind: 'native_document',
      contentDigest: await this.digestAt(revision),
    }
  }

  async region(name: string, revision = this.revision): Promise<ReferenceLocation> {
    const text = this.snapshot(revision).get(name)
    return {
      resource: this.document,
      revision,
      revisionKind: 'native_document',
      anchor: { kind: 'region', id: name },
      ...(text !== undefined && { contentDigest: await digestOf(text) }),
    }
  }

  head() {
    return this.at(this.revision)
  }

  async regions(locations: ReadonlyArray<ReferenceLocation>) {
    const held = this.snapshot()
    return Promise.all(
      locations.map(async (location) =>
        location.anchor === undefined
          ? await this.digestAt(this.revision)
          : held.has(location.anchor.id)
            ? await digestOf(held.get(location.anchor.id))
            : undefined,
      ),
    )
  }

  cursorAt(revision: ReferenceLocation) {
    return { feed: 'fixture', after: String(revision.revision) }
  }

  async commit(edit: FixtureEdit, expected: ReferenceLocation, _actor: ActorRef): Promise<OwnerCommit> {
    if (Number(expected.revision) !== this.revision) throw new OwnerConflict(await this.head())
    const next = new Map(this.snapshot())
    for (const [name, text] of Object.entries(edit.set ?? {})) next.set(name, text)
    for (const name of edit.remove ?? []) next.delete(name)
    this.revision += 1
    this.history.set(this.revision, next)
    const names = [...Object.keys(edit.set ?? {}), ...(edit.remove ?? [])]
    return {
      revision: await this.at(this.revision),
      changed: await Promise.all(names.map((name) => this.region(name))),
    }
  }

  /** A person's commit, made through the same owner and the same fence as an agent's. */
  async person(edit: FixtureEdit) {
    return fenceEdit(this, { actor: HUMAN, edit, expectedRevision: await this.head() })
  }
}

/** What a perceiver may ask of the owner, with each ask logged in order beside the view's draws. */
const askingHead = (owner: FixtureNativeOwner, calls: Array<string>): PerceptionOwner => ({
  head: () => {
    calls.push('head')
    return owner.head()
  },
})

// ── A CAD part, and a view that draws it ────────────────────────────────────

const CAD_APP: ArtifactSourceRef = { kind: 'commit', repository: 'apps/cad-view', commit: 'c0ffee1' }
const CAD_APP_NEWER: ArtifactSourceRef = { kind: 'commit', repository: 'apps/cad-view', commit: 'c0ffee2' }
const CAD_RENDERER: RendererRef = {
  kind: 'fixture.raster',
  version: '1.0.0',
  environment: { colorSpace: 'srgb', size: '32x32', camera: 'front' },
}
const SIZE = 32
type Rgb = [number, number, number]
const BACKGROUND: Rgb = [240, 240, 240]
const HOLE_COLOR: Rgb = [10, 10, 10]
const RED: Rgb = [200, 40, 40]
const BLUE: Rgb = [40, 40, 200]
const GREEN: Rgb = [40, 200, 40]

const box = (x: number, y: number, w: number, h: number, color: Rgb) =>
  JSON.stringify({ kind: 'box', x, y, w, h, color })
const HOLE = JSON.stringify({ kind: 'hole', x: 6, y: 6, w: 4, h: 4 })

/** The owner's own selector for a feature: what its native operations take. */
const nativeSelector = (feature: string): SelectionRef => ({
  schema: 'fixture.cad.feature',
  version: '1',
  value: { feature },
  label: feature,
})

function rasterize(features: ReadonlyMap<string, string>): Uint8Array {
  const rgb = new Uint8Array(SIZE * SIZE * 3)
  for (let i = 0; i < SIZE * SIZE; i++) rgb.set(BACKGROUND, i * 3)
  for (const id of [...features.keys()].sort()) {
    const feature = JSON.parse(features.get(id)!) as {
      kind: 'box' | 'hole'
      x: number
      y: number
      w: number
      h: number
      color?: Rgb
    }
    const color = feature.kind === 'hole' ? HOLE_COLOR : feature.color!
    for (let y = 0; y < feature.h; y++)
      for (let x = 0; x < feature.w; x++) rgb.set(color, ((feature.y + y) * SIZE + feature.x + x) * 3)
  }
  return encodePng(SIZE, SIZE, rgb)
}

class FixtureCadView implements PerceptionView {
  /** The revision this canvas last loaded, and so the one it draws. */
  shown: number
  /** Runs while a draw is under way: a way to put another editor's commit in the race. */
  duringDraw?: () => Promise<unknown>
  private readonly frames = new Map<number, Uint8Array>()

  constructor(
    private readonly owner: FixtureNativeOwner,
    private readonly calls: Array<string>,
  ) {
    this.shown = owner.currentRevision
  }

  load(revision: number) {
    this.shown = revision
  }

  selectors(revision = this.shown): Record<string, SelectionRef> {
    return Object.fromEntries(
      [...this.owner.snapshot(revision).keys()].sort().map((id) => [`mesh:${id}`, nativeSelector(id)]),
    )
  }

  bindings(): Array<ViewBinding> {
    return Object.keys(this.selectors()).map((viewSelector) => ({
      viewSelector,
      label: viewSelector.slice('mesh:'.length),
      operations: ['edit-feature', 'measure-feature'],
    }))
  }

  async capture(request: CaptureRequest): Promise<RenderedCapture> {
    this.calls.push('capture')
    if (request.modality !== 'image') throw new Error('this view draws pixels only')
    const revision = this.shown
    await this.duringDraw?.()
    const kept = this.frames.get(revision)
    const frame = kept ?? rasterize(this.owner.snapshot(revision))
    this.frames.set(revision, frame)
    return {
      modality: 'image',
      bytes: new Uint8Array(frame),
      mediaType: 'image/png',
      renderer: CAD_RENDERER,
      rendered: await this.owner.at(revision),
      origin: kept ? 'cached' : 'live',
      visible: Object.keys(this.selectors(revision)),
    }
  }
}

function cadOperations(owner: FixtureNativeOwner) {
  const operations = new Operations({ source: CAD_APP })
  operations.define({
    name: 'edit-feature',
    version: '1',
    summary: 'Changes one feature of the part',
    input: { set: 'regions to write' },
    output: { set: 'regions written' },
    reproducibility: 'recorded',
    recovery: ['reopen'],
    edit: { document: owner.document, reconcile: 'none' },
    run: (input: { set: Record<string, string> }) => input,
  })
  operations.define({
    name: 'measure-feature',
    version: '1',
    summary: 'Reports the size of one feature',
    input: { feature: 'string' },
    output: { size: 'number' },
    reproducibility: 'deterministic',
    recovery: ['rerun'],
    run: (input: { feature: string }) => ({ feature: input.feature }),
  })
  return operations
}

const sourceAt = async (owner: FixtureNativeOwner, revision: number): Promise<ArtifactSourceRef> => ({
  kind: 'document',
  documentId: owner.id,
  position: String(revision),
  contentDigest: (await owner.at(revision)).contentDigest!,
})

async function bindingOf(
  view: PerceptionView & { shown: number; selectors: () => Record<string, SelectionRef> },
  owner: FixtureNativeOwner,
  presentation: Pick<ContextBinding['presentation'], 'source' | 'renderer'>,
  more: Partial<ContextBinding> = {},
): Promise<ContextBinding> {
  const binding: ContextBinding = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    presentation: {
      ...presentation,
      observed: await owner.at(view.shown),
      selectors: view.selectors(),
    },
    subject: { kind: 'source', source: await sourceAt(owner, view.shown) },
    ...more,
  }
  expect(readContextBinding(binding)).toBeDefined()
  return binding
}

/** An artifact's own rebinder: a feature that still exists is the same feature. */
const featureRebinder =
  (owner: FixtureNativeOwner): ViewRebinder & SelectionRebinder =>
  ({ from, expected, now }) => {
    const feature = (from.value as { feature: string }).feature
    const before = owner.snapshot(Number(expected.revision)).get(feature)
    const after = owner.snapshot(Number(now.revision)).get(feature)
    if (before === undefined) return { outcome: 'ambiguous', to: [], reason: `${feature} did not exist in the revision selected` }
    return after === undefined ? { outcome: 'removed', to: [] } : { outcome: 'preserved', to: [from] }
  }

async function cadScene() {
  const calls: Array<string> = []
  const owner = new FixtureNativeOwner('part-7', 'cad.part', {
    f1: box(2, 2, 12, 12, RED),
    f2: box(16, 2, 12, 12, BLUE),
  })
  const view = new FixtureCadView(owner, calls)
  const operations = cadOperations(owner)
  const session = new ContextSession()
  const perceiver = askingHead(owner, calls)
  const present = async (more: Partial<ContextBinding> = {}) =>
    session.set(await bindingOf(view, owner, { source: CAD_APP, renderer: CAD_RENDERER }, more))
  return { calls, owner, view, operations, session, perceiver, present }
}

/** The agent's CAD edit, proposed against what it inspected and decided by the real fence: revision 2. */
async function agentCarvesHole(scene: Awaited<ReturnType<typeof cadScene>>) {
  const inspected = await scene.owner.at(1)
  const invocation = await scene.operations.invoke<{ set: Record<string, string> }>(
    'edit-feature',
    { set: { f3: HOLE } },
    { expectedRevision: inspected, selection: nativeSelector('f1') },
  )
  const receipt = await fenceEdit(scene.owner, {
    actor: AGENT,
    edit: invocation.output,
    expectedRevision: invocation.edit!.expectedRevision,
    selection: invocation.edit!.selection,
  })
  const settled = settleEdit(invocation, receipt)
  expect(settled.committed).toBe(true)
  expect(receipt.resultingRevision?.revision).toBe(2)
  return receipt
}

/** The scene at the moment of AT-COR-014-01: the part is drawn at revision 2 and the document has moved to 3. */
async function renderedWhileNewerExists() {
  const scene = await cadScene()
  await agentCarvesHole(scene)
  scene.view.load(2)
  await scene.present()
  await scene.owner.person({ set: { f2: box(16, 2, 12, 12, GREEN) } })
  // The interface around the canvas refreshes to the newer revision; the canvas has not redrawn.
  scene.session.focus({ kind: 'source', source: await sourceAt(scene.owner, 3) })
  return scene
}

// ── AT-COR-014-01 ───────────────────────────────────────────────────────────

describe('AT-COR-014-01: a rendered CAD edit while a newer revision exists', () => {
  test('the observation names the revision that was drawn, not the newer one', async () => {
    const scene = await renderedWhileNewerExists()
    expect(scene.owner.currentRevision).toBe(3)
    scene.calls.length = 0

    const { observation, bytes } = await inspect(scene.view, { modality: 'image' }, {
      session: scene.session,
      owner: scene.perceiver,
    })

    expect(observation.observed.revision).toBe(2)
    expect(observation.observed.revisionKind).toBe('native_document')
    expect(observation.observed.contentDigest).toBe((await scene.owner.at(2)).contentDigest)
    expect(observation.head?.revision).toBe(3)
    expect(perceptionFreshness(observation)).toBe('stale')
    // The newer revision exists and is named as the head, never as what was drawn.
    expect(observation.observed.contentDigest).not.toBe((await scene.owner.at(3)).contentDigest)
    expect(observation.presented.source).toEqual(CAD_APP)
    expect(observation.renderer).toEqual(CAD_RENDERER)
    expect(readPerceptionObservation(observation)).toEqual(observation)
    expect(await perceptionIdHolds(observation)).toBe(true)

    // The bytes are the frame of revision 2, measured from the pixels: the hole is cut, and the
    // second feature is still blue. Revision 1 has no hole there; revision 3 has it green.
    expect(observation.content.digest).toBe(sha256(bytes))
    expect(observation.content.bytes).toBe(String(bytes.length))
    const frame = decodePng(bytes)
    expect(frame.pixel(7, 7)).toEqual(HOLE_COLOR)
    expect(frame.pixel(20, 6)).toEqual(BLUE)
    expect(decodePng(rasterize(scene.owner.snapshot(1))).pixel(7, 7)).toEqual(RED)
    expect(decodePng(rasterize(scene.owner.snapshot(3))).pixel(20, 6)).toEqual(GREEN)

    // What a label read from the interface around the canvas would have said.
    const around = scene.session.current!.subject!
    expect(around.kind === 'source' && around.source.kind === 'document' && around.source.position).toBe('3')
    // The draw came first, and the head was read after it.
    expect(scene.calls).toEqual(['capture', 'head'])
  })

  test('positive control: redrawn at the newer revision, the same flow names it and is current', async () => {
    const scene = await renderedWhileNewerExists()
    scene.view.load(3)
    await scene.present()
    const { observation, bytes } = await inspect(scene.view, { modality: 'image' }, {
      session: scene.session,
      owner: scene.perceiver,
    })
    expect(observation.observed.revision).toBe(3)
    expect(perceptionFreshness(observation)).toBe('current')
    expect(decodePng(bytes).pixel(20, 6)).toEqual(GREEN)
  })

  test('the selected feature resolves to the owner and selector native operations use', async () => {
    const scene = await renderedWhileNewerExists()
    const { observation } = await inspect(scene.view, { modality: 'image' }, {
      session: scene.session,
      owner: scene.perceiver,
    })
    const head = await scene.owner.head()
    const rebind = featureRebinder(scene.owner)

    const resolved = await resolveViewSelection(observation, 'mesh:f2', { head, rebind })
    if (resolved.status !== 'moved') throw new Error(`expected a moved selection, got ${resolved.status}`)
    expect(resolved.owner).toEqual(scene.owner.document)
    expect(resolved.at).toEqual(await scene.owner.at(2))
    expect(resolved.selection).toEqual(nativeSelector('f2'))
    expect(resolved.head).toEqual(head)
    expect(resolved.rebind).toMatchObject({ outcome: 'preserved', basis: 'domain', to: [nativeSelector('f2')] })

    // A native operation proposed from the resolution is bound to the same document, revision and selector.
    const invocation = await scene.operations.invoke<{ set: Record<string, string> }>(
      'edit-feature',
      { set: { f2: box(16, 2, 12, 12, RED) } },
      { expectedRevision: resolved.at, selection: resolved.selection },
    )
    expect(invocation.edit).toEqual(
      bindEdit({ document: scene.owner.document, reconcile: 'none' }, await scene.owner.at(2), nativeSelector('f2')),
    )
    // The native fence refuses it, for the same stale revision, and its own account of the selection is
    // the one perception gave.
    const receipt = await fenceEdit(scene.owner, {
      actor: AGENT,
      edit: invocation.output,
      expectedRevision: invocation.edit!.expectedRevision,
      selection: invocation.edit!.selection,
      rebind,
    })
    expect(receipt.disposition).toMatchObject({ kind: 'rejected', refusal: { code: 'revision_conflict' } })
    expect(receipt.selection).toEqual(resolved.rebind)
    expect(settleEdit(invocation, receipt).committed).toBe(false)
  })

  test('a stale selector is remapped or refused explicitly, never applied to the newer revision', async () => {
    const scene = await renderedWhileNewerExists()
    const { observation } = await inspect(scene.view, { modality: 'image' }, {
      session: scene.session,
      owner: scene.perceiver,
    })
    const head = await scene.owner.head()

    // No rebinder declared: the host says it does not know.
    const undeclared = await resolveViewSelection(observation, 'mesh:f2', { head })
    expect(undeclared).toMatchObject({ status: 'moved', rebind: { outcome: 'ambiguous', basis: 'undeclared', to: [] } })

    // A rebinder that fails, or answers nonsense, is ambiguous and says so.
    const failing = await resolveViewSelection(observation, 'mesh:f2', {
      head,
      rebind: () => {
        throw new Error('topology service down')
      },
    })
    expect(failing).toMatchObject({ status: 'moved', rebind: { outcome: 'ambiguous', basis: 'domain' } })
    expect((failing as { rebind: { reason?: string } }).rebind.reason).toContain('topology service down')
    const nonsense = await resolveViewSelection(observation, 'mesh:f2', {
      head,
      rebind: () => ({ outcome: 'preserved', to: [] }),
    })
    expect(nonsense).toMatchObject({ status: 'moved', rebind: { outcome: 'ambiguous', basis: 'domain' } })

    // The feature is removed in a later revision: the artifact's rebinder says removed.
    await scene.owner.person({ remove: ['f2'] })
    const removed = await resolveViewSelection(observation, 'mesh:f2', {
      head: await scene.owner.head(),
      rebind: featureRebinder(scene.owner),
    })
    expect(removed).toMatchObject({ status: 'moved', rebind: { outcome: 'removed', to: [] } })

    // Positive control: with the head at the revision drawn, the selector resolves as it was.
    const calm = await cadScene()
    await agentCarvesHole(calm)
    calm.view.load(2)
    await calm.present()
    const drawn = await inspect(calm.view, { modality: 'image' }, { session: calm.session, owner: calm.perceiver })
    expect(perceptionFreshness(drawn.observation)).toBe('current')
    expect(await resolveViewSelection(drawn.observation, 'mesh:f2', { head: await calm.owner.head() })).toMatchObject({
      status: 'resolved',
      owner: calm.owner.document,
      selection: nativeSelector('f2'),
    })
  })

  test('says when a view selector names nothing the owner can be asked about', async () => {
    const scene = await cadScene()
    await scene.present()
    // The view draws a decoration it has no owner selector for.
    const good = await scene.view.capture({ modality: 'image' })
    const observation = await observe(
      { ...good, visible: [...good.visible, 'decoration:grid'] },
      { binding: scene.session.capture()!, head: await scene.owner.head() },
    )
    const head = await scene.owner.head()
    expect(observation.unmapped).toEqual(['decoration:grid'])
    expect(await resolveViewSelection(observation, 'decoration:grid', { head })).toEqual({
      status: 'unbound',
      viewSelector: 'decoration:grid',
      reason: 'no_mapping',
    })
    expect(await resolveViewSelection(observation, 'mesh:f9', { head })).toEqual({
      status: 'unbound',
      viewSelector: 'mesh:f9',
      reason: 'not_visible',
    })
    expect(await resolveViewSelection(observation, 'mesh:f1', { head })).toMatchObject({ status: 'resolved' })
  })

  test('a frame is never labeled with the revision the interface around it claims', async () => {
    const scene = await renderedWhileNewerExists()
    // The binding itself now claims the newer revision, as a refreshed interface would.
    const refreshed = scene.session.capture()!
    refreshed.presentation.observed = await scene.owner.at(3)
    scene.session.set(refreshed)
    expect(scene.session.current!.presentation.observed!.revision).toBe(3)

    const { observation } = await inspect(scene.view, { modality: 'image' }, {
      session: scene.session,
      owner: scene.perceiver,
    })
    expect(observation.observed.revision).toBe(2)

    // A capture that claims a revision the owner does not have yet is refused outright.
    const good = await scene.view.capture({ modality: 'image' })
    const context = { binding: scene.session.capture()!, head: await scene.owner.head() }
    const claimsNewer = { ...good, rendered: { ...good.rendered, revision: 9 } }
    await expect(observe(claimsNewer, context)).rejects.toMatchObject({ code: 'revision' })
    expect((await observe(good, context)).observed.revision).toBe(2)
    expect((await observe({ ...good, rendered: await scene.owner.at(3) }, context)).observed.revision).toBe(3)
  })

  test('the head is read after the draw, so an edit landing during it makes the frame stale', async () => {
    const scene = await cadScene()
    await scene.present()
    scene.calls.length = 0
    scene.view.duringDraw = () => scene.owner.person({ set: { f2: box(16, 2, 12, 12, GREEN) } })
    const during = await inspect(scene.view, { modality: 'image' }, { session: scene.session, owner: scene.perceiver })
    expect(scene.calls).toEqual(['capture', 'head'])
    expect(during.observation.observed.revision).toBe(1)
    expect(during.observation.head?.revision).toBe(2)
    expect(perceptionFreshness(during.observation)).toBe('stale')
    expect(decodePng(during.bytes).pixel(20, 6)).toEqual(BLUE)
    // What reading the head before the draw would have claimed for the same frame.
    expect(perceptionFreshness({ ...during.observation, head: await scene.owner.at(1) })).toBe('current')

    // Positive control: with no edit during the draw, the same flow is current.
    const calm = await cadScene()
    await calm.present()
    const quiet = await inspect(calm.view, { modality: 'image' }, { session: calm.session, owner: calm.perceiver })
    expect(perceptionFreshness(quiet.observation)).toBe('current')
  })

  test('distinguishes current, cached, stale and unknown', async () => {
    const scene = await cadScene()
    await scene.present()
    const live = await inspect(scene.view, { modality: 'image' }, { session: scene.session, owner: scene.perceiver })
    const cached = await inspect(scene.view, { modality: 'image' }, { session: scene.session, owner: scene.perceiver })
    expect(cached.observation.origin).toBe('cached')
    expect(live.observation.content.digest).toBe(cached.observation.content.digest)
    expect(perceptionFreshness(live.observation)).toBe('current')
    expect(perceptionFreshness(cached.observation)).toBe('cached')
    // The owner has moved on since: both are stale.
    await scene.owner.person({ set: { f2: box(16, 2, 12, 12, GREEN) } })
    const later = await scene.owner.at(2)
    expect(perceptionFreshness(live.observation, later)).toBe('stale')
    expect(perceptionFreshness(cached.observation, later)).toBe('stale')
    // A head of another document, or none, is never read as current.
    const other = await new FixtureNativeOwner('other', 'cad.part', {}).at(1)
    expect(perceptionFreshness({ ...live.observation, head: undefined })).toBe('unknown')
    expect(perceptionFreshness(live.observation, other)).toBe('unknown')
  })

  test('a newer presentation that was not presented makes the frame stale, whatever the owner holds', async () => {
    const scene = await cadScene()
    await scene.present({ latest: { source: CAD_APP_NEWER, status: 'failed' } })
    const { observation } = await inspect(scene.view, { modality: 'image' }, {
      session: scene.session,
      owner: scene.perceiver,
    })
    expect(observation.presented.source).toEqual(CAD_APP)
    expect(observation.latest).toEqual({ source: CAD_APP_NEWER, status: 'failed' })
    expect(observation.observed.revision).toBe(1)
    expect(observation.head?.revision).toBe(1)
    expect(perceptionFreshness(observation)).toBe('stale')
    expect(perceptionFreshness(observation, await scene.owner.head())).toBe('stale')

    // Positive control: with nothing newer, the same frame at the same head is current.
    await scene.present()
    const plain = await inspect(scene.view, { modality: 'image' }, { session: scene.session, owner: scene.perceiver })
    expect(plain.observation.latest).toBeUndefined()
    expect(perceptionFreshness(plain.observation)).toBe('cached')
    const fresh = await cadScene()
    await fresh.present()
    expect(
      perceptionFreshness((await inspect(fresh.view, { modality: 'image' }, { session: fresh.session, owner: fresh.perceiver })).observation),
    ).toBe('current')
  })

  test('a refresh that fails keeps the last frame, marks it stale and never relabels it', async () => {
    const scene = await cadScene()
    await scene.present()
    const first = await inspect(scene.view, { modality: 'image' }, { session: scene.session, owner: scene.perceiver })
    expect(perceptionFreshness(first.observation)).toBe('current')

    await agentCarvesHole(scene)
    scene.view.load(2)
    const failing = await refreshPerception(first.observation, async () => {
      throw new Error('the renderer lost its context')
    })
    expect(failing).toEqual({
      status: 'kept',
      observation: first.observation,
      freshness: 'stale',
      reason: 'the renderer lost its context',
    })
    expect(failing.status === 'kept' && failing.observation.observed.revision).toBe(1)
    expect(await refreshPerception(undefined, async () => Promise.reject(new Error('no frame yet')))).toEqual({
      status: 'none',
      reason: 'no frame yet',
    })

    // Positive control: a refresh that succeeds replaces it, with the revision it drew.
    await scene.present()
    const refreshed = await refreshPerception(first.observation, async () =>
      (await inspect(scene.view, { modality: 'image' }, { session: scene.session, owner: scene.perceiver })).observation,
    )
    expect(refreshed.status).toBe('refreshed')
    expect(refreshed.status === 'refreshed' && refreshed.observation.observed.revision).toBe(2)
    expect(refreshed.status === 'refreshed' && perceptionFreshness(refreshed.observation)).toBe('current')
  })

  test('refuses what is not an observation', async () => {
    const scene = await cadScene()
    await scene.present()
    const good = await scene.view.capture({ modality: 'image' })
    const context = { binding: scene.session.capture()!, head: await scene.owner.head() }
    const other = await new FixtureNativeOwner('other', 'cad.part', {}).at(1)
    const faults: Array<[string, RenderedCapture, PerceptionRefusalCode]> = [
      ['empty', { ...good, bytes: new Uint8Array() }, 'empty'],
      ['text posing as a frame', { ...good, mediaType: 'text/plain' }, 'media_type'],
      ['a frame posing as audio', { ...good, modality: 'audio' }, 'media_type'],
      ['no renderer settings', { ...good, renderer: { ...good.renderer, environment: {} } }, 'renderer'],
      [
        'whatever is current',
        { ...good, rendered: { resource: scene.owner.document, revision: 'main', revisionKind: 'mutable_alias' } },
        'revision',
      ],
      ['a revision with no kind', { ...good, rendered: { resource: scene.owner.document, revision: 1 } }, 'revision'],
      ['a segment of a picture', { ...good, segment: { startMs: 0, endMs: 10 } }, 'segment'],
      ['an unnamed selector', { ...good, visible: [''] }, 'selector'],
    ]
    for (const [, capture, code] of faults) {
      const refusal = await observe(capture, context).catch((error: unknown) => error)
      expect(refusal).toBeInstanceOf(PerceptionRefusal)
      expect((refusal as PerceptionRefusal).code).toBe(code)
    }
    await expect(observe(good, { ...context, head: other })).rejects.toMatchObject({ code: 'document' })
    // The same capture, with no fault, is an observation.
    expect((await observe(good, context)).modality).toBe('image')

    // A view that answers another modality than the one asked for is refused by the inspection.
    const wrong: PerceptionView = { bindings: () => [], capture: () => ({ ...good, modality: 'scene', mediaType: 'application/json' }) }
    await expect(
      inspect(wrong, { modality: 'image' }, { session: scene.session, owner: scene.perceiver }),
    ).rejects.toMatchObject({ code: 'modality' })
    const empty = new ContextSession()
    await expect(
      inspect(scene.view, { modality: 'image' }, { session: empty, owner: scene.perceiver }),
    ).rejects.toMatchObject({ code: 'nothing_presented' })
  })

  test('an observation read back is the same observation, and a changed one is not', async () => {
    const scene = await renderedWhileNewerExists()
    const { observation } = await inspect(scene.view, { modality: 'image' }, {
      session: scene.session,
      owner: scene.perceiver,
    })
    const stored = JSON.parse(JSON.stringify(observation)) as PerceptionObservation
    expect(readPerceptionObservation(stored)).toEqual(observation)
    expect(await perceptionIdHolds(stored)).toBe(true)

    const changed = structuredClone(stored)
    changed.observed.revision = 3
    expect(readPerceptionObservation(changed)).toBeDefined()
    expect(await perceptionIdHolds(changed)).toBe(false)

    const unreadable: Array<unknown> = [
      { ...stored, extra: 1 },
      { ...stored, modality: 'video' },
      { ...stored, content: { ...stored.content, mediaType: 'audio/wav' } },
      { ...stored, observed: { ...stored.observed, revisionKind: 'mutable_alias' } },
      { ...stored, renderer: { ...stored.renderer, environment: {} } },
      { ...stored, unmapped: ['mesh:f1'] },
      { ...stored, segment: { startMs: 0, endMs: 5 } },
    ]
    for (const bad of unreadable) expect(readPerceptionObservation(bad)).toBeUndefined()
  })
})

// ── A music score, and a generated view that plays it ───────────────────────

const MUSIC_APP: ArtifactSourceRef = { kind: 'commit', repository: 'generated/score-view', commit: 'a11ce01' }
const MUSIC_RENDERER: RendererRef = {
  kind: 'fixture.synth',
  version: '2.1.0',
  environment: { sampleRate: String(RATE), channels: '1', encoding: 'pcm_s16le' },
}
const PITCH_HZ: Record<string, number> = { A4: 440, C5: 523.25, E5: 659.25 }

interface ScoreNote {
  pitch: string
  startMs: number
  endMs: number
}
const note = (pitch: string, startMs: number, endMs: number) => JSON.stringify({ pitch, startMs, endMs })
const notesIn = (score: ReadonlyMap<string, string>) =>
  [...score.entries()]
    .filter(([id]) => id.startsWith('n'))
    .map(([id, json]) => ({ id, ...(JSON.parse(json) as ScoreNote) }))
    .sort((a, b) => a.startMs - b.startMs)
const noteSelector = (id: string): SelectionRef => ({
  schema: 'fixture.score.note',
  version: '1',
  value: { note: id },
  label: id,
})

const msToSample = (ms: number) => Math.round((ms * RATE) / 1000)

function synthesize(score: ReadonlyMap<string, string>, semitones: number): Int16Array {
  const notes = notesIn(score)
  const samples = new Int16Array(msToSample(Math.max(...notes.map((n) => n.endMs))))
  for (const n of notes) {
    const hz = PITCH_HZ[n.pitch]! * 2 ** (semitones / 12)
    for (let i = msToSample(n.startMs); i < msToSample(n.endMs); i++)
      samples[i] = Math.round(16000 * Math.sin((2 * Math.PI * hz * (i - msToSample(n.startMs))) / RATE))
  }
  return samples
}

class FixtureMusicView implements PerceptionView {
  shown: number
  private readonly sound = new Map<string, Uint8Array>()

  constructor(
    private readonly owner: FixtureNativeOwner,
    private readonly calls: Array<string>,
    /** What a generated view may get wrong: controls that mean nothing, and a renderer that transposes. */
    private readonly faults: { mysteryControls?: boolean; transposesBy?: number } = {},
  ) {
    this.shown = owner.currentRevision
  }

  selectors(revision = this.shown): Record<string, SelectionRef> {
    return Object.fromEntries(notesIn(this.owner.snapshot(revision)).map((n) => [`note:${n.id}`, noteSelector(n.id)]))
  }

  bindings(): Array<ViewBinding> {
    return [
      ...notesIn(this.owner.snapshot(this.shown)).map((n) => ({
        viewSelector: `note:${n.id}`,
        label: `${n.pitch} at ${n.startMs} ms`,
        operations: ['transpose'],
      })),
      { viewSelector: 'transport:play', label: 'Play', operations: ['play'] },
      ...(this.faults.mysteryControls
        ? [
            { viewSelector: 'knob:mystery', label: 'Shape', operations: [] },
            { viewSelector: 'btn:export', label: 'Export', operations: ['export-mp3'] },
          ]
        : []),
    ]
  }

  async capture(request: CaptureRequest): Promise<RenderedCapture> {
    this.calls.push('capture')
    const revision = this.shown
    const visible = [...Object.keys(this.selectors(revision)), 'transport:play']
    const common = { renderer: MUSIC_RENDERER, rendered: await this.owner.at(revision), visible }
    if (request.modality === 'structured_view')
      return {
        ...common,
        modality: 'structured_view',
        bytes: new TextEncoder().encode(JSON.stringify({ controls: this.bindings() })),
        mediaType: 'application/json',
        origin: 'live',
      }
    if (request.modality !== 'audio') throw new Error('this view plays and describes itself')
    const all = synthesize(this.owner.snapshot(revision), this.faults.transposesBy ?? 0)
    const segment = request.segment ?? { startMs: 0, endMs: Math.round((all.length * 1000) / RATE) }
    const key = `${revision}:${segment.startMs}-${segment.endMs}`
    const kept = this.sound.get(key)
    const wav = kept ?? encodeWav(all.slice(msToSample(segment.startMs), msToSample(segment.endMs)))
    this.sound.set(key, wav)
    return {
      ...common,
      modality: 'audio',
      bytes: new Uint8Array(wav),
      mediaType: 'audio/wav',
      origin: kept ? 'cached' : 'live',
      segment,
    }
  }
}

function musicOperations(owner: FixtureNativeOwner) {
  const operations = new Operations({ source: MUSIC_APP })
  operations.define({
    name: 'transpose',
    version: '1',
    summary: 'Moves a note by semitones',
    input: { semitones: 'integer' },
    output: { set: 'regions written' },
    reproducibility: 'recorded',
    recovery: ['reopen'],
    edit: { document: owner.document, reconcile: 'none' },
    run: (input: { set: Record<string, string> }) => input,
  })
  operations.define({
    name: 'play',
    version: '1',
    summary: 'Plays the score from a time',
    input: { fromMs: 'number' },
    output: { playing: 'boolean' },
    reproducibility: 'deterministic',
    recovery: ['rerun'],
    run: (_input: { fromMs: number }) => ({ playing: true }),
  })
  return operations
}

/** A score at revision 2: a person has already added a title region beside the three notes. */
async function musicScene(faults: ConstructorParameters<typeof FixtureMusicView>[2] = {}) {
  const calls: Array<string> = []
  const owner = new FixtureNativeOwner('score-3', 'music.score', {
    n1: note('A4', 0, 200),
    n2: note('C5', 200, 400),
    n3: note('E5', 400, 600),
  })
  await owner.person({ set: { title: 'Arpeggio' } })
  const view = new FixtureMusicView(owner, calls, faults)
  const operations = musicOperations(owner)
  const session = new ContextSession()
  const perceiver = askingHead(owner, calls)
  const present = async () =>
    session.set(await bindingOf(view, owner, { source: MUSIC_APP, renderer: MUSIC_RENDERER }))
  await present()
  return { calls, owner, view, operations, session, perceiver, present }
}

const SCORE_EVALUATOR: Evaluator = {
  schema: 'fixture.evaluator',
  version: '1',
  name: 'score-pitches',
  source: { kind: 'commit', repository: 'evaluators/score', commit: 'e1' },
}

/** The domain check: the owner's own data at one revision, judged by a criterion fixed beforehand. */
async function scoreCheck(
  owner: FixtureNativeOwner,
  revision: number,
  expected = ['A4', 'C5', 'E5'],
  judged?: EvaluationJudged,
): Promise<DomainCheck> {
  const source = await sourceAt(owner, revision)
  const goal = await criterion({
    name: 'score-pitches',
    version: '1',
    establishes: ['the score names these pitches in order'],
    doesNotEstablish: ['how the score sounds'],
    assumptions: [],
    cases: [{ name: 'pitches', input: {}, expected }],
  })
  const receipt = await evaluate(
    goal,
    { kind: 'source', source },
    SCORE_EVALUATOR,
    () => notesIn(owner.snapshot(revision)).map((n) => n.pitch),
    judged,
  )
  return { receipt, at: sourceLocation(source) }
}

/** Listens to the bytes: each note's frequency from its own samples, against the owner's data at that revision. */
function listen(
  bytes: Uint8Array,
  score: ReadonlyMap<string, string>,
): Pick<PerceptualInspection, 'verdict' | 'findings' | 'limitations'> {
  const { rate, samples } = decodeWav(bytes)
  const heard = notesIn(score).map((n) => {
    const hz = measuredHz(samples.subarray(msToSample(n.startMs), msToSample(n.endMs)), rate)
    const want = PITCH_HZ[n.pitch]!
    return { n, hz, want, ok: Math.abs(hz - want) / want < 0.015 }
  })
  return {
    verdict: heard.every((item) => item.ok) ? 'pass' : 'fail',
    findings: heard.map(
      ({ n, hz, want, ok }) =>
        `${n.pitch} at ${n.startMs}-${n.endMs} ms measures ${hz.toFixed(0)} Hz against ${want} Hz: ${ok ? 'in tune' : 'out of tune'}`,
    ),
    limitations: ['one mono channel at 8 kHz', 'timbre and loudness were not assessed'],
  }
}

async function heardScore(scene: Awaited<ReturnType<typeof musicScene>>): Promise<PerceptualInspection> {
  const { observation, bytes } = await inspect(
    scene.view,
    { modality: 'audio', segment: { startMs: 0, endMs: 600 } },
    { session: scene.session, owner: scene.perceiver },
  )
  expect(observation.content.digest).toBe(sha256(bytes))
  return { observation, ...listen(bytes, scene.owner.snapshot(Number(observation.observed.revision))) }
}

// ── AT-COR-014-02 ───────────────────────────────────────────────────────────

describe('AT-COR-014-02: a generated view of a music artifact', () => {
  test('replacing the workspace with a generated view, the agent enumerates its bindings and operations', async () => {
    // The workspace shows a CAD part.
    const workspace = await cadScene()
    await workspace.present()
    const session = workspace.session
    expect(Object.keys(session.current!.presentation.selectors!)).toEqual(['mesh:f1', 'mesh:f2'])

    // A generated view of a score replaces it in the same session.
    const music = await musicScene({ mysteryControls: true })
    session.set(await bindingOf(music.view, music.owner, { source: MUSIC_APP, renderer: MUSIC_RENDERER }))
    const inventory = enumerateBindings(music.view, session.current!, music.operations)

    expect(inventory.absent).toEqual([])
    expect(inventory.bindings.map((entry) => entry.viewSelector).sort()).toEqual([
      'note:n1',
      'note:n2',
      'note:n3',
      'transport:play',
    ])
    const first = inventory.bindings.find((entry) => entry.viewSelector === 'note:n1')!
    expect(first.object).toEqual(noteSelector('n1'))
    expect(first.operations).toEqual([music.operations.describe('transpose')!])
    const play = inventory.bindings.find((entry) => entry.viewSelector === 'transport:play')!
    expect(play.object).toBeUndefined()
    expect(play.operations.map((operation) => operation.name)).toEqual(['play'])
    expect(inventory.operations.map(({ operation, drivenBy }) => [operation.name, drivenBy.slice().sort()])).toEqual([
      ['play', ['transport:play']],
      ['transpose', ['note:n1', 'note:n2', 'note:n3']],
    ])
    // Nothing of the replaced workspace is in the inventory.
    expect(inventory.bindings.some((entry) => entry.viewSelector.startsWith('mesh:'))).toBe(false)
    // What is only decoration, or points at nothing, is reported rather than left to be guessed at from pixels.
    expect(inventory.problems).toEqual([
      { viewSelector: 'knob:mystery', code: 'unbound' },
      { viewSelector: 'btn:export', code: 'undefined_operation', operation: 'export-mp3' },
    ])

    // And what it then shows is the generated view's, drawn by its own renderer.
    const { observation } = await inspect(music.view, { modality: 'audio' }, { session, owner: music.perceiver })
    expect(observation.presented.source).toEqual(MUSIC_APP)
    expect(observation.renderer).toEqual(MUSIC_RENDERER)
    expect(Object.keys(observation.selectors).sort()).toEqual(['note:n1', 'note:n2', 'note:n3'])
    expect(observation.unmapped).toEqual(['transport:play'])
  })

  test('positive control: a view whose controls all mean something has no problems', async () => {
    const music = await musicScene()
    const inventory = enumerateBindings(music.view, music.session.current!, music.operations)
    expect(inventory.problems).toEqual([])
    expect(inventory.bindings).toHaveLength(4)
  })

  test('a view that binds a selector twice, and a view older than perception, say so', async () => {
    const music = await musicScene()
    const twice: Pick<PerceptionView, 'bindings'> = {
      bindings: () => [...music.view.bindings(), { viewSelector: 'note:n1', label: 'again', operations: ['transpose'] }],
    }
    expect(enumerateBindings(twice, music.session.current!, music.operations).problems).toEqual([
      { viewSelector: 'note:n1', code: 'duplicate' },
    ])

    // A presentation that predates perception states none of it, and the inventory says so.
    const old: ContextBinding = { schema: ARTIFACT_RUNTIME_SCHEMA, presentation: { source: MUSIC_APP } }
    expect(readContextBinding(old)).toEqual(old)
    expect(absentPerception(old)).toEqual(['renderer', 'observed', 'selectors'])
    const inventory = enumerateBindings(music.view, old, music.operations)
    expect(inventory.absent).toEqual(['renderer', 'observed', 'selectors'])
    expect(inventory.bindings.every((entry) => entry.object === undefined)).toBe(true)
    expect(absentPerception(music.session.current!)).toEqual([])
  })

  test('the actual audio and the domain check are both attached to acceptance', async () => {
    const scene = await musicScene()
    const inspection = await heardScore(scene)
    const head = await scene.owner.head()
    const check = await scoreCheck(scene.owner, 2)

    // The audio, decoded here, is the score at the revision observed.
    const { rate, samples } = decodeWav(
      (await scene.view.capture({ modality: 'audio', segment: { startMs: 0, endMs: 600 } })).bytes,
    )
    expect(rate).toBe(RATE)
    const heardHz = [0, 200, 400].map((from) => measuredHz(samples.subarray(msToSample(from), msToSample(from + 200)), rate))
    for (const [i, want] of [440, 523.25, 659.25].entries()) expect(Math.abs(heardHz[i]! - want) / want).toBeLessThan(0.015)
    expect(inspection.observation.observed.revision).toBe(2)
    expect(inspection.observation.segment).toEqual({ startMs: 0, endMs: 600 })
    expect(inspection.observation.renderer.environment).toEqual({ sampleRate: '8000', channels: '1', encoding: 'pcm_s16le' })
    expect(inspection.verdict).toBe('pass')

    const acceptance = await acceptWithPerception({ head, require: ['audio'], perception: [inspection], domain: [check] })
    expect(acceptance.unmet).toEqual([])
    expect(acceptance.accepted).toBe(true)
    expect(acceptance.at).toEqual(head)
    expect(acceptance.perception).toEqual([
      {
        observation: inspection.observation.id,
        modality: 'audio',
        content: inspection.observation.content.digest,
        freshness: 'current',
        verdict: 'pass',
        findings: inspection.findings,
        limitations: inspection.limitations,
      },
    ])
    expect(acceptance.perception[0]!.findings).toHaveLength(3)
    expect(acceptance.domain).toEqual([
      {
        receipt: check.receipt.id,
        criterion: check.receipt.criterion,
        at: check.at!,
        passed: 1,
        failed: 0,
        establishes: check.receipt.establishes,
        notEstablished: ['how the score sounds'],
      },
    ])
    expect(await acceptanceIdHolds(acceptance)).toBe(true)
    expect(await acceptanceIdHolds({ ...acceptance, accepted: false })).toBe(false)
  })

  test('acceptance is not met when either check is missing, wrong, stale or not independent', async () => {
    const scene = await musicScene()
    const inspection = await heardScore(scene)
    const head = await scene.owner.head()
    const check = await scoreCheck(scene.owner, 2)
    const base = { head, require: ['audio'] as Array<PerceptionModality>, perception: [inspection], domain: [check] }
    const codes = async (input: typeof base) => (await acceptWithPerception(input)).unmet.map((reason) => reason.code)

    // Positive control: nothing wrong is met.
    expect(await codes(base)).toEqual([])

    // A structured view of the same score is not audio.
    const described = await inspect(scene.view, { modality: 'structured_view' }, { session: scene.session, owner: scene.perceiver })
    expect(described.observation.modality).toBe('structured_view')
    expect(described.observation.content.mediaType).toBe('application/json')
    const asDescription: PerceptualInspection = {
      observation: described.observation,
      verdict: 'pass',
      findings: ['the controls are named'],
      limitations: [],
    }
    expect(await codes({ ...base, perception: [asDescription] })).toEqual(['no_perception'])
    expect(await codes({ ...base, require: ['audio', 'structured_view'], perception: [inspection, asDescription] })).toEqual([])

    expect(await codes({ ...base, perception: [] })).toEqual(['no_perception'])
    expect(await codes({ ...base, domain: [] })).toEqual(['no_domain_check'])
    expect(await codes({ ...base, perception: [{ ...inspection, findings: [' '] }] })).toEqual(['no_findings'])
    expect(await codes({ ...base, perception: [{ ...inspection, verdict: 'fail' }] })).toEqual(['perception_failed'])

    // The domain judged another revision than the one drawn and played now.
    const earlier = await scoreCheck(scene.owner, 1)
    expect(await codes({ ...base, domain: [earlier] })).toEqual(['revision_mismatch'])
    // A domain check that did not pass.
    const wrong = await scoreCheck(scene.owner, 2, ['A4', 'C5', 'F5'])
    expect(await codes({ ...base, domain: [wrong] })).toEqual(['domain_failed'])
    // A receipt with no cases establishes nothing.
    const none = await evaluate(
      await criterion({ name: 'empty', version: '1', establishes: ['anything'], doesNotEstablish: [], assumptions: [], cases: [] }),
      { kind: 'source', source: await sourceAt(scene.owner, 2) },
      SCORE_EVALUATOR,
      () => 0,
    )
    expect(await codes({ ...base, domain: [{ receipt: none, at: check.at }] })).toEqual(['domain_failed'])

    // The "domain check" is the render judged again: the candidate is the audio itself.
    const render = await resultRef({
      content: inspection.observation.content.digest,
      mediaType: 'audio/wav',
      provenance: { kind: 'captured', capturedAt: '2026-11-30T00:00:00Z', unknowns: [] },
      reproducibility: 'unknown',
    })
    const rejudged = await evaluate(
      await criterion({ name: 'sounds-right', version: '1', establishes: ['it sounds right'], doesNotEstablish: [], assumptions: [], cases: [{ name: 'a', input: {}, expected: 1 }] }),
      { kind: 'result', result: render },
      SCORE_EVALUATOR,
      () => 1,
    )
    expect(await codes({ ...base, domain: [{ receipt: rejudged, at: check.at }] })).toEqual(['domain_is_the_render'])

    // Tampering: an observation or a receipt changed without its id recomputed is refused.
    const forgedObservation = structuredClone(inspection)
    forgedObservation.observation.observed.revision = 7
    expect(await codes({ ...base, perception: [forgedObservation] })).toEqual(['invalid', 'no_perception'])
    const forgedReceipt = { ...check, receipt: { ...check.receipt, passed: 99 } }
    expect(await codes({ ...base, domain: [forgedReceipt] })).toEqual(['invalid'])
    expect(() => acceptWithPerception({ ...base, require: [] })).toThrow('Name the modalities')
  })

  test('a stale or cached observation is not current, and a document that moved is not what was checked', async () => {
    const scene = await musicScene()
    const inspection = await heardScore(scene)
    const check = await scoreCheck(scene.owner, 2)
    // The same segment again is the kept sound, not a new draw.
    const again = await heardScore(scene)
    expect(again.observation.origin).toBe('cached')
    const cached = await acceptWithPerception({ head: await scene.owner.head(), require: ['audio'], perception: [again], domain: [check] })
    expect(cached.unmet).toEqual([{ code: 'not_current', observation: again.observation.id, state: 'cached' }])
    expect((await acceptWithPerception({ head: await scene.owner.head(), require: ['audio'], perception: [inspection], domain: [check] })).accepted).toBe(true)

    // The score moves on after the audio was heard and the check was made.
    await scene.owner.person({ set: { n4: note('E5', 600, 800) } })
    const moved = await acceptWithPerception({ head: await scene.owner.head(), require: ['audio'], perception: [inspection], domain: [check] })
    expect(moved.accepted).toBe(false)
    expect(moved.unmet.map((reason) => reason.code).sort()).toEqual(['not_current', 'revision_mismatch'])
    expect(moved.perception[0]!.freshness).toBe('stale')
  })

  test('complementary checks: a domain pass does not excuse audio that is wrong, and the reverse', async () => {
    // The score says A4, C5, E5; the renderer plays them two semitones high. The domain check cannot hear it.
    const buggy = await musicScene({ transposesBy: 2 })
    const heard = await heardScore(buggy)
    expect(heard.verdict).toBe('fail')
    expect(heard.findings[0]).toContain('out of tune')
    const check = await scoreCheck(buggy.owner, 2)
    expect(check.receipt.failed).toBe(0)
    const refused = await acceptWithPerception({ head: await buggy.owner.head(), require: ['audio'], perception: [heard], domain: [check] })
    expect(refused.accepted).toBe(false)
    expect(refused.unmet).toEqual([{ code: 'perception_failed', observation: heard.observation.id }])
    // The record keeps what was heard beside what was checked.
    expect(refused.perception[0]!.findings).toEqual(heard.findings)
    expect(refused.domain[0]!.receipt).toBe(check.receipt.id)

    // Positive control: the faithful renderer, same score, same check, is accepted.
    const faithful = await musicScene()
    const heardFaithful = await heardScore(faithful)
    const good = await acceptWithPerception({
      head: await faithful.owner.head(),
      require: ['audio'],
      perception: [heardFaithful],
      domain: [await scoreCheck(faithful.owner, 2)],
    })
    expect(good.accepted).toBe(true)

    // The reverse: the audio is right and the score does not say what the criterion requires.
    const wrong = await acceptWithPerception({
      head: await faithful.owner.head(),
      require: ['audio'],
      perception: [heardFaithful],
      domain: [await scoreCheck(faithful.owner, 2, ['A4', 'C5', 'G5'])],
    })
    expect(wrong.unmet.map((reason) => reason.code)).toEqual(['domain_failed'])
  })

  test('a geometry observation from the CAD part is attached to acceptance the same way', async () => {
    const scene = await renderedWhileNewerExists()
    scene.view.load(3)
    await scene.present()
    const { observation, bytes } = await inspect(scene.view, { modality: 'image' }, { session: scene.session, owner: scene.perceiver })
    const frame = decodePng(bytes)
    const green = frame.pixel(20, 6)
    const inspection: PerceptualInspection = {
      observation,
      verdict: green.join() === GREEN.join() && frame.pixel(7, 7).join() === HOLE_COLOR.join() ? 'pass' : 'fail',
      findings: [`the hole is cut at (7, 7) and the second feature is ${green.join(',')}`],
      limitations: ['a 32 by 32 front view; depth and edges were not assessed'],
    }
    const source = await sourceAt(scene.owner, 3)
    const goal = await criterion({
      name: 'part-features',
      version: '1',
      establishes: ['the part holds a hole and two boxes'],
      doesNotEstablish: ['that it drew'],
      assumptions: [],
      cases: [{ name: 'features', input: {}, expected: ['f1', 'f2', 'f3'] }],
    })
    const receipt = await evaluate(goal, { kind: 'source', source }, SCORE_EVALUATOR, () => [...scene.owner.snapshot(3).keys()].sort())
    const head = await scene.owner.head()
    const accepted = await acceptWithPerception({ head, require: ['image'], perception: [inspection], domain: [{ receipt, at: sourceLocation(source) }] })
    expect(accepted.accepted).toBe(true)
    expect(accepted.perception[0]!.content).toBe(sha256(bytes))

    // The frame of revision 2 under the same domain check of revision 3 is not accepted.
    scene.view.load(2)
    await scene.present()
    const old = await inspect(scene.view, { modality: 'image' }, { session: scene.session, owner: scene.perceiver })
    const stale = await acceptWithPerception({
      head,
      require: ['image'],
      perception: [{ ...inspection, observation: old.observation }],
      domain: [{ receipt, at: sourceLocation(source) }],
    })
    expect(stale.unmet).toEqual([{ code: 'not_current', observation: old.observation.id, state: 'stale' }])
  })
})

// ── The contract ────────────────────────────────────────────────────────────

describe('what a presentation states about perception is validated, and optional', () => {
  const base = (): ContextBinding => ({ schema: ARTIFACT_RUNTIME_SCHEMA, presentation: { source: MUSIC_APP } })

  test('a renderer names itself, its version and at least one setting', async () => {
    const owner = new FixtureNativeOwner('d', 'music.score', { n1: note('A4', 0, 200) })
    const observed = await owner.at(1)
    const withPresentation = (more: object) => ({ ...base(), presentation: { source: MUSIC_APP, ...more } })
    expect(readContextBinding(withPresentation({ renderer: MUSIC_RENDERER, observed, selectors: { 'note:n1': noteSelector('n1') } }))).toBeDefined()
    expect(readRendererRef(MUSIC_RENDERER)).toEqual(MUSIC_RENDERER)

    const bad: Array<[string, object]> = [
      ['a renderer with no settings', { renderer: { ...MUSIC_RENDERER, environment: {} } }],
      ['a renderer with no version', { renderer: { kind: 'x', environment: { a: 'b' } } }],
      ['a renderer with a setting that is not text', { renderer: { ...MUSIC_RENDERER, environment: { rate: 8000 } } }],
      ['a renderer executable that is not a digest', { renderer: { ...MUSIC_RENDERER, executable: 'abc' } }],
      ['whatever revision is current', { observed: { resource: owner.document, revision: 'main', revisionKind: 'mutable_alias' } }],
      ['an observed location that is not one', { observed: { resource: { kind: 'nothing' }, revision: 1 } }],
      ['a selector that is not a selection', { selectors: { 'note:n1': { value: 1 } } }],
      ['a selector larger than 2 KB', { selectors: { 'note:n1': { ...noteSelector('n1'), value: 'x'.repeat(3000) } } }],
      ['an unnamed view selector', { selectors: { '': noteSelector('n1') } }],
    ]
    for (const [, more] of bad) expect(readContextBinding(withPresentation(more))).toBeUndefined()
    // Positive controls for the same members, valid.
    expect(readContextBinding(withPresentation({ renderer: { ...MUSIC_RENDERER, executable: await digestOf('wasm') } }))).toBeDefined()
    expect(readContextBinding(withPresentation({ observed }))).toBeDefined()
    expect(readContextBinding(withPresentation({ selectors: {} }))).toBeDefined()
  })

  test('is exported through the runtime library index', () => {
    for (const name of [
      'observe',
      'inspect',
      'perceptionFreshness',
      'resolveViewSelection',
      'enumerateBindings',
      'acceptWithPerception',
      'refreshPerception',
      'readPerceptionObservation',
      'perceptionIdHolds',
      'acceptanceIdHolds',
      'readRendererRef',
      'readSelectorMap',
      'absentPerception',
    ] as const)
      expect(typeof runtime[name]).toBe('function')
    expect(runtime.PERCEPTION_MODALITIES).toEqual(['image', 'audio', 'scene', 'structured_view'])
    expect(runtime.FRESHNESS).toEqual(['current', 'cached', 'stale', 'unknown'])
    expect(new runtime.PerceptionRefusal('empty', 'x').code).toBe('empty')
  })
})

describe('a domain receipt that records the revision it judged', () => {
  test('without one, a receipt keeps its shape and id; with one, acceptance reads it from the receipt', async () => {
    const scene = await musicScene()
    const inspection = await heardScore(scene)
    const head = await scene.owner.head()
    const plain = await scoreCheck(scene.owner, 2)
    const again = await scoreCheck(scene.owner, 2, undefined, {})
    expect('at' in plain.receipt).toBe(false)
    expect('perception' in plain.receipt).toBe(false)
    expect(again.receipt.id).toBe(plain.receipt.id)

    const recorded = await scoreCheck(scene.owner, 2, undefined, { at: plain.at! })
    expect(recorded.receipt.at).toEqual(plain.at)
    expect(recorded.receipt.id).not.toBe(plain.receipt.id)
    const acceptance = await acceptWithPerception({
      head,
      require: ['audio'],
      perception: [inspection],
      domain: [{ receipt: recorded.receipt }],
    })
    expect(acceptance.unmet).toEqual([])
    expect(acceptance.accepted).toBe(true)
    expect(acceptance.domain[0]!.at).toEqual(plain.at!)
  })

  test('the recorded revision is what is checked: an older one, a contradicting one, or none is not met', async () => {
    const scene = await musicScene()
    const inspection = await heardScore(scene)
    const head = await scene.owner.head()
    const atTwo = (await scoreCheck(scene.owner, 2)).at!
    const atOne = (await scoreCheck(scene.owner, 1)).at!
    const accept = (domain: Array<DomainCheck>) =>
      acceptWithPerception({ head, require: ['audio'], perception: [inspection], domain })

    const recordedTwo = (await scoreCheck(scene.owner, 2, undefined, { at: atTwo })).receipt
    // Positive control: the same location stated beside it agrees.
    expect((await accept([{ receipt: recordedTwo, at: atTwo }])).accepted).toBe(true)

    // A receipt that records an older revision judged something the head has moved past.
    const recordedOne = (await scoreCheck(scene.owner, 2, undefined, { at: atOne })).receipt
    expect((await accept([{ receipt: recordedOne }])).unmet.map((reason) => reason.code)).toEqual(['revision_mismatch'])
    // Saying otherwise beside it does not override what the receipt records.
    const contradicted = await accept([{ receipt: recordedOne, at: atTwo }])
    expect(contradicted.unmet).toEqual([
      {
        code: 'invalid',
        subject: 'receipt',
        id: recordedOne.id,
        why: 'the revision stated beside it is not the revision the receipt records',
      },
    ])
    // A receipt that records nothing, with nothing stated beside it, judged no known revision.
    const plain = (await scoreCheck(scene.owner, 2)).receipt
    expect((await accept([{ receipt: plain }])).unmet.map((reason) => reason.code)).toEqual(['invalid'])
  })

  test('a receipt that read the observation it complements is not independent of it', async () => {
    const scene = await musicScene()
    const inspection = await heardScore(scene)
    const head = await scene.owner.head()
    const at = (await scoreCheck(scene.owner, 2)).at!
    const accept = async (perception: Array<`sha256:${string}`>) =>
      acceptWithPerception({
        head,
        require: ['audio'],
        perception: [inspection],
        domain: [{ receipt: (await scoreCheck(scene.owner, 2, undefined, { at, perception })).receipt }],
      })

    // Positive control: it read some other observation, not this one.
    expect((await accept([await digestOf({ another: 'observation' })])).accepted).toBe(true)
    const readTheRender = await accept([inspection.observation.id])
    expect(readTheRender.unmet.map((reason) => reason.code)).toEqual(['domain_is_the_render'])
  })

  test('an evaluation refuses an unpinned revision and repeated observations', async () => {
    const scene = await musicScene()
    const at = (await scoreCheck(scene.owner, 2)).at!
    const unpinned = { resource: at.resource } as ReferenceLocation
    await expect(scoreCheck(scene.owner, 2, undefined, { at: unpinned })).rejects.toThrow('pinned location')
    const id = await digestOf({ some: 'observation' })
    await expect(scoreCheck(scene.owner, 2, undefined, { perception: [id, id] })).rejects.toThrow('distinct digests')
    await expect(scoreCheck(scene.owner, 2, undefined, { perception: ['not a digest' as `sha256:${string}`] })).rejects.toThrow(
      'distinct digests',
    )
    // Positive control: one pinned revision and one observation are recorded.
    const kept = (await scoreCheck(scene.owner, 2, undefined, { at, perception: [id] })).receipt
    expect(kept.at).toEqual(at)
    expect(kept.perception).toEqual([id])
  })
})
