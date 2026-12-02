// SOURCING: none: what an object that can be taken in hand LOOKS like while it
// is taken (the missing visible layer, SPEC 4.3 / TR-01). The transaction is
// `gesture.ts`'s and the words are the definition's (`semantics.ts`'s
// projection); this module holds no state of the model and opens no gesture of
// its own — it reads the one an adapter opened and says what a view should show:
// at rest, invited (pointed at or focused), held, held and constrained by what
// the scene says holds it, released (the act committed, motion follows), or
// cancelled (nothing of an edit applied — an input, though, stays applied).
//
// It answers a LOOK, not a picture: the phase, the words a person hears, the
// state to draw when the model does not have it yet, and the preview flag that
// says which of the two a view is drawing. A renderer decides how a held object
// looks; it does not decide when it is held.
import type { Construction } from '../construction'
import type { Gesture, GestureEnd } from '../gesture'
import type { Entry, Preview } from '../operations'
import { projectSemantics } from '../semantics'
import type { SemanticNode, SemanticRelationship } from '../semantics'
import type { Effect, ObjectRef } from '../types'

/** The phases a manipulable object is drawn in, in the order a hand takes it. */
export type GrabPhase =
  /** At rest: it moves as the model moves, and asks for nothing. */
  | 'idle'
  /** Pointed at, or focused: it says what it takes, briefly. */
  | 'invited'
  /** A hand is on it, and the gesture is open. */
  | 'held'
  /** Held, and the scene's own constraint limits where it can go. */
  | 'constrained'
  /** Let go, and the act committed: motion follows from the state it made. */
  | 'released'
  /** The gesture ended without committing: an edit applied nothing. */
  | 'cancelled'

/** What the object is held by, in the scene's own words. */
export interface GrabConstraint {
  kind: SemanticRelationship['kind']
  /** The identities at the other end. */
  with: ReadonlyArray<string>
  /** What it is, as a person hears it (`semantics.ts`'s own sentence). */
  text: string
}

/** Everything a view needs to draw an object being taken, and nothing else. */
export interface GrabLook {
  /** Which of the six phases it is in. */
  phase: GrabPhase
  /** Whether a hand is on it now (`held` and `constrained` both say yes). */
  held: boolean
  /** The object, as the semantic projection names and speaks it. */
  object: {
    id: string
    label: string
    value: string
    domId: string
    /** Whether its motion carries the model's meaning (TR-22). */
    motion: 'suppressed' | 'kept'
  }
  /** What a pointer or focus is invited to do, in the short form a label shows. */
  invitation: string
  /** The act it reaches, and what that act does to the model. */
  operation: { name: string; effect?: Effect }
  /** The gesture's own identity: stable for the whole grab. */
  gesture?: string
  /** What holds it, when the scene says something does. */
  constraint?: GrabConstraint
  /**
   * True while the view is showing a state the model does not have yet (an edit's
   * preview). An intervention's input is applied as it arrives, so it is false.
   */
  preview: boolean
  /** That state, on a preview, and nothing otherwise. */
  state?: unknown
  /** Why a refused update or a cancelled gesture ended, in the words it was refused with. */
  refusal?: { code: string; message: string }
  /** What a live region says at this boundary, once — never per frame. */
  announcement?: string
  /** An extension a view defines, carried unread. */
  'x-grab'?: unknown
}

/** What an object is, and the act a hand on it reaches. */
export interface GrabFeedbackOptions {
  construction: Construction
  /** The object a hand may take, by durable identity. */
  target: string
  /** The operation the grab reaches: the same one a key and an agent reach. */
  operation: string
  /**
   * What it says when pointed at. Left out, it is derived from the act's own
   * effect: an intervention keeps what it is given (`Pull and release`), an edit
   * commits when the hand lets go (`Drag to change`).
   */
  invitation?: string
  /** An extension a view defines, carried unread on every look. */
  'x-grab'?: unknown
}

/** The entry a grab made by a pointer is recorded as. */
export const GRAB_ENTRY: Entry = 'pointer'

/**
 * How an act of each effect invites a hand. One table, because the effect is
 * what decides whether letting go commits or keeps: an author who writes another
 * grabbable object gets the right invitation without writing a string.
 */
const INVITATIONS: Readonly<Record<Effect, string>> = {
  presentation: 'Drag to arrange',
  construction: 'Drag to change',
  intervention: 'Pull and release',
  observation: 'Drag to record',
}

/**
 * One object, taken in hand: the phase to draw, the words to say, and the state
 * a preview shows. It is a projection — of the gesture an adapter opened and of
 * the node the scene already speaks — so it cannot disagree with either.
 */
export class GrabFeedback {
  readonly object: ObjectRef
  private gesture: Gesture<unknown> | undefined
  private attention: 'pointer' | 'keyboard' | undefined
  private readonly listeners = new Set<() => void>()
  private said:
    { phase: GrabPhase; gesture?: string; words?: string } | undefined

  constructor(private readonly options: GrabFeedbackOptions) {
    const instance = options.construction.object(options.target)
    if (!instance)
      throw new Error(
        `there is no object ${options.target} to take in hand in this construction`,
      )
    this.object = { id: instance.id, definition: instance.definition }
  }

  /** The effect the act has, from the scene's own registry. */
  private get effect(): Effect | undefined {
    return this.options.construction.describe(this.options.operation)?.effect
  }

  /** The node the scene speaks for this object, derived now. */
  private node(): SemanticNode | undefined {
    return projectSemantics(this.options.construction).objects.find(
      (node) => node.id === this.object.id,
    )
  }

  /** The invitation: the author's words, or the act's effect's own. */
  get invitation(): string {
    if (this.options.invitation) return this.options.invitation
    const effect = this.effect
    return (effect && INVITATIONS[effect]) || 'Take hold of it'
  }

  /**
   * What to draw now. It reads the gesture the adapter opened — one that ended
   * is a `released` or a `cancelled` until the object is pointed at again — and
   * the scene's own words for the object.
   */
  look(): GrabLook {
    const node = this.node()
    if (!node)
      throw new Error(
        `${this.object.id} is no longer an object of this construction`,
      )
    const constraint = node.relationships.find(
      (relationship) => relationship.kind === 'physical-constraint',
    )
    const phase = this.phaseOf(node)
    const gesture = this.gesture
    const effect = this.effect
    // An open edit's preview: the state the view draws instead of the model's.
    // An intervention's input is applied as it arrives, so it shows no preview.
    const shown =
      gesture !== undefined && !gesture.closed && effect !== 'intervention'
        ? gesture.preview
        : undefined
    const preview =
      shown !== undefined ||
      (effect !== 'intervention' && gesture !== undefined && !gesture.closed)
    const look: GrabLook = {
      phase,
      held: phase === 'held' || phase === 'constrained',
      object: {
        id: node.id,
        label: node.label,
        value: node.value,
        domId: node.focus.domId,
        motion: node.motion,
      },
      invitation: this.invitation,
      operation: { name: this.options.operation, ...(effect && { effect }) },
      ...(constraint && {
        constraint: {
          kind: constraint.kind,
          with: [...constraint.with],
          text: constraint.text,
        },
      }),
      ...(gesture && { gesture: gesture.id }),
      preview,
      ...(shown?.accepted === true ? { state: shown.state } : {}),
      ...(shown?.accepted === false ? { refusal: shown.refusal } : {}),
      ...(this.options['x-grab'] !== undefined && {
        'x-grab': this.options['x-grab'],
      }),
    }
    return {
      ...look,
      ...(this.wordsFor(look) ? { announcement: this.wordsFor(look) } : {}),
    }
  }

  /**
   * The gesture an adapter opened on this object, or nothing when it ended. An
   * adapter tells this once per change, so the look a view draws and the
   * transaction a person is making are the same event.
   */
  watch(gesture: Gesture<unknown> | undefined): GrabLook {
    this.gesture = gesture
    return this.publish()
  }

  /** Pointed at, or focused: what it takes is said, briefly. */
  invite(source: 'pointer' | 'keyboard'): GrabLook {
    this.attention = source
    return this.publish()
  }

  /**
   * The pointer left, or focus went elsewhere: the invitation ends. A grab it
   * does not own is untouched (its own cancellation is the gesture's).
   */
  leave(): GrabLook {
    if (!this.attention) return this.look()
    this.attention = undefined
    return this.publish()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /**
   * The state an open edit would make, when the view is drawing it instead of the
   * model's. An intervention applies its input as it arrives, so it has none.
   */
  private previewOf(
    gesture: Gesture<unknown> | undefined,
  ): Preview | undefined {
    if (!gesture || gesture.closed) return undefined
    if (this.effect === 'intervention') return undefined
    return gesture.preview
  }

  /** The phase this gesture puts the object in, given where attention is. */
  private phaseOf(node: SemanticNode): GrabPhase {
    const gesture = this.gesture
    if (gesture) {
      if (!gesture.closed) {
        const constrained = node.relationships.some(
          (relationship) => relationship.kind === 'physical-constraint',
        )
        return constrained ? 'constrained' : 'held'
      }
      return endedWithoutCommit(gesture.end) ? 'cancelled' : 'released'
    }
    return this.attention ? 'invited' : 'idle'
  }

  /**
   * A boundary is said once: the same phase of the same gesture is not
   * announced twice, and an invitation is not announced at all.
   */
  private wordsFor(look: GrabLook): string | undefined {
    const said = this.said
    if (said && said.phase === look.phase && said.gesture === look.gesture)
      return said.words
    const words =
      look.phase === 'held' || look.phase === 'constrained'
        ? `${look.object.label} is in your hand${look.constraint ? `, ${look.constraint.text}` : ''}`
        : look.phase === 'released'
          ? `${look.object.label}: ${look.object.value}`
          : look.phase === 'cancelled'
            ? `${look.object.label} let go, ${
                look.operation.effect === 'intervention'
                  ? 'and what it was given stays'
                  : 'and nothing was changed'
              }`
            : undefined
    this.said = {
      phase: look.phase,
      ...(look.gesture && { gesture: look.gesture }),
      ...(words && { words }),
    }
    return words
  }

  private publish(): GrabLook {
    const look = this.look()
    for (const listener of this.listeners) listener()
    return look
  }
}

/** Whether the gesture ended without committing. */
const endedWithoutCommit = (end: GestureEnd | 'open' | undefined): boolean =>
  end !== undefined && end !== 'open' && end !== 'committed'

/** Opens the feedback for one object: what a view draws, not what a gesture is. */
export function grabbable(options: GrabFeedbackOptions): GrabFeedback {
  return new GrabFeedback(options)
}
