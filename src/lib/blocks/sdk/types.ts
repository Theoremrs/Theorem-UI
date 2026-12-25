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

/** The roles an object may play to a person who cannot see it (ARIA's own vocabulary). */
export type AccessibleRole =
  'img' | 'figure' | 'group' | 'region' | 'slider' | 'application'

/**
 * What a definition says about itself to a person who cannot see it (TR-22):
 * the role it plays, the words its state is spoken as, whether its motion
 * carries meaning, and whether a change to it is worth announcing.
 *
 * It is declared once, on the definition, beside the state codec that writes
 * the same state; `semantics.ts` projects it over the scene. Nothing writes a
 * second, hand-made accessible description of the same object.
 */
export interface AccessibilityDescriptor<T = unknown> {
  role: AccessibleRole
  /** The definition's own word for what this is, where the role is a stand-in: `mass`. */
  roleDescription?: string
  /** What it is called; the definition's own words, never the object's id. */
  label?: string
  /** What it is for, in a sentence. */
  summary?: string
  /** Its state as a sentence a person hears, in the state's own units. */
  describe?: (state: T) => string
  /** A decoration to leave out, or motion that carries the model's meaning. */
  motion?: 'decorative' | 'meaningful'
  /** Whether a change to it is announced, and how urgently. */
  announce?: 'off' | 'polite' | 'assertive'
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
  /**
   * What it is to a person who cannot see it (TR-22). A definition that
   * declares none is still projected — with its identity and the state its
   * codec writes — rather than left out of the scene's semantic model.
   */
  accessibility?: AccessibilityDescriptor<T>
}

/** A definition as a construction holds it, its state type erased. */
export interface AnyDefinition extends DefinitionHeader {
  state: { schema: string; codec: OpaqueCodec }
  initial: (args?: unknown) => unknown
  accessibility?: AccessibilityDescriptor<never>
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
  /** Optional explicit converter registered for unit/frame/dtype conversion (LC-AC-04). */
  converter?: string
  /** Explicit delay boundary required for feedback cycles (LC-AC-04). */
  delay?: { modelTicks: number }
}

/** The three relationship graphs over object refs, kept distinct (SPEC 3.3, TR-04). */
export type Relationship =
  VisualContainment | PhysicalConstraint | SignalConnection

/**
 * A relationship that touched an extracted definition, and how the definition
 * carries it (TR-04: extraction never severs an external dependency quietly, and
 * never pretends to keep what a record cannot hold).
 */
export interface ExtractedDependency {
  /** The relationship as it stood in the scene the definition was cut from. */
  relationship: Relationship
  /**
   * How the definition carries it: as a port a connection outside can still
   * reach, or as a declaration only — named here, with the reason it is not
   * materialized by this record (an exterior body it does not own; an interior
   * that belongs to the definition's own behavior, which a record cannot
   * author).
   */
  carriedBy: 'port' | 'declared'
  /** A code a caller branches on. */
  code: string
  /** The sentence a person reads. */
  reason: string
}

/** One exported operation on an extracted definition, bound to an owning member. */
export interface ExtractedOperationBinding {
  /** Public operation name exposed by the extracted definition. */
  name: string
  /** Member identity inside the extracted selection that owns the operation. */
  memberId: string
  /** Underlying semantic operation declared by that member's definition. */
  memberOperation: string
}

/** One typed setting exported by an extracted definition. */
export interface ExtractedSettingSpec {
  name: string
  label?: string
  kind: 'text' | 'number' | 'boolean'
  default?: unknown
}

/**
 * A definition saved from a selection of the scene (TR-04, extract), as it is
 * written down: what it composes, what it needs, and what crossed its boundary.
 *
 * A record, not code. The composed definition a construction instantiates is
 * derived from this and the member definitions it names (`construction.ts`),
 * so the members' state shapes are never copied into a second place that could
 * disagree with them.
 */
export interface ExtractedDefinition {
  id: string
  version: string
  /** The composed state's schema, and the codec that writes it. */
  state: { schema: string; codec: { name: string; version: string } }
  /** The objects it was cut from, in order: the state it composes. */
  members: ReadonlyArray<{ id: string; definition: DefinitionRef }>
  /** Its boundary ports: what a connection from outside may still reach. */
  ports: ReadonlyArray<PortDescriptor>
  /** Everything it needs: its members' definitions, and what those declare. */
  dependencies: DependencyClosure
  /**
   * Every relationship that touched it, each saying how the definition carries
   * it: none is dropped in silence.
   */
  external: ReadonlyArray<ExtractedDependency>
  /**
   * Exported member operations explicitly promoted to this extracted
   * definition's public surface (`BS-012`). Omitted when none were requested.
   */
  operations?: ReadonlyArray<ExtractedOperationBinding>
  /**
   * Typed settings preserved on this extracted definition (`BS-012`).
   * Omitted when none were requested.
   */
  settings?: ReadonlyArray<ExtractedSettingSpec>
  /**
   * Interior signal connections preserved between members (`BS-012`).
   * Omitted when none exist inside the selection.
   */
  interiorWires?: ReadonlyArray<SignalConnection>
  /** The construction revision it was cut at. */
  at: IntegerText
}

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

/** Numeric element dtype for typed vector/tensor ports (LC-AC-04). */
export type PortDtype = 'f32' | 'f64' | 'i32' | 'u32' | 'bool'

/** Freshness / temporal validity of values on a port (LC-AC-04). */
export type PortFreshness = 'current' | 'historical' | 'stale'

/** Effect classification declared by a port or operation boundary (LC-AC-04). */
export type PortEffectClass = 'pure' | 'read' | 'write' | 'external'

/**
 * A port, in `ProgramPort`'s terms (`shapeId`, `scalar`) plus what a connection
 * must validate (TR-15, SPEC 9.1, LC-AC-04): direction, value or event,
 * dtype/shape, coordinate frame, sampling, freshness, effects, and who writes it.
 * `ProgramPort` and its `ScalarContract` stay the authority for what a program's
 * port means.
 */
export interface PortDescriptor {
  /** Stable within the definition: `position`, `velocity`. */
  id: string
  /** The resolved shape's id, as `ProgramPort.shape_id` names it. */
  shapeId: string
  /** The scalar semantics, for a scalar port (`ProgramPort.scalar_contract`). */
  scalar?: ScalarContract
  /** Optional explicit element dtype for typed vector/tensor ports (LC-AC-04). */
  dtype?: PortDtype
  /** Optional explicit tensor/vector shape dimensions (LC-AC-04). */
  shape?: ReadonlyArray<number>
  /** Optional explicit unit when not carried solely via `scalar.unit`. */
  unit?: string
  /** Optional explicit clock domain when not carried solely via `scalar.clock`. */
  clock?: string
  /** Optional temporal freshness contract (LC-AC-04). */
  freshness?: PortFreshness
  /** Optional effect boundary contract (LC-AC-04). */
  effects?: PortEffectClass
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
