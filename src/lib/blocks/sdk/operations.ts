// SOURCING: none: the semantic operation (SPEC 4.2, TR-02): what a person or an
// agent asks an object to do, and the one validated path it takes. A
// `SemanticOperation` IS an `@theorem/runtime` `Operation` — it is registered in
// the artifact's own `Operations` and invoked through it, so dispatch, exact-key
// reuse, receipts and discovery are the existing owner's. What the SDK adds is
// the part the runtime has no opinion about: the effect category, the stable
// target definition, the arguments' units, preconditions, and an explicit
// outcome for every call.
import type {
  IntegerText,
  Operation,
  OperationDescriptor,
  Operations,
  ResultRef,
} from '@theorem/runtime'
import type { Reason } from './refusal'
import type {
  DefinitionRef,
  DependencyClosure,
  Effect,
  ExtractedDefinition,
  ObjectRef,
  PhysicalConstraint,
  PortDescriptor,
  Relationship,
  SignalConnection,
  VisualContainment,
} from './types'

/**
 * The target an act on the construction itself names, rather than on one
 * definition's instances (`construction.create` and its siblings). A descriptor
 * that names it is an artifact-level act: it is discovered beside the
 * definitions' own operations, and the object it names need not declare it.
 */
export const CONSTRUCTION_TARGET = 'theorem.construction'

/**
 * Which identity checks an act's request must pass, decided by what the act
 * does rather than by its name.
 */
export type OperationScope =
  /** The target is one object that is here (the default): `mass.move`, a delete, an extract. */
  | 'object'
  /** The target is an identity that is not here yet: `construction.create`, `construction.duplicate`. */
  | 'new-object'

/** What an operation's scope is, when it declares none: one object that is here. */
export const OBJECT_SCOPE: OperationScope = 'object'

/** A definition as a scene-level act reads it: the parts of it that are written in JSON. */
export interface DefinitionSummary {
  id: string
  version: string
  operations: ReadonlyArray<string>
  ports: ReadonlyArray<PortDescriptor>
  dependencies: DependencyClosure
  /** The state schema it writes, and whose codec writes it. */
  state: { schema: string; codec: { name: string; version: string } }
}

/**
 * The scene an act is about, as an act that reads it (`reads: 'scene'`) is
 * given it: identities, the three relationship graphs, and what each definition
 * in use declares, all as JSON. A read-only snapshot, taken when the call is
 * validated, so an act that depends on the scene records exactly what it read
 * — and a second call at a changed scene is a different call, not a reused
 * result. It is never a way to change anything: only `Construction` applies.
 */
export interface SceneView {
  /** The construction revision it was taken at. */
  revision: IntegerText
  objects: ReadonlyArray<{
    object: ObjectRef
    slot: string
    revision: IntegerText
    /** Its state, decoded: the shape its own definition reads. */
    state: unknown
  }>
  definitions: ReadonlyArray<DefinitionSummary>
  containment: ReadonlyArray<VisualContainment>
  constraints: ReadonlyArray<PhysicalConstraint>
  connections: ReadonlyArray<SignalConnection>
  /** Definitions already saved by an extract act, by identity. */
  declared: ReadonlyArray<DefinitionRef>
}

/**
 * What a call acts on: exactly the object the request named, at the state it was
 * read at, with the revision the caller expected. The call is also the
 * operation's input, so the result the artifact store keeps names the target,
 * the state it was applied to and the arguments — a receipt of this exact act,
 * not of its name.
 */
export interface SemanticCall<TArgs = unknown> {
  target: ObjectRef
  /**
   * The state the act works from: the target's own state for an object-scope
   * act; for a new identity, the state it is created with (`construction.create`
   * is given the definition's initial state for its arguments) or the state it
   * is copied from (`construction.duplicate`).
   */
  state: unknown
  /** The revision the caller expects the target to be at, for a conditional update. */
  expectedRevision?: IntegerText
  args: TArgs
  /** The scene, for an act that declares `reads: 'scene'`. */
  scene?: SceneView
}

/**
 * What an operation asks the construction to change. The construction applies
 * it in one place (after the change is written by the codec), so an operation
 * has no way to set a state itself and an agent has no path around validation.
 */
export interface Change {
  /**
   * The target's next state, in its definition's own shape. For a `new-object`
   * act it is the state the new object is created with.
   */
  state?: unknown
  /** What the act does to the scene itself: relationships, tombstones, saved definitions. */
  scene?: SceneEdit
  /** An extension a domain defines, carried unread. */
  'x-change'?: unknown
}

/** A relationship an act did not carry over, said out loud instead of dropped. */
export interface DeclaredDependency {
  relationship: Relationship
  /** A code a caller branches on. */
  code: string
  /** The sentence a person reads. */
  reason: string
}

/**
 * A scene-level edit as an operation asks for it. The object an act creates is
 * named by its request's target and its state by `Change.state`, so there is one
 * way to say "this identity, with this state" for every act.
 */
export interface SceneEdit {
  /** Relationships the act adds, between what it added and what is already here. */
  relates?: ReadonlyArray<Relationship>
  /**
   * Relationships the act takes away, named exactly as the construction holds
   * them. A wire that is replaced is one removal and one addition, so the two
   * edits of a replaced connection are two acts and two undos.
   */
  unrelates?: ReadonlyArray<Relationship>
  /** Objects it takes out. Each leaves a tombstone; none is silently rebound. */
  retires?: ReadonlyArray<ObjectRef>
  /** Definitions it saves (a sub-construction, as its declaration). */
  defines?: ReadonlyArray<ExtractedDefinition>
  /** Relationships it did not carry, declared rather than dropped in silence. */
  declares?: ReadonlyArray<DeclaredDependency>
}

/** What an accepted scene-level act did, as the receipt records it. */
export interface AppliedScene {
  added: ReadonlyArray<ObjectRef>
  retired: ReadonlyArray<ObjectRef>
  /** Relationships it added. */
  related: ReadonlyArray<Relationship>
  /** Relationships it took away: what named something it retired, and what it was told to unrelate. */
  removed: ReadonlyArray<Relationship>
  /** Relationships it declared instead of carrying. */
  declared: ReadonlyArray<DeclaredDependency>
  /** Definitions it saved. */
  defined: ReadonlyArray<DefinitionRef>
}

/**
 * A precondition a call must satisfy before the operation runs. Refused with a
 * code and the bound named, never silently clamped: a pointer, a key and an
 * agent all get the same answer.
 */
export type Precondition =
  /**
   * A numeric argument within a closed interval, in the unit the operation
   * declares for it. A value that is not a finite number is out of range too.
   */
  { kind: 'in-range'; argument: string; min: number; max: number }

/** An operation an object offers, declared so an agent can discover it and refuse it honestly. */
export interface SemanticOperation<
  TArgs = unknown,
  TOutput = Change,
> extends Operation<SemanticCall<TArgs>, TOutput> {
  /** What it changes, and therefore how it is persisted, undone and sampled. */
  effect: Effect
  /**
   * The definition id whose instances it acts on, or `CONSTRUCTION_TARGET` for
   * an act on the construction itself.
   */
  target: string
  /** Which identity its request names (TR-04: create and duplicate name one that is not here yet). */
  scope?: OperationScope
  /** What it must read besides the target's own state: the scene and its graphs. */
  reads?: 'scene'
  /** The unit each named argument is in: `{ x: 'm', y: 'm' }`. */
  units?: Readonly<Record<string, string>>
  preconditions?: ReadonlyArray<Precondition>
}

/** A semantic operation as discovery answers it: its descriptor, with the effect and its contract. */
export interface SemanticOperationDescriptor extends OperationDescriptor {
  effect: Effect
  target: string
  scope?: OperationScope
  reads?: 'scene'
  units?: Readonly<Record<string, string>>
  preconditions?: ReadonlyArray<Precondition>
}

/** What an operation's scope is, defaulted: one object that is here. */
export const scopeOf = (
  descriptor: SemanticOperationDescriptor,
): OperationScope => descriptor.scope ?? OBJECT_SCOPE

/** Whether an operation acts on the construction itself rather than on one definition's instances. */
export const isArtifactLevel = (descriptor: SemanticOperationDescriptor) =>
  descriptor.target === CONSTRUCTION_TARGET

/** Where a call came from. All of them reach the same validated path (TR-02). */
export type Entry = 'pointer' | 'keyboard' | 'touch' | 'precision' | 'agent'

/** What a call asked for. */
export interface SemanticRequest<TArgs = unknown> {
  target: ObjectRef
  args: TArgs
  /** The revision the caller last saw: a conditional update (TR-08). */
  expectedRevision?: IntegerText
  entry: Entry
}

/** Every call ends in one of these, explicitly (SPEC 4.2). */
export type Outcome = 'accepted' | 'rejected' | 'cancelled' | 'superseded'

/** What a call did, as the dispatcher's record and the agent's receipt. */
export interface Receipt<TOutput = unknown> {
  outcome: Outcome
  /**
   * What was called. An operation the artifact does not define has no version
   * or effect to name, and the refusal says so.
   */
  operation: { name: string; version?: string; effect?: Effect }
  /** Exactly what the request named. */
  target: ObjectRef
  /** The entry path that made the call. */
  entry: Entry
  /** The target's revision afterwards: the one to name next time. */
  revision: IntegerText
  /** The result the artifact store keeps an accepted call under. */
  result?: ResultRef
  /** What the operation produced, for an accepted call. */
  output?: TOutput
  /** What an accepted act did to the scene, when it was a scene-level edit. */
  scene?: AppliedScene
  /** Why it was not accepted, with a code to branch on. */
  refusal?: Reason
  /** Whether this call changed nothing because it was the one already accepted. */
  deduped?: true
}

/** What a call would make the target's state, before it is committed. */
export type Preview =
  { accepted: true; state: unknown } | { accepted: false; refusal: Reason }

/** The effect categories, told apart from a descriptor read back from JSON. */
const EFFECT_NAMES: ReadonlyArray<Effect> = [
  'presentation',
  'construction',
  'intervention',
  'observation',
]

/** Whether a value is one of the four effect categories. */
export const isEffect = (value: unknown): value is Effect =>
  EFFECT_NAMES.includes(value as Effect)

/**
 * A registered operation as the SDK's discovery answers it, or undefined when
 * no operation has that name or it declares no effect (an artifact's ordinary
 * operation: it is still discoverable, just not actable on an object).
 */
export function semanticDescriptor(
  operations: Operations,
  name: string,
): SemanticOperationDescriptor | undefined {
  const described: OperationDescriptor | undefined = operations.describe(name)
  // The effect is what makes an operation one an object can be acted on with;
  // a descriptor read back from JSON carries it as an untyped extra field.
  const effect = (described as { effect?: unknown } | undefined)?.effect
  if (!described || !isEffect(effect)) return undefined
  return described as SemanticOperationDescriptor
}

/** Whether `args` satisfy the preconditions the operation declares. */
export function checkPreconditions(
  descriptor: SemanticOperationDescriptor,
  args: unknown,
): { ok: true } | { ok: false; reason: Reason } {
  const held =
    args && typeof args === 'object' && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {}
  for (const precondition of descriptor.preconditions ?? []) {
    const unit = descriptor.units?.[precondition.argument]
    const withUnit = unit ? ` ${unit}` : ''
    const value = held[precondition.argument]
    const inRange =
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= precondition.min &&
      value <= precondition.max
    if (inRange) continue
    return {
      ok: false,
      reason: {
        code: 'out-of-range',
        message: `${descriptor.name}: ${precondition.argument} is ${
          typeof value === 'number' && Number.isFinite(value)
            ? `${value}${withUnit}`
            : `${String(value)}, which is not a number`
        }, outside ${precondition.min}${withUnit} to ${precondition.max}${withUnit}`,
        detail: {
          argument: precondition.argument,
          value,
          min: precondition.min,
          max: precondition.max,
          ...(unit && { unit }),
        },
      },
    }
  }
  return { ok: true }
}
