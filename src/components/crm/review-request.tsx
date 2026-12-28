// SOURCING: contract "Who may answer": what an agent asked, as GET /reviews lists it, with the person's two answers; ./belief-menu's confirmation for Forget, decided by ./review-decisions
import { Button } from '@/components/ui/button'
import type { ReviewQueueItem } from '@/lib/theorem/memory'
import { ForgetAsked } from './belief-menu'
import { formatDay } from './belief-model'
import { useHeld } from './held-state'
import {
  DecisionError,
  OfflineNote,
  clearReceipts,
  useDecide,
} from './review-decisions'
import { useOnline } from './use-online'

/** Who asked, by the name it gave itself, and that nothing has happened. */
export function RequestNote({
  request,
}: {
  request: NonNullable<ReviewQueueItem['request']>
}) {
  return (
    <span className="block text-xs font-normal wrap-anywhere whitespace-normal text-ochre-ink">
      {request.askedBy
        ? `Asked by an agent that calls itself “${request.askedBy}”`
        : 'Asked by an agent that gave no name'}
      {request.askedAt ? ` on ${formatDay(request.askedAt)}` : ''}. Nothing
      changes until you answer.
    </span>
  )
}

/** Agree or not; agreeing to forget is confirmed first. */
export function RequestAnswers({
  item,
  unable,
  answer,
  describedBy,
}: {
  item: ReviewQueueItem
  unable: boolean
  /** `skip` declines; anything else agrees to what was asked. */
  answer: (action: 'agree' | 'skip') => void
  describedBy?: string
}) {
  // Held, so a change of width keeps the confirmation open.
  const [forgetting, setForgetting] = useHeld(
    `request-forget:${item.issueKey}`,
    false,
  )
  const forgets = item.request?.answer.action === 'forget'
  return (
    <span className="flex items-center gap-1">
      <Button
        size="xs"
        variant="outline"
        disabled={unable}
        aria-describedby={describedBy}
        onClick={() => (forgets ? setForgetting(true) : answer('agree'))}
      >
        Agree
      </Button>
      <Button
        size="xs"
        variant="ghost"
        disabled={unable}
        onClick={() => answer('skip')}
      >
        No
      </Button>
      {forgetting && (
        <ForgetAsked item={item} onDone={() => setForgetting(false)} />
      )}
    </span>
  )
}

/** The request beside its belief, answering on its own. */
export function RequestQuestion({ item }: { item: ReviewQueueItem }) {
  const decide = useDecide()
  const online = useOnline()
  return (
    <div className="flex flex-col items-start gap-2 text-xs">
      {item.request && <RequestNote request={item.request} />}
      <RequestAnswers
        item={item}
        unable={decide.isPending || !online}
        answer={(action) => {
          clearReceipts()
          decide.mutate({
            item,
            action: action === 'skip' ? 'skip' : item.request!.answer.action,
            allowPersonalization: false,
          })
        }}
      />
      <OfflineNote />
      <DecisionError error={decide.error} />
    </div>
  )
}
