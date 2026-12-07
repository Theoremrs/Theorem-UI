// SOURCING: none: the two adapters an artifact's objects are executed and drawn
// by (PLAN-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.md DR-02, TR-10/11/13). Each one is
// a PROJECTION over an authority that already owns the truth, never a second
// one: an `ExecutionAdapter` owns a running simulation and reads and writes
// object state only through `Construction.dispatch`, so what it holds is
// ephemeral and reconstructible; a `RendererAdapter` projects model state onto a
// surface and never sets it, so its scene is disposable.
//
// Neither has a store, an operation dispatcher or a private state setter. What
// they add is the two pieces of vocabulary the runtime has no field for yet: the
// checkpoint a world resumes from (its state bytes named against a construction
// revision, a run moment and a digest) and the capability list an adapter truly
// keeps, with what a static export of it cannot carry said out loud.
//
// The engine and render libraries themselves live only in the modules that
// implement these interfaces (`rapier.ts`, `three.ts`, `phaser.ts`) and are NOT
// served to App builds: `@theorem/sdk` is served as source, so a renderer's
// library would become a dependency of every App that imports the SDK. The same
// rule confines `fflate` to `../package/zip.ts`.
import type {
  CheckpointRef,
  EngineCapability,
  EngineRef,
  IntegerText,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
// The annotation layer's anchor store, named as the library it is: this module
// is served to App builds, and a path into a sibling library's folder would not
// survive being served or being read as declarations (`app-declarations.ts` maps
// each library by name).
import type { Anchors } from '@theorem/annotate'

import type { Construction } from '../construction'
import type { Point } from '../mass'
import type { Receipt } from '../operations'
import { refuse } from '../refusal'
import type { Reason } from '../refusal'

import type {
  AnyDefinition,
  DefinitionRef,
  ObjectInstance,
  ObjectRef,
} from '../types'

/**
 * What an adapter may know of the model: a projection with no way to change it.
 * `Construction` is the authority; `modelView` is the only thing an adapter is
 * handed, and it carries the read side alone — no `dispatch`, no `preview`, no
 * `undo`, no `relate`. A renderer given one cannot set a state even by accident.
 */
export interface ModelView {
  /** The construction revision it is at: what a checkpoint names. */
  readonly revision: IntegerText
  objects: () => Array<ObjectInstance>
  object: (id: string) => ObjectInstance | undefined
  state: (id: string) => unknown
  definition: (id: string) => AnyDefinition | undefined
  /** Told when the scene changed, so a renderer can draw again. */
  subscribe: (listener: () => void) => () => void
}

/**
 * The read side of a construction, and nothing else: every member is one of
 * `Construction`'s own reads, so nothing is reimplemented and no copy of a state
 * is kept here.
 */
export function modelView(construction: Construction): ModelView {
  return {
    get revision() {
      return construction.revision
    },
    objects: () => construction.objects(),
    object: (id) => construction.object(id),
    state: (id) => construction.state(id),
    definition: (id) => construction.definition(id),
    subscribe: (listener) => construction.subscribe(listener),
  }
}

/** The objects at one moment, as a run keeps them: identity, definition, state. */
export interface SampledState {
  /** In identity order, so two samplings of one state are one digest. */
  objects: Array<{ id: string; definition: DefinitionRef; state: unknown }>
}

/**
 * One observation as an execution adapter samples it: the moment, exactly, and
 * what the engine showed then.
 */
export interface Sample {
  /** The run, its place in it, what `time` counts and the digest of the state. */
  at: ObservationRef
  /** The objects' states at that moment, in their definitions' own shapes. */
  state: SampledState
}

/**
 * A checkpoint as an execution adapter captures it: the reference the artifact
 * store keeps, and the engine state's bytes it names. The bytes are the
 * adapter's own ephemeral state — never a second durable store — so they travel
 * with their reference and the reference alone reconstructs nothing.
 */
export interface Checkpoint {
  /** What the blob is, and where in the run and the construction it was taken. */
  ref: AdapterCheckpoint
  /** The engine state; `ref.blob` digests it and `ref.bytes` counts it. */
  bytes: Uint8Array
}

/**
 * `CheckpointRef` as this layer names it, which is the runtime's own reference
 * plus the two things a resume needs and the runtime's fields do not carry: the
 * construction revision the world was bound to, and what its `time` counts.
 */
export interface AdapterCheckpoint extends CheckpointRef {
  /** The construction revision the objects were read at: a restored world resumes that scene. */
  construction: IntegerText
  /** The run's own clock at that moment; `index` names the observation, this names its time. */
  time: IntegerText
  /** The objects the bytes reconstruct, by identity and definition version. */
  objects: ReadonlyArray<ObjectRef>
}

/** One input applied inside a run, at the moment it was applied. */
export interface Intervention {
  /** The object it was applied to, as the request named it. */
  object: ObjectRef
  /** The observation the input was applied at, in order. */
  at: ObservationRef
  /** What was applied, in the operation's own argument shape. */
  input: unknown
}

/**
 * A running simulation (TR-10). It advances its own time, samples observations
 * into the run it produces, records the inputs applied inside it in order, and
 * exposes a coherent checkpoint. It writes object state only through
 * `Construction.dispatch`: `commit` takes the model, so the adapter never holds
 * a way to change one.
 */
export interface ExecutionAdapter {
  /** What produced the run, and what it can actually keep. */
  readonly engine: EngineRef
  /** What a static export of this adapter cannot carry. */
  readonly limits: AdapterLimits
  /** The run its observations belong to. */
  readonly run: RunRef
  /** Every observation sampled so far, oldest first. */
  observations: () => ReadonlyArray<Sample>
  /** The inputs applied so far, in order: the run's own history. */
  interventions: () => ReadonlyArray<Intervention>
  /**
   * Advances the engine's time by `count` counts of the run's domain and samples
   * one observation. A count is the engine's own: for a physics world, one fixed
   * step, whose length the run's time axis declares.
   */
  advance: (count?: IntegerText) => Promise<Sample>
  /**
   * Applies an input inside the run at the moment it now stands (the
   * `intervention` effect: kept in the run, not undoable as a construction edit,
   * and applied whether or not the person later cancels) and samples the
   * observation it made.
   */
  intervene: (object: ObjectRef, input: unknown) => Promise<Intervention>
  /** Puts the world back where it was bound, and answers where it starts again. */
  reset: () => Promise<Sample>
  /**
   * A coherent checkpoint: the construction revision, the run moment and the
   * engine state's digest, with the bytes that reconstruct it. A world that
   * cannot be reconstructed from its own bytes is refused, not claimed.
   */
  capture: (model: ModelView) => Promise<Checkpoint>
  /**
   * Puts the engine back at a checkpoint and answers what it shows there. The
   * answer is the moment the checkpoint named, re-sampled from the restored
   * world: its digest is what proves the reconstruction.
   */
  restore: (checkpoint: Checkpoint) => Promise<Sample>
  /**
   * Makes the run's state of one object the model's, through
   * `Construction.dispatch` — the one validated path, with the revision the
   * model is at. Nothing else here can write a state.
   */
  commit: (model: Construction, object: ObjectRef) => Promise<Receipt>
  /** Stops everything it started: subscriptions, timers, workers, the world. */
  dispose: () => void
}

/**
 * What an adapter cannot keep once it is exported away from the page (TR-12/13).
 * Said in words and in capabilities, so no caller has to infer it from what is
 * missing.
 */
export interface AdapterLimits {
  /** What a static export of this adapter loses, in one sentence. */
  readonly staticExport: string
  /** The capabilities that hold only while the page's own process does. */
  readonly sessionOnly: ReadonlyArray<EngineCapability>
}

/** What a static export of a renderer cannot carry (TR-13). */
export const RENDER_LIMITS: AdapterLimits = {
  staticExport:
    'A picture carries no camera, no anchors and no picking. A reopened artifact draws again from the model, never from the frame it exported.',
  sessionOnly: ['x-resize', 'x-anchors', 'x-pick'],
}

/** What a renderer draws one object as, decided by the object's definition. */
export interface Shape<TDrawable> {
  /** Where its state puts it, in metres in the workspace frame `y` grows up in. */
  at: (state: unknown) => Point
  /** How far it is drawn from its centre, in metres: what its anchor covers. */
  radius: number
  /** The drawable itself, in the renderer's own vocabulary. */
  make: (object: ObjectRef) => TDrawable
}

/**
 * Whether a renderer's surface still holds the context it draws through
 * (TR-06). A page can lose a WebGL context — a driver reset, a tab the GPU
 * reclaimed — and what is lost is the SURFACE, never the scene: the model it
 * was drawing is the construction's.
 */
export type RendererHealth = 'live' | 'lost'

/** What a renderer did when it was asked to build its surface again (TR-06). */
export type RendererRecovery =
  | { status: 'live'; rebuilt: boolean }
  | { status: 'failed'; rebuilt: false; reason: Reason }

/**
 * A renderer (TR-11/13): it projects model state onto a surface, resizes that
 * surface while keeping the scene it has, projects semantic anchors through its
 * camera, and reads the model — never writes it.
 */
export interface RendererAdapter {
  /** The presentation engine, and what it can actually keep. */
  readonly engine: EngineRef
  /** What a static export of this renderer cannot carry. */
  readonly limits: AdapterLimits
  /** The scene it draws in: one per mount, unchanged by a resize. */
  readonly id: string
  /** Where the page's annotations read what it drew, by object identity. */
  readonly anchors: Anchors
  /** Whether its surface still holds its context. */
  readonly health: RendererHealth
  /** Creates the surface in `host`; called once, before `present`. */
  mount: (host: HTMLElement) => void
  /** Resizes the viewport, keeping the scene: no reload, and no new identity. */
  resize: (width: number, height: number) => void
  /** Draws the model as it now stands. Reads it; never sets it. */
  present: (view: ModelView) => void
  /** What it is drawing, by identity, in draw order. */
  drawn: () => ReadonlyArray<ObjectRef>
  /** The object under a point of the surface, in CSS pixels; none when nothing is. */
  pick: (x: number, y: number) => ObjectRef | undefined
  /**
   * Builds the surface again after the page's context went, from the model it is
   * handed, and says what it did: the scene it rebuilt, or the failure it could
   * not get past. A surface that never lost anything answers without rebuilding,
   * so this is safe to call before anything is wrong.
   */
  rebuild: (view: ModelView) => Promise<RendererRecovery>
  /** Takes the surface down. The model is untouched: it was never the renderer's. */
  dispose: () => void
}

/**
 * The version every record of these adapters is written in: what an engine's
 * adapter and observation schemas name.
 */
export const ADAPTER_SCHEMA = 'theorem.adapters/1'

/**
 * The anchor an object is known by in every renderer: `object:<id>`. It is the
 * object's durable identity and never its order, so an annotation written in one
 * renderer points at the same object in another.
 */
export const objectAnchor = (id: string) => `object:${id}`

/** Which capabilities an adapter keeps: an unclaimed one is unsupported. */
export const keeps = (engine: EngineRef, capability: EngineCapability) =>
  engine.capabilities.includes(capability)

/**
 * Refuses a capability an adapter does not keep, naming what it does keep. Every
 * adapter method asks this first, so a capability taken off the list stops its
 * method rather than being silently performed.
 */
export function requireCapability(
  engine: EngineRef,
  capability: EngineCapability,
): void {
  if (keeps(engine, capability)) return
  const kept = engine.capabilities.join(', ') || 'none'
  throw refuse(
    'unsupported-capability',
    `${engine.kind} does not keep ${capability}; it keeps ${kept}.`,
    { capability, keeps: [...engine.capabilities] },
  )
}
