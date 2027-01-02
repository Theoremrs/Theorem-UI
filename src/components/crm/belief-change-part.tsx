// SOURCING: assistant-ui data part renderer for `theorem-belief_change` (theorem.belief_change.v1 from api-contract.md §1 and SPEC §4.2, §6.1)
import type { DataMessagePartComponent } from '@assistant-ui/react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ConflictQuestion } from './conflict-question'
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
  BeliefAssessmentView,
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

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** A later decision, not this change itself, last touched the belief. */
const decidedSince = (current: BeliefAssessmentView, entry: BeliefActivityEntry) =>
  Date.parse(current.dates.lastChangedAt ?? '') > Date.parse(entry.recordedAt) + 1000

/**
 * The server read a new value as a change on a date, unasked. Saying it was
 * always so corrects the past instead. The card stays in an old reply, so it
 * acts only while the belief still holds what the card reported; once the value
 * has moved on, both are shown and the person chooses.
 */
function AssumedChange({ entry }: { entry: BeliefActivityEntry }) {
  const decide = useDecide()
  const online = useOnline()
  const [moved, setMoved] = useState<BeliefAssessmentView>()
  const seen = useQuery({
    queryKey: ['theorem', 'memory', 'explain', entry.issueKey],
    queryFn: () => explainTarget(entry.issueKey),
    retry: false,
  }).data
  const correct = useMutation({
    mutationFn: () => explainTarget(entry.issueKey),
    onSuccess: (current) => {
      if (!same(current.value, entry.nextValue)) {
        setMoved(current)
        return
      }
      decide.mutate({
        item: { issueKey: entry.issueKey, currentAssessment: current },
        action: 'edit',
        newValue: entry.nextValue,
        allowPersonalization: false,
      })
    },
  })
  const answered =
    decide.isSuccess ||
    (seen !== undefined && same(seen.value, entry.nextValue) && decidedSince(seen, entry))
  return (
    <div className="flex flex-col items-start gap-1">
      <p className="text-ink">
        Counted as a change on {formatDay(entry.validFrom ?? entry.recordedAt)}
      </p>
      {moved ? (
        <ConflictQuestion
          about={{
            issueKey: entry.issueKey,
            currentAssessment: {
              ...moved,
              value: entry.nextValue,
              displayValue: formatBeliefValue(entry.nextValue),
            },
          }}
          onDone={() => setMoved(undefined)}
        />
      ) : (
        entry.nextValue !== undefined &&
        !answered && (
          <Button
            size="xs"
            variant="outline"
            disabled={!online || correct.isPending || decide.isPending}
            onClick={() => correct.mutate()}
          >
            It was always {formatBeliefValue(entry.nextValue)}
          </Button>
        )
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
