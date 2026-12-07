// SOURCING: none upstream — definition transactions of SPEC-THEOREM-SIMULATION-STUDIO-0.1 §9 and §13. A transaction is a revisioned text edit submitted through the existing document owner (../documents `DocumentHandle.edit`), so the owner's conflict path is the only arbiter: a stale base revision is refused as a conflict, the owner keeps the caller's edit as pending, and nothing here rebases or resends on its own. This file keeps the draft (operations, diagnostics, who made it) so the caller can revalidate and resubmit explicitly. No graph store or journal. REAL OWNER REQUIRED: the durable graph document, its revisions and its actor attribution belong to the Rataflow/graph owner and the documents host; the in-memory `lastWriters` ledger here is a view of what the live stream reported.

import type { DocumentHandle } from '../documents/documents'
import type { Revision } from '../wire/Revision'
import type {
  Cascade,
  Catalog,
  Diagnostic,
  GraphDefinition,
  GraphOp,
} from './graph'
import { candidate, parse, serialize } from './graph'

export type GraphDocument = Pick<
  DocumentHandle,
  'state' | 'edit' | 'settle' | 'on'
>

/** The acknowledged graph a view renders: the owner's revision with the definition read from its text. */
export interface Acknowledged {
  revision: Revision
  text: string
  definition: GraphDefinition
}

export type DraftState = 'invalid' | 'conflicted' | 'refused' | 'uncertain'

/** A transaction that was not accepted. It stays visible with its diagnostics and never changes the running experiment. */
export interface Draft {
  operationId: string
  actor: string
  ops: readonly GraphOp[]
  base: Acknowledged
  state: DraftState
  diagnostics: readonly Diagnostic[]
  reason?: string
}

export interface Conflict {
  /** What the owner holds now, and who wrote it when the live stream said. */
  current: Acknowledged
  currentWriter?: string
  /** What to do: revalidate the draft on `current`, then resubmit or discard. */
  actions: readonly ('revalidate' | 'resubmit' | 'discard')[]
  message: string
}

export type SubmitResult =
  | {
      status: 'accepted'
      revision: Revision
      definition: GraphDefinition
      cascades: readonly Cascade[]
    }
  | { status: 'invalid'; draft: Draft }
  | { status: 'conflict'; draft: Draft; conflict: Conflict }
  | { status: 'refused' | 'uncertain' | 'failed'; draft: Draft; reason: string }

export type Revalidation =
  | { ok: true; definition: GraphDefinition; cascades: readonly Cascade[] }
  | { ok: false; diagnostics: readonly Diagnostic[] }

export interface GraphSessionOptions {
  doc: GraphDocument
  catalog: Catalog
  /** Who is editing from this session: a person or an agent. Carried on drafts and conflicts. */
  actor: string
  newOperationId: () => string
  newRequestId: () => string
}

export interface GraphSession {
  /** The owner's graph now, read from the document's text. Absent while the text is not a valid definition. */
  acknowledged: () => Acknowledged | { error: string }
  /** `base` defaults to what the owner holds now; a view that rendered an older graph passes what it rendered. */
  submit: (
    ops: readonly GraphOp[],
    base?: Acknowledged,
  ) => Promise<SubmitResult>
  drafts: () => readonly Draft[]
  /** Re-applies a held draft's operations on the owner's current graph. Sends nothing. */
  revalidate: (operationId: string) => Revalidation
  /** After a successful revalidation only: sends the draft's operations on the current revision as a new operation. */
  resubmit: (operationId: string) => Promise<SubmitResult>
  discard: (operationId: string) => void
  /** Revision -> actor, as the live stream and our own accepted edits reported them. */
  lastWriters: () => ReadonlyMap<string, string>
}

const keyOf = (r: Revision) => `${r.scheme}:${r.value}`

export function createGraphSession(options: GraphSessionOptions): GraphSession {
  const { doc, catalog, actor } = options
  const held = new Map<string, Draft>()
  const writers = new Map<string, string>()

  doc.on((event) => {
    if (event.kind === 'changed')
      writers.set(keyOf(event.revision), event.actor)
  })

  const acknowledged = (): Acknowledged | { error: string } => {
    const parsed = parse(doc.state.text)
    return parsed.ok
      ? {
          revision: doc.state.revision,
          text: doc.state.text,
          definition: parsed.definition,
        }
      : { error: parsed.reason }
  }

  async function send(
    ops: readonly GraphOp[],
    base: Acknowledged,
    operationId: string,
  ): Promise<SubmitResult> {
    const made = candidate(base.definition, ops, catalog)
    const draft: Draft = {
      operationId,
      actor,
      ops,
      base,
      state: 'invalid',
      diagnostics: made.ok ? [] : made.diagnostics,
    }
    // Validation comes first: an invalid candidate is never sent and never becomes a revision (§9).
    if (!made.ok) {
      held.set(operationId, draft)
      return { status: 'invalid', draft }
    }
    const text = serialize(made.definition)
    const done = await doc.edit({
      requestId: options.newRequestId(),
      operationId,
      baseRevision: base.revision,
      // The range is against the text at the base revision, in UTF-16 units, as the owner expects.
      edits: [{ start: 0, end: base.text.length, insert: text }],
    })
    if (done.outcome === 'accepted') {
      writers.set(keyOf(done.value.revision), actor)
      held.delete(operationId)
      return {
        status: 'accepted',
        revision: done.value.revision,
        definition: made.definition,
        cascades: made.cascades,
      }
    }
    if (done.outcome === 'refused' && done.code === 'conflict') {
      const current = parse(
        'current' in done ? done.current.text : doc.state.text,
      )
      const now: Acknowledged = {
        revision:
          'current' in done ? done.current.revision : doc.state.revision,
        text: 'current' in done ? done.current.text : doc.state.text,
        definition: current.ok ? current.definition : base.definition,
      }
      const lost: Draft = { ...draft, state: 'conflicted', reason: done.reason }
      held.set(operationId, lost)
      const who = writers.get(keyOf(now.revision))
      return {
        status: 'conflict',
        draft: lost,
        conflict: {
          current: now,
          currentWriter: who,
          actions: ['revalidate', 'resubmit', 'discard'],
          message: `the graph changed${who ? ` (last write by ${who})` : ''} since revision ${String(base.revision.value)}; your edit is kept as a draft and was not applied`,
        },
      }
    }
    const state: DraftState =
      done.outcome === 'uncertain' ? 'uncertain' : 'refused'
    const kept: Draft = { ...draft, state, reason: done.reason }
    held.set(operationId, kept)
    return { status: done.outcome, draft: kept, reason: done.reason }
  }

  return {
    acknowledged,
    async submit(ops, base) {
      const now = base ?? acknowledged()
      if ('error' in now) {
        const d: Draft = {
          operationId: options.newOperationId(),
          actor,
          ops,
          base: {
            revision: doc.state.revision,
            text: doc.state.text,
            definition: {
              profile: 'dag/1',
              nodes: [],
              edges: [],
              dependencies: [],
            },
          },
          state: 'refused',
          diagnostics: [],
          reason: now.error,
        }
        held.set(d.operationId, d)
        return { status: 'refused', draft: d, reason: now.error }
      }
      return send(ops, now, options.newOperationId())
    },
    drafts: () => [...held.values()],
    revalidate(operationId) {
      const draft = held.get(operationId)
      const now = acknowledged()
      if (!draft || 'error' in now)
        return {
          ok: false,
          diagnostics: [],
        }
      const made = candidate(now.definition, draft.ops, catalog)
      return made.ok
        ? { ok: true, definition: made.definition, cascades: made.cascades }
        : { ok: false, diagnostics: made.diagnostics }
    },
    async resubmit(operationId) {
      const draft = held.get(operationId)
      const now = acknowledged()
      if (!draft || 'error' in now)
        throw new Error(`no draft ${operationId} to resubmit`)
      const check = candidate(now.definition, draft.ops, catalog)
      if (!check.ok) {
        const d: Draft = { ...draft, diagnostics: check.diagnostics }
        held.set(operationId, d)
        return { status: 'invalid', draft: d }
      }
      doc.settle(operationId)
      held.delete(operationId)
      return send(draft.ops, now, options.newOperationId())
    },
    discard(operationId) {
      doc.settle(operationId)
      held.delete(operationId)
    },
    lastWriters: () => writers,
  }
}
