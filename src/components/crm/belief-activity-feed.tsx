// SOURCING: SPEC §4.2 CRM belief activity feed filterable by Learned / Challenged / Corrected / No longer applies / Used, with chronological vs Grouped by issue toggle and stale-draft alerts
import { useQuery } from '@tanstack/react-query'
import { Layers, List } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { isNotServed } from '@/lib/theorem/passthrough'
import { queryBeliefs } from '@/lib/theorem/memory'
import type { ActivityCategory, BeliefActivityEntry } from '@/lib/theorem/memory'
import {
  ACTIVITY_CATEGORY_LABELS,
  filterAndGroupActivity,
  formatBeliefValue,
} from './belief-model'
import { IssueBeliefInspector } from './belief-inspector'
import { StaleDrafts } from './stale-drafts'

const FILTERS: ReadonlyArray<ActivityCategory | 'all'> = [
  'all',
  'learned',
  'challenged',
  'corrected',
  'no_longer_applies',
  'used',
]

function ActivityRow({ entry }: { entry: BeliefActivityEntry }) {
  const [open, setOpen] = useState(false)
  const changed =
    entry.priorValue !== undefined || entry.nextValue !== undefined
  return (
    <li className="flex flex-col gap-1 rounded-md border border-separator bg-background p-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" size="sm">
          {ACTIVITY_CATEGORY_LABELS[entry.category]}
        </Badge>
        <span className="font-medium text-ink">{entry.predicate}</span>
        {entry.validFrom && (
          <span className="text-ink-muted tabular-nums">
            Applies from {entry.validFrom}
          </span>
        )}
      </div>
      <p className="text-[13px] leading-5 text-ink">{entry.summary}</p>
      {changed && (
        <p className="text-ink-muted">
          {formatBeliefValue(entry.priorValue)} →{' '}
          {formatBeliefValue(entry.nextValue)}
        </p>
      )}
      <p className="text-[11px] text-ink-faint tabular-nums">
        {entry.occurredAt ? `Occurred ${entry.occurredAt} · ` : ''}
        Recorded {entry.recordedAt}
      </p>
      <StaleDrafts draftIds={entry.staleDraftIds} />
      <Button
        size="xs"
        variant="ghost"
        className="self-start"
        onClick={() => setOpen((prev) => !prev)}
      >
        {open ? 'Hide belief' : 'Open belief'}
      </Button>
      {open && <IssueBeliefInspector issueKey={entry.issueKey} />}
    </li>
  )
}

function ActivityBody({
  entries,
  error,
  groupBy,
  view,
}: {
  entries: readonly BeliefActivityEntry[]
  error: unknown
  groupBy: 'chronological' | 'issue'
  view: ReturnType<typeof filterAndGroupActivity>
}) {
  if (error) {
    return (
      <p role="alert" className="text-xs text-error-ink">
        Could not load belief activity: {describeError(error)}
      </p>
    )
  }
  if (!entries.length) {
    return (
      <p className="text-xs text-ink-muted">
        No belief activity receipts for this filter yet.
      </p>
    )
  }
  if (groupBy === 'issue') {
    return (
      <div className="flex flex-col gap-3">
        {view.groups.map((group) => (
          <div key={group.issueKey} className="flex flex-col gap-1.5">
            <h4 className="text-xs font-medium text-ink-muted">
              {group.entries[0]?.predicate ?? 'Belief'}
            </h4>
            <ul className="flex flex-col gap-1.5">
              {group.entries.map((entry) => (
                <ActivityRow key={entry.receiptId} entry={entry} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    )
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {view.chronological.map((entry) => (
        <ActivityRow key={entry.receiptId} entry={entry} />
      ))}
    </ul>
  )
}

export function BeliefActivityFeed({ recordId }: { recordId: string }) {
  const [filter, setFilter] = useState<ActivityCategory | 'all'>('all')
  const [groupBy, setGroupBy] = useState<'chronological' | 'issue'>(
    'chronological',
  )

  const query = useQuery({
    queryKey: ['theorem', 'memory', 'activity', recordId, filter, groupBy],
    queryFn: () =>
      queryBeliefs({
        recordId,
        ...(filter !== 'all' ? { activityFilter: filter } : {}),
        groupBy,
      }),
    retry: false,
  })

  // A server that predates this contract has no activity to show; that is not a failure.
  if (isNotServed(query.error)) return null
  const entries = query.data?.activity ?? []
  const view = filterAndGroupActivity(entries, filter, groupBy)

  return (
    <section
      aria-label="Belief activity feed"
      className="flex flex-col gap-2.5 border-b border-separator px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Filter belief activity"
          className="flex flex-wrap gap-1"
        >
          {FILTERS.map((cat) => (
            <Button
              key={cat}
              size="xs"
              variant={filter === cat ? 'default' : 'ghost'}
              onClick={() => setFilter(cat)}
            >
              {cat === 'all' ? 'All' : ACTIVITY_CATEGORY_LABELS[cat]}
            </Button>
          ))}
        </div>
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            setGroupBy((prev) =>
              prev === 'chronological' ? 'issue' : 'chronological',
            )
          }
        >
          {groupBy === 'chronological' ? (
            <>
              <Layers aria-hidden className="size-3" />
              Grouped by issue
            </>
          ) : (
            <>
              <List aria-hidden className="size-3" />
              Chronological
            </>
          )}
        </Button>
      </div>

      <ActivityBody
        entries={entries}
        error={query.error}
        groupBy={groupBy}
        view={view}
      />
    </section>
  )
}
