// SOURCING: assistant-ui data part renderer for `theorem-belief_change` (theorem.belief_change.v1 from api-contract.md §1 and SPEC §4.2, §6.1)
import type { DataMessagePartComponent } from '@assistant-ui/react'
import { AlertTriangle, History } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Button } from '@/components/ui/button'
import {
  ACTIVITY_CATEGORY_LABELS,
  decodeBeliefChangePart,
  formatStaleDraftAlert,
} from './belief-model'
import { BeliefInspector } from './belief-inspector'
import { RecordLink } from './context-manifest-part'
import { parseEvidence } from './proposal'
import type { ActivityCategory, BeliefActivityEntry } from '@/lib/theorem/memory'

const CATEGORY_VARIANT: Record<
  ActivityCategory,
  'info' | 'warning' | 'success' | 'error' | 'secondary'
> = {
  learned: 'info',
  challenged: 'warning',
  corrected: 'success',
  no_longer_applies: 'error',
  used: 'secondary',
}

function BeliefChangeActions({
  entry,
  inspecting,
  onToggleInspect,
}: {
  entry: BeliefActivityEntry
  inspecting: boolean
  onToggleInspect: () => void
}) {
  const parsedRef = entry.recordRef ? parseEvidence(entry.recordRef) : undefined
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <Button size="xs" variant="outline" onClick={onToggleInspect}>
          {inspecting ? 'Hide belief inspector' : 'Inspect belief'}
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
      {inspecting && (
        <div className="pt-1">
          <BeliefInspector
            recordId={parsedRef?.recordId ?? (entry.subjectId || undefined)}
            field={entry.predicate || undefined}
          />
        </div>
      )}
    </>
  )
}

export function BeliefChangeCard({ entry }: { entry: BeliefActivityEntry }) {
  const [inspecting, setInspecting] = useState(false)
  const staleAlert = formatStaleDraftAlert(entry.staleDraftIds)

  return (
    <section
      aria-label={`Belief change: ${ACTIVITY_CATEGORY_LABELS[entry.category]}`}
      data-part="theorem-belief_change"
      className="my-2 flex flex-col gap-1.5 rounded-md border border-separator bg-raised px-3 py-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <History aria-hidden className="size-3.5 text-ink-muted" />
        <Badge variant={CATEGORY_VARIANT[entry.category]} size="sm">
          {ACTIVITY_CATEGORY_LABELS[entry.category]}
        </Badge>
        <span className="font-medium text-ink">{entry.predicate}</span>
        <span className="text-ink-muted tabular-nums">
          Recorded {entry.recordedAt}
        </span>
      </div>
      <p className="text-[13px] leading-5 text-ink">{entry.summary}</p>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-ink-muted tabular-nums">
        {entry.validFrom && <span>Applies from {entry.validFrom}</span>}
        {entry.occurredAt && <span>Occurred {entry.occurredAt}</span>}
        {entry.affectedCount > 0 && (
          <span>{entry.affectedCount} affected</span>
        )}
      </div>
      {staleAlert && (
        <p
          role="alert"
          className="flex items-center gap-1.5 font-medium text-ochre-ink"
        >
          <AlertTriangle aria-hidden className="size-3.5 shrink-0" />
          {staleAlert} ({entry.staleDraftIds.join(', ')})
        </p>
      )}
      <BeliefChangeActions
        entry={entry}
        inspecting={inspecting}
        onToggleInspect={() => setInspecting((prev) => !prev)}
      />
    </section>
  )
}

export const BeliefChangePart: DataMessagePartComponent = ({ data }) => {
  const entry = decodeBeliefChangePart(data)
  return entry ? <BeliefChangeCard entry={entry} /> : null
}
