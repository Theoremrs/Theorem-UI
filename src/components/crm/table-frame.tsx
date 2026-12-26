// SOURCING: the CRM table's own frame (./crm-table: 44 px page header, 40 px view bar, 32 px header row, 36 px rows, 32 px checkbox column, after Twenty's record table), shared so the record table and the Index's other lists (review, sources, try without) are drawn alike. TanStack Table v9 through the app's kit hook (components/data-table/table-hook) holds sorting, the search, hidden columns and marked rows; coss Menu for Filter, Sort and Options; the ported Twenty checkbox. None of Twenty's page code is copied.
import { List, Search, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import {
  createAppColumnHelper,
  useAppTable,
} from '@/components/data-table/table-hook'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Checkbox } from './twenty/checkbox'

/** The icon and the title on the left, the view's actions on the right. */
export function PageHeader({
  icon,
  title,
  level: Heading = 'h1',
  children,
}: {
  icon: ReactNode
  title: ReactNode
  level?: 'h1' | 'h2'
  children?: ReactNode
}) {
  return (
    <header
      data-crm-region="page-header"
      className="flex h-11 shrink-0 items-center gap-2 border-b border-separator px-3"
    >
      <span className="flex shrink-0 text-ink-muted [&>svg]:size-4">{icon}</span>
      <Heading className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
        {title}
      </Heading>
      {children}
    </header>
  )
}

/** "All sources · 3" on the left, what narrows and orders it on the right. */
export function ViewBar({
  name,
  count,
  children,
}: {
  name: ReactNode
  count: ReactNode
  children?: ReactNode
}) {
  return (
    <div
      data-crm-region="view-bar"
      className="flex min-h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-separator px-3 text-[13px]"
    >
      <List aria-hidden className="size-3.5 shrink-0 text-ink-muted" />
      <span className="shrink-0 font-medium text-ink">{name}</span>
      {count !== undefined && count !== null && (
        <span className="shrink-0 text-ink-muted tabular-nums">· {count}</span>
      )}
      {children}
    </div>
  )
}

export interface ListColumn<T> {
  key: string
  label: string
  icon: LucideIcon
  width: number
  cell: (row: T) => ReactNode
  /** What the column sorts by; without it the column is not sorted. */
  sort?: (row: T) => string | number
  /** What the search reads in the column; else what it sorts by. */
  text?: (row: T) => string
  /** The header shows the icon alone; the label stays for screen readers. */
  quiet?: boolean
  /** Kept in view at the right edge: where a row is answered or acted on. */
  pinned?: boolean
}

export interface ListFilter<T> {
  label: string
  keeps: (row: T) => boolean
}

export interface ListGroup<T> {
  title: string
  rows: readonly T[]
}

const CELL = 'h-9 border-s border-separator px-2 py-1 align-middle text-ink'
const HEAD =
  'h-8 border-s border-separator bg-background px-2 text-start font-medium text-ink-muted'
/** A click on something that does its own thing does not also open the row. */
const OWN_CLICK =
  'button, a, input, label, select, textarea, [role="checkbox"], [role="menu"]'
/** A column held at the right edge while the others scroll under it. */
const PINNED = 'sticky right-0'

const columnHelper = createAppColumnHelper<never>()
const NUMBER = new Intl.NumberFormat('en-US')

/**
 * A view bar and a record table. With `groups`, each group is drawn under its
 * own heading row, sorted and searched within itself.
 */
export function ListTable<T>({
  label,
  rows,
  groups,
  rowId,
  rowLabel,
  columns,
  filters,
  openId,
  onOpen,
  selected,
  onSelectedChange,
  actions,
  options,
  empty,
}: {
  /** The plural the view is of: "sources". */
  label: string
  rows?: readonly T[]
  groups?: readonly ListGroup<T>[]
  rowId: (row: T) => string
  /** What a row is called, for its checkbox. */
  rowLabel: (row: T) => string
  columns: readonly ListColumn<T>[]
  filters?: readonly ListFilter<T>[]
  openId?: string
  onOpen?: (row: T) => void
  selected?: ReadonlySet<string>
  onSelectedChange?: (next: Set<string>) => void
  /** What acts on the marked rows, in the view bar. */
  actions?: ReactNode
  /** More items for the Options menu. */
  options?: ReactNode
  /** Said under the header when there are no rows to draw. */
  empty?: ReactNode
}) {
  const [filter, setFilter] = useState(0)
  const [text, setText] = useState('')
  const [searching, setSearching] = useState(false)
  const all = useMemo(
    () => (groups ? groups.flatMap((group) => group.rows) : (rows ?? [])),
    [groups, rows],
  )
  const keeps = filters?.[filter]?.keeps
  const data = useMemo(
    () => (keeps ? all.filter(keeps) : [...all]) as never[],
    [all, keeps],
  )
  const table = useAppTable({
    columns: useMemo(
      () =>
        columnHelper.columns(
          columns.map((column) =>
            columnHelper.accessor(
              (row) => (column.sort ?? column.text)?.(row) ?? '',
              {
                id: column.key,
                header: column.label,
                enableSorting: Boolean(column.sort),
              },
            ),
          ),
        ),
      [columns],
    ),
    data,
    getRowId: (row) => rowId(row as T),
    globalFilterFn: (row, columnId, needle) => {
      const column = columns.find((item) => item.key === columnId)
      const value = column?.text?.(row.original) ?? row.getValue(columnId)
      return String(value ?? '')
        .toLowerCase()
        .includes(String(needle))
    },
    initialState: { pagination: { pageIndex: 0, pageSize: Number.MAX_SAFE_INTEGER } },
    state: { globalFilter: text.trim().toLowerCase() },
  })
  const hidden = table.state.columnVisibility
  const shown = columns.filter((column) => hidden[column.key] !== false)
  const drawn = table.getRowModel().rows.map((row) => row.original as T)
  const sort = table.state.sorting[0]
  const sortValue = sort ? `${sort.id}:${sort.desc ? 'desc' : 'asc'}` : ''
  const sortable = columns.filter((column) => column.sort)
  const checks = Boolean(selected && onSelectedChange)
  const width =
    shown.reduce((sum, column) => sum + column.width, 0) + (checks ? 32 : 0)
  const marked = drawn.filter((row) => selected?.has(rowId(row)))
  const span = shown.length + (checks ? 1 : 0)

  const mark = (id: string, on: boolean) => {
    const next = new Set(selected)
    if (on) next.add(id)
    else next.delete(id)
    onSelectedChange?.(next)
  }
  const open = (row: T) => (event: MouseEvent) => {
    if ((event.target as HTMLElement).closest(OWN_CLICK)) return
    onOpen?.(row)
  }
  const line = (row: T) => {
    const id = rowId(row)
    const lit = id === openId || Boolean(selected?.has(id))
    return (
      <tr
        key={id}
        aria-current={id === openId ? 'true' : undefined}
        onClick={open(row)}
        className={cn(
          'border-b border-separator',
          lit ? 'bg-selected' : 'hover:bg-hover',
        )}
      >
        {checks && (
          <td className="h-9 text-center align-middle">
            <Checkbox
              aria-label={`Select ${rowLabel(row)}`}
              checked={Boolean(selected?.has(id))}
              onCheckedChange={(on) => mark(id, on === true)}
            />
          </td>
        )}
        {shown.map((column, at) => (
          <td
            key={column.key}
            className={cn(
              CELL,
              at === 0 && !checks && 'border-s-0',
              column.pinned && cn(PINNED, lit ? 'bg-selected' : 'bg-background'),
            )}
          >
            {column.cell(row)}
          </td>
        ))}
      </tr>
    )
  }

  return (
    <>
      <ViewBar
        name={filters?.[filter]?.label ?? `All ${label}`}
        count={NUMBER.format(drawn.length)}
      >
        <span className="min-w-2 flex-1" />
        {actions}
        {searching || text ? (
          <span className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-control bg-background ps-2 pe-1 focus-within:outline-2 focus-within:outline-focus">
            <Search aria-hidden className="size-3.5 text-ink-muted" />
            <input
              autoFocus={searching}
              value={text}
              aria-label={`Search ${label}`}
              placeholder={`Search ${label}`}
              onChange={(event) => setText(event.target.value)}
              onBlur={() => setSearching(false)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return
                event.preventDefault()
                setText('')
                setSearching(false)
              }}
              className="w-40 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-faint"
            />
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setText('')
                setSearching(false)
              }}
              className="flex size-5 items-center justify-center rounded-sm text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              <X aria-hidden className="size-3" />
            </button>
          </span>
        ) : (
          <Button size="xs" variant="ghost" onClick={() => setSearching(true)}>
            Search
          </Button>
        )}
        {filters && (
          <Menu>
            <MenuTrigger
              render={
                <Button size="xs" variant="ghost">
                  Filter
                </Button>
              }
            />
            <MenuPopup align="end">
              <MenuRadioGroup
                value={filter}
                onValueChange={(next) => setFilter(next as number)}
              >
                {filters.map((item, at) => (
                  <MenuRadioItem key={item.label} value={at}>
                    {item.label}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuPopup>
          </Menu>
        )}
        <Menu>
          <MenuTrigger
            render={
              <Button size="xs" variant="ghost">
                Sort
              </Button>
            }
          />
          <MenuPopup align="end">
            <MenuRadioGroup
              value={sortValue}
              onValueChange={(next) => {
                const [id, way] = String(next).split(':')
                table.setSorting(id ? [{ id, desc: way === 'desc' }] : [])
              }}
            >
              <MenuRadioItem value="">As listed</MenuRadioItem>
              {sortable.flatMap((column) => [
                <MenuRadioItem
                  key={`${column.key}:asc`}
                  value={`${column.key}:asc`}
                >
                  {column.label}, ascending
                </MenuRadioItem>,
                <MenuRadioItem
                  key={`${column.key}:desc`}
                  value={`${column.key}:desc`}
                >
                  {column.label}, descending
                </MenuRadioItem>,
              ])}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
        <Menu>
          <MenuTrigger
            render={
              <Button size="xs" variant="ghost">
                Options
              </Button>
            }
          />
          <MenuPopup align="end" className="w-60">
            <MenuGroup>
              <MenuGroupLabel>Columns</MenuGroupLabel>
              {/* The first column names the record, so it always shows. */}
              {columns.slice(1).map((column) => (
                <MenuCheckboxItem
                  key={column.key}
                  closeOnClick={false}
                  checked={hidden[column.key] !== false}
                  onCheckedChange={(on) =>
                    table.getColumn(column.key)?.toggleVisibility(on)
                  }
                >
                  {column.label}
                </MenuCheckboxItem>
              ))}
            </MenuGroup>
            {options && <MenuSeparator />}
            {options}
          </MenuPopup>
        </Menu>
      </ViewBar>

      <div className="min-h-0 flex-1 overflow-auto text-[13px]">
        {all.length === 0 ? (
          empty
        ) : (
        <table
          aria-label={label}
          className="w-full table-fixed border-collapse"
          style={{ minWidth: width }}
        >
          <colgroup>
            {checks && <col style={{ width: 32 }} />}
            {shown.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-separator">
              {checks && (
                <th className="h-8 bg-background text-center">
                  <Checkbox
                    aria-label={`Select all ${label}`}
                    checked={drawn.length > 0 && marked.length === drawn.length}
                    indeterminate={
                      marked.length > 0 && marked.length < drawn.length
                    }
                    disabled={!drawn.length}
                    onCheckedChange={(on) =>
                      onSelectedChange?.(
                        new Set(on === true ? drawn.map(rowId) : []),
                      )
                    }
                  />
                </th>
              )}
              {shown.map((column, at) => (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={
                    sort?.id === column.key
                      ? sort.desc
                        ? 'descending'
                        : 'ascending'
                      : undefined
                  }
                  className={cn(
                    HEAD,
                    at === 0 && !checks && 'border-s-0',
                    column.pinned && PINNED,
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <column.icon aria-hidden className="size-3.5 shrink-0" />
                    <span
                      className={column.quiet ? 'sr-only' : 'min-w-0 truncate'}
                    >
                      {column.label}
                    </span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          {groups ? (
            groups.map((group) => {
              const members = new Set(group.rows)
              const inGroup = drawn.filter((row) => members.has(row))
              return (
                <tbody key={group.title} aria-label={group.title}>
                  <tr className="border-b border-separator bg-raised/60">
                    <th
                      scope="rowgroup"
                      colSpan={span}
                      className="h-8 px-2 text-start font-medium text-ink"
                    >
                      {group.title}{' '}
                      <span className="text-ink-muted tabular-nums">
                        ({inGroup.length})
                      </span>
                    </th>
                  </tr>
                  {inGroup.map(line)}
                </tbody>
              )
            })
          ) : (
            <tbody>{drawn.map(line)}</tbody>
          )}
        </table>
        )}
        {all.length > 0 && !drawn.length && (
          <p className="px-3 py-3 text-ink-muted">No {label} match.</p>
        )}
      </div>
    </>
  )
}
