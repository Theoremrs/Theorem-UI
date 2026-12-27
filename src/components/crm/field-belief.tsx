// SOURCING: the record property row (./record-fields): the quiet way from a value to why it is held, a mark in words when Theorem is not sure of it (./belief-model fieldMark), and the one question after a correction (interaction model: "It was always this" or "It changed on [date]"), decided by ./review-decisions; zustand holds the question until it is answered; lucide-react marks
import { AlertCircle, HelpCircle, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import type { BeliefAssessmentView } from '@/lib/theorem/memory'
import { describeDraftsAffected, fieldMark } from './belief-model'
import {
  DecisionError,
  OfflineNote,
  clearReceipts,
  useDecide,
} from './review-decisions'
import { hold, release, useHeld } from './held-state'
import { useOnline } from './use-online'

/** A saved correction waiting to be told whether the past was wrong. */
interface Question {
  readonly belief: BeliefAssessmentView
  readonly value: unknown
}

const useFieldQuestions = create<{ asked: Record<string, Question> }>(() => ({
  asked: {},
}))

const keyOf = (recordId: string, fieldKey: string) =>
  `${recordId}\u0000${fieldKey}`

const correctionKey = (recordId: string, fieldKey: string) =>
  `correct:${keyOf(recordId, fieldKey)}`

/** Asks the record, once it is drawn, to open this field for correcting. */
export const requestCorrection = (recordId: string, fieldKey: string) =>
  hold(correctionKey(recordId, fieldKey), true)

/** Opens the field's editor if a correction was asked for. */
export function useCorrectionRequest(
  recordId: string,
  fieldKey: string,
  canEdit: boolean,
  open: () => void,
) {
  const key = correctionKey(recordId, fieldKey)
  const [asked] = useHeld(key, false)
  useEffect(() => {
    if (!asked || !canEdit) return
    release(key)
    open()
  }, [asked, canEdit, key, open])
}

export function askAboutCorrection(
  recordId: string,
  fieldKey: string,
  question: Question,
) {
  useFieldQuestions.setState(({ asked }) => ({
    asked: { ...asked, [keyOf(recordId, fieldKey)]: question },
  }))
}

const drop = (key: string) =>
  useFieldQuestions.setState(({ asked }) => {
    const { [key]: _gone, ...rest } = asked
    return { asked: rest }
  })

/** Why a value is held: a mark in words when unsure of it, else a quiet button. */
export function WhyValue({
  label,
  belief,
  onOpen,
}: {
  label: string
  belief: BeliefAssessmentView
  onOpen: () => void
}) {
  const mark = fieldMark(belief)
  return (
    <button
      type="button"
      aria-label={mark ? `${label}: ${mark}. Why` : `Why ${label}`}
      data-focus-key={`why:${belief.issueKey}`}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
      className={
        mark
          ? 'flex w-fit max-w-full items-center gap-1 rounded-sm text-start text-[11px] leading-4 text-ochre-ink outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus'
          : 'flex size-5 shrink-0 items-center justify-center rounded-sm text-ink-faint opacity-0 outline-none group-hover/row:opacity-100 hover:bg-hover hover:text-ink focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus max-md:opacity-100'
      }
    >
      {mark ? (
        <>
          <AlertCircle aria-hidden className="size-3 shrink-0" />
          {mark}
        </>
      ) : (
        <HelpCircle aria-hidden className="size-3" />
      )}
    </button>
  )
}

/** The one question a correction is followed by, under the field it changed. */
export function CorrectionQuestion({
  recordId,
  fieldKey,
}: {
  recordId: string
  fieldKey: string
}) {
  const key = keyOf(recordId, fieldKey)
  const question = useFieldQuestions((s) => s.asked[key])
  const decide = useDecide()
  const online = useOnline()
  const [changedOn, setChangedOn] = useState('')
  const [drafts, setDrafts] = useState<string>()
  if (!question)
    return drafts ? (
      <p role="status" className="px-2 pb-1 text-xs text-ink-muted">
        {drafts}
      </p>
    ) : null

  const answer = (
    action: 'edit' | 'changed_on',
    extra: { effectiveFrom?: string } = {},
  ) => {
    clearReceipts()
    decide.mutate(
      {
        item: {
          issueKey: question.belief.issueKey,
          currentAssessment: question.belief,
        },
        action,
        newValue: String(question.value),
        allowPersonalization: false,
        ...extra,
      },
      {
        onSuccess: (res) => {
          setDrafts(describeDraftsAffected(res.staleDraftIds.length))
          drop(key)
        },
      },
    )
  }

  return (
    <div
      role="group"
      aria-label="About that change"
      className="mx-2 mb-1 flex flex-col gap-2 rounded-md bg-selected px-2 py-2 text-xs"
    >
      <div className="flex items-start gap-1">
        <p className="min-w-0 flex-1 text-ink">
          Was it always this, or did it change?
        </p>
        <button
          type="button"
          aria-label="Leave it unanswered"
          onClick={() => drop(key)}
          className="flex size-4 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
        >
          <X aria-hidden className="size-3" />
        </button>
      </div>
      <Button
        size="xs"
        variant="outline"
        className="self-start"
        disabled={decide.isPending || !online}
        onClick={() => answer('edit')}
      >
        It was always this
      </Button>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="xs"
          variant="outline"
          disabled={!changedOn || decide.isPending || !online}
          onClick={() => answer('changed_on', { effectiveFrom: changedOn })}
        >
          It changed on
        </Button>
        <Input
          size="sm"
          type="date"
          aria-label="It changed on"
          className="w-36"
          value={changedOn}
          onChange={(event) => setChangedOn(event.target.value)}
        />
      </div>
      <OfflineNote />
      <DecisionError error={decide.error} />
    </div>
  )
}
