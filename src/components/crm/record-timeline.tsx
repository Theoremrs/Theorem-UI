// SOURCING: the CRM's record Timeline over the change log Theorem keeps for every record (recordChanges), with SPEC §4.2 belief activity (Learned, Challenged, Corrected, No longer applies, Used; grouped by belief) in the same list and the same filter; @tanstack/react-query; the ported Twenty Tag; app Button
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ListFilter } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { ObjectType } from '@/components/records/contract'
import {
  Menu,
  MenuCheckboxItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { queryBeliefs } from '@/lib/theorem/memory'
import type {
  ActivityCategory,
  BeliefActivityEntry,
} from '@/lib/theorem/memory'
import { isNotServed } from '@/lib/theorem/passthrough'
import type { CrmRecord, RecordChange } from './api'
import {
  ACTIVITY_CATEGORY_LABELS,
  filterAndGroupActivity,
  describeMove,
  formatDay,
} from './belief-model'
import { openOnReceipt, predicateName } from './belief-panel'
import { useCrmScope } from './context'
import { actorName, changeLines } from './model'
import { useMemoryNavigate } from './navigation'
import { originText, parseEvidence } from './proposal'
import { useRecordChanges } from './queries'
import { crmErrorText } from './record-fields'
import { StaleDrafts } from './stale-drafts'
import { Tag } from './twenty/tag'

const WHEN = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

const VERB: Record<RecordChange['kind'], string> = {
  created: 'added this',
  updated: 'changed this',
  deleted: 'deleted this',
}

type Filter = 'all' | 'changes' | ActivityCategory

const FILTERS: readonly Filter[] = [
  'all',
  'changes',
  'learned',
  'challenged',
  'corrected',
  'no_longer_applies',
  'used',
]

const filterLabel = (filter: Filter) =>
  filter === 'all'
    ? 'All'
    : filter === 'changes'
      ? 'Record changes'
      : ACTIVITY_CATEGORY_LABELS[filter]

const ITEM =
  'relative flex gap-3 pb-4 ps-4 before:absolute before:top-1.5 before:left-0 before:size-1.5 before:rounded-full before:bg-ink-faint after:absolute after:top-4 after:bottom-0 after:left-[2.5px] after:w-px after:bg-separator last:after:hidden'

/** What one edit of the record says, and where it came from. */
function ChangeWords({
  change,
  type,
}: {
  change: RecordChange
  type: ObjectType
}) {
  const { titleOf, life } = useCrmScope()
  const lines =
    change.kind === 'updated'
      ? changeLines(change, type, titleOf, life?.actor)
      : []
  return (
    <>
      {lines.length ? (
        lines.map((line) => (
          <p key={line.fieldKey} className="text-[13px] leading-5 text-ink">
            {line.text}
          </p>
        ))
      ) : (
        <p className="text-[13px] leading-5 text-ink">
          {actorName(change.actor, life?.actor)} {VERB[change.kind]}
        </p>
      )}
      {change.origin && (
        <p className="text-xs leading-5 text-ink-muted">
          {originText(change.origin)}{' '}
          <Link
            to="/c/$threadId"
            params={{ threadId: change.origin.threadId }}
            className="rounded-sm font-medium text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus"
          >
            See the conversation
          </Link>
        </p>
      )}
    </>
  )
}

function ChangeItem({
  change,
  type,
}: {
  change: RecordChange
  type: ObjectType
}) {
  return (
    <li className={ITEM}>
      <div className="min-w-0 flex-1">
        {/* Not the decision about a belief, which has its own entry. */}
        <Tag variant="outline">Field edit</Tag>
        <ChangeWords change={change} type={type} />
        <p className="text-xs leading-5 text-ink-muted tabular-nums">
          <time dateTime={new Date(change.atMs).toISOString()}>
            {WHEN.format(change.atMs)}
          </time>
        </p>
      </div>
    </li>
  )
}

function ActivityItem({
  entry,
  change,
  type,
  ordinal,
}: {
  /** Set where another event reads the same: which of them this is. */
  ordinal?: number
  entry: BeliefActivityEntry
  /** The record's edit this receipt is the other half of. */
  change?: RecordChange
  type: ObjectType
}) {
  const { openBelief } = useMemoryNavigate()
  const changed =
    entry.priorValue !== undefined || entry.nextValue !== undefined
  const about = `${predicateName(entry)}, ${formatDay(entry.recordedAt)}${ordinal ? `, change ${ordinal}` : ''}`
  return (
    <li className={ITEM}>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <Tag variant="outline">
            {ACTIVITY_CATEGORY_LABELS[entry.category]}
          </Tag>
          <span className="font-medium text-ink">
            {predicateName(entry)}
          </span>
          {entry.validFrom && (
            <span className="text-xs text-ink-muted tabular-nums">
              Applies from {formatDay(entry.validFrom)}
            </span>
          )}
        </div>
        <p className="text-[13px] leading-5 text-ink">{entry.summary}</p>
        {change && (
          <div>
            <ChangeWords change={change} type={type} />
          </div>
        )}
        {changed && (
          <p className="text-xs text-ink-muted">
            {describeMove(entry.priorValue, entry.nextValue)}
          </p>
        )}
        <p className="text-xs leading-5 text-ink-muted tabular-nums">
          {entry.occurredAt ? `Occurred ${formatDay(entry.occurredAt)} · ` : ''}
          {change ? `Edited ${WHEN.format(change.atMs)} · ` : ''}
          Recorded {WHEN.format(time(entry.recordedAt))}
        </p>
        <StaleDrafts
          draftIds={entry.staleDraftIds}
          record={
            entry.recordRef ? parseEvidence(entry.recordRef) : undefined
          }
          about={about}
          ordinal={ordinal}
        />
        <Button
          size="xs"
          variant="ghost"
          data-focus-key={`receipt:${entry.receiptId}`}
          aria-label={`Open belief: ${about}`}
          onClick={() => {
            openOnReceipt(entry.issueKey, entry.receiptId)
            openBelief(entry.issueKey)
          }}
        >
          Open belief
        </Button>
      </div>
    </li>
  )
}

function Failure({
  children,
  onRetry,
}: {
  children: ReactNode
  onRetry: () => void
}) {
  return (
    <div
      role="alert"
      className="flex items-center gap-2 px-4 py-2 text-[13px] text-ink"
    >
      <span>{children}</span>
      <Button data-retry size="xs" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

const time = (iso: string) => Date.parse(iso) || 0

/** The events that would read the same as another, numbered apart. */
function ordinals(activity: readonly BeliefActivityEntry[]) {
  const alike = new Map<string, BeliefActivityEntry[]>()
  for (const entry of activity) {
    const key = `${predicateName(entry)}|${formatDay(entry.recordedAt)}`
    alike.set(key, [...(alike.get(key) ?? []), entry])
  }
  return new Map(
    [...alike.values()]
      .filter((entries) => entries.length > 1)
      .flatMap((entries) => entries.map((entry, i) => [entry.receiptId, i + 1] as const)),
  )
}

/**
 * The record edit each receipt is about, by the revision its record reference
 * names. An edit is claimed once, and a use of a belief edits nothing.
 */
function joined(
  changes: readonly RecordChange[],
  activity: readonly BeliefActivityEntry[],
) {
  const edits = new Map<string, RecordChange>()
  const claimed = new Set<string>()
  for (const entry of activity) {
    if (entry.category === 'used' || !entry.recordRef) continue
    const ref = parseEvidence(entry.recordRef)
    const change = changes.find(
      (c) =>
        c.recordId === ref?.recordId &&
        c.revision !== null &&
        c.revision === ref.revision &&
        !claimed.has(c.id),
    )
    if (!change) continue
    claimed.add(change.id)
    edits.set(entry.receiptId, change)
  }
  return { edits, alone: changes.filter((change) => !claimed.has(change.id)) }
}

/** Changes and belief activity as one list, newest first. */
function merged(
  changes: readonly RecordChange[],
  activity: readonly BeliefActivityEntry[],
  type: ObjectType,
) {
  const { edits, alone } = joined(changes, activity)
  const numbered = ordinals(activity)
  return [
    ...alone.map((change) => ({
      at: change.atMs,
      node: <ChangeItem key={change.id} change={change} type={type} />,
    })),
    ...activity.map((entry) => ({
      at: time(entry.recordedAt),
      node: (
        <ActivityItem
          key={entry.receiptId}
          entry={entry}
          change={edits.get(entry.receiptId)}
          ordinal={numbered.get(entry.receiptId)}
          type={type}
        />
      ),
    })),
  ]
    .sort((a, b) => b.at - a.at)
    .map((item) => item.node)
}

function TimelineFilter({
  filter,
  byBelief,
  onFilter,
  onByBelief,
}: {
  filter: Filter
  byBelief: boolean
  onFilter: (next: Filter) => void
  onByBelief: (next: boolean) => void
}) {
  return (
    <div className="flex items-center justify-end border-b border-separator px-3 py-1">
      <Menu>
        <MenuTrigger
          render={
            <Button size="xs" variant="ghost" aria-label="Filter the timeline">
              <ListFilter aria-hidden />
              {filter === 'all' ? 'Filter' : filterLabel(filter)}
              {byBelief ? ', by belief' : ''}
            </Button>
          }
        />
        <MenuPopup align="end">
          <MenuRadioGroup
            value={filter}
            onValueChange={(next) => onFilter(next as Filter)}
          >
            {FILTERS.map((item) => (
              <MenuRadioItem key={item} value={item}>
                {filterLabel(item)}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuCheckboxItem checked={byBelief} onCheckedChange={onByBelief}>
            Group by belief
          </MenuCheckboxItem>
        </MenuPopup>
      </Menu>
    </div>
  )
}

/** Belief activity grouped under each belief, with the record's changes last. */
function ByBelief({
  groups,
  changes,
  type,
}: {
  groups: ReturnType<typeof filterAndGroupActivity>['groups']
  changes: readonly RecordChange[]
  type: ObjectType
}) {
  const activity = groups.flatMap((group) => group.entries)
  const { edits, alone } = joined(changes, activity)
  const numbered = ordinals(activity)
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      {groups.map((group) => (
        <section key={group.issueKey}>
          <h3 className="pb-2 text-xs font-medium text-ink-muted">
            {predicateName(group.entries[0]!)}
          </h3>
          <ol className="flex flex-col">
            {group.entries.map((entry) => (
              <ActivityItem
                key={entry.receiptId}
                entry={entry}
                change={edits.get(entry.receiptId)}
                ordinal={numbered.get(entry.receiptId)}
                type={type}
              />
            ))}
          </ol>
        </section>
      ))}
      {alone.length > 0 && (
        <section>
          <h3 className="pb-2 text-xs font-medium text-ink-muted">
            Record changes
          </h3>
          <ol className="flex flex-col">
            {alone.map((change) => (
              <ChangeItem key={change.id} change={change} type={type} />
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}

const showsChanges = (filter: Filter) =>
  filter === 'all' || filter === 'changes'

/** The belief activity the filter asks for; "changes" asks for none of it. */
function useActivity(recordId: string, filter: Filter, byBelief: boolean) {
  const category = filter === 'all' || filter === 'changes' ? 'all' : filter
  const groupBy = byBelief ? 'issue' : 'chronological'
  const beliefs = useQuery({
    queryKey: ['theorem', 'memory', 'activity', recordId, category, groupBy],
    queryFn: () =>
      queryBeliefs({
        recordId,
        ...(category !== 'all' ? { activityFilter: category } : {}),
        groupBy,
      }),
    enabled: filter !== 'changes',
    retry: false,
  })
  // A server that predates the contract has no belief activity; that is not a failure.
  const served = !isNotServed(beliefs.error)
  const activity = filter === 'changes' ? [] : (beliefs.data?.activity ?? [])
  return {
    beliefs,
    served,
    failed: served ? beliefs.error : null,
    view: filterAndGroupActivity(activity, category, groupBy),
  }
}

/** The two reads behind the Timeline, narrowed as its filter says. */
function useTimeline(recordId: string, filter: Filter, byBelief: boolean) {
  const changes = useRecordChanges(recordId)
  const activity = useActivity(recordId, filter, byBelief)
  const shown = showsChanges(filter) ? (changes.data ?? []) : []
  const loading = changes.isPending && !shown.length
  const silent = !loading && !changes.isError && !activity.failed
  const empty = silent && !shown.length && !activity.view.chronological.length
  return { changes, ...activity, shown, loading, empty }
}

function TimelineStates({
  timeline,
  type,
  filter,
}: {
  timeline: ReturnType<typeof useTimeline>
  type: ObjectType
  filter: Filter
}) {
  const { changes, beliefs, failed, loading, empty } = timeline
  return (
    <>
      {loading && (
        <p role="status" className="px-4 py-4 text-[13px] text-ink-muted">
          Loading changes
        </p>
      )}
      {changes.isError && (
        <Failure onRetry={() => void changes.refetch()}>
          The changes could not be loaded. {crmErrorText(changes.error, type)}
        </Failure>
      )}
      {failed && (
        <Failure onRetry={() => void beliefs.refetch()}>
          Could not load what Theorem learned: {describeError(failed)}
        </Failure>
      )}
      {empty && (
        <p className="px-4 py-4 text-[13px] text-ink-muted">
          {showsChanges(filter)
            ? `No changes are recorded for this ${type.label_singular.toLowerCase()}.`
            : 'Nothing under this filter yet.'}
        </p>
      )}
    </>
  )
}

export function RecordTimeline({
  type,
  record,
}: {
  type: ObjectType
  record: CrmRecord
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [byBelief, setByBelief] = useState(false)
  const timeline = useTimeline(record.id, filter, byBelief)
  const { served, view, shown } = timeline
  return (
    <div className="flex flex-col">
      {served && (
        <TimelineFilter
          filter={filter}
          byBelief={byBelief}
          onFilter={setFilter}
          onByBelief={setByBelief}
        />
      )}
      <TimelineStates timeline={timeline} type={type} filter={filter} />
      {byBelief ? (
        <ByBelief groups={view.groups} changes={shown} type={type} />
      ) : (
        <ol
          aria-label="Changes, newest first"
          className="flex flex-col px-4 py-3"
        >
          {merged(shown, view.chronological, type)}
        </ol>
      )}
    </div>
  )
}
