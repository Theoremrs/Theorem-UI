// SOURCING: @tanstack/react-table v9 (columnGroupingFeature and createGroupedRowModel group the rows; the group's value is the column's own accessor, here a date's day, week or month or a number's step from ./query), the same table the CRM and data tables use, here with its grouping and expanding features the shared kit leaves out; the headers are plain buttons. NP-QUERY-02
import {
  columnGroupingFeature,
  createExpandedRowModel,
  createGroupedRowModel,
  rowExpandingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from '@/components/icons'
import type { ObjectEntry } from '@/lib/objects/library'
import type { GroupBy } from '@/lib/objects/views'
import { cn } from '@/lib/utils'
import { groupKeys, moveGroup, orderGroups } from './query'
import type { Clock, GroupKey, ViewField } from './query'

const features = tableFeatures({
  columnGroupingFeature,
  rowExpandingFeature,
  groupedRowModel: createGroupedRowModel(),
  expandedRowModel: createExpandedRowModel(),
})

type Item = GroupKey & { entry: ObjectEntry }
export type ObjectGroup = GroupKey & { entries: ObjectEntry[] }

const COLUMNS = [
  { id: 'group', accessorFn: (item: Item) => item.key, header: 'Group' },
]
const EMPTY: Item[] = []
const getRowId = (item: Item) => `${item.key}\u0000${item.entry.ref}`

/**
 * The groups of `entries` under `by`, in the order the view keeps them. An
 * object with several values (a multi-choice) is in each of its groups.
 */
export function useGroups(
  entries: readonly ObjectEntry[],
  by: GroupBy | undefined,
  fields: readonly ViewField[],
  clock: Clock,
): ObjectGroup[] | undefined {
  const field = by && fields.find((f) => f.key === by.field)
  const weekStart = clock.weekStart
  const day = clock.now.toDateString()
  const data = useMemo(
    () =>
      by
        ? entries.flatMap((entry) =>
            groupKeys(entry, by, field, clock).map((k) => ({ ...k, entry })),
          )
        : EMPTY,
    // The clock matters to a day, not to a millisecond.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, by, field, weekStart, day],
  )
  const table = useTable({
    features,
    columns: COLUMNS,
    data,
    getRowId,
    state: { grouping: by ? ['group'] : [] },
    groupedColumnMode: false,
  } as never) as unknown as {
    getGroupedRowModel: () => {
      rows: { leafRows: { original: Item }[] }[]
    }
  }
  return useMemo(() => {
    if (!by) return undefined
    const rows = table.getGroupedRowModel().rows
    const groups = rows.map((row): ObjectGroup => {
      const first = row.leafRows[0]!.original
      return {
        key: first.key,
        label: first.label,
        entries: row.leafRows.map((leaf) => leaf.original.entry),
      }
    })
    return orderGroups(groups, by, field)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [by, field, data, table])
}

/** Each group under a header with its count, its order controls and a New inside it. */
export function GroupSections({
  groups,
  onOrder,
  onNew,
  render,
}: {
  groups: readonly ObjectGroup[]
  onOrder: (order: string[]) => void
  /** Makes a new object inside a group, taking the group's value. */
  onNew?: (group: ObjectGroup) => void
  render: (group: ObjectGroup) => ReactNode
}) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  const keys = groups.map((g) => g.key)
  const button =
    'flex size-6 items-center justify-center rounded-md text-ink-faint outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-30'
  return (
    <div className="flex flex-col gap-6">
      {groups.map((group, index) => {
        const shut = folded.has(group.key)
        return (
          <section
            key={group.key}
            aria-label={group.label}
            data-group={group.key}
            className="flex flex-col gap-2"
          >
            <header className="group/group flex items-center gap-1.5 border-b border-separator pb-1">
              <button
                type="button"
                aria-expanded={!shut}
                aria-label={`${shut ? 'Open' : 'Fold'} ${group.label}`}
                onClick={() =>
                  setFolded((s) => {
                    const next = new Set(s)
                    if (!next.delete(group.key)) next.add(group.key)
                    return next
                  })
                }
                className={button}
              >
                <Icon.ChevronDown
                  className={cn(
                    'size-3.5 transition-transform',
                    shut && '-rotate-90',
                  )}
                />
              </button>
              <h2 className="text-sm font-medium">{group.label}</h2>
              <span className="text-xs text-ink-faint tabular-nums">
                {group.entries.length}
              </span>
              <span className="ms-auto flex items-center opacity-0 group-focus-within/group:opacity-100 group-hover/group:opacity-100">
                <button
                  type="button"
                  aria-label={`Move ${group.label} up`}
                  disabled={index === 0}
                  onClick={() => onOrder(moveGroup(keys, group.key, -1))}
                  className={button}
                >
                  <Icon.ArrowUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${group.label} down`}
                  disabled={index === groups.length - 1}
                  onClick={() => onOrder(moveGroup(keys, group.key, 1))}
                  className={button}
                >
                  <Icon.ArrowDown className="size-3.5" />
                </button>
                {onNew && (
                  <button
                    type="button"
                    aria-label={`New in ${group.label}`}
                    onClick={() => onNew(group)}
                    className={button}
                  >
                    <Icon.Add className="size-3.5" />
                  </button>
                )}
              </span>
            </header>
            {!shut && render(group)}
          </section>
        )
      })}
    </div>
  )
}
