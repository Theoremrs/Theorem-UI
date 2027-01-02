// SOURCING: SPEC contract "Confirm can conflict": the record's field, read again (./queries useCrmRecord), beside the value the person answered about; decided by ./review-decisions
import { useQuery } from '@tanstack/react-query'
import { useDataModel } from '@/components/records/queries'
import { explainTarget } from '@/lib/theorem/memory'
import { Button } from '@/components/ui/button'
import { formatBeliefValue } from './belief-model'
import { crmTypes, typeByName } from './model'
import { useCrmRecord } from './queries'
import type { Answered } from './review-decisions'
import { DecisionError, useDecide } from './review-decisions'
import { useOnline } from './use-online'

/**
 * What the answer was about has moved on, whether a record's field holds it or
 * only the belief does: both values, and the question again. Either answer is
 * sent as a correction.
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
  const { currentAssessment, issueKey } = about
  const ref = currentAssessment.crmFieldRef
  const type = typeByName(crmTypes(useDataModel().data), ref?.objectType ?? '')
  const record = useCrmRecord(type, ref?.recordId ?? '')
  // Without a field, the belief itself says what it holds now.
  const belief = useQuery({
    queryKey: ['theorem', 'memory', 'explain', issueKey],
    queryFn: () => explainTarget(issueKey),
    enabled: !ref,
    refetchOnMount: 'always',
    retry: false,
  })
  const decide = useDecide()
  const online = useOnline()
  const asked = currentAssessment.displayValue
  const current = !ref && belief.isFetchedAfterMount ? belief.data : undefined
  const held = ref ? record.data?.values[ref.field] : current?.value
  const now = ref
    ? held === undefined
      ? undefined
      : formatBeliefValue(held)
    : current?.displayValue
  // A field's correction is checked against the record; a belief's own, against
  // the revision just read.
  const item = current ? { issueKey, currentAssessment: current } : about
  const choose = (newValue: unknown) =>
    decide.mutate(
      { item, action: 'edit', newValue, allowPersonalization: false },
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
        {belief.error
          ? 'What it says now could not be read.'
          : now === undefined
            ? `Reading what ${ref ? 'the record' : 'Theorem'} says now…`
            : `${ref ? 'The record' : 'Theorem'} now says “${now}”. Which is right?`}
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
