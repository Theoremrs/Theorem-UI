// SOURCING: none: the host's half of IMP-COR-013 (CON-04). A long-running
// derivative (a generation, a solve, a rewrite) reads inputs at one moment and
// finishes at another. Nothing models what may be published when the inputs
// moved meanwhile, when a newer run began, or when the run was cancelled
// halfway. This file is not part of the @theorem/runtime library bundle.
import { bindEdit, editCommitted, editReceipt, resultRef } from './context'
import type { ActorRef, EditAndSelectionReceipt, SelectionRef, Versioned } from './context'
import { digestOf } from './digest'
import { fenceEdit } from './edit-fence'
import type { EditOwner, SelectionRebinder } from './edit-fence'
import { resourceIdentity } from './session'
import type { ArtifactSourceRef, Digest, ReferenceLocation } from './types'

/**
 * Where a run is. `running`: reading and computing; nothing has touched the
 * document. `publishing`: its one owner commit is in flight, so it can no
 * longer be cancelled. `published`: the owner committed it. `refused`: the
 * owner said no for its own reason. `cancelled`: stopped by its caller.
 * `superseded`: its input generation moved, or a newer run began for the
 * same document. `effect_unknown`: the commit threw, so it may have landed.
 */
export type RunState =
  'running' | 'publishing' | 'published' | 'refused' | 'cancelled' | 'superseded' | 'effect_unknown'

export interface DerivativeStart {
  actor: ActorRef
  /** The native revision of the document the run began at. */
  base: ReferenceLocation
  /**
   * The regions the run reads: its input generation, each with the digest it
   * had when the run read it. A region the run did not read can change freely.
   */
  inputs: ReadonlyArray<ReferenceLocation>
  /** What computes it, for the partial result's provenance. */
  produces: { source: ArtifactSourceRef; build?: Digest; operation?: Versioned & { name: string } }
  /** What the finished derivative would cover, for the partial coverage statement. */
  scope: string
}

export interface PublishRequest<TEdit> {
  edit: TEdit
  selection?: SelectionRef
  rebind?: SelectionRebinder
}

export type CancelOutcome =
  | { kind: 'cancelled' }
  /** The owner commit is already in flight and may land: its receipt says what became of it. */
  | { kind: 'too_late'; publication: Promise<EditAndSelectionReceipt> }
  | { kind: 'finished'; state: RunState }

/**
 * The runs begun for each native document. Beginning a run for a document
 * supersedes the run before it: a derivative of an older generation is not
 * published over the newer one's.
 */
export class DerivativeFence {
  private readonly latest = new Map<string, DerivativeRun>()

  begin(start: DerivativeStart): DerivativeRun {
    const key = resourceIdentity(start.base.resource)
    const earlier = this.latest.get(key)
    const run = new DerivativeRun(start, (earlier?.epoch ?? 0) + 1)
    earlier?.supersede('a newer run began for this document')
    this.latest.set(key, run)
    return run
  }
}

export class DerivativeRun {
  private current: RunState = 'running'
  private stopped?: string
  private partial?: { value: unknown }
  private readonly controller = new AbortController()
  private publication?: Promise<EditAndSelectionReceipt>

  constructor(
    private readonly start: DerivativeStart,
    /** Which run for this document this is: later runs have larger epochs. */
    readonly epoch: number,
  ) {
    // A run against something that is not one pinned revision of a document is not a run.
    bindEdit({ document: start.base.resource }, start.base)
    if (start.inputs.length === 0) throw new Error('A derivative reads at least one region of the document')
    for (const input of start.inputs) {
      if (resourceIdentity(input.resource) !== resourceIdentity(start.base.resource))
        throw new Error('A region the derivative reads is in another document than the one it publishes into')
      if (typeof input.contentDigest !== 'string')
        throw new Error('Every region the derivative reads states the digest it had when it was read')
    }
  }

  get state(): RunState {
    return this.current
  }

  /** Aborted when the run is cancelled or superseded; the work stops by it. */
  get signal(): AbortSignal {
    return this.controller.signal
  }

  /** The digest of the base revision and the regions read: what the run was computed from. */
  generation(): Promise<Digest> {
    return digestOf({ base: this.start.base, inputs: this.start.inputs })
  }

  /**
   * Keeps what the run has so far. It stays in the host: nothing recorded
   * here reaches the document, whatever happens to the run. False when the
   * run no longer takes it, so a worker that missed the abort learns it.
   */
  record(partial: unknown): boolean {
    if (this.current !== 'running') return false
    this.partial = { value: structuredClone(partial) }
    return true
  }

  supersede(reason: string): void {
    if (this.current !== 'running') return
    this.current = 'superseded'
    this.stopped = reason
    this.controller.abort(new Error(reason))
  }

  /**
   * Stops a running run before anything is written. Once its commit is in
   * flight it cannot be taken back, and the answer says so, with the receipt
   * that will say what the owner did.
   */
  cancel(reason: string): CancelOutcome {
    if (this.current === 'publishing') return { kind: 'too_late', publication: this.publication! }
    if (this.current !== 'running') return { kind: 'finished', state: this.current }
    this.current = 'cancelled'
    this.stopped = reason
    this.controller.abort(new Error(reason))
    return { kind: 'cancelled' }
  }

  /**
   * Publishes the finished output as one owner commit, fenced by the
   * generation the run was computed from: it lands if the document is still
   * at the base revision, or has moved without touching any region the run
   * read, and is refused `generation_superseded` otherwise. A run that was
   * cancelled or superseded publishes nothing. Never called twice for a run.
   */
  async publish<TEdit>(
    owner: EditOwner<TEdit>,
    request: PublishRequest<TEdit>,
  ): Promise<EditAndSelectionReceipt> {
    if (this.current !== 'running') return this.unpublishable(owner)
    this.current = 'publishing'
    this.publication = (async () => {
      try {
        const receipt = await fenceEdit(owner, {
          actor: this.start.actor,
          edit: request.edit,
          expectedRevision: this.start.base,
          reads: this.start.inputs,
          reconcile: 'read_set_untouched',
          ...(request.selection && { selection: request.selection }),
          ...(request.rebind && { rebind: request.rebind }),
        })
        if (editCommitted(receipt)) {
          this.current = 'published'
          return receipt
        }
        const { disposition } = receipt
        const stale =
          disposition.kind === 'rejected' &&
          (disposition.refusal.code === 'read_set_changed' || disposition.refusal.code === 'revision_conflict')
        this.current = stale ? 'superseded' : 'refused'
        if (!stale || disposition.kind !== 'rejected') return receipt
        const { schema: _schema, id: _id, ...parts } = receipt
        return editReceipt({
          ...parts,
          disposition: {
            kind: 'rejected',
            refusal: { code: 'generation_superseded', detail: disposition.refusal.detail },
          },
        })
      } catch (error) {
        // The commit may have landed: only the owner's feed says whether it did.
        this.current = 'effect_unknown'
        throw error
      }
    })()
    return this.publication
  }

  /**
   * A stopped run's output so far, kept as a result marked partially
   * completed, with partial coverage and a cancelled termination, and a
   * receipt saying the document was not written. The partial output is never
   * a revision of the document; it can be shown, revised or resumed from, and
   * nothing can read it as finished.
   */
  async retainPartial<TEdit>(owner: EditOwner<TEdit>): Promise<EditAndSelectionReceipt> {
    if (this.current !== 'cancelled' && this.current !== 'superseded')
      throw new Error('A partial result is kept once a run is cancelled or superseded')
    if (!this.partial) return this.unpublishable(owner)
    const head = await owner.head()
    const json = JSON.stringify(this.partial.value)
    const result = await resultRef({
      content: await digestOf(this.partial.value),
      bytes: String(new TextEncoder().encode(json).length),
      mediaType: 'application/json',
      provenance: {
        kind: 'computed',
        source: this.start.produces.source,
        ...(this.start.produces.build && { build: this.start.produces.build }),
        ...(this.start.produces.operation && { operation: this.start.produces.operation }),
        inputs: { generation: await this.generation() },
      },
      reproducibility: 'recorded',
      semantics: {
        lifecycle: 'partially_completed',
        coverage: {
          kind: 'partial',
          scope: this.start.scope,
          reason: this.stopped ?? 'the run stopped before it finished',
        },
        exactness: { kind: 'qualified', qualifier: 'unfinished derivative' },
        termination: { kind: 'cancelled' },
        evidenceClass: 'derivative_partial',
      },
    })
    return editReceipt({
      document: this.start.base.resource,
      actor: this.start.actor,
      expectedRevision: this.start.base,
      headRevision: head,
      disposition: { kind: 'partial', result },
      boundary: { kind: 'native_transaction' },
      changed: [],
      cursor: owner.cursorAt(this.start.base),
    })
  }

  /** The receipt for a run that cannot publish, or the error for one that already has. */
  private async unpublishable<TEdit>(owner: EditOwner<TEdit>): Promise<EditAndSelectionReceipt> {
    if (this.current === 'published' || this.current === 'refused')
      throw new Error('This run already published; begin a new one to publish again')
    if (this.current === 'effect_unknown')
      throw new Error(
        "An earlier publication's outcome is not known; catch up from the owner's feed before publishing again",
      )
    if (this.current === 'publishing') throw new Error('This run is publishing')
    const superseded = this.current === 'superseded'
    return editReceipt({
      document: this.start.base.resource,
      actor: this.start.actor,
      expectedRevision: this.start.base,
      headRevision: await owner.head(),
      disposition: {
        kind: 'rejected',
        refusal: {
          code: superseded ? 'generation_superseded' : 'cancelled',
          detail: `${this.stopped ?? 'the run was stopped'}; nothing was written to the document`,
        },
      },
      boundary: { kind: 'native_transaction' },
      changed: [],
      cursor: owner.cursorAt(this.start.base),
    })
  }
}
