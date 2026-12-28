// SOURCING: SPEC §6.1 & §6.2 answering a review question (confirm, edit, separate personalization; scope and forget are ./belief-menu's) with a real Undo revert; the receipts are kept here so a decision made in the row, the field or the side panel is undone from one toast (./undo-toasts); @tanstack/react-query mutations over lib/theorem/memory
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useOnline } from './use-online'
import { endRestorePreview } from '@/components/sources/restore-preview'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { DecisionWaiting, decideBelief } from '@/lib/theorem/memory'
import type {
  BeliefDecisionAction,
  ReviewQueueItem,
} from '@/lib/theorem/memory'
import { describeDecisionError } from './belief-model'
import { useHeld } from './held-state'
import { answersFor } from './review-answers'
import { reviewToasts } from './undo-toasts'
import { hasStatus } from '@/lib/theorem/client'
import { TheoremError } from '@theoremharness/sdk'
import { ConflictQuestion } from './conflict-question'

export const REVIEWS_KEY = ['theorem', 'memory', 'reviews'] as const

/** A decision that returned a receipt, so it can be withdrawn. */
interface Receipt {
  readonly receiptId: string
  readonly issueKey: string
  readonly summary: string
  /** The belief revision after the decision, which a revert is checked against. */
  readonly revision?: number
  /** Whether it answered why a field was edited, which Undo does not edit back. */
  readonly fromEdit?: boolean
}

let receipts: readonly Receipt[] = []
const TOAST = 'memory-undo'

/** Forgets what could be undone, and takes the offer away. */
export function clearReceipts() {
  receipts = []
  reviewToasts.close(TOAST)
}

const words = (held: readonly Receipt[]) =>
  held.length === 1 ? held[0]!.summary : `${held.length} answers saved`

/** What was saved, one line each, and what Undo cannot reach. */
function details(held: readonly Receipt[], failure: unknown) {
  if (failure) return describeDecisionError(failure)
  const lines = [
    held.length > 1 ? held.map((receipt) => receipt.summary).join(' ') : '',
    held.some((receipt) => receipt.fromEdit)
      ? 'Undo takes back this answer. The field you edited stays as it is.'
      : '',
  ]
  return lines.filter(Boolean).join(' ') || undefined
}

/** Offers to take back what was just answered. */
function offerUndo(queryClient: QueryClient, failure?: unknown) {
  reviewToasts.add({
    id: TOAST,
    title: words(receipts),
    description: details(receipts, failure),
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
  if (failure instanceof DecisionWaiting) {
    // Asked, not taken back: it is in Review now, so Undo has nothing left to do.
    clearReceipts()
    reviewToasts.add({ id: TOAST, title: failure.message, timeout: 20_000 })
  } else if (failure) offerUndo(queryClient, failure)
  else clearReceipts()
  await queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] })
}

interface DecideOptions {
  allowPersonalization: boolean
  /** As the record field holds it: a number stays a number, a list a list. */
  newValue?: unknown
  effectiveFrom?: string
}

/** What is being answered, and the revision of it the person is looking at. */
export type Answered = Pick<
  ReviewQueueItem,
  'issueKey' | 'currentAssessment' | 'request'
>

export type Decision = DecideOptions & {
  item: Answered
  action: BeliefDecisionAction
}

export function useDecide() {
  const queryClient = useQueryClient()
  return useMutation({
    // A decision is never queued for later: offline it fails, and says so.
    networkMode: 'always',
    // Access that was withdrawn changes what may be shown at all.
    onError: (error) => {
      // What waits is now a question of its own in Review.
      if (error instanceof DecisionWaiting || hasStatus(error, 403, 422))
        void queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] })
    },
    mutationFn: ({
      item,
      action,
      allowPersonalization,
      newValue,
      effectiveFrom,
    }: Decision) =>
      decideBelief(item.issueKey, {
        // A request is answered with exactly what it asked for, or declined.
        ...(item.request
          ? action === 'skip'
            ? { action }
            : item.request.answer
          : {
              action,
              allowPersonalization,
              newValue,
              effectiveFrom,
              ...(action === 'changed_on'
                ? { effectiveMode: 'rescheduled' }
                : {}),
              // An edit from the field says the past was wrong; a new value on
              // a question is the same claim.
              ...(action === 'edit' ? { effectiveMode: 'correction' } : {}),
            }),
        expectedRevision: item.currentAssessment.revision,
      }),
    onSuccess: (res, { item, action }) => {
      // What was erased cannot be brought back, so Forget offers no Undo; nor
      // does declining a request, or agreeing to take an earlier answer back.
      const final =
        action === 'forget' ||
        action === 'revert' ||
        (item.request !== undefined && action === 'skip')
      if (action === 'forget') endRestorePreview('forgot')
      if (!final) {
        receipts = [
          ...receipts,
          {
            receiptId: res.receipt.receiptId,
            issueKey: res.receipt.issueKey,
            summary: res.receipt.summary,
            revision: res.assessment?.revision,
            fromEdit:
              Boolean(item.currentAssessment.crmFieldRef) &&
              (action === 'edit' || action === 'changed_on'),
          },
        ]
        offerUndo(queryClient)
      }
      void queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] })
    },
  })
}

export const isRecordConflict = (error: unknown) =>
  error instanceof TheoremError &&
  (error.body as { code?: unknown } | undefined)?.code ===
    'belief_revision_conflict'

/** Why an answer did not go through, with a way to read the question again. */
export function DecisionError({
  error,
  id,
  about,
  onDone,
}: {
  /** What was being answered, to ask again when its record has moved on. */
  about?: Answered
  onDone?: () => void
  error: unknown
  /** So the control that was refused can point at why. */
  id?: string
}) {
  const queryClient = useQueryClient()
  if (!error) return null
  // Not a failure: there is nothing to retry, only something to answer.
  if (error instanceof DecisionWaiting)
    return (
      <span id={id} role="status" className="text-xs whitespace-normal text-ochre-ink">
        {error.message}
      </span>
    )
  if (about && isRecordConflict(error))
    return (
      <ConflictQuestion about={about} id={id} onDone={onDone ?? (() => {})} />
    )
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs">
      <span id={id} role="alert" className="whitespace-normal text-error-ink">
        {describeDecisionError(error)}
      </span>
      <Button
        size="xs"
        variant="outline"
        onClick={() =>
          void queryClient.invalidateQueries({
            queryKey: ['theorem', 'memory'],
          })
        }
      >
        Refresh
      </Button>
    </span>
  )
}

/** Said wherever an answer is off because there is nobody to send it to. */
export function OfflineNote() {
  return useOnline() ? null : (
    <p role="status" className="text-xs text-ochre-ink">
      Answers are off until you reconnect.
    </p>
  )
}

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
  onType,
}: {
  /** For a caller that keeps what is typed while the form is not drawn. */
  onType?: (value: string) => void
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
        onChange={(e) => {
          setValue(e.target.value)
          onType?.(e.target.value)
        }}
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

/**
 * A new value for something already accepted, when no question is open and no
 * record field holds it. The past value was wrong; Undo takes it back.
 */
export function CorrectValue({ assessment }: { assessment: Answered['currentAssessment'] }) {
  const decide = useDecide()
  const online = useOnline()
  // What is being typed, held so that a change of width does not lose it.
  const [typed, setTyped] = useHeld<string | undefined>(
    `belief-correct:${assessment.issueKey}`,
    undefined,
  )
  return (
    <div className="flex flex-col items-start gap-2 px-4 pb-3 text-xs">
      {typed !== undefined ? (
        <EditAnswer
          initial={typed}
          onType={setTyped}
          busy={decide.isPending || !online}
          onSave={(newValue) => {
            setTyped(undefined)
            clearReceipts()
            decide.mutate({
              item: { issueKey: assessment.issueKey, currentAssessment: assessment },
              action: 'edit',
              allowPersonalization: false,
              newValue,
            })
          }}
          onCancel={() => setTyped(undefined)}
        />
      ) : (
        <Button size="xs" variant="outline" disabled={!online} onClick={() => setTyped(assessment.displayValue)}>
          Correct
        </Button>
      )}
      <OfflineNote />
      <DecisionError
        error={decide.error}
        about={
          // What was being said: the typed value, against the belief as read.
          decide.variables && {
            issueKey: assessment.issueKey,
            currentAssessment: {
              ...assessment,
              value: decide.variables.newValue,
              displayValue: String(decide.variables.newValue),
            },
          }
        }
        onDone={decide.reset}
      />
    </div>
  )
}

/** Every way to answer one question. */
export function ReviewAnswer({ item }: { item: ReviewQueueItem }) {
  const decide = useDecide()
  const [allowPersonalization, setAllowPersonalization] = useState(false)
  const [editing, setEditing] = useState(false)
  const online = useOnline()
  const busy = decide.isPending || !online

  const answer: Answer = (action, opts = {}) => {
    clearReceipts()
    decide.mutate({ item, action, allowPersonalization, ...opts })
  }

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" disabled={busy} onClick={() => answer('confirm')}>
          Yes
        </Button>
        {answersFor(item).map(([action, label]) =>
          // A record's value is corrected in the record, linked above.
          action === 'correct' ? null : (
            <Button
              key={action}
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => answer(action)}
            >
              {label}
            </Button>
          ),
        )}
        {/* A value a record holds is corrected in the record's field. */}
        {!item.currentAssessment.crmFieldRef && (
          <Button
            size="xs"
            variant={editing ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => setEditing((prev) => !prev)}
          >
            Edit
          </Button>
        )}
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
        Use my answer when suggesting things later
      </label>

      <OfflineNote />
      <DecisionError
        error={decide.error}
        about={decide.variables?.item}
        onDone={decide.reset}
      />
    </div>
  )
}
