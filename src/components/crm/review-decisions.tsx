// SOURCING: SPEC §6.1 & §6.2 answering a review question (confirm, edit, scope, forget, separate personalization) with a real Undo revert; zustand holds the receipts so a decision made in the row or the side panel is undone from either; @tanstack/react-query mutations over lib/theorem/memory
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { create } from 'zustand'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { decideBelief } from '@/lib/theorem/memory'
import type {
  BeliefDecisionAction,
  ReviewQueueItem,
} from '@/lib/theorem/memory'
import { FORGET_EXPLANATION, describeDecisionError } from './belief-model'

export const REVIEWS_KEY = ['theorem', 'memory', 'reviews'] as const

/** A decision that returned a receipt, so it can be withdrawn. */
interface Receipt {
  readonly receiptId: string
  readonly issueKey: string
  readonly summary: string
  /** The belief revision after the decision, which a revert is checked against. */
  readonly revision?: number
}

export const useReviewReceipts = create<{ receipts: Receipt[] }>(() => ({
  receipts: [],
}))
export const clearReceipts = () => useReviewReceipts.setState({ receipts: [] })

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
      useReviewReceipts.setState(({ receipts }) => ({
        receipts: [
          ...receipts,
          {
            receiptId: res.receipt.receiptId,
            issueKey: res.receipt.issueKey,
            summary: res.receipt.summary,
            revision: res.assessment?.revision,
          },
        ],
      }))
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

/** What was just answered, and the way to take it back. */
export function UndoBar() {
  const queryClient = useQueryClient()
  const receipts = useReviewReceipts((s) => s.receipts)
  const undo = useMutation({
    mutationFn: async (toUndo: readonly Receipt[]) => {
      for (const receipt of [...toUndo].reverse()) {
        await decideBelief(receipt.issueKey, {
          action: 'revert',
          revertsReceiptId: receipt.receiptId,
          expectedRevision: receipt.revision,
        })
        useReviewReceipts.setState(({ receipts: held }) => ({
          receipts: held.filter((r) => r.receiptId !== receipt.receiptId),
        }))
      }
    },
    onSettled: () =>
      void queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] }),
  })
  if (!receipts.length && !undo.error) return null
  return (
    <div className="flex shrink-0 flex-col gap-1 border-b border-separator bg-raised px-3 py-1.5">
      {receipts.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 text-xs text-ink"
        >
          <span className="min-w-0 flex-1">
            Recorded {receipts.length}{' '}
            {receipts.length === 1 ? 'decision' : 'decisions'}:{' '}
            {receipts.map((r) => r.summary).join('; ')}
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={undo.isPending}
            onClick={() => undo.mutate(receipts)}
          >
            <RotateCcw aria-hidden />
            {undo.isPending ? 'Undoing…' : 'Undo'}
          </Button>
          <Button size="xs" variant="ghost" onClick={clearReceipts}>
            Dismiss
          </Button>
        </div>
      )}
      <DecisionError error={undo.error} />
    </div>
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

/** Every way to answer one question. */
export function ReviewAnswer({ item }: { item: ReviewQueueItem }) {
  const decide = useDecide()
  const [allowPersonalization, setAllowPersonalization] = useState(false)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(item.currentAssessment.displayValue)
  const [showMore, setShowMore] = useState(false)
  const [effectiveFrom, setEffectiveFrom] = useState('')
  const [forgot, setForgot] = useState(false)
  const busy = decide.isPending

  const answer = (
    action: BeliefDecisionAction,
    opts: Partial<DecideOptions> = {},
  ) => {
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
            onClick={() => {
              setEditing(false)
              answer('edit', { newValue: value.trim() })
            }}
          >
            Save edit
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      )}

      <label className="flex items-center gap-2 text-ink">
        <Checkbox
          checked={allowPersonalization}
          onCheckedChange={(v) => setAllowPersonalization(v === true)}
        />
        Use my answer when suggesting in future turns
      </label>

      {showMore && (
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
                onClick={() => {
                  if (action === 'forget') setForgot(true)
                  answer(
                    action,
                    action === 'changed_on' ? { effectiveFrom } : {},
                  )
                }}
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
      )}
      <DecisionError error={decide.error} />
    </div>
  )
}
