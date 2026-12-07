// SOURCING: none: a gesture as a transaction (SPEC 4.3, TR-02). A pointer, a
// key held down or a finger arrives as a stream of positions; the SDK turns it
// into one act. A construction drag is ONE undoable edit whose previews are
// transient: nothing is applied until the person lets go. An intervention is the
// other case — an input applied to a running model is applied as it arrives and
// recorded in order, so cancelling the gesture cannot pretend it never happened
// (§4.3: undo-edit is not seek-run).
//
// What a gesture owns is the transaction, not the browser: it is opened by an
// adapter (input.ts binds a pointer, a key, a finger) with the capture or lease
// it took, and gives that back exactly once however it ends — committed, escaped,
// lost focus, lost the surface, lost the connection.
import type { IntegerText, TimeDomain } from '@theorem/runtime'
import type { Construction } from './construction'
import type {
  Entry,
  Outcome,
  Preview,
  Receipt,
  SemanticRequest,
} from './operations'
import type { Reason } from './refusal'
import type { ObjectRef } from './types'

/** The version a gesture's record is written in. */
export const GESTURE_SCHEMA = 'theorem.artifact-sdk/gesture/1'

/** How a gesture ended. Everything but `committed` is a cancellation. */
export type GestureEnd =
  | 'committed'
  | 'escape'
  /** The pointer stream was cancelled by the platform. */
  | 'pointer-cancel'
  /** Focus left the surface that owned the gesture. */
  | 'focus-lost'
  /** The surface the gesture was taken on left the page. */
  | 'surface-removed'
  /** The model or the client went away. */
  | 'disconnected'

/** One input a running gesture applied, in the order it arrived. */
export interface GestureSample<TArgs = unknown> {
  /** From 0, in the order the input arrived. */
  sequence: IntegerText
  /** When it was applied, in the gesture's domain. */
  time: IntegerText
  args: TArgs
  outcome: Outcome
  /** The target's revision after the sample. */
  revision: IntegerText
}

/** What a gesture did: one edit, or the inputs a run was given. */
export interface GestureRecord<TArgs = unknown> {
  schema: typeof GESTURE_SCHEMA
  /** Stable for the gesture's whole life: what an undo entry or a run segment names. */
  gesture: string
  operation: { name: string; effect?: string }
  target: ObjectRef
  entry: Entry
  /** How it ended, or `open` while it has not. */
  end: GestureEnd | 'open'
  /** An intervention's applied input, in order; empty for an edit. */
  samples: ReadonlyArray<GestureSample<TArgs>>
  /** The receipt a committed gesture made. */
  receipt?: Receipt
  /** Why it ended without committing. */
  refusal?: Reason
}

/** What an adapter opens a gesture with. */
export interface GestureOptions<TArgs = unknown> {
  construction: Construction
  /** The operation every update reaches. */
  operation: string
  /** The object the gesture acts on, as it was when the gesture began. */
  target: ObjectRef
  /** Where the input came from. */
  entry: Entry
  /** The input the gesture began at: a press has a position too. */
  args: TArgs
  /**
   * Gives back what the adapter took (pointer capture, a cursor, a lease). It
   * is called exactly once, however the gesture ends.
   */
  release?: () => void
  /** The domain an intervention's samples count in. */
  domain?: TimeDomain
  /** The clock the samples are stamped with; a counter by default, so a test is deterministic. */
  now?: () => IntegerText
}

let gestures = 0

/**
 * One gesture, open until it ends. Its updates reach the construction's one
 * validated path: an edit previews them (and dispatches once, at commit), an
 * intervention dispatches each one.
 */
export class Gesture<TArgs = unknown> {
  readonly id: string
  private ended: GestureEnd | undefined
  private latest: Preview | undefined
  private receipt: Receipt | undefined
  private readonly applied: Array<GestureSample<TArgs>> = []
  private readonly expectedRevision: IntegerText | undefined
  private readonly clock: () => IntegerText
  private last: TArgs
  private released = false

  constructor(private readonly options: GestureOptions<TArgs>) {
    gestures += 1
    this.id = `gesture/${gestures}`
    this.last = options.args
    this.clock = options.now ?? counter()
    this.expectedRevision = options.construction.object(
      options.target.id,
    )?.revision
  }

  /** What the view draws now, before anything is committed. */
  get preview(): Preview | undefined {
    return this.latest
  }

  /** How it ended, or undefined while it is open. */
  get end(): GestureEnd | undefined {
    return this.ended
  }

  /** Whether it has ended: a late pointer move must not open it again. */
  get closed(): boolean {
    return this.ended !== undefined
  }

  /** The inputs applied so far, in order (an intervention's samples). */
  samples(): ReadonlyArray<GestureSample<TArgs>> {
    return structuredClone(this.applied)
  }

  /**
   * One update from the adapter. For an edit it answers what the target would
   * look like, keeping the newest accepted input; for an intervention it
   * applies the input now and records it. A gesture that has ended ignores it.
   */
  async update(args: TArgs): Promise<Preview> {
    if (this.ended) return this.latest ?? this.refused('The gesture has ended.')
    const request = await this.request(args)
    if (this.appliesEachUpdate()) {
      const receipt = await this.options.construction.dispatch(
        this.options.operation,
        request,
      )
      this.applied.push({
        sequence: String(this.applied.length),
        time: this.clock(),
        args: structuredClone(args),
        outcome: receipt.outcome,
        revision: receipt.revision,
      })
      if (receipt.outcome === 'accepted') this.last = structuredClone(args)
      this.latest =
        receipt.outcome === 'accepted'
          ? { accepted: true, state: this.stateNow() }
          : {
              accepted: false,
              refusal: receipt.refusal ?? {
                code: receipt.outcome,
                message: 'The input was not applied.',
              },
            }
      return this.latest
    }
    const preview = await this.options.construction.preview(
      this.options.operation,
      request,
    )
    this.latest = preview
    // Only an accepted place is remembered: letting go after a refusal
    // commits the last place that was allowed, not the refused one.
    if (preview.accepted) this.last = structuredClone(args)
    return preview
  }

  /**
   * Ends the gesture by committing it: one edit for a construction, and for an
   * intervention one input if none was given (a click is an input too).
   */
  async commit(): Promise<Receipt | undefined> {
    if (this.ended) return undefined
    const request = await this.request(this.last)
    // A gesture with no update at all still names its first input.
    const receipt = await this.options.construction.dispatch(
      this.options.operation,
      request,
    )
    if (this.appliesEachUpdate() && this.applied.length === 0)
      this.applied.push({
        sequence: '0',
        time: this.clock(),
        args: structuredClone(this.last),
        outcome: receipt.outcome,
        revision: receipt.revision,
      })
    this.receipt = receipt
    this.endWith('committed')
    return receipt
  }

  /**
   * Ends the gesture without committing it. What an intervention already
   * applied stays applied, in the record and in the model.
   */
  cancel(reason: Exclude<GestureEnd, 'committed'>): GestureRecord<TArgs> {
    if (!this.ended) this.endWith(reason)
    return this.record()
  }

  /** What this gesture did, as one record. */
  record(): GestureRecord<TArgs> {
    return {
      schema: GESTURE_SCHEMA,
      gesture: this.id,
      operation: {
        name: this.options.operation,
        effect: this.effect,
      },
      target: structuredClone(this.options.target),
      entry: this.options.entry,
      end: this.ended ?? 'open',
      samples: structuredClone(this.applied),
      ...(this.receipt && { receipt: structuredClone(this.receipt) }),
      ...(!this.receipt &&
        this.ended &&
        this.ended !== 'committed' && {
          refusal: {
            code: this.ended,
            message: `The gesture was cancelled: ${this.ended}.`,
          },
        }),
    }
  }

  private get effect(): string | undefined {
    return this.options.construction.describe(this.options.operation)?.effect
  }

  /** Whether this gesture's effect applies each update (an intervention). */
  private appliesEachUpdate(): boolean {
    return this.effect === 'intervention'
  }

  private async request(args: TArgs): Promise<SemanticRequest<TArgs>> {
    return {
      target: structuredClone(this.options.target),
      args: structuredClone(args),
      entry: this.options.entry,
      // The revision the gesture began at: an edit made during the drag wins,
      // and this commit is superseded rather than overwriting it.
      ...(this.expectedRevision !== undefined && {
        expectedRevision: this.expectedRevision,
      }),
    }
  }

  private stateNow(): unknown {
    try {
      return this.options.construction.state(this.options.target.id)
    } catch {
      return undefined
    }
  }

  private refused(message: string): Preview {
    return { accepted: false, refusal: { code: 'closed', message } }
  }

  private endWith(end: GestureEnd): void {
    this.ended = end
    if (this.released) return
    this.released = true
    this.options.release?.()
  }
}

/** Opens a gesture. Only an adapter does: it holds the capture this returns. */
export function beginGesture<TArgs>(
  options: GestureOptions<TArgs>,
): Gesture<TArgs> {
  return new Gesture(options)
}

/** A clock that counts: a test's samples are stamped 0, 1, 2, … */
const counter = (): (() => IntegerText) => {
  let next = 0n
  return () => {
    const value = String(next)
    next += 1n
    return value
  }
}
