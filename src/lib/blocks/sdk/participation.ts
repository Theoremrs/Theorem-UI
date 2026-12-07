// SOURCING: none: WHEN an object takes part, decided by the world's SHAPE rather
// than by how it got there. A world (`ExecutionAdapter`) binds the objects a
// construction holds when it opens, and a pointer binding (`input.ts`) takes one
// object; both are made once and would otherwise stay bound to what existed when
// the page mounted. An object added afterwards — by the initial program, a
// person, an agent's one-at-a-time acts, an import, or a prepared revision —
// would then be drawn and counted and never simulated or taken in hand, while
// the same object added before the mount would work. That is the defect this
// module removes: participation is a function of the scene's shape, never of its
// entry.
//
// What a shape is: every object in the scene by identity and definition, every
// relationship in the scene's three graphs (so joining two objects that already
// exist is a change even though no identity moved), and each object's STRUCTURAL
// STATE — the half of a state a binding reads when it binds (a rod's length, a
// support's place), declared per definition and never the half a run writes. A
// swinging body's position is the run's, so a step of the run is not a new
// world; a rod that grew is, and re-opening is what tells the world so.
//
// Two reconcilers turn the shape into bindings. `bindWorld` opens a world for the
// shape and opens a new one when the shape moves, closing the old one whether it
// is replaced or arrives after the page let go; `bindMembers` binds each
// participating object (a drag, a key handler, a look) and takes the binding off
// an object that left. Neither holds a state, a world or a copy of the scene: the
// construction is the authority, and this module is the rule that reads it.
import { canonicalJson } from '@theorem/runtime'

import type { Construction } from './construction'
import { reasonOf } from './refusal'
import type { Reason } from './refusal'
import type {
  ObjectInstance,
  ObjectRef,
  Relationship,
  VisualContainment,
} from './types'

/**
 * One definition's structural state: the part of an object's state a binding
 * reads and the run does not write. A rod's length and a support's place are
 * structural; a body's position is the run's.
 */
export type StructuralState = (state: unknown) => unknown

/** What a world's shape is made of, as its author declares it. */
export interface ShapeOptions {
  /**
   * Which objects take part in THIS world: one definition's instances, or all of
   * them when left out. A renderer that draws everything and a world that binds
   * one kind of object take different objects from one scene — and that is all
   * it decides: the KEY is the scene's (see `sceneShape`), so a change to an
   * object one of them leaves out still re-reads both.
   */
  include?: (instance: ObjectInstance) => boolean
  /**
   * Per definition id, the structural state a binding reads. Left out, an
   * object's state is not part of the shape at all: the shape is then its
   * identities and its relationships, and a state change re-binds nothing.
   */
  structure?: Readonly<Record<string, StructuralState>>
}

/**
 * A scene as a world reads it: what takes part, and the key that says whether
 * anything about that has changed.
 */
export interface SceneShape {
  /**
   * One string for the whole shape: identities, definitions, relationships and
   * declared structural state, in a stable order. Two scenes built the same way
   * — by any entry — have one key, and only a change of PARTICIPATION moves it.
   */
  readonly key: string
  /** Who takes part, in identity order: what a world binds and a binding follows. */
  readonly objects: ReadonlyArray<ObjectRef>
}

/** The empty shape: a scene nothing takes part in. */
export const NO_PARTICIPATION: SceneShape = { key: '', objects: [] }

const byId = (left: ObjectRef, right: ObjectRef) =>
  left.id < right.id ? -1 : left.id > right.id ? 1 : 0

const textOf = (value: unknown): string => {
  try {
    return canonicalJson(value)
  } catch {
    // A structural reader that reads what canonical JSON will not write is still
    // a function of the state: it is written the way JSON writes it, so a shape
    // is never thrown out of a scene's own notification.
    return JSON.stringify(value)
  }
}

/** One object as the shape names it: identity, definition version, structure. */
const partOf = (
  instance: ObjectInstance,
  structure: ShapeOptions['structure'],
): string => {
  const read = (structure ?? {})[instance.definition.id]
  const structural = read ? `+${textOf(read(instance.state))}` : ''
  return `${instance.id}:${instance.definition.id}@${instance.definition.version}${structural}`
}

const orderText = (containment: VisualContainment) =>
  containment.order === undefined ? '' : `+${containment.order}`

/** One relationship as the shape names it: its kind, its identity, its ends. */
const edgeOf = (
  relationship: Relationship,
  parts: ReadonlyMap<string, string>,
): string => {
  const end = (ref: ObjectRef) => parts.get(ref.id) ?? ref.id
  if (relationship.kind === 'visual-containment')
    return `contains:${end(relationship.parent)}>${end(relationship.child)}${orderText(relationship)}`
  if (relationship.kind === 'physical-constraint') {
    const between = relationship.between.map(end).join('&')
    const parameters = relationship.parameters
      ? `+${textOf(relationship.parameters)}`
      : ''
    return `constraint:${relationship.id}|${between}${parameters}`
  }
  const from = `${end(relationship.from.object)}^${relationship.from.port}`
  const to = `${end(relationship.to.object)}^${relationship.to.port}`
  return `wire:${relationship.id}|${from}>${to}`
}

/** The scene's three graphs, kept distinct but read together as its shape. */
const relational = (
  construction: Construction,
): ReadonlyArray<Relationship> => [
  ...construction.containment(),
  ...construction.constraints(),
  ...construction.connections(),
]

/**
 * The scene as a world reads it now. Called afresh on every settle, so what it
 * answers is the scene at that moment, never a list kept from a mount.
 *
 * The key is the SCENE's: every object, every relationship, every declared
 * structural state, whoever is looking. `include` says which of those objects a
 * particular world takes, so two worlds of one scene — a renderer that draws
 * everything, a world that binds one kind of object — have one shape and differ
 * in what they hold. A change in an object one of them leaves out is still the
 * scene moving, and re-reading is what keeps a binding from going stale.
 */
export function sceneShape(
  construction: Construction,
  options: ShapeOptions = {},
): SceneShape {
  const include = options.include ?? (() => true)
  const held = construction.objects()
  const parts = new Map<string, string>()
  for (const instance of held)
    parts.set(instance.id, partOf(instance, options.structure))
  const objects = held
    .filter(include)
    .map((instance) => ({ id: instance.id, definition: instance.definition }))
    .sort(byId)
  const texts = [...parts.values()]
  // A relationship is part of the shape even when nothing else about it moved:
  // two objects joined after both existed is a different world, though no
  // identity changed.
  for (const relationship of relational(construction))
    texts.push(edgeOf(relationship, parts))
  return { key: texts.sort().join('|'), objects }
}

/** What a world is opened for, and how it is made. */
export interface WorldOptions<T> {
  /** The scene this world is bound to: the authority it reads. */
  construction: Construction
  /** What takes part in THIS world; all of it when left out. */
  shape?: ShapeOptions
  /**
   * Whether the shape is one this world can open at all. A page with no subject
   * yet, a pendulum with no arm, answers no — and the world it had is closed.
   */
  when?: (shape: SceneShape) => boolean
  /** Opens a world for the shape it is handed, bound to the objects it names. */
  open: (shape: SceneShape) => Promise<T>
  /** Takes down a world this one replaces. The scene was never the world's. */
  close?: (world: T) => void
  /** Told the world that now stands for this shape, once it is open. */
  opened?: (world: T, shape: SceneShape) => void
  /**
   * Told, in words, why the shape has no world: an engine that could not start,
   * a scene no binding can take. A page says it out loud rather than looking
   * alive and standing still.
   */
  refused?: (reason: Reason) => void
}

/** A world bound to the shape of a scene: what it is now, and how it moved. */
export interface SceneWorld<T> {
  /** The open world, when the shape has one. */
  current: () => T | undefined
  /** The shape a world is open for, when one is. */
  shape: () => SceneShape | undefined
  /** Reads the shape now, and opens, replaces or closes the world to match. */
  settle: () => Promise<void>
  /** Closes the world and stops following the scene. */
  dispose: () => void
}

/**
 * A world that follows its scene's shape: opened when the shape can be opened,
 * replaced when the shape moves, closed when it cannot, and closed again if it
 * finishes opening after the page let go. Nothing here decides what an object is;
 * `open` does, from the shape it is handed.
 */
export function bindWorld<T>(options: WorldOptions<T>): SceneWorld<T> {
  let held: { shape: SceneShape; world: T } | undefined
  /** The shape a failed open was for: the same shape is not retried unasked. */
  let failed: string | undefined
  let disposed = false
  let generation = 0
  let chain: Promise<void> = Promise.resolve()

  const close = (world: T) => {
    try {
      options.close?.(world)
    } catch {
      // A world that refuses to go is gone from here either way: this was the
      // last handle on it, and a page is not held open by a teardown.
    }
  }

  const step = async (): Promise<void> => {
    if (disposed) return
    const shape = sceneShape(options.construction, options.shape)
    const wanted = options.when?.(shape) === false ? undefined : shape.key
    if (held && held.shape.key !== wanted) {
      close(held.world)
      held = undefined
    }
    if (wanted === undefined || held?.shape.key === wanted || failed === wanted)
      return
    const mine = ++generation
    // Anything that happened while the world was opening — another shape, the
    // page letting go — makes this open the wrong one; it is read through a call
    // so it is the live value, never the one this step started with.
    const overtaken = () => disposed || mine !== generation
    let world: T
    try {
      world = await options.open(shape)
    } catch (error) {
      if (overtaken()) return
      failed = wanted
      options.refused?.(reasonOf(error))
      return
    }
    if (overtaken()) {
      close(world)
      return
    }
    failed = undefined
    held = { shape, world }
    options.opened?.(world, shape)
  }

  const settle = (): Promise<void> => {
    chain = chain.then(step, step)
    return chain
  }

  const stop = options.construction.subscribe(() => void settle())
  void settle()

  return {
    current: () => held?.world,
    shape: () => held?.shape,
    settle,
    dispose: () => {
      if (disposed) return
      disposed = true
      generation += 1
      stop()
      const last = held
      held = undefined
      if (last) close(last.world)
    },
  }
}

/** One object a binding is made for, and the shape it is a part of. */
export interface SceneMember {
  object: ObjectRef
  shape: SceneShape
}

/** What a member binding is made by, and what it follows. */
export interface MemberOptions {
  construction: Construction
  /** What takes part in this binding; all of it when left out. */
  shape?: ShapeOptions
  /**
   * Everything else the binding reads, as one string: the rod a person picked
   * out, the surface it is drawn on. The shape says when the scene moved; this
   * says when the binding's own mind changed.
   */
  signature?: () => string
  /**
   * Binds one object, and answers how to take the binding off. Answering nothing
   * leaves the object bound to nothing until the shape or the signature moves.
   */
  bind: (member: SceneMember) => (() => void) | undefined
  /** Told why a binding could not be made for one object, rather than dropping it. */
  refused?: (object: ObjectRef, reason: Reason) => void
}

/** The bindings a scene's shape holds: what is bound now, and how to settle it. */
export interface SceneMembers {
  /** The identities it has bound, in identity order. */
  bound: () => ReadonlyArray<string>
  /** Reads the shape now, and binds, rebinds or unbinds to match. */
  settle: () => void
  /** Takes every binding off and stops following the scene. */
  dispose: () => void
}

/**
 * Per-object bindings that follow the scene's shape: a drag bound to every object
 * that takes part, a key handler, a look. A binding is made when its object
 * arrives by ANY entry, remade when the shape it reads moved, and taken off when
 * the object leaves — so an object is as takeable as it would have been had it
 * been there when the page mounted.
 */
export function bindMembers(options: MemberOptions): SceneMembers {
  const bound = new Map<
    string,
    { key: string; stop: (() => void) | undefined }
  >()
  let disposed = false

  const detach = (id: string) => {
    const held = bound.get(id)
    bound.delete(id)
    try {
      held?.stop?.()
    } catch {
      // A binding that cannot take itself off is off this scene's list either
      // way: the object it was for has left, or is being bound again.
    }
  }

  const settle = (): void => {
    if (disposed) return
    let shape: SceneShape
    try {
      shape = sceneShape(options.construction, options.shape)
    } catch (error) {
      options.refused?.(
        { id: 'scene', definition: { id: '', version: '' } },
        reasonOf(error),
      )
      return
    }
    const key = `${options.signature?.() ?? ''}|${shape.key}`
    const here = new Set(shape.objects.map((one) => one.id))
    for (const [id, held] of [...bound])
      if (!here.has(id) || held.key !== key) detach(id)
    for (const object of shape.objects) {
      if (bound.has(object.id)) continue
      // Recorded as bound before its binding is made, so a binding that throws
      // is reported and not attempted again on every later notification.
      bound.set(object.id, { key, stop: undefined })
      try {
        const stop = options.bind({ object, shape })
        const held = bound.get(object.id)
        if (held) held.stop = stop
        else stop?.()
      } catch (error) {
        options.refused?.(object, reasonOf(error))
      }
    }
  }

  const stop = options.construction.subscribe(settle)
  settle()

  return {
    bound: () => [...bound.keys()].sort(),
    settle,
    dispose: () => {
      if (disposed) return
      disposed = true
      stop()
      for (const id of [...bound.keys()]) detach(id)
    },
  }
}
