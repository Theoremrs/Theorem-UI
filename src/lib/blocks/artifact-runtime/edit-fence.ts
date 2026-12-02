// SOURCING: none: the host's half of IMP-COR-013. The owner of a native
// document already decides a write by the revision it expects (If-Match, a
// 409 or 412 otherwise); nothing models what a proposer is told when it is
// refused, how a stale proposal may still land, where its selection went, or
// how effects across owners are staged. This file is not part of the
// @theorem/runtime library bundle: it runs in the host, beside the owner.
import { bindEdit, editCommitted, editReceipt, selectionRebindProblem } from './context'
import type {
  ActorRef,
  EditAndSelectionReceipt,
  EditDisposition,
  EditRefusal,
  EventCursor,
  OwnerEvent,
  ReconciliationPolicy,
  SelectionRebind,
  SelectionRef,
  SelectorOutcome,
  TransactionBoundary,
} from './context'
import { digestOf } from './digest'
import { resourceIdentity, revisionsAgree } from './session'
import { ARTIFACT_RUNTIME_SCHEMA } from './types'
import type { Digest, ReferenceLocation, ReferenceResource } from './types'

/** The owner refused because the revision the edit expected is no longer its head. */
export class OwnerConflict extends Error {
  constructor(
    /** The head the owner now holds, when the refusal said so. */
    readonly current?: ReferenceLocation,
    message = 'The document moved since the revision this edit expected',
  ) {
    super(message)
    this.name = 'OwnerConflict'
  }
}

/** The owner read the edit and said no for its own reason: permission, a read-only document, an invalid body, or an idempotency conflict. */
export class OwnerRefusal extends Error {
  constructor(
    message: string,
    /** Owner-reported refusal code, when the native contract named one (e.g. `idempotency_conflict`, `tenant_scope`). */
    readonly code?: string,
  ) {
    super(message)
    this.name = 'OwnerRefusal'
  }
}

/** Caller-owned options forwarded to an owner commit. */
export interface CommitOptions {
  /** Stable operation key preserved across retries without minting a new mutation ID. */
  idempotencyKey?: string
}

/** What a commit made. */
export interface OwnerCommit {
  /** The revision the commit made: pinned, native. */
  revision: ReferenceLocation
  /** The regions it changed; left empty when the owner cannot say, which is read as the whole document. */
  changed: Array<ReferenceLocation>
  /** The owner's own event for it, when the owner reports one. */
  event?: OwnerEvent
}

/**
 * One native document and the owner that decides edits to it, as the fence
 * sees it. Anything that is not a definite answer (a dropped connection, a
 * 5xx) is thrown as it is and never turned into a refusal: the edit may have
 * committed, and only the owner's feed or original operation key says whether it did.
 */
export interface EditOwner<TEdit> {
  readonly document: ReferenceResource
  /** The owner's head, read now: a pinned native revision of the document. */
  head(): Promise<ReferenceLocation>
  /** The digest each location has at the head now; undefined for one that is gone. */
  regions(locations: ReadonlyArray<ReferenceLocation>): Promise<Array<string | undefined>>
  /** The feed position after which everything since `revision` can be read. */
  cursorAt(revision: ReferenceLocation): EventCursor
  /** Commits `edit` if the head is still `expected`; throws OwnerConflict if not, OwnerRefusal if the owner refuses it. */
  commit(
    edit: TEdit,
    expected: ReferenceLocation,
    actor: ActorRef,
    options?: CommitOptions,
  ): Promise<OwnerCommit>
}

/** What a rebinder is asked: the selection, the revision it was made in, and the one the document is at. */
export interface RebindRequest {
  from: SelectionRef
  expected: ReferenceLocation
  now: ReferenceLocation
  /** The regions that changed: by this edit when `committed`, under it otherwise. */
  changed: ReadonlyArray<ReferenceLocation>
  committed: boolean
}

export interface RebindAnswer {
  outcome: SelectorOutcome
  to: Array<SelectionRef>
  reason?: string
}

/** The artifact's own answer for where a selection went; the host never guesses one. */
export type SelectionRebinder = (request: RebindRequest) => RebindAnswer | Promise<RebindAnswer>

export interface EditProposal<TEdit> {
  actor: ActorRef
  edit: TEdit
  /** The native revision the proposer inspected. */
  expectedRevision: ReferenceLocation
  /** The domain selector in that revision the edit is about. */
  selection?: SelectionRef
  rebind?: SelectionRebinder
  /** The regions the proposal read, each with the digest it had when it was read. */
  reads?: ReadonlyArray<ReferenceLocation>
  /** How a stale proposal may still land. Absent or `none`: it may not. */
  reconcile?: ReconciliationPolicy
  boundary?: TransactionBoundary
  /** Stable operation key preserved across retries without minting a new mutation ID. */
  idempotencyKey?: string
}

/** More commits than this against a document that keeps moving is a refusal, not a loop. */
const MAX_ROUNDS = 3

function checkProposal<TEdit>(owner: EditOwner<TEdit>, proposal: EditProposal<TEdit>) {
  // Throws when the revision is not a pinned native revision of this document.
  bindEdit(
    { document: owner.document, reconcile: proposal.reconcile },
    proposal.expectedRevision,
    proposal.selection,
  )
  if (proposal.idempotencyKey !== undefined && !proposal.idempotencyKey.trim())
    throw new Error('The edit idempotency key must not be empty')
  for (const read of proposal.reads ?? [])
    if (resourceIdentity(read.resource) !== resourceIdentity(owner.document))
      throw new Error('A region the proposal read is in another document than the one it edits')
  if (proposal.reconcile === 'read_set_untouched') {
    const reads = proposal.reads ?? []
    if (reads.length === 0)
      throw new Error('Reconciling by what was read needs the regions the proposal read')
    if (reads.some((read) => typeof read.contentDigest !== 'string'))
      throw new Error('Every region the proposal read states the digest it had when it was read')
  }
}

/** The reads whose digest at `head` is not the one they were read with, located at `head`. */
async function movedReads<TEdit>(
  owner: EditOwner<TEdit>,
  reads: ReadonlyArray<ReferenceLocation>,
  head: ReferenceLocation,
): Promise<Array<ReferenceLocation>> {
  if (reads.length === 0) return []
  const now = await owner.regions(reads)
  return reads.flatMap((read, index) => {
    if (now[index] === read.contentDigest) return []
    const { contentDigest: _read, ...place } = read
    return [
      {
        ...place,
        revision: head.revision!,
        revisionKind: 'native_document' as const,
        ...(now[index] !== undefined && { contentDigest: now[index] }),
      },
    ]
  })
}

/**
 * Where a selection is now. A document that did not move leaves it alone. One
 * that did is answered by the artifact's rebinder; with none declared, or
 * when it fails or answers nonsense, the outcome is `ambiguous` and says why,
 * so a surface shows that the topology is unknown instead of a stale place.
 */
async function rebound(
  proposal: { selection?: SelectionRef; rebind?: SelectionRebinder },
  expected: ReferenceLocation,
  now: ReferenceLocation,
  changed: ReadonlyArray<ReferenceLocation>,
  committed: boolean,
): Promise<SelectionRebind | undefined> {
  const from = proposal.selection
  if (!from) return undefined
  if (revisionsAgree(now.revision!, expected.revision!))
    return { outcome: 'preserved', basis: 'unmoved', from, to: [from] }
  const moved = `the document moved from revision ${expected.revision} to ${now.revision}`
  if (!proposal.rebind)
    return {
      outcome: 'ambiguous',
      basis: 'undeclared',
      from,
      to: [],
      reason: `${moved} and no rebinder is declared for ${from.schema}`,
    }
  try {
    const answer = await proposal.rebind({ from, expected, now, changed, committed })
    const rebind: SelectionRebind = {
      outcome: answer.outcome,
      basis: 'domain',
      from,
      to: answer.to,
      ...(answer.reason !== undefined && { reason: answer.reason }),
    }
    const problem = selectionRebindProblem(rebind)
    return problem
      ? { outcome: 'ambiguous', basis: 'domain', from, to: [], reason: `${moved}; the rebinder's answer was refused: ${problem}` }
      : rebind
  } catch (failure) {
    return {
      outcome: 'ambiguous',
      basis: 'domain',
      from,
      to: [],
      reason: `${moved}; the rebinder failed: ${failure instanceof Error ? failure.message : String(failure)}`,
    }
  }
}

/**
 * Proposes one edit to one native document and says what the owner did.
 *
 * The edit is sent against the revision the proposer inspected, never a
 * newer one the host picked. If the owner holds that revision it commits (one
 * owner commit, one history entry: `applied`). If the head has moved, the
 * proposal's declared reconciliation decides: with none it is refused
 * (`revision_conflict`); with `read_set_untouched` every region it read must
 * still be what it read, and then it is sent again against the new head
 * (`reconciled`), or else it is refused naming the regions that changed. A
 * race with a third editor is the owner's conflict again and is judged the
 * same way. Either way the receipt carries the selection's outcome, the
 * regions that moved or changed, and the cursor to catch up from.
 */
export async function fenceEdit<TEdit>(
  owner: EditOwner<TEdit>,
  proposal: EditProposal<TEdit>,
): Promise<EditAndSelectionReceipt> {
  checkProposal(owner, proposal)
  const { actor, expectedRevision: expected } = proposal
  const policy = proposal.reconcile ?? 'none'
  const reads = proposal.reads ?? []
  const cursor = owner.cursorAt(expected)
  const boundary = proposal.boundary ?? { kind: 'native_transaction' as const }

  const refused = async (
    head: ReferenceLocation,
    refusal: EditRefusal,
    changed: Array<ReferenceLocation>,
  ) =>
    editReceipt({
      document: owner.document,
      actor,
      expectedRevision: expected,
      headRevision: head,
      disposition: { kind: 'rejected', refusal },
      boundary,
      changed,
      ...optional('selection', await rebound(proposal, expected, head, changed, false)),
      cursor,
    })

  const commitOptions =
    proposal.idempotencyKey !== undefined
      ? { idempotencyKey: proposal.idempotencyKey.trim() }
      : undefined
  let against = expected
  for (let round = 0; ; round++) {
    let commit: OwnerCommit
    try {
      commit = await owner.commit(proposal.edit, against, actor, commitOptions)
    } catch (error) {
      if (error instanceof OwnerRefusal)
        return refused(await owner.head(), { code: 'owner_refused', detail: error.message }, [])
      if (!(error instanceof OwnerConflict)) throw error
      const head = error.current ?? (await owner.head())
      const stale = `the document is at revision ${head.revision}, not the revision ${expected.revision} the edit inspected`
      if (policy === 'none') {
        // What moved is told when it can be; a read that fails here costs nothing but the detail.
        const moved = await movedReads(owner, reads, head).catch(() => [])
        return refused(head, { code: 'revision_conflict', detail: stale }, moved)
      }
      if (round >= MAX_ROUNDS - 1)
        return refused(head, { code: 'revision_conflict', detail: `${stale}, and it moved again each time the edit was sent` }, [])
      let moved: Array<ReferenceLocation>
      try {
        moved = await movedReads(owner, reads, head)
      } catch (failure) {
        return refused(
          head,
          {
            code: 'read_unavailable',
            detail: `${stale}; the regions it read could not be read now: ${failure instanceof Error ? failure.message : String(failure)}`,
          },
          [],
        )
      }
      if (moved.length > 0)
        return refused(head, { code: 'read_set_changed', detail: `${stale}, and ${moved.length} region(s) it read changed` }, moved)
      against = head
      continue
    }
    const changed = commit.changed.length > 0 ? commit.changed : [commit.revision]
    const disposition: EditDisposition =
      revisionsAgree(against.revision!, expected.revision!)
        ? { kind: 'applied' }
        : { kind: 'reconciled', policy: 'read_set_untouched' }
    return editReceipt({
      document: owner.document,
      actor,
      expectedRevision: expected,
      headRevision: against,
      resultingRevision: commit.revision,
      disposition,
      boundary,
      changed,
      ...optional('selection', await rebound(proposal, expected, commit.revision, changed, true)),
      ...optional('event', commit.event),
      cursor,
    })
  }
}

const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }

// ── Staged effects across owners ────────────────────────────────────────────
//
// An edit that spans owners is a sequence of separate commits, and a failure
// partway leaves some of them done. The staging runs them in order, stops at
// the first refusal, and undoes what was done with each stage's own declared
// counter-edit, in reverse. The counter-edit is itself a fenced edit against
// the revision the stage made, so it cannot overwrite a later change; it may
// be refused. Every receipt is kept, the group says plainly that it is not
// atomic, and its status says how far it got.

export interface Stage {
  document: ReferenceResource
  expectedRevision: ReferenceLocation
  run: (boundary: TransactionBoundary) => Promise<EditAndSelectionReceipt>
  compensate?: (committed: EditAndSelectionReceipt) => Promise<EditAndSelectionReceipt>
}

/** One stage: an owner, the proposal for it, and optionally the counter-edit that undoes it. */
export function stage<TEdit>(
  owner: EditOwner<TEdit>,
  proposal: Omit<EditProposal<TEdit>, 'boundary'>,
  compensate?: (committed: EditAndSelectionReceipt) => Omit<EditProposal<TEdit>, 'boundary' | 'expectedRevision'>,
): Stage {
  return {
    document: owner.document,
    expectedRevision: proposal.expectedRevision,
    run: (boundary) => fenceEdit(owner, { ...proposal, boundary }),
    ...(compensate && {
      compensate: (committed: EditAndSelectionReceipt) =>
        fenceEdit(owner, {
          ...compensate(committed),
          expectedRevision: committed.resultingRevision!,
        }),
    }),
  }
}

export interface StagedEffects {
  schema: typeof ARTIFACT_RUNTIME_SCHEMA
  id: Digest
  group: Digest
  /** Never true: the stages are separate owner commits. */
  atomic: false
  /**
   * `committed`: every stage committed. `rejected`: the first was refused, so
   * nothing was done. `compensated`: one was refused and every earlier stage
   * was undone. `partially_applied`: some stage is still done and not undone,
   * or a stage's outcome is not known.
   */
  status: 'committed' | 'rejected' | 'compensated' | 'partially_applied'
  stages: Array<{ receipt: EditAndSelectionReceipt; compensation?: EditAndSelectionReceipt }>
  /** Stages after the one that stopped the sequence, never sent. */
  notAttempted: number
  /** A stage that threw rather than answered: it may or may not have committed. */
  unresolved?: { stage: number; detail: string }
}

export async function stageEffects(stages: ReadonlyArray<Stage>): Promise<StagedEffects> {
  const group = await digestOf(
    stages.map((one) => ({ document: one.document, expected: one.expectedRevision })),
  )
  const done: StagedEffects['stages'] = []
  let status: StagedEffects['status'] = 'committed'
  let unresolved: StagedEffects['unresolved']
  for (const [index, one] of stages.entries()) {
    let receipt: EditAndSelectionReceipt
    try {
      receipt = await one.run({ kind: 'staged', group, stage: index, of: stages.length })
    } catch (failure) {
      // It may have committed: compensating the earlier stages could leave it applied alone.
      unresolved = { stage: index, detail: failure instanceof Error ? failure.message : String(failure) }
      status = 'partially_applied'
      break
    }
    done.push({ receipt })
    if (editCommitted(receipt)) continue
    let undone = true
    for (let back = done.length - 2; back >= 0; back--) {
      const compensate = stages[back]!.compensate
      if (!compensate) {
        undone = false
        continue
      }
      const compensation = await compensate(done[back]!.receipt)
      done[back]!.compensation = compensation
      if (!editCommitted(compensation)) undone = false
    }
    status = index === 0 ? 'rejected' : undone ? 'compensated' : 'partially_applied'
    break
  }
  const body: Omit<StagedEffects, 'id'> = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    group,
    atomic: false,
    status,
    stages: done,
    notAttempted: stages.length - done.length - (unresolved ? 1 : 0),
    ...(unresolved && { unresolved }),
  }
  return { ...body, id: await digestOf(body) }
}
