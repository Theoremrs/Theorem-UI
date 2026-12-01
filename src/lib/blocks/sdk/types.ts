// SOURCING: none: @theorem/sdk's contract — one component of an artifact as an
// object a person can act on, and the vocabulary of the act (SPEC 4.1-4.3,
// TR-02/03/04/15). Every shape here is a PROJECTION over an authority that
// already exists: a `ComponentDefinition` is `theorem-apps`'
// `ApplicationDefinition` as its author declares it, an `ObjectInstance` is one
// `ApplicationInstance` state slot with a durable identity, a
// `SemanticOperation` IS an `@theorem/runtime` `Operation`, a `PortDescriptor`
// speaks `ProgramPort`/`ScalarContract`'s terms. Nothing here stores state or
// dispatches a call itself: `construction.ts` holds the scene's working copy
// and `operations.ts` dispatches through the existing registry.
import type { Digest, IntegerText } from '@theorem/runtime'
import type { OpaqueCodec, StateCodec } from './codec'

/** The version every record of this layer is written in. A reader refuses another. */
export const SDK_SCHEMA = 'theorem.artifact-sdk/1'

/** One version of one component's behavior: `theorem.mass` at `1`. */
export interface DefinitionRef {
  /** Stable across versions. */
  id: string
  /** Changes whenever the definition's behavior or its state's shape changes. */
  version: string
}

/**
 * What an object is, by durable identity: never a renderer, engine or DOM
 * index, and never an array position. A reference to it stays the same when
 * the view is replaced, arrays reorder, or another object is edited.
 */
export interface ObjectRef {
  id: string
  definition: DefinitionRef
}

/**
 * What an operation changes (SPEC 4.2). The category, not the operation's
 * name, decides persistence, undo, scheduling and conflict behaviour — see
 * `EFFECTS` below.
 */
export type Effect =
  /** A camera, a selection, an instrument's visibility, an annotation's placement. */
  | 'presentation'
  /** Entities, connections, rules, equations, behavior definitions, initial conditions. */
  | 'construction'
  /** An input applied within a run, at an execution time or event boundary. */
  | 'intervention'
  /** A measurement, bookmark, comparison or evidence-linked note. */
  | 'observation'

/** What an effect category decides, in one place, so nothing branches on a name. */
export interface EffectPolicy {
  /** What an accepted call to it changes. */
  changes: 'view' | 'construction' | 'run' | 'history'
  /** Whether one completed gesture is one undoable edit. */
  undo: boolean
  /**
   * Where an accepted call is kept: the artifact store's results, its run
   * records, or only for this session.
   */
  durability: 'result' | 'run' | 'session'
  /**
   * A gesture's `sample` dispatches every update (an input is applied as it is
   * given, and cancelling cannot erase it); `commit` dispatches once, so a
   * drag's preview stays transient.
   */
  gesture: 'sample' | 'commit'
}

/** The effect categories, and what each one decides (SPEC 4.2, TR-02/03). */
export const EFFECTS: Readonly<Record<Effect, EffectPolicy>> = {
  presentation: {
    changes: 'view',
    undo: false,
    durability: 'session',
    gesture: 'commit',
  },
  construction: {
    changes: 'construction',
    undo: true,
    durability: 'run',
    gesture: 'commit',
  },
  intervention: {
    changes: 'run',
    undo: false,
    durability: 'run',
    gesture: 'sample',
  },
  observation: {
    changes: 'history',
    undo: false,
    durability: 'result',
    gesture: 'commit',
  },
}

/** What a definition needs besides itself (TR-04: the dependency closure). */
export interface DependencyClosure {
  /** Other definitions it uses, at the versions it was written for. */
  definitions: ReadonlyArray<DefinitionRef>
  /** What it needs that is not a definition: `theorem.compute/python`, `rapier3d`. */
  requirements?: ReadonlyArray<string>
}

/** What every definition says about itself, whatever its state type. */
interface DefinitionHeader {
  /** Stable across versions. */
  id: string
  /** Changes whenever the definition's behavior or its state's shape changes. */
  version: string
  /** The operation names an instance offers. */
  operations: ReadonlyArray<string>
  ports: ReadonlyArray<PortDescriptor>
  dependencies: DependencyClosure
}

/**
 * A component as its author declares it: the reusable behavior, and what an
 * instance of it must satisfy to be part of durable construction (SPEC 4.1).
 *
 * The operations are named here and described once, in the artifact's
 * operation registry: their effect, arguments, units and preconditions are the
 * `SemanticOperation`s registered there, so a descriptor is never copied into
 * two places that could disagree.
 */
export interface ComponentDefinition<T = unknown> extends DefinitionHeader {
  /** The shape of an instance's domain state, and how it is written. */
  state: { schema: string; codec: StateCodec<T> }
  /** The state a new instance starts with; `args` are the construction's own. */
  initial: (args?: unknown) => T
}

/** A definition as a construction holds it, its state type erased. */
export interface AnyDefinition extends DefinitionHeader {
  state: { schema: string; codec: OpaqueCodec }
  initial: (args?: unknown) => unknown
}

/**
 * One object of a construction, as it is held and as it is written down: a
 * durable identity, the definition and version that give it meaning, the
 * application instance's state slot its domain state belongs to
 * (`theorem-apps/instance.rs` `StateOwnerRef`), the revision its state is at,
 * and that state.
 */
export interface ObjectInstance<T = unknown> {
  schema: typeof SDK_SCHEMA
  /** Assigned once, when the object is created; kept for good. */
  id: string
  definition: DefinitionRef
  /** The state slot of the application instance that owns this object's state. */
  slot: string
  /** Raised by each accepted change to this object; what a conditional update names. */
  revision: IntegerText
  /** The domain state at `revision`, in the definition's own shape. */
  state: T
}

/** A port of one object, exactly: the stable object, and the port's id. */
export interface PortAddress {
  object: ObjectRef
  port: string
}

/**
 * One object drawn inside another: a display fact and nothing more. It says
 * nothing about behavior, ownership or data.
 */
export interface VisualContainment {
  kind: 'visual-containment'
  parent: ObjectRef
  child: ObjectRef
  /** Where the child sits among the parent's children, for a stable order. */
  order?: string
}

/**
 * A constraint the domain enforces between objects (a joint, a distance, a
 * contact pair): a fact about the model, not about the view.
 */
export interface PhysicalConstraint {
  kind: 'physical-constraint'
  /** Stable within the construction: `joint/1`. */
  id: string
  between: ReadonlyArray<ObjectRef>
  /** The constraint's own parameters, in the domain's units. */
  parameters?: Record<string, unknown>
}

/**
 * A value or event flowing from one object's output port to another's input
 * port. Composition between definitions and instances is `theorem-apps`'
 * `composition.rs` (`DataConnection`/`Conversion`); this is the scene's own
 * graph, validated port to port.
 */
export interface SignalConnection {
  kind: 'signal-connection'
  /** Stable within the construction: `wire/1`. */
  id: string
  from: PortAddress
  to: PortAddress
}

/** The three relationship graphs over object refs, kept distinct (SPEC 3.3, TR-04). */
export type Relationship =
  VisualContainment | PhysicalConstraint | SignalConnection

/**
 * `programmable-graph`'s `ScalarRate`, projected: a declaration of how often a
 * value is produced, never permission to schedule execution.
 */
export type ScalarRate =
  | { kind: 'event-driven' }
  /** A declared period, in decimal nanoseconds. */
  | { kind: 'periodic'; periodNs: IntegerText }

/**
 * `programmable-graph`'s `ScalarContract`, projected: pinned value type, unit
 * and clock identities. Compatibility is by identity; nothing infers an alias
 * or an implicit conversion.
 */
export interface ScalarContract {
  valueType: 'number' | 'integer' | 'boolean'
  /** The unit's identity: `m`, `kg`, `N`, `1`. */
  unit: string
  /** The clock domain's identity: `physical-time`, `settlement`, an adapter's own. */
  clock: string
  rate: ScalarRate
}

/** How a port's value is read between the instants it changes (TR-15). */
export type Sampling = 'hold' | 'linear' | 'event'

/**
 * Who writes a port's quantity. Each authoritative quantity has exactly one
 * writer (TR-15): the object that owns it, or one named connection into it.
 */
export type PortWriter =
  /** The object itself owns and writes it: an output. */
  | { kind: 'owner' }
  /** One connection writes this input; two would be two writers. */
  | { kind: 'connection' }

/**
 * A port, in `ProgramPort`'s terms (`shapeId`, `scalar`) plus what a connection
 * must validate (TR-15, SPEC 9.1): direction, value or event, coordinate
 * frame, sampling, and who writes it. `ProgramPort` and its `ScalarContract`
 * stay the authority for what a program's port means.
 */
export interface PortDescriptor {
  /** Stable within the definition: `position`, `velocity`. */
  id: string
  /** The resolved shape's id, as `ProgramPort.shape_id` names it. */
  shapeId: string
  /** The scalar semantics, for a scalar port (`ProgramPort.scalar_contract`). */
  scalar?: ScalarContract
  direction: 'in' | 'out'
  carries: 'value' | 'event'
  /** The coordinate frame a spatial value is in, when it has one. */
  frame?: string
  sampling: Sampling
  writer: PortWriter
  /** An extension an adapter defines, carried unread. */
  'x-port'?: unknown
}

/** The state a construction is at, as the four kinds of change it records (TR-03). */
export interface ConstructionRevisions {
  /** Raised by each accepted construction edit; undo produces a new revision. */
  construction: IntegerText
  /** Raised by each accepted presentation change; never touches `construction`. */
  presentation: IntegerText
  /**
   * The digest of the definitions in use (id and version, with the state schema
   * they write). A definition change is visible here, apart from the other two.
   */
  definitions: Digest
}

/** Whether two references name the same object and the same definition version. */
export const sameObject = (a: ObjectRef, b: ObjectRef) =>
  a.id === b.id &&
  a.definition.id === b.definition.id &&
  a.definition.version === b.definition.version

/** The reference to one instance. */
export const objectRef = (instance: ObjectInstance): ObjectRef => ({
  id: instance.id,
  definition: instance.definition,
})
