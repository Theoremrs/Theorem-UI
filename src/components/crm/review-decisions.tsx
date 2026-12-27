// SOURCING: SPEC §6.1 & §6.2 answering a review question (confirm, edit, scope, forget, separate personalization) with a real Undo revert; the receipts are kept here so a decision made in the row, the field or the side panel is undone from one toast (./undo-toasts); @tanstack/react-query mutations over lib/theorem/memory
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { decideBelief } from '@/lib/theorem/memory'
import type {
  BeliefDecisionAction,
  ReviewQueueItem,
} from '@/lib/theorem/memory'
import { FORGET_EXPLANATION, describeDecisionError } from './belief-model'
import { reviewToasts } from './undo-toasts'

export const REVIEWS_KEY = ['theorem', 'memory', 'reviews'] as const

/** A decision that returned a receipt, so it can be withdrawn. */
interface Receipt {
  readonly receiptId: string
  readonly issueKey: string
  readonly summary: string
  /** The belief revision after the decision, which a revert is checked against. */
  readonly revision?: number
}

let receipts: readonly Receipt[] = []
const TOAST = 'memory-undo'

/** Forgets what could be undone, and takes the offer away. */
export function clearReceipts() {
  receipts = []
  reviewToasts.close(TOAST)
}

const words = (held: readonly Receipt[]) =>
  `Recorded ${held.length} ${held.length === 1 ? 'decision' : 'decisions'}: ${held
    .map((r) => r.summary)
    .join('; ')}`

/** Offers to take back what was just answered. */
function offerUndo(queryClient: QueryClient, failure?: unknown) {
  reviewToasts.add({
    id: TOAST,
    title: words(receipts),
    description: failure ? describeDecisionError(failure) : undefined,
    type: failure ? 'error' : undefined,
    timeout: 20_000,
    actionProps: {
      children: 'Undo',
      onClick: () => void undo(queryClient),
    },
  })
}

/** Withdraws each decision by its receipt, newest first; what fails stays. */
async function undo(queryClient: QueryClient) {
  let failure: unknown
  for (const receipt of [...receipts].reverse()) {
    try {
      await decideBelief(receipt.issueKey, {
        action: 'revert',
        revertsReceiptId: receipt.receiptId,
        expectedRevision: receipt.revision,
      })
    } catch (error) {
      failure = error
      break
    }
    receipts = receipts.filter((r) => r.receiptId !== receipt.receiptId)
  }
  if (failure) offerUndo(queryClient, failure)
  else clearReceipts()
  await queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] })
}

interface DecideOptions {
  allowPersonalization: boolean
  newValue?: string
  effectiveFrom?: string
}

/** What is being answered, and the revision of it the person is looking at. */
type Answered = Pick<ReviewQueueItem, 'issueKey' | 'currentAssessment'>

export type Decision = DecideOptions & {
  item: Answered
  action: BeliefDecisionAction
}

export function useDecide() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      item,
      action,
      allowPersonalization,
      newValue,
      effectiveFrom,
    }: Decision) =>
      decideBelief(item.issueKey, {
        action,
        allowPersonalization,
        newValue,
        effectiveFrom,
        expectedRevision: item.currentAssessment.revision,
        ...(action === 'changed_on' ? { effectiveMode: 'rescheduled' } : {}),
        // An edit from the field says the past was wrong; a new value on a
        // question is the same claim.
        ...(action === 'edit' ? { effectiveMode: 'correction' } : {}),
      }),
    onSuccess: (res) => {
      receipts = [
        ...receipts,
        {
          receiptId: res.receipt.receiptId,
          issueKey: res.receipt.issueKey,
          summary: res.receipt.summary,
          revision: res.assessment?.revision,
        },
      ]
      offerUndo(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] })
    },
  })
}

export function DecisionError({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <p role="alert" className="text-xs text-error-ink">
      {describeDecisionError(error)}
    </p>
  )
}

const DIRECT: ReadonlyArray<[BeliefDecisionAction, string]> = [
  ['confirm', 'Yes'],
  ['had_to_use', 'I had to use it'],
  ['dislike', 'I dislike it'],
  ['it_depends', 'It depends'],
  ['skip', 'Skip'],
]

const SCOPE: ReadonlyArray<[BeliefDecisionAction, string]> = [
  ['always_wrong', 'Always wrong'],
  ['changed_on', 'Changed on…'],
  ['only_here', 'Only here'],
  ['stop_using', 'Stop using'],
  ['forget', 'Forget'],
]

type Answer = (
  action: BeliefDecisionAction,
  opts?: Partial<DecideOptions>,
) => void

/** A new value in place of the one asked about. */
function EditAnswer({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  initial: string
  busy: boolean
  onSave: (value: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        size="sm"
        aria-label="Edit belief value"
        className="min-w-44 flex-1"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button
        size="xs"
        disabled={busy || !value.trim()}
        onClick={() => onSave(value.trim())}
      >
        Save edit
      </Button>
      <Button size="xs" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  )
}

/** Answers that say how far the correction reaches. */
function ScopeAnswers({ busy, answer }: { busy: boolean; answer: Answer }) {
  const [effectiveFrom, setEffectiveFrom] = useState('')
  const [forgot, setForgot] = useState(false)
  const give = (action: BeliefDecisionAction) => {
    if (action === 'forget') setForgot(true)
    answer(action, action === 'changed_on' ? { effectiveFrom } : {})
  }
  return (
    <div className="flex flex-col gap-2">
      <Input
        size="sm"
        type="date"
        aria-label="Changed on date"
        className="w-44"
        value={effectiveFrom}
        onChange={(e) => setEffectiveFrom(e.target.value)}
      />
      <div className="flex flex-wrap gap-1.5">
        {SCOPE.map(([action, label]) => (
          <Button
            key={action}
            size="xs"
            variant="outline"
            disabled={busy || (action === 'changed_on' && !effectiveFrom)}
            onClick={() => give(action)}
          >
            {label}
          </Button>
        ))}
      </div>
      {forgot && (
        <p role="note" className="text-ink-muted">
          {FORGET_EXPLANATION}
        </p>
      )}
    </div>
  )
}

/** Every way to answer one question. */
export function ReviewAnswer({ item }: { item: ReviewQueueItem }) {
  const decide = useDecide()
  const [allowPersonalization, setAllowPersonalization] = useState(false)
  const [editing, setEditing] = useState(false)
  const [showMore, setShowMore] = useState(false)
  const busy = decide.isPending

  const answer: Answer = (action, opts = {}) => {
    clearReceipts()
    decide.mutate({ item, action, allowPersonalization, ...opts })
  }

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      <div className="flex flex-wrap gap-1.5">
        {DIRECT.map(([action, label]) => (
          <Button
            key={action}
            size="xs"
            variant={action === 'confirm' ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => answer(action)}
          >
            {label}
          </Button>
        ))}
        <Button
          size="xs"
          variant={editing ? 'default' : 'outline'}
          disabled={busy}
          onClick={() => setEditing((prev) => !prev)}
        >
          Edit
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => setShowMore((prev) => !prev)}
        >
          {showMore ? 'Hide scope options' : 'Scope & forget…'}
        </Button>
      </div>

      {editing && (
        <EditAnswer
          initial={item.currentAssessment.displayValue}
          busy={busy}
          onSave={(newValue) => {
            setEditing(false)
            answer('edit', { newValue })
          }}
          onCancel={() => setEditing(false)}
        />
      )}

      <label className="flex items-center gap-2 text-ink">
        <Checkbox
          checked={allowPersonalization}
          onCheckedChange={(v) => setAllowPersonalization(v === true)}
        />
        Use my answer when suggesting in future turns
      </label>

      {showMore && <ScopeAnswers busy={busy} answer={answer} />}
      <DecisionError error={decide.error} />
    </div>
  )
}
