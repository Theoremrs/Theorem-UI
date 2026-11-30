// SOURCING: none: Simulation Studio spec section 11 and SIM-032, SIM-041. A presentation read-model.
// Intent and effect state follow the owner's outcome (the words of ../environment/result, read as
// the SDK's by run-view's answerOf); a success effect is planned only on `accepted` or on the
// owner's authoritative completion. The plan never changes state or focus and always has a static
// form. The reduced-motion preference is the app's own (src/lib/motion prefersReducedMotion);
// the caller passes its value in, so this file reads no DOM.
import type { Completion } from '../environment/result'
import { answerOf } from './run-view'
import type {
  OperationAnswer,
  OperationOutcome,
  RunViewState,
} from './run-view'

export type IntentState =
  | 'proposed'
  | 'applied'
  | 'rejected'
  | 'conflicted'
  | 'cancelled'
  | 'failed'
  | 'uncertain'

export interface IntentView {
  state: IntentState
  /** Words for a person; the owner's reason when it gave one. */
  note: string
  /** Success presentation is allowed only here. */
  success: boolean
}

const STATE: Record<OperationOutcome, IntentState> = {
  completed: 'applied',
  accepted: 'applied',
  rejected: 'rejected',
  conflict: 'conflicted',
  cancelled: 'cancelled',
  failed: 'failed',
  uncertain: 'uncertain',
}

type Answer = Completion<unknown> | OperationAnswer

/** Where a proposed action stands, by the owner's answer alone. Absent: still proposed. */
export function intentView(answer: Answer | undefined): IntentView {
  if (!answer)
    return { state: 'proposed', note: 'Waiting for the owner', success: false }
  const a: OperationAnswer = 'workspaceId' in answer ? answerOf(answer) : answer
  return {
    state: STATE[a.outcome],
    note: a.reason ?? `The owner answered ${a.outcome}`,
    success: a.outcome === 'accepted' || a.outcome === 'completed',
  }
}

export interface EffectPlan {
  /** What is drawn: nothing, an animation, or its static equivalent. */
  presentation: 'none' | 'animated' | 'static'
  /** The static equivalent carries the same information as the animation. */
  label: string
  /** Bounded, so a plan cannot run on. */
  durationMs: number
  /** An effect never does any of these; stated so a renderer cannot be handed a plan that does. */
  mutatesState: false
  takesFocus: false
  movesControls: false
}

const NONE: EffectPlan = {
  presentation: 'none',
  label: '',
  durationMs: 0,
  mutatesState: false,
  takesFocus: false,
  movesControls: false,
}

export const MAX_EFFECT_MS = 1200

const shown = (label: string, reducedMotion: boolean): EffectPlan => ({
  ...NONE,
  presentation: reducedMotion ? 'static' : 'animated',
  label,
  durationMs: reducedMotion ? 0 : MAX_EFFECT_MS,
})

/** A success effect for an owner outcome. Nothing but `accepted` or `completed` earns one. */
export function effectFor(
  answer: Answer | undefined,
  label: string,
  reducedMotion: boolean,
): EffectPlan {
  return intentView(answer).success ? shown(label, reducedMotion) : NONE
}

/**
 * The completion effect of a run. It starts only when the owner's current word is `completed`
 * and the view is current: not a request, not a stale or recovering view.
 */
export function completionEffect(
  run: Pick<RunViewState, 'runId' | 'state' | 'observation'>,
  reducedMotion: boolean,
): EffectPlan {
  return run.state === 'completed' && run.observation === 'current'
    ? shown(`Run ${run.runId} completed`, reducedMotion)
    : NONE
}
