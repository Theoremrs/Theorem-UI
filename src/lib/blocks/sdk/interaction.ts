// SOURCING: none: who has the wheel (AC-19, TR-19). A person and an agent can
// want the same object at the same moment; this is the small vocabulary that says
// who holds it, that a person's input pauses the agent's next step on it, that an
// interruption outlives the gesture which made it, that a lease never outlives the
// person, and that a step which read an older revision is refused rather than
// written over. Asking about an object and selecting it are here too, and they
// hold nothing.
//
// It adds no authority. Every change an agent's step makes goes through
// `Construction.dispatch` — the one validated path, with `entry: 'agent'` set here
// so a step cannot name itself a person's — and staleness is the construction's
// own `expectedRevision` check, not a second conflict system. What is the module's
// own is only the lease and the interruption marker: no history, no clock beyond
// the one a host hands in for a lease window, and no copy of an object's state.
import type { IntegerText, SubjectRef } from '@theorem/runtime'
import type { Construction } from './construction'
import type { GestureEnd } from './gesture'
import type { Receipt, SemanticRequest } from './operations'
import { refuse } from './refusal'
import type { Reason } from './refusal'
import type { ObjectRef } from './types'

/** Decimal integer text, which is how every count and revision is written. */
const COUNT = /^\d+$/

const countOf = (text: IntegerText): bigint => {
  if (!COUNT.test(text))
    throw refuse(
      'invalid-interval',
      `${text} is not a count: a count is decimal integer text, never a number.`,
      { count: text },
    )
  return BigInt(text)
}

/** Who is acting on a subject. */
export type InteractionHolder = 'human' | 'agent'

/**
 * A hold on one subject, for as long as a gesture lasts. It is not a lock on the
 * model: nothing here is consulted by `Construction`, and ending it is how the
 * agent learns it may go on.
 */
export interface InteractionLease {
  /** Stable for the hold's whole life: what a cancel or a disconnect names. */
  id: string
  /** The object held, as the holder named it. */
  subject: ObjectRef
  holder: InteractionHolder
  /** The construction revision it was taken at: what the interruption reports. */
  at: IntegerText
  /** The count it lapses at, when it was taken for a window.
   * Read against the host's own clock (`now`), never a clock of this module's. */
  until?: IntegerText
}

/** How a hold ended. It is a gesture's own ending: anything but `committed` is a cancellation. */
export type InteractionEnd = GestureEnd

/** That the agent's sequence on a subject was interrupted, and by whom. */
export interface Interruption {
  by: InteractionHolder
  /** The construction revision the subject was at when the person took it. */
  at: IntegerText
}

/**
 * One discrete step an agent asks to make. The entry is this module's to set: a
 * step made here is an agent's, whatever a caller wrote.
 */
export interface AgentStep {
  /** The operation it asks for, as discovery names it. */
  operation: string
  /**
   * What it asks for: the target, the arguments, and the revision it read (TR-08).
   * A step is applied while the subject is still at that revision, and refused
   * once it is not.
   */
  request: Omit<SemanticRequest, 'entry'>
}

/** What happened to one agent step. */
export type StepOutcome =
  | { outcome: 'applied'; receipt: Receipt }
  /** A person has the subject, or interrupted it: not one conflicting step runs. */
  | {
      outcome: 'paused'
      because: InteractionHolder
      /** The live hold, when the pause is one the agent ran into. */
      lease?: InteractionLease
      /** Where the scene stands: unchanged by this step. */
      at: IntegerText
    }
  /** The step reached the one validated path and was not accepted there. */
  | { outcome: 'refused'; receipt: Receipt; reason: Reason }

/** What a question about a subject answered. */
export interface Answer {
  /** The object as the runtime's own subject names it, taken when it was asked. */
  subject: SubjectRef | undefined
  /** The scene revision the answer was read at. */
  at: IntegerText
  /** What it can be asked to do, from its definition's own discovery. */
  operations: ReadonlyArray<{ name: string; effect: string }>
}

/**
 * Who has the wheel: the holds a page hands out, the agent's pause, and the one
 * validated path a resumed step still takes.
 */
export class SharedControl {
  private readonly held = new Map<string, InteractionLease>()
  /** Where the agent was interrupted: it goes on only when someone says so. */
  private readonly interruptedAt = new Map<string, Interruption>()

  constructor(
    private readonly given: {
      construction: Construction
      /**
       * The host's own clock, for a lease taken for a window (TR-19: a lease
       * expires). Left out, a windowed lease is refused rather than guessed.
       */
      now?: () => IntegerText
    },
  ) {}

  private get construction(): Construction {
    return this.given.construction
  }

  /**
   * Who holds this subject now, when anyone does. A lease taken for a window that
   * has lapsed is released as it is read, so a hold cannot be stuck by nobody
   * asking.
   */
  holding(subject: ObjectRef): InteractionLease | undefined {
    const lease = this.held.get(subject.id)
    if (!lease) return undefined
    if (
      lease.until !== undefined &&
      countOf(this.now()) >= countOf(lease.until)
    ) {
      this.held.delete(subject.id)
      return undefined
    }
    return structuredClone(lease)
  }

  /**
   * Takes control of one subject: a person putting a hand on it, or an agent
   * claiming it for a sequence of its own. A person's hold outranks an agent's and
   * takes it over; an agent asking while a person holds it is refused. Taking it
   * again is the same hold, not a second one.
   */
  take(
    subject: ObjectRef,
    given: { holder?: InteractionHolder; for?: IntegerText } = {},
  ): InteractionLease {
    const holder = given.holder ?? 'human'
    const existing = this.holding(subject)
    if (existing) {
      if (existing.holder === holder) return existing
      if (holder === 'agent')
        throw refuse(
          'held-by-person',
          `${subject.id} is in someone's hands (${existing.id}); an agent waits for it to end.`,
          { lease: existing },
        )
      // A person's control outranks an agent's claim on the same subject.
      this.held.delete(subject.id)
    }
    const until =
      given.for === undefined
        ? undefined
        : String(countOf(this.now()) + countOf(given.for))
    const lease: InteractionLease = {
      id: `lease/${(leases += 1)}`,
      subject: structuredClone(subject),
      holder,
      at: this.construction.revision,
      ...(until !== undefined && { until }),
    }
    this.held.set(subject.id, lease)
    // The interruption is remembered when the person takes the subject, not when
    // the agent next asks: it has to outlive the gesture that caused it.
    if (holder === 'human')
      this.interruptedAt.set(subject.id, {
        by: 'human',
        at: this.construction.revision,
      })
    return structuredClone(lease)
  }

  /**
   * Ends a hold, however the gesture ended. It answers whether it ended this one:
   * a lease that already ended, or lapsed, is not released twice. A `disconnected`
   * end releases everything the holder held, because the person is gone.
   */
  end(lease: InteractionLease, end: InteractionEnd): boolean {
    const held = this.held.get(lease.subject.id)
    if (!held || held.id !== lease.id) return false
    this.held.delete(lease.subject.id)
    if (end === 'disconnected') {
      for (const other of [...this.held.values()])
        if (other.holder === lease.holder) this.held.delete(other.subject.id)
    }
    return true
  }

  /**
   * Everything a holder has, released: a page closing, a socket dropping. What a
   * person committed stays committed, and the agent stays interrupted until
   * someone resumes it, so a dropped connection cannot hand the wheel back on its
   * own.
   */
  disconnect(
    holder: InteractionHolder = 'human',
  ): ReadonlyArray<InteractionLease> {
    const released = [...this.held.values()]
      .filter((lease) => lease.holder === holder)
      .map((lease) => structuredClone(lease))
    for (const lease of released) this.held.delete(lease.subject.id)
    return released
  }

  /** Whether the agent's sequence on this subject was interrupted, and by whom. */
  interrupted(subject: ObjectRef): Interruption | undefined {
    const interruption = this.interruptedAt.get(subject.id)
    return interruption && structuredClone(interruption)
  }

  /**
   * The agent goes on. This is the only way a pause ends: ending the gesture, or
   * losing the connection, is not permission.
   */
  resume(subject: ObjectRef): boolean {
    return this.interruptedAt.delete(subject.id)
  }

  /**
   * The agent asks for its next discrete step. While a person has the subject — or
   * has interrupted it — nothing is applied and nothing is rolled back: what the
   * agent already landed, and what the person already committed, stay as they are.
   * Otherwise the step takes the one validated path, with the revision it read.
   *
   * A pause outranks everything: only `resume` ends one, so an agent that claims a
   * subject it was paused on still waits.
   */
  async act(step: AgentStep): Promise<StepOutcome> {
    const subject = step.request.target
    const held = this.holding(subject)
    const interruption = this.interrupted(subject)
    if (interruption || held?.holder === 'human') {
      const by = held?.holder ?? interruption?.by ?? 'human'
      return {
        outcome: 'paused',
        because: by,
        at: this.construction.revision,
        ...(held && { lease: held }),
      }
    }
    const receipt = await this.construction.dispatch(step.operation, {
      ...structuredClone(step.request),
      entry: 'agent',
    })
    if (receipt.outcome === 'accepted') return { outcome: 'applied', receipt }
    return {
      outcome: 'refused',
      receipt,
      reason: receipt.refusal ?? {
        code: receipt.outcome,
        message: `${step.operation} was ${receipt.outcome}.`,
      },
    }
  }

  /**
   * The same step, re-asked: the revision it read is replaced by the one the
   * subject is at now, and nothing is applied. A refused step is reconciled by
   * re-reading the subject, never by dropping the conditional revision.
   */
  restate(step: AgentStep): AgentStep {
    const { expectedRevision: _seen, ...asked } = step.request
    const held = this.construction.object(step.request.target.id)
    return {
      operation: step.operation,
      request: {
        ...structuredClone(asked),
        ...(held && { expectedRevision: held.revision }),
      },
    }
  }

  /**
   * A question about a subject, answered from the construction's own reads: the
   * subject as the runtime names it, the revision it was read at, and what it can
   * be asked to do. It changes nothing, and it holds nothing.
   */
  ask(subject: ObjectRef): Answer {
    const instance = this.construction.object(subject.id)
    const definition =
      instance && this.construction.definition(instance.definition.id)
    return {
      subject: this.construction.subject(subject.id),
      at: this.construction.revision,
      operations: (definition?.operations ?? []).flatMap((name) => {
        const described = this.construction.describe(name)
        return described ? [{ name, effect: described.effect }] : []
      }),
    }
  }

  /**
   * What a person points at. A selection is the runtime's own subject, for the
   * context layer to bind: it authorizes nothing, holds nothing and pauses nobody.
   */
  select(subject: ObjectRef): SubjectRef | undefined {
    return this.construction.subject(subject.id)
  }

  /** The page is going away: nothing is left held, and nothing is resumed. */
  dispose(): void {
    this.held.clear()
    this.interruptedAt.clear()
  }

  private now(): IntegerText {
    const clock = this.given.now
    if (!clock)
      throw refuse(
        'no-clock',
        "A lease window needs the host's clock, and this control was given none.",
      )
    return clock()
  }
}

let leases = 0
