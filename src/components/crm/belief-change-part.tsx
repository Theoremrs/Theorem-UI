// SOURCING: assistant-ui data part renderer for `theorem-belief_change` (theorem.belief_change.v1 from api-contract.md §1 and SPEC §4.2, §6.1)
import type { DataMessagePartComponent } from '@assistant-ui/react'
import { useMutation } from '@tanstack/react-query'
import { History } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  formatDay,
  ACTIVITY_CATEGORY_LABELS,
  decodeBeliefChangePart,
  formatBeliefValue,
} from './belief-model'
import { DecisionError, useDecide } from './review-decisions'
import { useOnline } from './use-online'
import { explainTarget } from '@/lib/theorem/memory'
import { StaleDrafts } from './stale-drafts'
import { RecordLink } from './context-manifest-part'
import { useMemoryNavigate } from './navigation'
import { predicateName } from './belief-panel'
import { Tag } from './twenty/tag'
import type { TagTone } from './twenty/tag'
import { parseEvidence } from './proposal'
import type {
  ActivityCategory,
  BeliefActivityEntry,
} from '@/lib/theorem/memory'

const CATEGORY_TONE: Record<ActivityCategory, TagTone> = {
  learned: 'teal',
  challenged: 'ochre',
  corrected: 'teal',
  no_longer_applies: 'error',
  used: 'neutral',
}

function BeliefChangeActions({ entry }: { entry: BeliefActivityEntry }) {
  const { openBelief } = useMemoryNavigate()
  const parsedRef = entry.recordRef ? parseEvidence(entry.recordRef) : undefined
  return (
    <div className="flex flex-wrap items-center gap-2 pt-0.5">
      <Button
        size="xs"
        variant="outline"
        onClick={() => openBelief(entry.issueKey)}
      >
        Open belief
      </Button>
      {parsedRef && (
        <RecordLink
          type={undefined}
          typeName={parsedRef.objectType}
          recordId={parsedRef.recordId}
          className="text-xs"
        >
          {`Open ${parsedRef.objectType}`}
        </RecordLink>
      )}
    </div>
  )
}

/**
 * The server read a new value as a change on a date, unasked. Saying it was
 * always so corrects the past instead, against the belief as it is now.
 */
function AssumedChange({ entry }: { entry: BeliefActivityEntry }) {
  const decide = useDecide()
  const online = useOnline()
  const correct = useMutation({
    mutationFn: () => explainTarget(entry.issueKey),
    onSuccess: (current) =>
      decide.mutate({
        item: { issueKey: entry.issueKey, currentAssessment: current },
        action: 'edit',
        newValue: entry.nextValue,
        allowPersonalization: false,
      }),
  })
  return (
    <div className="flex flex-col items-start gap-1">
      <p className="text-ink">
        Counted as a change on {formatDay(entry.validFrom ?? entry.recordedAt)}
      </p>
      {entry.nextValue !== undefined && !decide.isSuccess && (
        <Button
          size="xs"
          variant="outline"
          disabled={!online || correct.isPending || decide.isPending}
          onClick={() => correct.mutate()}
        >
          It was always {formatBeliefValue(entry.nextValue)}
        </Button>
      )}
      <DecisionError error={correct.error ?? decide.error} />
    </div>
  )
}

export function BeliefChangeCard({ entry }: { entry: BeliefActivityEntry }) {
  return (
    <section
      aria-label={`Belief change: ${ACTIVITY_CATEGORY_LABELS[entry.category]}`}
      data-part="theorem-belief_change"
      className="my-2 flex flex-col gap-1.5 rounded-md border border-separator bg-raised px-3 py-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <History aria-hidden className="size-3.5 text-ink-muted" />
        <Tag tone={CATEGORY_TONE[entry.category]}>
          {ACTIVITY_CATEGORY_LABELS[entry.category]}
        </Tag>
        <span className="font-medium text-ink">
          {predicateName(entry)}
        </span>
        <span className="text-ink-muted tabular-nums">
          Recorded {formatDay(entry.recordedAt)}
        </span>
      </div>
      <p className="text-[13px] leading-5 text-ink">{entry.summary}</p>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-ink-muted tabular-nums">
        {entry.validFrom && <span>Applies from {formatDay(entry.validFrom)}</span>}
        {entry.occurredAt && <span>Occurred {formatDay(entry.occurredAt)}</span>}
        {entry.affectedCount > 0 && <span>{entry.affectedCount} affected</span>}
      </div>
      {entry.effectiveAssumed && <AssumedChange entry={entry} />}
      <StaleDrafts
        draftIds={entry.staleDraftIds}
        record={entry.recordRef ? parseEvidence(entry.recordRef) : undefined}
        about={predicateName(entry)}
      />
      <BeliefChangeActions entry={entry} />
    </section>
  )
}

export const BeliefChangePart: DataMessagePartComponent = ({ data }) => {
  const entry = decodeBeliefChangePart(data)
  return entry ? <BeliefChangeCard entry={entry} /> : null
}
