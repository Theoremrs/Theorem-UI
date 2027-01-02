// SOURCING: the CRM table's own frame (./crm-table: 44 px page header, 40 px view bar, 32 px header row, 34 px rows, 32 px checkbox column, after Twenty's record table), shared so the record table and the Index's other lists (review, sources, try without) are drawn alike. TanStack Table v9 through the app's kit hook (components/data-table/table-hook) holds sorting, the search, hidden columns and marked rows; coss Menu for Filter, Sort and Options; the ported Twenty checkbox. None of Twenty's page code is copied.
import { Ellipsis, List, Search, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  Children,
  createContext,
  use,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import type { ReactNode } from 'react'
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
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import {
  createAppColumnHelper,
  useAppTable,
} from '@/components/data-table/table-hook'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Checkbox } from './twenty/checkbox'

/** The icon and the title on the left, the view's actions on the right. */
/**
 * Given where the sheet has no room for two header rows: a view's title takes
 * the sidebar button, and claims the row the shell would have drawn.
 */
export const CompactHeaderContext = createContext<{
  onOpenSidebar: () => void
  claim: () => () => void
} | null>(null)

/** The place in a phone's title row where the view's own bar goes. */
const useTitleRow = create<{ slot: HTMLElement | null }>(() => ({ slot: null }))
const offerSlot = (slot: HTMLElement | null) => useTitleRow.setState({ slot })

/**
 * The sidebar button for a title row that stands in for the shell's header,
 * where there is one to stand in for; nothing anywhere else.
 */
export function CompactSidebarButton() {
  const compact = use(CompactHeaderContext)
  const claim = compact?.claim
  useLayoutEffect(() => claim?.(), [claim])
  if (!compact) return null
  return (
    <Button
      size="icon"
      variant="ghost"
      className="size-8 shrink-0"
      aria-label="Open sidebar"
      onClick={compact.onOpenSidebar}
    >
      <Icon.Layout className="size-[18px]" />
    </Button>
  )
}

function CompactPageHeader({
  title,
  children,
}: {
  title: ReactNode
  children: ReactNode
}) {
  const actions = Children.toArray(children)
  const heading = useRef<HTMLHeadingElement>(null)
  const [name, setName] = useState('View')
  useLayoutEffect(() => {
    const text = heading.current?.textContent?.trim()
    if (text && text !== name) setName(text)
  })
  return (
    <header
      data-crm-region="page-header"
      className="flex min-h-12 shrink-0 items-center gap-1 border-b border-separator px-2"
    >
      <CompactSidebarButton />
      <h1
        ref={heading}
        className="min-w-0 flex-1 truncate px-1 text-sm font-medium text-ink"
      >
        {title}
      </h1>
      <div ref={offerSlot} className="flex shrink-0 items-center" />
      {actions.length > 0 && (
        <Popover>
          <PopoverTrigger
            render={
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0"
                aria-label={`${name} actions`}
              />
            }
          >
            <Ellipsis aria-hidden className="size-4" />
          </PopoverTrigger>
          <PopoverPopup align="end">
            <div className="flex flex-col items-stretch gap-1">{actions}</div>
          </PopoverPopup>
        </Popover>
      )}
    </header>
  )
}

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
  const compact = use(CompactHeaderContext)
  if (compact && Heading === 'h1')
    return <CompactPageHeader title={title}>{children}</CompactPageHeader>
  return (
    <header
      data-crm-region="page-header"
      className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-separator px-3 py-1"
    >
      <span className="flex shrink-0 text-ink-muted [&>svg]:size-4">
        {icon}
      </span>
      <Heading className="min-w-32 flex-1 truncate text-sm font-medium text-ink">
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
  const compact = use(CompactHeaderContext)
  const slot = useTitleRow((s) => s.slot)
  // A phone has one header row, and the title in it already names the view.
  if (compact && slot)
    return createPortal(
      <div
        data-crm-region="view-bar"
        className="flex items-center gap-0.5 text-[13px]"
      >
        {count !== undefined && count !== null && (
          <span className="text-ink-muted tabular-nums">{count}</span>
        )}
        {children}
      </div>,
      slot,
    )
  return (
    <div
      data-crm-region="view-bar"
      className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-separator px-3 py-1 text-[13px]"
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
  /**
   * Keeps its own column where the table does not fit, as the first and the
   * pinned ones do; every other goes on a second line under the first.
   */
  stays?: boolean
  /**
   * Under the first column, says its label on screen: beside the others, or on
   * a line of its own.
   */
  narrow?: 'inline' | 'line'
}

export interface ListFilter<T> {
  label: string
  keeps: (row: T) => boolean
}

export interface ListGroup<T> {
  title: string
  rows: readonly T[]
}

const CELL =
  'h-[34px] border-s border-separator px-2 py-0.5 align-middle text-ink'
const HEAD =
  'h-8 border-s border-separator bg-background px-2 text-start font-medium text-ink-muted'
/** A click on something that does its own thing does not also open the row. */
const OWN_CLICK =
  'button, a, input, label, select, textarea, [role="checkbox"], [role="menu"]'
/** A column held at the right edge while the others scroll under it. */
const PINNED = 'sticky right-0'

const columnHelper = createAppColumnHelper<never>()
const NUMBER = new Intl.NumberFormat('en-US')

interface Marking {
  selected: ReadonlySet<string>
  onChange: (next: Set<string>) => void
}

/** The box that narrows the rows by what is typed into it. */
function SearchBox({
  label,
  text,
  onText,
}: {
  label: string
  text: string
  onText: (next: string) => void
}) {
  const [searching, setSearching] = useState(false)
  const clear = () => {
    onText('')
    setSearching(false)
  }
  if (!searching && !text)
    return (
      <Button size="xs" variant="ghost" onClick={() => setSearching(true)}>
        Search
      </Button>
    )
  return (
    <span className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-control bg-background ps-2 pe-1 focus-within:outline-2 focus-within:outline-focus">
      <Search aria-hidden className="size-3.5 text-ink-muted" />
      <input
        autoFocus={searching}
        value={text}
        aria-label={`Search ${label}`}
        placeholder={`Search ${label}`}
        onChange={(event) => onText(event.target.value)}
        onBlur={() => setSearching(false)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          clear()
        }}
        className="w-40 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-faint"
      />
      <button
        type="button"
        aria-label="Clear search"
        onClick={clear}
        className="flex size-5 items-center justify-center rounded-sm text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  )
}

const barButton = (name: string) => (
  <Button size="xs" variant="ghost">
    {name}
  </Button>
)

function FilterMenu({
  labels,
  value,
  onChange,
}: {
  labels: readonly string[]
  value: number
  onChange: (next: number) => void
}) {
  return (
    <Menu>
      <MenuTrigger render={barButton('Filter')} />
      <MenuPopup align="end">
        <MenuRadioGroup
          value={value}
          onValueChange={(next) => onChange(next as number)}
        >
          {labels.map((label, at) => (
            <MenuRadioItem key={label} value={at}>
              {label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  )
}

type Sorting = { id: string; desc: boolean } | undefined

function SortMenu<T>({
  columns,
  sort,
  onSort,
}: {
  columns: readonly ListColumn<T>[]
  sort: Sorting
  onSort: (next: Sorting) => void
}) {
  const value = sort ? `${sort.id}:${sort.desc ? 'desc' : 'asc'}` : ''
  return (
    <Menu>
      <MenuTrigger render={barButton('Sort')} />
      <MenuPopup align="end">
        <MenuRadioGroup
          value={value}
          onValueChange={(next) => {
            const [id, way] = String(next).split(':')
            onSort(id ? { id, desc: way === 'desc' } : undefined)
          }}
        >
          <MenuRadioItem value="">As listed</MenuRadioItem>
          {columns
            .filter((column) => column.sort)
            .flatMap((column) =>
              (['asc', 'desc'] as const).map((way) => (
                <MenuRadioItem
                  key={`${column.key}:${way}`}
                  value={`${column.key}:${way}`}
                >
                  {column.label}, {way === 'asc' ? 'ascending' : 'descending'}
                </MenuRadioItem>
              )),
            )}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  )
}

function OptionsMenu<T>({
  columns,
  hidden,
  onShow,
  children,
}: {
  columns: readonly ListColumn<T>[]
  hidden: Readonly<Record<string, boolean>>
  onShow: (key: string, shown: boolean) => void
  /** The view's own items, under the columns. */
  children?: ReactNode
}) {
  return (
    <Menu>
      <MenuTrigger render={barButton('Options')} />
      <MenuPopup align="end" className="w-60">
        <MenuGroup>
          <MenuGroupLabel>Columns</MenuGroupLabel>
          {/* The first column names the record, so it always shows. */}
          {columns.slice(1).map((column) => (
            <MenuCheckboxItem
              key={column.key}
              closeOnClick={false}
              checked={hidden[column.key] !== false}
              onCheckedChange={(on) => onShow(column.key, on)}
            >
              {column.label}
            </MenuCheckboxItem>
          ))}
        </MenuGroup>
        {children && <MenuSeparator />}
        {children}
      </MenuPopup>
    </Menu>
  )
}

/** A column's sort, as a screen reader hears it on the header. */
const ariaSort = (sort: Sorting, key: string) => {
  if (sort?.id !== key) return undefined
  return sort.desc ? 'descending' : 'ascending'
}

/** The first cell has no rule before it, unless a checkbox column does. */
const edge = (at: number, marking: Marking | undefined) =>
  at === 0 && !marking && 'border-s-0'

function MarkAll({
  label,
  ids,
  marking,
}: {
  label: string
  ids: readonly string[]
  marking: Marking
}) {
  const marked = ids.filter((id) => marking.selected.has(id)).length
  return (
    <th className="h-8 bg-background text-center">
      <Checkbox
        aria-label={`Select all ${label}`}
        checked={ids.length > 0 && marked === ids.length}
        indeterminate={marked > 0 && marked < ids.length}
        disabled={!ids.length}
        onCheckedChange={(on) =>
          marking.onChange(new Set(on === true ? ids : []))
        }
      />
    </th>
  )
}

function ColumnHead<T>({
  column,
  at,
  sort,
  marking,
}: {
  column: ListColumn<T>
  at: number
  sort: Sorting
  marking: Marking | undefined
}) {
  return (
    <th
      scope="col"
      aria-sort={ariaSort(sort, column.key)}
      className={cn(HEAD, edge(at, marking), column.pinned && PINNED)}
    >
      <span className="flex items-center gap-1.5">
        <column.icon aria-hidden className="size-3.5 shrink-0" />
        <span className={column.quiet ? 'sr-only' : 'min-w-0 truncate'}>
          {column.label}
        </span>
      </span>
    </th>
  )
}

function MarkOne({
  id,
  label,
  marking,
}: {
  id: string
  label: string
  marking: Marking
}) {
  return (
    <td className="h-[34px] text-center align-middle">
      <Checkbox
        aria-label={`Select ${label}`}
        checked={marking.selected.has(id)}
        onCheckedChange={(on) => {
          const next = new Set(marking.selected)
          if (on === true) next.add(id)
          else next.delete(id)
          marking.onChange(next)
        }}
      />
    </td>
  )
}

interface Drawing<T> {
  columns: readonly ListColumn<T>[]
  rowId: (row: T) => string
  rowLabel: (row: T) => string
  openId: string | undefined
  onOpen: ((row: T) => void) | undefined
  marking: Marking | undefined
  selectable?: (row: T) => boolean
  /** Columns written under the first, where the table does not fit. */
  folded: readonly ListColumn<T>[]
}

function Cell<T>({
  column,
  row,
  lit,
  className,
}: {
  column: ListColumn<T>
  row: T
  /** The row is open or marked, which a pinned cell has to paint itself. */
  lit: boolean
  className: string
}) {
  const pinned =
    column.pinned && cn(PINNED, lit ? 'bg-selected' : 'bg-background')
  return <td className={cn(className, pinned)}>{column.cell(row)}</td>
}

/** The first cell of a narrow table: its own value, then everything folded in. */
/** One folded column of a row, unless it has nothing for this one. */
function FoldedValue<T>({ column, row }: { column: ListColumn<T>; row: T }) {
  const value = column.cell(row)
  if (value === null || value === undefined || value === false) return null
  return (
    <span
      className={cn(
        'min-w-0 max-w-full',
        column.narrow === 'line' && 'basis-full',
      )}
    >
      <span
        data-folded-label=""
        className={column.narrow ? undefined : 'sr-only'}
      >
        {column.label}:{' '}
      </span>
      {value}
    </span>
  )
}

function Folded<T>({
  main,
  folded,
  row,
}: {
  main: ListColumn<T>
  folded: readonly ListColumn<T>[]
  row: T
}) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5 py-1">
      {main.cell(row)}
      {folded.length > 0 && (
        <span className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
          {folded.map((column) => (
            <FoldedValue key={column.key} column={column} row={row} />
          ))}
        </span>
      )}
    </span>
  )
}

function RowCells<T>({
  row,
  drawing,
  lit,
}: {
  row: T
  drawing: Drawing<T>
  lit: boolean
}) {
  const { columns, folded, marking } = drawing
  return columns.map((column, at) =>
    at === 0 && folded.length > 0 ? (
      <td key={column.key} className={cn(CELL, edge(at, marking))}>
        <Folded main={column} folded={folded} row={row} />
      </td>
    ) : (
      <Cell
        key={column.key}
        column={column}
        row={row}
        lit={lit}
        className={cn(CELL, edge(at, marking))}
      />
    ),
  )
}

function Row<T>({ row, drawing }: { row: T; drawing: Drawing<T> }) {
  const { rowId, rowLabel, openId, onOpen, marking } = drawing
  const id = rowId(row)
  const open = id === openId
  const lit = open || marking?.selected.has(id) === true
  return (
    <tr
      data-focus-key={`row:${id}`}
      aria-current={open ? 'true' : undefined}
      onClick={(event) => {
        const target = event.target as HTMLElement
        // A dialog opened from a cell bubbles here though it is drawn elsewhere.
        if (!event.currentTarget.contains(target)) return
        if (!target.closest(OWN_CLICK)) onOpen?.(row)
      }}
      className={cn(
        'border-b border-separator',
        lit ? 'bg-selected' : 'hover:bg-hover',
      )}
    >
      {marking &&
        (drawing.selectable?.(row) === false ? (
          <td />
        ) : (
          <MarkOne id={id} label={rowLabel(row)} marking={marking} />
        ))}
      <RowCells row={row} drawing={drawing} lit={lit} />
    </tr>
  )
}

/** The rows as one body, or one body under a heading for each group. */
function Bodies<T>({
  rows,
  groups,
  drawing,
}: {
  rows: readonly T[]
  groups: readonly ListGroup<T>[] | undefined
  drawing: Drawing<T>
}) {
  const lines = (list: readonly T[]) =>
    list.map((row) => (
      <Row key={drawing.rowId(row)} row={row} drawing={drawing} />
    ))
  if (!groups) return <tbody>{lines(rows)}</tbody>
  const span = drawing.columns.length + (drawing.marking ? 1 : 0)
  return groups.map((group) => {
    const members = new Set(group.rows)
    const inGroup = rows.filter((row) => members.has(row))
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
        {lines(inGroup)}
      </tbody>
    )
  })
}

const widthOf = <T,>(
  columns: readonly ListColumn<T>[],
  marking: Marking | undefined,
) => columns.reduce((sum, column) => sum + column.width, 0) + (marking ? 32 : 0)

/** The widest a kept column is once the table has had to fold. */
const NARROW_COLUMN = 110

const narrowWidth = <T,>(column: ListColumn<T>, at: number) =>
  at === 0 ? undefined : Math.min(column.width, NARROW_COLUMN)

/** The width the table has to be drawn in; unknown until it is on screen. */
function usePaneWidth() {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!node) return
    const read = () => setWidth(node.clientWidth)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])
  return [setNode, width] as const
}

/** The columns drawn and those folded under the first, for the width there is. */
function fold<T>(
  columns: readonly ListColumn<T>[],
  marking: Marking | undefined,
  pane: number,
) {
  if (!pane || pane >= widthOf(columns, marking)) return { columns, folded: [] }
  const keeps = (column: ListColumn<T>, at: number) =>
    at === 0 || column.pinned || column.stays
  return {
    columns: columns.filter(keeps),
    folded: columns.filter((column, at) => !keeps(column, at)),
  }
}

function Grid<T>({
  label,
  rows,
  groups,
  sort,
  drawing,
}: {
  label: string
  rows: readonly T[]
  groups: readonly ListGroup<T>[] | undefined
  sort: Sorting
  drawing: Drawing<T>
}) {
  const { columns, marking } = drawing
  const folded = drawing.folded.length > 0
  return (
    <table
      aria-label={label}
      className="w-full table-fixed border-collapse"
      style={{ minWidth: folded ? undefined : widthOf(columns, marking) }}
    >
      <colgroup>
        {marking && <col style={{ width: 32 }} />}
        {columns.map((column, at) => (
          <col
            key={column.key}
            // Folded, the first takes what the others leave.
            style={{
              width: folded ? narrowWidth(column, at) : column.width,
            }}
          />
        ))}
      </colgroup>
      <thead className="sticky top-0 z-10">
        <tr className="border-b border-separator">
          {marking && (
            <MarkAll
              label={label}
              ids={rows
                .filter((row) => drawing.selectable?.(row) !== false)
                .map(drawing.rowId)}
              marking={marking}
            />
          )}
          {columns.map((column, at) => (
            <ColumnHead
              key={column.key}
              column={column}
              at={at}
              sort={sort}
              marking={marking}
            />
          ))}
        </tr>
      </thead>
      <Bodies rows={rows} groups={groups} drawing={drawing} />
    </table>
  )
}

/** What a column is to the table: what it sorts and searches by. */
const accessors = <T,>(columns: readonly ListColumn<T>[]) =>
  columnHelper.columns(
    columns.map((column) => {
      const read = column.sort ?? column.text
      return columnHelper.accessor((row) => (read ? read(row) : ''), {
        id: column.key,
        header: column.label,
        enableSorting: Boolean(column.sort),
      })
    }),
  )

/** The rows the filter keeps, of the groups or of the list. */
function useKept<T>(
  rows: readonly T[] | undefined,
  groups: readonly ListGroup<T>[] | undefined,
  keeps: ((row: T) => boolean) | undefined,
) {
  const all = useMemo(
    () => (groups ? groups.flatMap((group) => group.rows) : (rows ?? [])),
    [groups, rows],
  )
  const kept = useMemo(
    () => (keeps ? all.filter(keeps) : [...all]) as never[],
    [all, keeps],
  )
  return { total: all.length, kept }
}

/** The table, or why it has no rows: none at all, or none that match. */
function Rows<T>({
  total,
  empty,
  ...grid
}: Parameters<typeof Grid<T>>[0] & { total: number; empty: ReactNode }) {
  if (total === 0) return empty
  return (
    <>
      <Grid {...grid} />
      {grid.rows.length === 0 && (
        <p className="px-3 py-3 text-ink-muted">No {grid.label} match.</p>
      )}
    </>
  )
}

/** The app's table over the kept rows: sorting, the search and hidden columns. */
function useListModel<T>(
  columns: readonly ListColumn<T>[],
  rowId: (row: T) => string,
  data: never[],
  text: string,
) {
  return useAppTable({
    columns: useMemo(() => accessors(columns), [columns]),
    data,
    getRowId: (row) => rowId(row as T),
    globalFilterFn: (row, columnId, needle) => {
      const read = columns.find((item) => item.key === columnId)?.text
      const value = read ? read(row.original) : row.getValue(columnId)
      return String(value).toLowerCase().includes(String(needle))
    },
    initialState: {
      pagination: { pageIndex: 0, pageSize: Number.MAX_SAFE_INTEGER },
    },
    state: { globalFilter: text.trim().toLowerCase() },
  })
}

const markingOf = (
  selected: ReadonlySet<string> | undefined,
  onChange: ((next: Set<string>) => void) | undefined,
): Marking | undefined =>
  selected && onChange ? { selected, onChange } : undefined

/**
 * A view bar and a record table. With `groups`, each group is drawn under its
 * own heading row, sorted and searched within itself.
 */
/** The search box's text: the source's own, else a filter over these rows. */
function useSearchText(search?: {
  text: string
  onText: (next: string) => void
}) {
  const [typed, setTyped] = useState('')
  return search
    ? { ...search, filter: '' }
    : { text: typed, onText: setTyped, filter: typed }
}

export function ListTable<T>({
  label,
  more,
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
  selectable,
  actions,
  options,
  empty,
  search,
}: {
  /** The plural the view is of: "sources". */
  label: string
  /** Some rows were not read, so the count is at least this. */
  more?: boolean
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
  /** Which rows can be marked; every one when unsaid. */
  selectable?: (row: T) => boolean
  /** What acts on the marked rows, in the view bar. */
  actions?: ReactNode
  /** More items for the Options menu. */
  options?: ReactNode
  /** Said under the view bar when there are no rows to draw. */
  empty?: ReactNode
  /** Rows searched by their source: what is typed goes there, not to a filter here. */
  search?: { text: string; onText: (next: string) => void }
}) {
  const [filter, setFilter] = useState(0)
  const find = useSearchText(search)
  const chosen = filters?.[filter]
  const { total, kept } = useKept(rows, groups, chosen?.keeps)
  const table = useListModel(columns, rowId, kept, find.filter)
  const hidden = table.state.columnVisibility
  const sort: Sorting = table.state.sorting[0]
  const drawn = table.getRowModel().rows.map((row) => row.original as T)
  const [paneRef, pane] = usePaneWidth()
  const marking = markingOf(selected, onSelectedChange)
  const drawing: Drawing<T> = {
    ...fold(
      columns.filter((column) => hidden[column.key] !== false),
      marking,
      pane,
    ),
    rowId,
    rowLabel,
    openId,
    onOpen,
    marking,
    selectable,
  }

  return (
    <>
      <ViewBar
        name={chosen ? chosen.label : `All ${label}`}
        count={`${NUMBER.format(drawn.length)}${more ? '+' : ''}`}
      >
        <span className="min-w-2 flex-1" />
        {actions}
        <SearchBox label={label} text={find.text} onText={find.onText} />
        {filters && (
          <FilterMenu
            labels={filters.map((item) => item.label)}
            value={filter}
            onChange={setFilter}
          />
        )}
        <SortMenu
          columns={columns}
          sort={sort}
          onSort={(next) => table.setSorting(next ? [next] : [])}
        />
        <OptionsMenu
          columns={columns}
          hidden={hidden}
          onShow={(key, shown) => table.getColumn(key)?.toggleVisibility(shown)}
        >
          {options}
        </OptionsMenu>
      </ViewBar>

      <div ref={paneRef} className="min-h-0 flex-1 overflow-auto text-[13px]">
        <Rows
          label={label}
          total={total}
          empty={empty}
          rows={drawn}
          groups={groups}
          sort={sort}
          drawing={drawing}
        />
      </div>
    </>
  )
}
