// SOURCING: bun:test over the rule that decides WHEN an object takes part (SPEC
// §4.1/§4.2, TR-01/02/10): the way an object entered the artifact — the initial
// program, a person, an agent, an import, a later revision — must not decide
// whether it is simulated, taken in hand, spoken, annotated and kept.
//
// Two defects found the rule, and neither was about the fixture that showed them:
// a world opened for a scene keyed on what was there when the page mounted, and a
// drag bound per object at mount. An object added afterwards by any entry was
// drawn and never simulated, or simulated and never taken in hand. The fix is
// `participation.ts`: a world and its per-object bindings follow the scene's
// SHAPE, so a person's act, an agent's one-at-a-time acts, an import and a
// prepared revision land in a scene that is already listening.
//
// The bench here is deliberately NOT the pendulum: two masses in a Rapier world,
// tied by a constraint, read through the SDK alone. The pendulum is the
// regression fixture that found the defects; this is the general rule.
import { afterEach, describe, expect, test } from 'bun:test'

import { anchorStore } from '../annotate/anchors'
import type { AnchorStore } from '../annotate/anchors'
import { placedAnchor, subjectAnchor } from '../annotate/evidence'
import { appDocumentFixture } from '../../../../test/blocks/app-documents'
import { backend } from '../../../../test/blocks/artifact-backend'
import { AppDocument } from '@/lib/theorem/apps'
import { appArtifacts } from '@/lib/theorem/app-artifacts'

import { modelView } from './adapters/contract'
import type { ExecutionAdapter } from './adapters/contract'
import { rapierExecution, rapierMass } from './adapters/rapier'
import { Construction } from './construction'
import {
  CONSTRUCTION_ACTS,
  defineConstructionOperations,
} from './construction-ops'
import {
  DurableConstruction,
  constructionRun,
  reopenConstruction,
  snapshotOf,
} from './durable'
import type { DurableStore } from './durable'
import { grabbable } from './feedback/grabbable'
import { attachDrag } from './input'
import type { Drag } from './input'
import { SharedControl } from './interaction'
import { MASS_DEFINITION, MASS_MOVE, massMove } from './mass'
import type { MassState, Point } from './mass'
import { bindMembers, bindWorld, sceneShape } from './participation'
import type { SceneMembers, SceneWorld } from './participation'
import { prepare, applyPrepared } from './prepared'
import { projectSemantics } from './semantics'
import type { AnyDefinition, ObjectRef, PhysicalConstraint } from './types'

const source = {
  kind: 'document' as const,
  documentId: 'participation',
  position: '1',
  contentDigest: 'sha256:participation',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

const ARTIFACT = 'participation-bench'

/** The scene's definitions, with the acts that make objects of them. */
const DEFINITIONS: ReadonlyArray<AnyDefinition> = [MASS_DEFINITION]

/** The acts a scene offers: the construction's own, and the mass's. */
function defineActs(construction: Construction): void {
  construction.define(massMove)
  defineConstructionOperations(construction)
}

/** A bench of masses: the acts of the construction and the mass's own. */
function bench(places: Record<string, Point> = {}): Construction {
  const construction = new Construction({ definitions: DEFINITIONS, source })
  defineActs(construction)
  for (const [id, at] of Object.entries(places))
    construction.instantiate({ id, definition: MASS, args: at })
  return construction
}

/** One object as the acts name it. */
function refOf(construction: Construction, id: string): ObjectRef {
  const instance = construction.object(id)
  if (!instance) throw new Error(`no object ${id}`)
  return { id: instance.id, definition: instance.definition }
}

/** The tie between two masses: a relationship the world reads as its shape. */
const tieOf = (
  one: ObjectRef,
  other: ObjectRef,
  id = 'joint/1',
): PhysicalConstraint => ({
  kind: 'physical-constraint',
  id,
  between: [one, other],
})

/** The same tie, between the two masses a scene holds now. */
const tie = (construction: Construction, id = 'joint/1'): PhysicalConstraint =>
  tieOf(refOf(construction, 'mass/a'), refOf(construction, 'mass/b'), id)

const placeOf = (construction: Construction, id: string): Point =>
  (construction.state(id) as MassState).position

// ---------------------------------------------------------------------------
// The page: a world and a binding, following the scene's shape.
// ---------------------------------------------------------------------------

/** How the bench's picture maps metres to pixels: 50 px a metre, centred. */
const PIXELS = 50
const CENTRE = 200

const toScreen = (at: Point) => ({
  x: CENTRE + at.x * PIXELS,
  y: CENTRE - at.y * PIXELS,
})

const toModel = (pointer: { x: number; y: number }): Point => ({
  x: (pointer.x - CENTRE) / PIXELS,
  y: (CENTRE - pointer.y) / PIXELS,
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

/** Waits for what the page said to have happened, without settling it by hand. */
async function until(check: () => boolean, tries = 400): Promise<void> {
  for (let attempt = 0; attempt < tries; attempt++) {
    if (check()) return
    await new Promise((done) => setTimeout(done, 5))
  }
  throw new Error('the page never caught up with its scene')
}

/** A surface the pointer can be taken on: a canvas with a box of its own. */
function surface(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400)
  document.body.append(canvas)
  return canvas
}

/**
 * A page bound to a scene the way an artifact's page is: a world following the
 * shape, a drag on every object the shape names, and the wheels and anchors the
 * framework hands it. `swap` is what a page does when a scene is read back from
 * elsewhere — the import entry.
 */
class Bench {
  construction: Construction
  world!: SceneWorld<ExecutionAdapter>
  members!: SceneMembers
  control!: SharedControl
  anchors: AnchorStore = anchorStore()
  canvas = surface()
  /** The drags bound now, so a test can wait for the one it dispatched. */
  drags = new Map<string, Drag>()
  private stops: Array<() => void> = []

  constructor(construction: Construction) {
    this.construction = construction
    this.bind()
  }

  private bind(): void {
    const construction = this.construction
    this.world = bindWorld<ExecutionAdapter>({
      construction,
      open: () =>
        rapierExecution({
          model: modelView(construction),
          run: { id: 'run/participation' },
          bindings: { [MASS_DEFINITION.id]: rapierMass },
          scene: { ground: { at: -4 } },
        }),
    })
    this.members = bindMembers({
      construction,
      bind: ({ object }) => {
        const drag = attachDrag<Point>({
          construction,
          operation: MASS_MOVE,
          target: object.id,
          surface: this.canvas,
          toArgs: toModel,
          grab: (at, state) => {
            const held = (state as MassState).position
            return Math.hypot(at.x - held.x, at.y - held.y) <= 0.3
          },
        })
        this.drags.set(object.id, drag)
        return () => {
          drag.stop()
          this.drags.delete(object.id)
        }
      },
    })
    this.control = new SharedControl({ construction })
    this.stops.push(() => this.members.dispose())
    this.stops.push(() => this.world.dispose())
    this.stops.push(() => this.control.dispose())
  }

  /** A scene read back from elsewhere: the page lets go of one and binds the other. */
  swap(construction: Construction): void {
    for (const stop of this.stops.splice(0)) stop()
    this.drags.clear()
    this.construction = construction
    this.bind()
  }

  /**
   * Everything the scene has said so far, heard. A page binds once and stands —
   * it does not settle its own bindings by hand — so this waits for the scene's
   * own notification rather than calling `settle`, and a binding that only
   * listened at mount fails here.
   */
  async settled(): Promise<void> {
    await until(() => {
      const wanted = sceneShape(this.construction)
      const bound = [...this.members.bound()]
      return (
        this.world.shape()?.key === wanted.key &&
        this.world.current() !== undefined &&
        bound.join() === wanted.objects.map((one) => one.id).join()
      )
    })
    await Promise.all([...this.drags.values()].map((drag) => drag.settled()))
  }

  /** The world as it now stands. */
  openedWorld(): ExecutionAdapter {
    const opened = this.world.current()
    if (!opened) throw new Error('the bench has no world')
    return opened
  }

  /** A press, a move and a release on the surface, where the object is drawn. */
  async drag(from: Point, to: Point): Promise<void> {
    const start = toScreen(from)
    const end = toScreen(to)
    this.canvas.dispatchEvent(pointer('pointerdown', start))
    this.canvas.dispatchEvent(pointer('pointermove', end))
    this.canvas.dispatchEvent(pointer('pointerup', end))
    await Promise.all([...this.drags.values()].map((drag) => drag.settled()))
  }

  dispose(): void {
    for (const stop of this.stops.splice(0)) stop()
    this.drags.clear()
    this.canvas.remove()
  }
}

let pages: Array<Bench> = []

/** A page bound to a scene, once its world is open for it. */
async function page(construction: Construction): Promise<Bench> {
  const made = new Bench(construction)
  pages.push(made)
  await made.settled()
  return made
}

afterEach(() => {
  for (const one of pages) one.dispose()
  pages = []
})

// ---------------------------------------------------------------------------
// What taking part looks like, measured one way for every entry.
// ---------------------------------------------------------------------------

interface Participation {
  /** It is in the world, and its falling is the engine's own time. */
  simulated: { bound: boolean; fell: boolean; at: string }
  /** A hand on it reaches the one validated path, and where it put it. */
  dragged: { bound: boolean; committed: string }
  /** What being taken in hand says it is. */
  grabbable: { phase: string; invitation: string; effect?: string }
  /** What a person points at, as the runtime's own subject. */
  selectable: string | undefined
  /** The accessible model's own words for it. */
  semantic: { label: string; value: string; operations: Array<string> }
  /** Where a note about it is placed: its identity, never a position. */
  anchored: { anchor: string; placed: boolean }
}

const round = (at: Point) => `${at.x.toFixed(3)},${at.y.toFixed(3)}`

/**
 * How one object takes part on this page, now. The same measurement is taken for
 * an object that was here at mount and for one that arrived afterwards, and the
 * two are compared: "identical" is the rule, so it is the assertion.
 */
async function participate(on: Bench, id: string): Promise<Participation> {
  const construction = on.construction
  const object = refOf(construction, id)
  const before = placeOf(construction, id)
  const opened = on.openedWorld()
  const newest = opened.observations().at(-1)
  const sampled = newest?.state.objects.find((one) => one.id === id)
  const fallen = (sample: typeof newest) =>
    (
      sample?.state.objects.find((one) => one.id === id)?.state as
        MassState | undefined
    )?.position
  const atFirst = fallen(newest)
  await opened.advance('30')
  const atLater = fallen(opened.observations().at(-1))
  const grab = grabbable({
    construction,
    target: id,
    operation: MASS_MOVE,
  }).look()
  const subject = on.control.select(object)
  const anchor = subject ? subjectAnchor(subject) : ''
  if (anchor) {
    on.anchors.set(anchor, {
      box: { x: 10, y: 10, width: 20, height: 20 },
      visible: true,
    })
    on.anchors.commit()
  }
  // Last, because it moves the object: the drag commits where the hand let go.
  const to = { x: before.x + 0.4, y: before.y }
  await on.drag(before, to)
  return {
    simulated: {
      bound: sampled !== undefined,
      fell:
        atFirst !== undefined && atLater !== undefined && atLater.y < atFirst.y,
      at: atLater ? round(atLater) : '',
    },
    dragged: {
      bound: on.drags.has(id),
      committed: round(placeOf(construction, id)),
    },
    grabbable: {
      phase: grab.phase,
      invitation: grab.invitation,
      ...(grab.operation.effect && { effect: grab.operation.effect }),
    },
    selectable:
      subject && placedAnchor(subject, on.anchors) ? anchor : undefined,
    semantic: (() => {
      const node = projectSemantics(construction).objects.find(
        (one) => one.id === id,
      )
      if (!node) throw new Error(`${id} is not in the scene's own words`)
      return {
        label: node.label,
        value: node.value,
        operations: node.operations.map((one) => one.name).sort(),
      }
    })(),
    anchored: {
      anchor,
      placed: subject ? placedAnchor(subject, on.anchors) !== undefined : false,
    },
  }
}

/** Whether a save names it and a reopen finds it taking part the same way. */
async function persists(
  construction: Construction,
  id: string,
): Promise<{ saved: boolean; restored: boolean; sameShape: boolean }> {
  const fixture = await appDocumentFixture()
  const snapshot = await new AppDocument(
    'app-document',
    fixture.api,
    fixture.change,
  ).load()
  const store: DurableStore = appArtifacts(snapshot, backend().store)
  const durable = new DurableConstruction({
    construction,
    store,
    artifact: ARTIFACT,
  })
  await durable.saved()
  durable.dispose()
  const saved = snapshotOf(construction, ARTIFACT).objects.some(
    (one) => one.id === id,
  )
  const reopened = await reopenConstruction({
    store,
    runId: constructionRun({ artifact: ARTIFACT }).id,
    definitions: DEFINITIONS,
    source,
    register: defineActs,
  })
  if (reopened.status !== 'opened')
    return { saved, restored: false, sameShape: false }
  return {
    saved,
    restored: reopened.construction.object(id) !== undefined,
    sameShape:
      sceneShape(reopened.construction).key === sceneShape(construction).key,
  }
}

// ---------------------------------------------------------------------------
// The entry paths. Each one is something that happens to a LIVE page.
// ---------------------------------------------------------------------------

/** A person: the acts a pointer takes, one at a time. */
async function byPerson(construction: Construction): Promise<void> {
  const made = await construction.dispatch(CONSTRUCTION_ACTS.create, {
    target: { id: 'mass/b', definition: MASS },
    args: { x: 2, y: 3 },
    entry: 'pointer',
  })
  expect(made.outcome).toBe('accepted')
  const tied = await construction.dispatch(CONSTRUCTION_ACTS.connect, {
    target: refOf(construction, 'mass/a'),
    args: { relationship: tie(construction, 'joint/1') },
    entry: 'touch',
  })
  expect(tied.outcome).toBe('accepted')
}

/** An agent: the same acts at its own entry, through the one validated path. */
async function byAgent(construction: Construction): Promise<void> {
  const control = new SharedControl({ construction })
  const made = await control.act({
    operation: CONSTRUCTION_ACTS.create,
    request: {
      target: { id: 'mass/b', definition: MASS },
      args: { x: 2, y: 3 },
    },
  })
  expect(made.outcome).toBe('applied')
  const tied = await control.act({
    operation: CONSTRUCTION_ACTS.connect,
    request: {
      target: refOf(construction, 'mass/a'),
      args: { relationship: tie(construction, 'joint/1') },
    },
  })
  expect(tied.outcome).toBe('applied')
  control.dispose()
}

/** A later revision: one prepared edit, checked whole and applied at once. */
async function byRevision(construction: Construction): Promise<void> {
  const prepared = prepare({
    construction,
    acts: [
      {
        name: CONSTRUCTION_ACTS.create,
        request: {
          target: { id: 'mass/b', definition: MASS },
          args: { x: 2, y: 3 },
          entry: 'agent',
        },
      },
      {
        // The revision names the tie it makes as it goes: the object it joins is
        // the one the same edit creates, which no act has to exist to describe.
        name: CONSTRUCTION_ACTS.connect,
        request: {
          target: refOf(construction, 'mass/a'),
          args: {
            relationship: tieOf(refOf(construction, 'mass/a'), {
              id: 'mass/b',
              definition: MASS,
            }),
          },
          entry: 'agent',
        },
      },
    ],
  })
  if (prepared.status !== 'prepared')
    throw new Error(`the revision was not prepared: ${prepared.reason.message}`)
  const applied = await applyPrepared({
    prepared: prepared.prepared,
    construction,
  })
  if (applied.outcome !== 'accepted')
    throw new Error(`the revision was ${applied.outcome}`)
}

/** The scene as the author's own program builds it: both masses, and the tie. */
function authored(): Construction {
  const construction = bench({
    'mass/a': { x: -1, y: 2 },
    'mass/b': { x: 2, y: 3 },
  })
  construction.relate(tie(construction, 'joint/1'))
  return construction
}

describe('the shape a world is bound to', () => {
  test('names what takes part, and a relationship joined later changes it', () => {
    // The defect the pendulum found: `construction.connect` moves no identity, so
    // a key of object ids alone never noticed an arm being joined.
    const construction = bench({
      'mass/a': { x: 0, y: 2 },
      'mass/b': { x: 1, y: 2 },
    })
    const before = sceneShape(construction)
    expect(before.objects.map((one) => one.id)).toEqual(['mass/a', 'mass/b'])
    construction.relate(tie(construction, 'joint/1'))
    const after = sceneShape(construction)
    expect(after.key).not.toBe(before.key)
    expect(after.objects.map((one) => one.id)).toEqual(
      before.objects.map((one) => one.id),
    )
  })

  test('is what the author declares structural, and never the run’s own motion', async () => {
    // A state a binding reads is part of the shape; the state a run writes is
    // not, or a world would re-open on every step of the world it is running.
    const construction = bench({ 'mass/a': { x: 0, y: 2 } })
    const plain = sceneShape(construction)
    construction.instantiate({
      id: 'mass/b',
      definition: MASS,
      args: { x: 1, y: 1 },
    })
    const arrived = sceneShape(construction)
    expect(arrived.key).not.toBe(plain.key)
    // A body's place is the run's: without a structural reader, it is not the shape.
    expect(sceneShape(construction).key).toBe(arrived.key)
    // With one declared, the same move IS the shape.
    const structure = {
      [MASS_DEFINITION.id]: (state: unknown) => (state as MassState).position.y,
    }
    const declared = sceneShape(construction, { structure })
    const twin = bench({ 'mass/a': { x: 0, y: 2 } })
    twin.instantiate({ id: 'mass/b', definition: MASS, args: { x: 1, y: 1 } })
    expect(sceneShape(twin, { structure }).key).toBe(declared.key)
    await construction.dispatch(MASS_MOVE, {
      target: refOf(construction, 'mass/a'),
      args: { x: 0, y: 0.5 },
      entry: 'keyboard',
    })
    expect(sceneShape(construction, { structure }).key).not.toBe(declared.key)
  })

  test('is one shape for one scene, whatever order it was built in', () => {
    // Two pages that build the same scene have one shape: a key that depended on
    // insertion order would re-open a world for a scene that did not change.
    const one = bench({ 'mass/a': { x: 0, y: 2 }, 'mass/b': { x: 1, y: 1 } })
    const other = bench({ 'mass/b': { x: 1, y: 1 }, 'mass/a': { x: 0, y: 2 } })
    one.relate(tie(one, 'joint/1'))
    other.relate(tie(other, 'joint/1'))
    expect(sceneShape(other).key).toBe(sceneShape(one).key)
  })

  test('says which objects a world takes, and is still the scene’s own key', () => {
    // Two worlds of one scene — a renderer that draws everything, a world that
    // binds one kind of object — differ in WHAT THEY HOLD, not in what the scene
    // is: a change to what one leaves out is still the scene moving.
    const construction = bench({
      'mass/a': { x: 0, y: 2 },
      'mass/b': { x: 1, y: 1 },
    })
    const every = sceneShape(construction)
    const some = sceneShape(construction, {
      include: (instance) => instance.id === 'mass/b',
    })
    expect(some.objects.map((one) => one.id)).toEqual(['mass/b'])
    expect(some.key).toBe(every.key)
    construction.instantiate({
      id: 'mass/c',
      definition: MASS,
      args: { x: 2, y: 0 },
    })
    expect(
      sceneShape(construction, {
        include: (instance) => instance.id === 'mass/b',
      }).key,
    ).not.toBe(some.key)
  })
})

describe('bindings that follow a scene (TR-01)', () => {
  test('a member is bound when an act brings it, and let go when one takes it out', async () => {
    // The defect in its smallest form: a page that binds once, an object that
    // arrives afterwards by an act, and a shape that says so.
    const construction = bench({ 'mass/a': { x: 0, y: 2 } })
    const made: Array<string> = []
    const letGo: Array<string> = []
    const members = bindMembers({
      construction,
      bind: ({ object }) => {
        made.push(object.id)
        return () => letGo.push(object.id)
      },
    })
    expect(members.bound()).toEqual(['mass/a'])
    await construction.dispatch(CONSTRUCTION_ACTS.create, {
      target: { id: 'mass/b', definition: MASS },
      args: { x: 1, y: 1 },
      entry: 'agent',
    })
    expect(members.bound()).toEqual(['mass/a', 'mass/b'])
    // The bob already bound is bound again, because the shape it was bound to is
    // not the shape it is in now.
    expect(made).toEqual(['mass/a', 'mass/a', 'mass/b'])
    expect(letGo).toEqual(['mass/a'])
    construction.retire('mass/a')
    expect(members.bound()).toEqual(['mass/b'])
    // Both bindings are taken off the shape that moved, and only the one still in
    // the scene is made again.
    expect(letGo).toEqual(['mass/a', 'mass/a', 'mass/b'])
    expect(made).toEqual(['mass/a', 'mass/a', 'mass/b', 'mass/b'])
    members.dispose()
    expect(letGo).toEqual(['mass/a', 'mass/a', 'mass/b', 'mass/b'])
  })

  test('a signature moves what a binding reads, and nothing else has to', () => {
    // Which rod a person picked out is not part of the scene's shape, so a page
    // that keeps it in a ref says so here rather than by remembering to rebind.
    const construction = bench({ 'mass/a': { x: 0, y: 2 } })
    const made: Array<string> = []
    const letGo: Array<string> = []
    const picked = { rod: 'rod/1' }
    const members = bindMembers({
      construction,
      signature: () => picked.rod,
      bind: ({ object }) => {
        made.push(object.id)
        return () => letGo.push(object.id)
      },
    })
    expect(made).toEqual(['mass/a'])
    picked.rod = 'rod/2'
    members.settle()
    expect(made).toEqual(['mass/a', 'mass/a'])
    expect(letGo).toEqual(['mass/a'])
    members.dispose()
  })
})

describe('a world that follows its scene (TR-10)', () => {
  test('opens for a relationship that arrived after both its objects', async () => {
    const construction = bench({
      'mass/a': { x: 0, y: 2 },
      'mass/b': { x: 1, y: 2 },
    })
    const benchHere = await page(construction)
    const first = benchHere.openedWorld()
    construction.relate(tie(construction, 'joint/1'))
    await construction.dispatch(CONSTRUCTION_ACTS.disconnect, {
      target: refOf(construction, 'mass/a'),
      args: { relationship: tie(construction, 'joint/1') },
      entry: 'pointer',
    })
    await benchHere.settled()
    // The tie came and went, so the world was opened again for each shape: this
    // is a different world, not the one that was bound to two loose masses.
    expect(benchHere.world.current()).not.toBe(first)
    expect(benchHere.world.shape()?.objects.map((one) => one.id)).toEqual([
      'mass/a',
      'mass/b',
    ])
  })

  test('keeps one world while the run moves, and replaces it when the shape does', async () => {
    const construction = bench({ 'mass/a': { x: 0, y: 2 } })
    const benchHere = await page(construction)
    const opened = benchHere.openedWorld()
    await opened.advance('10')
    await benchHere.settled()
    expect(benchHere.world.current()).toBe(opened)
    await construction.dispatch(CONSTRUCTION_ACTS.create, {
      target: { id: 'mass/b', definition: MASS },
      args: { x: 1, y: 1 },
      entry: 'agent',
    })
    await benchHere.settled()
    expect(benchHere.world.current()).not.toBe(opened)
  })

  test('a shape no world can be opened for says so, and is not retried unasked', async () => {
    const construction = bench({ 'mass/a': { x: 0, y: 2 } })
    const reasons: Array<string> = []
    let opens = 0
    const world = bindWorld<ExecutionAdapter>({
      construction,
      open: async (shape) => {
        opens += 1
        if (shape.objects.length < 2) throw new Error('two masses make a world')
        return rapierExecution({
          model: modelView(construction),
          run: { id: 'run/refused' },
          bindings: { [MASS_DEFINITION.id]: rapierMass },
        })
      },
      refused: (reason) => reasons.push(reason.message),
    })
    await world.settle()
    expect(world.current()).toBeUndefined()
    expect(reasons).toEqual(['two masses make a world'])
    expect(opens).toBe(1)
    construction.instantiate({
      id: 'mass/b',
      definition: MASS,
      args: { x: 1, y: 1 },
    })
    await world.settle()
    expect(world.current()?.run.id).toBe('run/refused')
    world.dispose()
  })

  test('a world that finishes opening after the page let go is closed, not kept', async () => {
    const construction = bench({ 'mass/a': { x: 0, y: 2 } })
    let closed = 0
    const state = { called: false }
    let release: () => void = () => {}
    const opening = new Promise<void>((resolve) => {
      release = resolve
    })
    const world = bindWorld<ExecutionAdapter>({
      construction,
      open: async () => {
        state.called = true
        // The world is still opening when the page goes away.
        await opening
        return rapierExecution({
          model: modelView(construction),
          run: { id: 'run/late' },
          bindings: { [MASS_DEFINITION.id]: rapierMass },
        })
      },
      close: () => {
        closed += 1
      },
    })
    while (!state.called) await new Promise((done) => setTimeout(done, 1))
    world.dispose()
    release()
    await world.settle()
    expect(closed).toBe(1)
    expect(world.current()).toBeUndefined()
  })
})

describe('participation is the scene’s shape, not the object’s entry (TR-01/02)', () => {
  test('an object that arrives by any entry takes part exactly as one that was here at mount', async () => {
    // One measurement, taken for the same object two ways: on a page that had it
    // from the start, and on a page that watched it arrive. Anything that
    // differed would be the entry deciding, which is the defect this rule removes.
    const mountTime = await page(authored())
    const was = await participate(mountTime, 'mass/b')
    const keys = sceneShape(authored()).key

    const entries: Record<
      string,
      (construction: Construction) => Promise<void>
    > = {
      person: byPerson,
      agent: byAgent,
      revision: byRevision,
    }
    for (const [name, arrive] of Object.entries(entries)) {
      const construction = bench({ 'mass/a': { x: -1, y: 2 } })
      const benchHere = await page(construction)
      await benchHere.settled()
      expect(benchHere.members.bound()).toEqual(['mass/a'])
      await arrive(construction)
      await benchHere.settled()
      expect({
        name,
        participates: await participate(benchHere, 'mass/b'),
      }).toEqual({
        name,
        participates: was,
      })
      expect({ name, key: sceneShape(construction).key }).toEqual({
        name,
        key: keys,
      })
    }
  })

  test('an object that arrives by an import takes part exactly as one that was here at mount', async () => {
    // An import is a scene read back from somewhere else: another session, another
    // page, a runner that never had this one. The page binds the scene it now has,
    // and what came in with it is as takeable as what it was built with.
    const elsewhere = authored()
    const fixture = await appDocumentFixture()
    const snapshot = await new AppDocument(
      'app-document',
      fixture.api,
      fixture.change,
    ).load()
    const store: DurableStore = appArtifacts(snapshot, backend().store)
    const durable = new DurableConstruction({
      construction: elsewhere,
      store,
      artifact: ARTIFACT,
    })
    await durable.saved()
    durable.dispose()

    const mountTime = await page(authored())
    const was = await participate(mountTime, 'mass/b')

    const live = await page(bench({ 'mass/a': { x: -1, y: 2 } }))
    await live.settled()
    const reopened = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: ARTIFACT }).id,
      definitions: DEFINITIONS,
      source,
      register: defineActs,
    })
    expect(reopened.status).toBe('opened')
    if (reopened.status !== 'opened') return
    live.swap(reopened.construction)
    await live.settled()
    expect(await participate(live, 'mass/b')).toEqual(was)
    // The imported scene is the same world: its shape is the author's own.
    expect(sceneShape(reopened.construction).key).toBe(
      sceneShape(authored()).key,
    )
  })

  test('what arrived by any entry is saved, reopened and forked with its participation', async () => {
    for (const arrive of [byPerson, byAgent, byRevision]) {
      const construction = bench({ 'mass/a': { x: -1, y: 2 } })
      await arrive(construction)
      expect(await persists(construction, 'mass/b')).toEqual({
        saved: true,
        restored: true,
        sameShape: true,
      })
      // A fork is a scene of its own, and the tie is part of what it is: an arm
      // that vanished into a branch would be an entry deciding after the fact.
      expect(sceneShape(construction.fork()).key).toBe(
        sceneShape(construction).key,
      )
    }
  })
})
