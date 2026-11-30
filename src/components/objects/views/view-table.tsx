// SOURCING: TanStack Table v9 through the app's kit hook (components/data-table/table-hook: column sizing and resizing, as the CRM's table uses it) for the Table layout; @dnd-kit/sortable for manual row order and for the column list in the settings (as organize and the class navigator sort rows); the register's FieldDisplay for each cell. Rows are not virtualized: a Table view is read whole, as grouping and manual order need. NP-QUERY-09
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useMemo } from 'react'
import type { ReactNode } from 'react'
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
import { FieldDisplay } from '@/components/records/fields'
import type { FieldSpec } from '@/components/records/contract'
import { displayHint } from '@/components/records/model'
import { Button } from '@/components/ui/button'
import { ClassIcon } from '../class-icon'
import type { ObjectEntry } from '@/lib/objects/library'
import { ORIGIN_SHORT } from '@/lib/objects/library'
import { cn } from '@/lib/utils'
import { useSelection } from './selection'
import { dayOf, valueOf } from './query'
import type { ViewField } from './query'
import type { ObjectGroup } from './grouping'
import type { SummaryValue } from '@/lib/theorem/notes-index/queries'

const ALL_ROWS = { pageIndex: 0, pageSize: Number.MAX_SAFE_INTEGER }
const helper = createAppColumnHelper<ObjectEntry>()
const TITLE_WIDTH = 280
const DEFAULT_WIDTH = 160

type Model = Parameters<typeof FieldDisplay>[0]['model']

/** A computed column's key in a view's columns: `formula:<name>`. */
export const FORMULA = 'formula:'

const display = (value: unknown) =>
  value === undefined || value === null ? '' : String(value)

const SUMMARY_LABEL: Record<SummaryValue['fn'], string> = {
  sum: 'Sum',
  avg: 'Average',
  min: 'Min',
  max: 'Max',
  count: 'Count',
  count_empty: 'Empty',
}

/** A summary names a computed column by its name, a property by its key. */
const columnName = (key: string) =>
  key.startsWith(FORMULA) ? key.slice(FORMULA.length) : key

/** A cell for a property the class does not declare: the times, the type. */
const plain = (entry: ObjectEntry, key: string) => {
  const value = valueOf(entry, key)
  return key === 'updated' || key === 'created'
    ? (dayOf(value) ?? '')
    : value == null
      ? ''
      : String(value)
}

export function SelectBox({
  entry,
  order,
}: {
  entry: ObjectEntry
  order: readonly string[]
}) {
  const on = useSelection((s) => s.refs.has(entry.ref))
  return (
    <input
      type="checkbox"
      aria-label={`Select ${entry.title}`}
      checked={on}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) =>
        (event.nativeEvent as MouseEvent).shiftKey
          ? useSelection.getState().range(entry.ref, order)
          : useSelection.getState().toggle(entry.ref)
      }
      className="size-3.5 accent-(--color-accent)"
    />
  )
}

function Row({
  entry,
  fieldKeys,
  fields,
  cls,
  model,
  widthOf,
  manual,
  order,
  computed,
  onOpen,
}: {
  entry: ObjectEntry
  /** NP-QUERY-08: this row's computed columns, as Theorem returned them. */
  computed?: Record<string, unknown>
  fieldKeys: readonly string[]
  fields: ReadonlyMap<string, FieldSpec>
  cls: ObjectEntry['cls'] | undefined
  model: Model
  widthOf: (key: string) => number
  manual: boolean
  order: readonly string[]
  onOpen: (entry: ObjectEntry, beside: boolean) => void
}) {
  const sortable = useSortable({ id: entry.ref, disabled: !manual })
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = sortable
  return (
    <tr
      ref={setNodeRef}
      data-object-ref={entry.ref}
      tabIndex={0}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onClick={(event) => onOpen(entry, event.metaKey || event.ctrlKey)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onOpen(entry, event.metaKey || event.ctrlKey)
      }}
      className={cn(
        'cursor-default outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
        isDragging && 'relative z-10 bg-raised opacity-80',
      )}
    >
      <td className="w-8 border-b border-separator px-2">
        {manual ? (
          <button
            type="button"
            aria-label={`Drag ${entry.title}`}
            onClick={(event) => event.stopPropagation()}
            {...attributes}
            {...listeners}
            className="flex size-5 cursor-grab items-center justify-center text-ink-faint outline-hidden focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Icon.Grip className="size-3.5" />
          </button>
        ) : (
          <SelectBox entry={entry} order={order} />
        )}
      </td>
      <td
        style={{ width: widthOf('title') }}
        className="truncate border-b border-separator px-2 py-2"
      >
        <span className="flex min-w-0 items-center gap-2">
          <ClassIcon cls={entry.cls} />
          <span className="truncate font-medium">{entry.title}</span>
        </span>
      </td>
      {fieldKeys.map((key) => {
        const field = fields.get(key)
        return (
          <td
            key={key}
            data-column={key}
            style={{ width: widthOf(key) }}
            className="truncate border-b border-separator px-2 py-2"
          >
            {key.startsWith(FORMULA) ? (
              display(computed?.[key.slice(FORMULA.length)])
            ) : key === 'class' ? (
              entry.cls.label
            ) : key === 'origin' ? (
              ORIGIN_SHORT[entry.origin]
            ) : field && entry.record && cls ? (
              <FieldDisplay
                row={entry.record}
                field={field}
                hint={displayHint(cls.type, key)}
                model={model}
              />
            ) : (
              plain(entry, key)
            )}
          </td>
        )
      })}
    </tr>
  )
}

/**
 * The Table layout: a title column and the view's visible properties, each
 * as wide as the person made it; rows can be dragged into a manual order.
 */
export function ViewTable({
  entries,
  groups,
  cls,
  columns,
  widths,
  onWidths,
  manual,
  onReorder,
  model,
  onOpen,
  renderGroup,
  computed,
  summaries,
}: {
  entries: ObjectEntry[]
  /** NP-QUERY-08: computed columns by object, from Theorem. */
  computed?: ReadonlyMap<string, Record<string, unknown>>
  /** NP-QUERY-08: footer figures, from Theorem. */
  summaries?: readonly SummaryValue[]
  /** The same rows in groups, each drawn under its header by `renderGroup`. */
  groups?: readonly ObjectGroup[]
  cls: ObjectEntry['cls'] | undefined
  /** The properties shown after the title, in order. */
  columns: readonly ViewField[]
  widths: Record<string, number> | undefined
  onWidths: (widths: Record<string, number>) => void
  manual: boolean
  onReorder: (order: string[]) => void
  model: Model
  onOpen: (entry: ObjectEntry, beside: boolean) => void
  renderGroup?: (group: ObjectGroup, body: ReactNode) => ReactNode
}) {
  const fieldKeys = useMemo(() => columns.map((c) => c.key), [columns])
  const specs = useMemo(
    () => new Map((cls?.type.fields ?? []).map((f) => [f.key, f])),
    [cls],
  )
  const tableColumns = useMemo(
    () =>
      helper.columns([
        helper.display({
          id: 'title',
          header: 'Title',
          size: TITLE_WIDTH,
          minSize: 120,
          enableHiding: false,
        }),
        ...columns.map((column) =>
          helper.display({
            id: column.key,
            header: column.label,
            size: DEFAULT_WIDTH,
            minSize: 60,
          }),
        ),
      ]),
    [columns],
  )
  const table = useAppTable({
    columns: tableColumns,
    data: entries,
    getRowId: (entry) => entry.ref,
    state: {
      columnOrder: ['title', ...fieldKeys],
      columnSizing: widths ?? {},
      pagination: ALL_ROWS,
    },
    onColumnSizingChange: (updater) =>
      onWidths(typeof updater === 'function' ? updater(widths ?? {}) : updater),
    autoResetPageIndex: false,
  })
  const widthOf = (key: string) =>
    table.getColumn(key)?.getSize() ?? DEFAULT_WIDTH
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )
  const refs = entries.map((e) => e.ref)
  const drop = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id)
      onReorder(
        arrayMove(
          refs,
          refs.indexOf(String(active.id)),
          refs.indexOf(String(over.id)),
        ),
      )
  }
  const headers = new Map(
    table.getFlatHeaders().map((h) => [h.column.id, h] as const),
  )
  const head = (
    <thead>
      <tr className="text-start text-xs text-ink-faint">
        <th className="w-8 border-b border-separator" />
        {['title', ...fieldKeys].map((key) => {
          const header = headers.get(key)
          return (
            <th
              key={key}
              style={{ width: widthOf(key) }}
              className="relative truncate border-b border-separator px-2 py-1.5 text-start font-normal"
            >
              {key === 'title'
                ? 'Title'
                : columns.find((c) => c.key === key)?.label}
              {header?.column.getCanResize() && (
                <div
                  role="separator"
                  aria-label={`Resize ${key}`}
                  onMouseDown={header.getResizeHandler()}
                  onTouchStart={header.getResizeHandler()}
                  onDoubleClick={() => header.column.resetSize()}
                  className={cn(
                    'absolute top-1/2 -right-0.5 z-10 h-5 w-[3px] -translate-y-1/2 cursor-e-resize touch-none rounded-md hover:bg-focus',
                    header.column.getIsResizing() && 'bg-focus',
                  )}
                />
              )}
            </th>
          )
        })}
      </tr>
    </thead>
  )
  const body = (rows: readonly ObjectEntry[]) => (
    <tbody>
      {rows.map((entry) => (
        <Row
          key={entry.ref}
          entry={entry}
          fieldKeys={fieldKeys}
          fields={specs}
          cls={cls}
          model={model}
          widthOf={widthOf}
          manual={manual}
          order={refs}
          computed={computed?.get(entry.ref)}
          onOpen={onOpen}
        />
      ))}
    </tbody>
  )
  const foot = summaries?.length ? (
    <tfoot>
      <tr className="text-xs text-ink-muted">
        <td className="w-8" />
        {['title', ...fieldKeys].map((key) => (
          <td key={key} data-summary={key} className="truncate px-2 py-1.5">
            {summaries
              .filter((s) =>
                key === 'title'
                  ? s.column === 'title'
                  : s.column === columnName(key),
              )
              .map((s) => `${SUMMARY_LABEL[s.fn]} ${display(s.value)}`)
              .join(' · ')}
          </td>
        ))}
      </tr>
    </tfoot>
  ) : null
  const frame = (rows: readonly ObjectEntry[], last = true) => (
    <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
      {head}
      {body(rows)}
      {last && !groups ? foot : null}
    </table>
  )
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={drop}
    >
      <SortableContext items={refs} strategy={verticalListSortingStrategy}>
        {groups && renderGroup
          ? groups.map((group) => (
              <div key={group.key}>
                {renderGroup(group, frame(group.entries))}
              </div>
            ))
          : frame(entries)}
      </SortableContext>
    </DndContext>
  )
}

function ColumnRow({
  field,
  shown,
  onToggle,
}: {
  field: ViewField
  shown: boolean
  onToggle: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: field.key, disabled: !shown })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className="flex items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-hover"
    >
      <button
        type="button"
        aria-label={`Move ${field.label}`}
        disabled={!shown}
        {...attributes}
        {...listeners}
        className="flex size-5 items-center justify-center text-ink-faint outline-hidden focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-30"
      >
        <Icon.Grip className="size-3.5" />
      </button>
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <input
          type="checkbox"
          checked={shown}
          onChange={onToggle}
          className="size-3.5 accent-(--color-accent)"
        />
        <span className="truncate">{field.label}</span>
      </label>
    </li>
  )
}

/**
 * Which properties a view shows and in what order, set by ticking them and
 * dragging them: the same list is the visible properties of a gallery or list.
 */
export function ColumnSettings({
  fields,
  visible,
  onChange,
}: {
  /** Every property the view could show, but the title. */
  fields: readonly ViewField[]
  visible: readonly string[]
  onChange: (visible: string[]) => void
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )
  const shown = visible.flatMap(
    (key) => fields.find((f) => f.key === key) ?? [],
  )
  const hidden = fields.filter((f) => !visible.includes(f.key))
  const list = [...shown, ...hidden]
  const drop = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const keys = shown.map((f) => f.key)
    const from = keys.indexOf(String(active.id))
    const to = keys.indexOf(String(over.id))
    if (from >= 0 && to >= 0) onChange(arrayMove(keys, from, to))
  }
  return (
    <Popover>
      <PopoverTrigger
        render={<Button size="sm" variant="ghost" aria-label="Properties" />}
      >
        <Icon.Eye aria-hidden className="size-4" />
        Properties
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-64">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={drop}
        >
          <SortableContext
            items={list.map((f) => f.key)}
            strategy={verticalListSortingStrategy}
          >
            <ul className="flex flex-col">
              {list.map((field) => {
                const on = visible.includes(field.key)
                return (
                  <ColumnRow
                    key={field.key}
                    field={field}
                    shown={on}
                    onToggle={() =>
                      onChange(
                        on
                          ? visible.filter((k) => k !== field.key)
                          : [...visible, field.key],
                      )
                    }
                  />
                )
              })}
            </ul>
          </SortableContext>
        </DndContext>
      </PopoverPopup>
    </Popover>
  )
}
