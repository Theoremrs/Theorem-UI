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
import type { Effect, ObjectRef } from './types'

/**
 * What a call acts on: exactly the object the request named, at the state it was
 * read at, with the revision the caller expected. The call is also the
 * operation's input, so the result the artifact store keeps names the target,
 * the state it was applied to and the arguments — a receipt of this exact act,
 * not of its name.
 */
export interface SemanticCall<TArgs = unknown> {
  target: ObjectRef
  /** The target's state when the call was validated; the operation reads it, and only the SDK applies a change. */
  state: unknown
  /** The revision the caller expects the target to be at, for a conditional update. */
  expectedRevision?: IntegerText
  args: TArgs
}

/**
 * What an operation asks the construction to change. The construction applies
 * it in one place (after the change is written by the codec), so an operation
 * has no way to set a state itself and an agent has no path around validation.
 */
export interface Change {
  /** The target's next state, in its definition's own shape. */
  state?: unknown
  /** An extension a domain defines, carried unread. */
  'x-change'?: unknown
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
  /** The definition id whose instances it acts on. A request for another definition is refused. */
  target: string
  /** The unit each named argument is in: `{ x: 'm', y: 'm' }`. */
  units?: Readonly<Record<string, string>>
  preconditions?: ReadonlyArray<Precondition>
}

/** A semantic operation as discovery answers it: its descriptor, with the effect and its contract. */
export interface SemanticOperationDescriptor extends OperationDescriptor {
  effect: Effect
  target: string
  units?: Readonly<Record<string, string>>
  preconditions?: ReadonlyArray<Precondition>
}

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
