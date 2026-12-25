// SOURCING: assistant-ui data part renderer for `theorem-belief_change` (theorem.belief_change.v1 from api-contract.md §1 and SPEC §4.2)
import type { DataMessagePartComponent } from '@assistant-ui/react'
import { AlertTriangle, History } from 'lucide-react'
import { Badge } from '@/components/coss/badge'
import {
  ACTIVITY_CATEGORY_LABELS,
  decodeBeliefChangePart,
  formatStaleDraftAlert,
} from './belief-model'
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

export function BeliefChangeCard({ entry }: { entry: BeliefActivityEntry }) {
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
    </section>
  )
}

export const BeliefChangePart: DataMessagePartComponent = ({ data }) => {
  const entry = decodeBeliefChangePart(data)
  return entry ? <BeliefChangeCard entry={entry} /> : null
}
