// SOURCING: none — which of the server's answers a question is offered with, and in what words
import type {
  BeliefDecisionAction,
  ReviewQueueItem,
} from '@/lib/theorem/memory'

/** "Correct role" is not an answer the server takes; it opens the question to be corrected. */
export type Answer = BeliefDecisionAction | 'correct'

/** Using or disliking something is said of a tool or a habit. */
const OF_A_HABIT: ReadonlyArray<[BeliefDecisionAction, string]> = [
  ['had_to_use', 'I had to use it'],
  ['dislike', 'I dislike it'],
  ['it_depends', 'It depends'],
  ['skip', 'Skip'],
]

/**
 * The answers besides Yes, out of those the server allows. A value a record
 * holds is a fact: it is right, wrong or uncertain, never disliked.
 */
export function answersFor(
  item: Pick<ReviewQueueItem, 'options' | 'currentAssessment'>,
): ReadonlyArray<[Answer, string]> {
  const allowed = (action: BeliefDecisionAction) => item.options.includes(action)
  const { crmFieldRef, predicate } = item.currentAssessment
  if (!crmFieldRef) return OF_A_HABIT.filter(([action]) => allowed(action))
  const facts: ReadonlyArray<[Answer, string]> = [
    ['correct', `Correct ${predicate.replaceAll('_', ' ')}`],
    ['it_depends', 'I’m not sure'],
    ['skip', 'Skip'],
  ]
  return facts.filter(([action]) => action === 'correct' || allowed(action))
}
