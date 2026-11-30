// SOURCING: hand-roll, an extension of ./presence (what a representation shows is read from its owners). SPEC-THEOREM-IDE-0.1 §1.3 and SPEC-THEOREM-SIMULATION-STUDIO-0.1 §13.1: an agent's intent (from its task), a pending operation (dispatched, not answered) and a completed one (the owner's receipt) are three different things, each read from the record that says so. A success effect follows an `accepted` receipt for an operation this agent dispatched and nothing else; a refusal, a conflict, an uncertain or failed answer shows what the owner said and plays no success. Pure: it draws nothing.
import type { PendingEdit } from './documents/documents'
import type { TaskRefs } from './presence-target'
import type { Completion } from './wire'

/** An agent's declared next action, from its task. Without a task reference there is no intent to show. */
export interface Intent {
  session: string
  task: string
  /** The words the task gives for the next action. */
  action: string
  refs?: TaskRefs
}

/** The owner's word on an operation, as the completion carries it (the wire `Outcome` statuses). */
export type ReceiptStatus =
  'accepted' | 'refused' | 'uncertain' | 'failed' | 'conflict'

export interface Receipt {
  operationId: string
  status: ReceiptStatus
  /** The owner's code and reason, shown as given. */
  code?: string
  reason?: string
  /** The resource's revision the receipt names, so confirmation can point at the result. */
  revision?: number
}

export type StagePhase =
  | 'idle'
  /** The task names what it means to do next; nothing has been dispatched. */
  | 'intent'
  /** Dispatched and not yet answered (an edit in flight, a run request not acknowledged). */
  | 'pending'
  | 'completed'
  | 'refused'
  | 'conflict'
  | 'uncertain'
  | 'failed'

export interface Stage {
  phase: StagePhase
  session?: string
  task?: string
  operationId?: string
  /** What to say: the task's words, or the owner's. */
  text?: string
  refs?: TaskRefs
  revision?: number
  /** A success effect is due: set once, on the receipt that completed the operation. */
  success?: { operationId: string; revision?: number }
}

export interface StageState {
  stage: Stage
  /** Operations this agent dispatched and the owner has not answered. */
  open: ReadonlySet<string>
  /** Receipts already shown, so a repeated one plays nothing twice. */
  settled: ReadonlySet<string>
}

export const idleStage = (): StageState => ({
  stage: { phase: 'idle' },
  open: new Set(),
  settled: new Set(),
})

export type StageEvent =
  | { type: 'intent'; intent: Intent }
  | {
      type: 'dispatched'
      session: string
      operationId: string
      /** What the operation is, in the owner's words (`documents.edit`, `scm.stage`). */
      what?: string
      refs?: TaskRefs
    }
  | { type: 'receipt'; receipt: Receipt }

/**
 * The next stage. An intent needs a task. A receipt moves a stage only for an operation that was
 * dispatched and is still open: one nobody dispatched is not shown as progress, and one already
 * answered does not play again.
 */
export function stageStep(state: StageState, event: StageEvent): StageState {
  switch (event.type) {
    case 'intent': {
      const { intent } = event
      if (!intent.task) return state
      // An operation already in flight is the stage; an intent does not step back over it.
      if (state.open.size > 0) return state
      return {
        ...state,
        stage: {
          phase: 'intent',
          session: intent.session,
          task: intent.task,
          text: intent.action,
          ...(intent.refs ? { refs: intent.refs } : {}),
        },
      }
    }
    case 'dispatched': {
      if (state.settled.has(event.operationId)) return state
      const refs = event.refs ?? state.stage.refs
      return {
        ...state,
        open: new Set([...state.open, event.operationId]),
        stage: {
          phase: 'pending',
          session: event.session,
          ...(state.stage.task ? { task: state.stage.task } : {}),
          operationId: event.operationId,
          ...(event.what ? { text: event.what } : {}),
          ...(refs ? { refs } : {}),
        },
      }
    }
    case 'receipt': {
      const { receipt } = event
      if (!state.open.has(receipt.operationId)) return state
      const open = new Set(state.open)
      open.delete(receipt.operationId)
      const settled = new Set([...state.settled, receipt.operationId])
      const phase: StagePhase =
        receipt.status === 'accepted' ? 'completed' : receipt.status
      const stage: Stage = {
        phase,
        ...(state.stage.session ? { session: state.stage.session } : {}),
        ...(state.stage.task ? { task: state.stage.task } : {}),
        operationId: receipt.operationId,
        ...(receipt.reason ? { text: receipt.reason } : {}),
        ...(state.stage.refs ? { refs: state.stage.refs } : {}),
        ...(receipt.revision !== undefined
          ? { revision: receipt.revision }
          : {}),
        ...(receipt.status === 'accepted'
          ? {
              success: {
                operationId: receipt.operationId,
                ...(receipt.revision !== undefined
                  ? { revision: receipt.revision }
                  : {}),
              },
            }
          : {}),
      }
      return { stage, open, settled }
    }
  }
}

/**
 * The owner's completion of an effect as a receipt for the operation the agent dispatched. A
 * refusal coded `conflict` is a conflict; the owner's code and reason are carried as given.
 */
export function receiptOf(
  operationId: string,
  completion: Completion,
): Receipt {
  const { outcome, revision } = completion
  const at = revision?.scheme === 'seq' ? { revision: revision.value } : {}
  switch (outcome.status) {
    case 'accepted':
      return { operationId, status: 'accepted', ...at }
    case 'refused':
      return {
        operationId,
        status: outcome.code === 'conflict' ? 'conflict' : 'refused',
        code: outcome.code,
        reason: outcome.reason,
        ...at,
      }
    case 'uncertain':
    case 'failed':
      return {
        operationId,
        status: outcome.status,
        reason: outcome.reason,
        ...at,
      }
  }
}

/**
 * An edit the documents owner holds, as a stage: held is pending, and the owner's own states
 * (`conflicted`, `refused`, `uncertain`) are what they say. An edit `restored` from the device was
 * never confirmed by the authority, so it is not pending work of the agent's and not a success.
 */
export function stageOfPendingEdit(edit: PendingEdit): Stage['phase'] {
  switch (edit.state) {
    case 'inflight':
      return 'pending'
    case 'conflicted':
      return 'conflict'
    case 'refused':
      return 'refused'
    case 'uncertain':
    case 'restored':
      return 'uncertain'
  }
}
