// SOURCING: `port.ts`'s `connectionVerdict`/`writerConflicts` (the rule two ports
// have to agree on), the scene's own `construction.connect` act (one act, one
// undo, applied by `Construction` through `relationshipVerdict`), and
// `semantics.ts`'s projection for the words a relationship says. This module adds
// no graph and no verdict of its own: it is the VISIBLE half of making a
// relationship — which points a scene offers, what a relationship to one would
// mean, why an incompatible one is refused (every reason at once), and the
// commit itself.
//
// An attachment point is not a value: a rod hanging from a support's pivot is a
// physical constraint, not a wire. So the verdict for a relationship ports cannot
// describe is the artifact's own `accepts` rule, and the commit is still the same
// act — never a second way of adding a relationship.
import type { Construction } from '../construction'
import { CONSTRUCTION_ACTS } from '../construction-ops'
import type { Entry, Receipt } from '../operations'
import { connectionVerdict, writerConflicts } from '../port'
import type { Reason } from '../refusal'
import type {
  ObjectRef,
  PhysicalConstraint,
  PortDescriptor,
  Relationship,
  SignalConnection,
  VisualContainment,
} from '../types'

/** One place a relationship could go: an object and the point on it. */
export interface Attachment {
  object: ObjectRef
  /** The point's name on that object: a port id, or an attachment the artifact names. */
  port: string
}

/** What a connection point is for, and what the scene offers it. */
export interface ConnectionPointOptions {
  construction: Construction
  /** The object a hand is holding: the end that would be attached. */
  from: ObjectRef
  /** The relationship a commit adds. The three graphs stay distinct, so is this. */
  kind: Relationship['kind']
  /** Every point the scene offers, derived by the caller from the scene itself. */
  points: () => ReadonlyArray<Attachment>
  /** The port the held object writes from, for a wire. Required for `signal-connection`. */
  fromPort?: string
  /** The identity a relationship to one point is known by: stable, and never a position. */
  name: (point: Attachment) => string
  /**
   * What a point must offer for this relationship, where ports cannot say it —
   * an attachment point is not a value, and a pivot that already holds a rod is
   * occupied. The artifact's own rule, refused with its own reason.
   */
  accepts?: (
    point: Attachment,
    construction: Construction,
  ) => Reason | undefined
  /** A constraint's own parameters, in the domain's units (a pivot's name, an axis). */
  parameters?: (point: Attachment) => Record<string, unknown>
  /** Which entry path a commit is recorded as. */
  entry?: Entry
  /** An extension a view defines, carried unread. */
  'x-connect'?: unknown
}

/** One point, as a view draws it: open, or refused with the reasons why. */
export interface ConnectionCandidate {
  point: Attachment
  /** Whether a relationship to it would be accepted now. */
  ok: boolean
  /** What relating to it would mean, when it is open. */
  relationship?: Relationship
  /** Every reason it is not open, in the words they were refused with. */
  refusals: ReadonlyArray<Reason>
  /** What a person reads: what would be joined, or why it cannot be. */
  words: string
}

/** What a hand holding an object is shown: the points it can go to, and why not. */
export interface ConnectionLook {
  kind: Relationship['kind']
  /** The end being attached. */
  from: ObjectRef
  /** Every point the scene offers now, open and refused alike (nothing hidden). */
  points: ReadonlyArray<ConnectionCandidate>
  /** The points a release would take. */
  open: ReadonlyArray<ConnectionCandidate>
  /** One sentence for a live region: what there is to attach to, or that there is nothing. */
  invitation: string
  'x-connect'?: unknown
}

/** What one commit did. */
export interface ConnectionCommit {
  committed: boolean
  /** The relationship the scene now holds, on a commit. */
  relationship?: Relationship
  /** The act's own receipt, on a commit. */
  receipt?: Receipt
  /** Why nothing was committed. */
  refusal?: Reason
  /** What a person reads, either way. */
  words: string
  'x-connect'?: unknown
}

/**
 * A relationship being made: the points a scene offers, a preview of one, and the
 * one act that commits it. It holds nothing durable — the relationship lives in
 * the construction's own graph, and the act that put it there is the undo.
 */
export class ConnectionPoint {
  constructor(private readonly options: ConnectionPointOptions) {}

  private get construction(): Construction {
    return this.options.construction
  }

  /** Everything the scene offers now, open and refused alike. */
  look(): ConnectionLook {
    const points = this.options
      .points()
      .filter((point) => point.object.id !== this.options.from.id)
      .map((point) => this.candidate(point))
    const open = points.filter((point) => point.ok)
    return {
      kind: this.options.kind,
      from: structuredClone(this.options.from),
      points,
      open,
      invitation:
        open.length === 0
          ? points.length === 0
            ? 'Nothing here can take it'
            : `It cannot go here: ${points[0]!.refusals[0]?.message ?? 'nothing to attach to'}`
          : open.length === 1
            ? `Release to join ${open[0]!.point.object.id}`
            : `Release on one of ${open.length} points`,
      ...(this.options['x-connect'] !== undefined && {
        'x-connect': this.options['x-connect'],
      }),
    }
  }

  /** What relating to one point would mean, now. */
  preview(point: Attachment): ConnectionCandidate {
    return this.candidate(point)
  }

  /**
   * Commits the relationship to one point through the scene's own act. A refusal
   * names every reason it cannot go there and changes nothing.
   */
  async commit(point: Attachment): Promise<ConnectionCommit> {
    const candidate = this.candidate(point)
    if (!candidate.ok || !candidate.relationship)
      return {
        committed: false,
        ...(candidate.refusals[0] && { refusal: candidate.refusals[0] }),
        words: candidate.words,
        ...(this.options['x-connect'] !== undefined && {
          'x-connect': this.options['x-connect'],
        }),
      }
    const targetRev = this.construction.object(this.options.from.id)?.revision
    const receipt = await this.construction.dispatch(
      CONSTRUCTION_ACTS.connect,
      {
        target: structuredClone(this.options.from),
        args: { relationship: candidate.relationship },
        ...(targetRev !== undefined && { expectedRevision: targetRev }),
        entry: this.options.entry ?? 'pointer',
      },
    )
    if (receipt.outcome !== 'accepted')
      return {
        committed: false,
        refusal: receipt.refusal ?? {
          code: receipt.outcome,
          message: `${named(candidate.relationship)} was ${receipt.outcome}.`,
        },
        words:
          receipt.refusal?.message ??
          `${named(candidate.relationship)} was ${receipt.outcome}.`,
        ...(this.options['x-connect'] !== undefined && {
          'x-connect': this.options['x-connect'],
        }),
      }
    return {
      committed: true,
      relationship: candidate.relationship,
      receipt,
      words: this.said(candidate.relationship),
      ...(this.options['x-connect'] !== undefined && {
        'x-connect': this.options['x-connect'],
      }),
    }
  }

  /**
   * Removes an existing relationship through the scene's own `construction.disconnect` act.
   */
  async disconnect(relationship: Relationship): Promise<ConnectionCommit> {
    const targetRev = this.construction.object(this.options.from.id)?.revision
    const receipt = await this.construction.dispatch(
      CONSTRUCTION_ACTS.disconnect,
      {
        target: structuredClone(this.options.from),
        args: { relationship },
        ...(targetRev !== undefined && { expectedRevision: targetRev }),
        entry: this.options.entry ?? 'pointer',
      },
    )
    if (receipt.outcome !== 'accepted')
      return {
        committed: false,
        refusal: receipt.refusal ?? {
          code: receipt.outcome,
          message: `${named(relationship)} could not be disconnected (${receipt.outcome}).`,
        },
        words:
          receipt.refusal?.message ??
          `${named(relationship)} could not be disconnected (${receipt.outcome}).`,
        ...(this.options['x-connect'] !== undefined && {
          'x-connect': this.options['x-connect'],
        }),
      }
    return {
      committed: true,
      relationship,
      receipt,
      words: `Disconnected ${named(relationship)}.`,
      ...(this.options['x-connect'] !== undefined && {
        'x-connect': this.options['x-connect'],
      }),
    }
  }

  /** One point, judged. */
  private candidate(point: Attachment): ConnectionCandidate {
    const refusals: Array<Reason> = []
    const domain = this.options.accepts?.(point, this.construction)
    if (domain) refusals.push(domain)
    const relationship = this.relationshipTo(point)
    if (relationship.kind === 'signal-connection') {
      const from = this.port(this.options.from, this.options.fromPort)
      const to = this.port(point.object, point.port)
      if (!from)
        refusals.push({
          code: 'unknown-port',
          message: `${this.options.from.id} has no port ${String(this.options.fromPort)}, so it has nothing to feed a wire with.`,
        })
      else if (!to)
        refusals.push({
          code: 'unknown-port',
          message: `${point.object.id} has no port ${point.port}.`,
        })
      else {
        const verdict = connectionVerdict(from, to)
        if (!verdict.ok) refusals.push(...verdict.refusals)
        // One writer for one quantity: what is already wired, and this wire.
        const writers = writerConflicts([
          ...this.construction.connections().map((held) => held.to),
          relationship.to,
        ])
        for (const conflict of writers)
          refusals.push({
            code: 'writer-conflict',
            message: `${conflict.address.object.id}'s ${conflict.address.port} is written by more than one connection; one quantity has one writer.`,
          })
      }
    } else if (this.holds(named(relationship)))
      refusals.push({
        code: 'relationship-exists',
        message: `${named(relationship)} is already in this construction.`,
      })
    return {
      point: structuredClone(point),
      ok: refusals.length === 0,
      ...(refusals.length === 0 && { relationship }),
      refusals,
      words:
        refusals.length > 0
          ? refusals.map((refusal) => refusal.message).join(' ')
          : this.said(relationship),
    }
  }

  /** Whether the scene already holds a relationship of this identity, in either graph. */
  private holds(name: string): boolean {
    return (
      this.construction.constraints().some((held) => held.id === name) ||
      this.construction.connections().some((held) => held.id === name) ||
      this.construction.containment().some((held) => named(held) === name)
    )
  }

  private relationshipTo(point: Attachment): Relationship {
    const id = this.options.name(point)
    const from = structuredClone(this.options.from)
    if (this.options.kind === 'visual-containment') {
      const containment: VisualContainment = {
        kind: 'visual-containment',
        parent: from,
        child: structuredClone(point.object),
      }
      return containment
    }
    if (this.options.kind === 'physical-constraint') {
      const parameters = this.options.parameters?.(point)
      const constraint: PhysicalConstraint = {
        kind: 'physical-constraint',
        id,
        between: [from, structuredClone(point.object)],
        ...(parameters && { parameters: structuredClone(parameters) }),
      }
      return constraint
    }
    const wire: SignalConnection = {
      kind: 'signal-connection',
      id,
      from: { object: from, port: this.options.fromPort ?? '' },
      to: { object: structuredClone(point.object), port: point.port },
    }
    return wire
  }

  private port(
    object: ObjectRef,
    id: string | undefined,
  ): PortDescriptor | undefined {
    if (!id) return undefined
    return this.construction
      .definition(object.definition.id)
      ?.ports.find((port) => port.id === id)
  }

  /** What a relationship is, in one sentence a person reads. */
  private said(relationship: Relationship): string {
    if (relationship.kind === 'signal-connection')
      return `${relationship.from.object.id}'s ${relationship.from.port} feeds ${relationship.to.object.id}'s ${relationship.to.port}`
    if (relationship.kind === 'physical-constraint')
      return `${relationship.between.map((ref) => ref.id).join(' and ')} are joined by ${relationship.id}`
    return `${relationship.child.id} is drawn inside ${relationship.parent.id}`
  }
}

/**
 * A relationship's identity, for a message: a constraint and a connection carry
 * one; a containment is the pair it joins.
 */
const named = (relationship: Relationship): string =>
  relationship.kind === 'visual-containment'
    ? `${relationship.parent.id} contains ${relationship.child.id}`
    : relationship.id

/** Opens a connection point: what a scene offers, not a graph of its own. */
export function connectionPoint(
  options: ConnectionPointOptions,
): ConnectionPoint {
  return new ConnectionPoint(options)
}
