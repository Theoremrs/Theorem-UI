// SOURCING: SPEC contract "Confirm can conflict": the record's field, read again (./queries useCrmRecord), beside the value the person answered about; decided by ./review-decisions
import { useDataModel } from '@/components/records/queries'
import { Button } from '@/components/ui/button'
import { formatBeliefValue } from './belief-model'
import { crmTypes, typeByName } from './model'
import { useCrmRecord } from './queries'
import type { Answered } from './review-decisions'
import { DecisionError, useDecide } from './review-decisions'
import { useOnline } from './use-online'

/**
 * The record moved on after the question was drawn: both values, and the
 * question again. Either answer is sent as a correction.
 */
export function ConflictQuestion({
  about,
  id,
  onDone,
}: {
  about: Answered
  id?: string
  onDone: () => void
}) {
  const { currentAssessment } = about
  const ref = currentAssessment.crmFieldRef!
  const type = typeByName(crmTypes(useDataModel().data), ref.objectType)
  const record = useCrmRecord(type, ref.recordId)
  const decide = useDecide()
  const online = useOnline()
  const asked = currentAssessment.displayValue
  const held = record.data?.values[ref.field]
  const now = held === undefined ? undefined : formatBeliefValue(held)
  const choose = (newValue: unknown) =>
    decide.mutate(
      { item: about, action: 'edit', newValue, allowPersonalization: false },
      { onSuccess: onDone },
    )
  // One button where both read the same; each sends the value itself.
  const choices: ReadonlyArray<readonly [string, unknown]> = [
    ...(now === undefined ? [] : [[now, held] as const]),
    ...(now === asked
      ? []
      : [[asked, currentAssessment.value ?? asked] as const]),
  ]
  return (
    <span className="flex flex-col items-start gap-1 text-xs">
      <span id={id} role="alert" className="whitespace-normal text-ink">
        You answered about “{asked}”.{' '}
        {now === undefined
          ? 'Reading what the record says now…'
          : `The record now says “${now}”. Which is right?`}
      </span>
      {now !== undefined && (
        <span className="flex flex-wrap gap-1.5">
          {choices.map(([label, value]) => (
            <Button
              key={label}
              size="xs"
              variant="outline"
              disabled={!online || decide.isPending}
              onClick={() => choose(value)}
            >
              “{label}” is right
            </Button>
          ))}
        </span>
      )}
      <DecisionError error={decide.error} />
    </span>
  )
}
