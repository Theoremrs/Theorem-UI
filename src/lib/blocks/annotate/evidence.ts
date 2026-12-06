// SOURCING: none: what a note in a scene is ABOUT. The subjects and moments
// here are `@theorem/runtime`'s own vocabulary — a `SubjectRef` names an object
// by durable identity and revision (or one moment of a run, a source, a
// result) and an `ObservationRef` names the state a moment showed — so a claim
// read here is the same claim a question or a package record names. What this
// file adds is the rule an annotation keeps: it is about a subject, not about
// where that subject is drawn, so a camera move changes where the note points
// and never what it says; a note that states something about a state names the
// exact run/revision/step it read; and when that state moves on the note either
// re-reads through the derivation it declared or says plainly that it is about
// the moment it kept. Human words are never rewritten: what a derivation reads
// is a separate value, with the revision it read and the moment it rests on.
import {
  canonicalJson,
  readObservationRef,
  readSubjectRef,
} from '@theorem/runtime'
import type {
  IntegerText,
  ObservationRef,
  SelectionRef,
  SubjectRef,
} from '@theorem/runtime'
import type { Anchor, Anchors } from './anchors'

/**
 * The exact moment a claim rests on, with the state that moment showed. The
 * run, the step and the run's own time are the runtime's reference; the state
 * is kept as the codec wrote it, so the claim can still be read after the scene
 * has moved on — or after the subject is gone.
 */
export interface Evidence {
  observation: ObservationRef
  /** Canonical JSON of the state as the codec wrote it. */
  state: string
}

/**
 * How a claim reads a value from a state: the author's own name for it, its
 * version, and the read itself. Like a codec's functions it is code, not data —
 * a declaration a package carries is named and versioned, and the read is
 * written where the claim is.
 */
export interface Derivation {
  /** `position.x`, `step`, `gradient`. */
  name: string
  version: string
  /** Reads the state as the subject's codec wrote it (the form `Evidence.state` keeps). */
  read: (written: unknown) => unknown
}

/**
 * What a claim takes to be true of its subject — the model assumption the words
 * were written under (`damping is small`, `it is still at the origin`). It is
 * read from the state the subject shows: a claim whose assumption stops holding
 * is `invalid`, and its words still stand exactly as the person wrote them.
 */
export interface Assumption {
  /** What it takes, in the claim's own words. */
  statement: string
  holds: (written: unknown) => boolean
}

/**
 * What every annotation of one subject shares: what it is about, where inside
 * it, and on what evidence. A label, a note, a highlight and a brace of one
 * subject may all carry this same binding.
 */
export interface EvidenceBinding {
  subject: SubjectRef
  selection?: SelectionRef
  /** The moment a state-specific claim read; required once it states a value or rests on an assumption. */
  evidence?: Evidence
  derivation?: Derivation
  assumption?: Assumption
}

/**
 * What a scene says of an identity it does not hold — `Construction.resolve`'s
 * answer for anything but a held object: taken out (with the revision that did
 * it), or never there. A deleted identity is never answered as a replacement.
 */
export type GoneSubject =
  | {
      status: 'deleted'
      tombstone: { revision: IntegerText; at: IntegerText }
    }
  | { status: 'unknown' }

/**
 * A scene, read: the one view an annotation needs of it. `@theorem/sdk`'s
 * `Construction` is this already — `subject` is its own `subject(id)` and
 * `resolve` its `resolve(id)` — so an App passes the scene it has and nothing
 * is copied here to hold state.
 */
export interface ClaimScene {
  /** The subject as the scene holds it now, its state as its codec writes it. */
  subject: (id: string) => SubjectRef | undefined
  resolve: (id: string) => { status: 'held' } | GoneSubject
}

/** `current`: the state it read is the state the subject shows. `updated`: the
 * subject moved on and the claim re-read the new state through its derivation.
 * `historical`: it moved on and the claim declared no derivation, so it stands
 * about the moment it kept. `invalid`: an assumption it rests on stopped
 * holding. `unresolved`: nothing in the scene is that subject. */
export type Validity =
  'current' | 'updated' | 'historical' | 'invalid' | 'unresolved'

/** What a claim says now, and where it is. */
export interface Verdict {
  validity: Validity
  /** The anchor the note is placed at: its subject's identity, never a position. */
  anchor: string
  /** The state the reading below was read from. */
  reading?: { value: unknown; revision: IntegerText }
  /** Why it is not current, in words the note can show. */
  because?: string
  /** The moment it rests on, kept with the claim even when its subject is gone. */
  evidence?: Evidence
}

/**
 * The anchor a subject is drawn under: its durable identity, so a note finds it
 * again after a camera move or a reorder, and never finds a different subject
 * that was drawn where it was. An object's is `object:<id>` — the name every
 * renderer writes it under (`objectAnchor` in `@theorem/sdk`'s adapters), and a
 * test holds the two to one rule.
 */
export function subjectAnchor(subject: SubjectRef): string {
  if (subject.kind === 'object') return `object:${subject.object.id}`
  if (subject.kind === 'moment') return momentAnchor(subject.observation)
  if (subject.kind === 'result') return `result:${subject.result.id}`
  return subject.source.kind === 'document'
    ? `source:${subject.source.documentId}#${subject.source.position}`
    : `source:${subject.source.repository}@${subject.source.commit}`
}

/** The anchor one moment of a run is drawn under: the run and the step, never a pixel. */
export const momentAnchor = (observation: ObservationRef) =>
  `moment:${observation.runId}#${observation.index}`

/**
 * Where the subject a note is about is drawn now, from the store the renderer
 * writes each frame. Nothing is drawn there when the subject is gone — the note
 * has no place, rather than the place of whatever took its spot.
 */
export function placedAnchor(
  subject: SubjectRef,
  anchors: Anchors,
): Anchor | undefined {
  return anchors.get(subjectAnchor(subject))
}

/** The state an object subject carries, as canonical JSON — what a claim keeps
 * as its evidence and compares against the scene. */
export const stateOf = (subject: SubjectRef): string => {
  if (subject.kind !== 'object' || subject.object.state === undefined) return ''
  try {
    return canonicalJson(subject.object.state.value)
  } catch {
    return ''
  }
}

/** A derivation declared once, by its name, and read by the note that states it. */
export const deriveOf = (
  name: string,
  version: string,
  read: Derivation['read'],
): Derivation => ({ name, version, read })

/** An assumption declared once, by the sentence the note shows when it fails. */
export const assumptionOf = (
  statement: string,
  holds: Assumption['holds'],
): Assumption => ({ statement, holds })

/**
 * The first rule a binding breaks, in words a person can act on; empty when it
 * is a binding. A claim that states a value has to have read one: the moment it
 * names is the evidence, and the evidence names the state.
 */
export function bindingProblems(binding: EvidenceBinding): Array<string> {
  const problems: Array<string> = []
  const { subject, evidence, derivation, assumption } = binding
  if (!readSubjectRef(subject))
    problems.push('a claim is about a subject @theorem/runtime reads')
  if (derivation && !evidence)
    problems.push('a claim that reads a value must name the moment it read it')
  if (assumption && !evidence)
    problems.push(
      'a claim that rests on an assumption must name the moment it read it',
    )
  if (evidence) {
    if (!readObservationRef(evidence.observation))
      problems.push('the evidence must name a moment @theorem/runtime reads')
    if (!evidence.state)
      problems.push(
        'the evidence must keep the state that moment showed, as canonical JSON',
      )
    if (
      subject.kind === 'object' &&
      subject.object.revision !== evidence.observation.time
    )
      problems.push(
        `the evidence was read at revision ${evidence.observation.time}, and the subject names revision ${subject.object.revision}`,
      )
  }
  return problems
}

/** The state a claim is read from, as JSON, or undefined when it kept none. */
const read = (state: string): unknown => {
  if (!state) return undefined
  try {
    return JSON.parse(state)
  } catch {
    return undefined
  }
}

/**
 * What a claim says now: whether it still speaks for its subject, what it reads
 * from the state the subject shows, and where it is. Pure and synchronous — the
 * note is placed on the frame the scene changed in — and it never touches the
 * words the person wrote.
 */
export function evaluateClaim(
  binding: EvidenceBinding,
  scene: ClaimScene,
): Verdict {
  const { subject, evidence } = binding
  const anchor = subjectAnchor(subject)
  const kept = evidence && { ...evidence }
  // One moment of a run does not change: the step it names is that step, and the
  // run continuing past it is more history, not a different answer.
  if (subject.kind === 'moment') {
    const value = kept && binding.derivation?.read(read(kept.state))
    return {
      validity: 'current',
      anchor,
      ...(kept &&
        binding.derivation && {
          reading: { value, revision: kept.observation.time },
        }),
      ...(kept && { evidence: kept }),
    }
  }
  if (subject.kind !== 'object')
    return {
      validity: 'current',
      anchor,
      ...(kept && { evidence: kept }),
    }

  const now = scene.subject(subject.object.id)
  if (!now || now.kind !== 'object') {
    const gone = scene.resolve(subject.object.id)
    if (gone.status === 'deleted')
      return {
        validity: 'historical',
        anchor,
        because: `the subject was taken out at revision ${gone.tombstone.at}`,
        ...(kept && { evidence: kept }),
      }
    return {
      validity: 'unresolved',
      anchor,
      because: `nothing in the scene is ${subject.object.definition.id} ${subject.object.id}`,
      ...(kept && { evidence: kept }),
    }
  }

  const current = stateOf(now)
  const revision = now.object.revision
  const unchanged = kept !== undefined && current === kept.state

  if (binding.assumption && kept) {
    const { assumption } = binding
    if (!assumption.holds(read(current)))
      return {
        validity: 'invalid',
        anchor,
        because: unchanged
          ? `${assumption.statement} does not hold at revision ${revision}`
          : `${assumption.statement}: it held at revision ${kept.observation.time} and no longer does`,
        evidence: kept,
      }
  }

  const value = binding.derivation?.read(read(current))
  if (unchanged)
    return {
      validity: 'current',
      anchor,
      ...(binding.derivation && { reading: { value, revision } }),
      evidence: kept,
    }

  if (binding.derivation)
    return {
      validity: 'updated',
      anchor,
      because: `read again at revision ${revision}`,
      reading: { value, revision },
      ...(kept && { evidence: kept }),
    }

  return {
    validity: 'historical',
    anchor,
    because: kept
      ? `read at revision ${kept.observation.time}; the subject is at revision ${revision}`
      : `the subject is at revision ${revision}, and the claim read no state`,
    ...(kept && { evidence: kept }),
  }
}
