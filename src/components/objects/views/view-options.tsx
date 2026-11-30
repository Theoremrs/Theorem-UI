// SOURCING: coss Popover (as the filter builder), the platform pickers (./controls), ColumnSettings (./view-table) for the visible properties; every value is a LibraryQuery field, so what is set here is what the view saves and what ./query runs. NP-QUERY-02, NP-QUERY-07, NP-QUERY-09, NP-IO-04
import { useState } from 'react'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SUMMARY_FUNCTIONS } from '@/lib/objects/views'
import type {
  GroupBy,
  LibraryQuery,
  Summary,
  SummaryFn,
} from '@/lib/objects/views'
import { Pick } from './controls'
import type { ViewField } from './query'
import { ColumnSettings } from './view-table'

const STEPS = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
] as const

const Row = ({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) => (
  <div className="flex items-center justify-between gap-3">
    <span className="text-sm text-ink-muted">{label}</span>
    <div className="flex items-center gap-1.5">{children}</div>
  </div>
)

const FN_LABEL: Record<SummaryFn, string> = {
  sum: 'Sum',
  avg: 'Average',
  min: 'Min',
  max: 'Max',
  count: 'Count',
  count_empty: 'Count empty',
}

/** NP-QUERY-08: computed columns; Theorem evaluates what is written here. */
function FormulaSettings({
  value,
  onChange,
}: {
  value: NonNullable<LibraryQuery['formulas']>
  onChange: (next: NonNullable<LibraryQuery['formulas']>) => void
}) {
  const [name, setName] = useState('')
  const [formula, setFormula] = useState('')
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-ink-muted">Formulas</span>
      {value.map((f) => (
        <div key={f.name} className="flex items-center gap-2 text-sm">
          <span className="font-medium">{f.name}</span>
          <code className="min-w-0 flex-1 truncate text-ink-muted">
            {f.formula}
          </code>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Remove ${f.name}`}
            onClick={() => onChange(value.filter((x) => x.name !== f.name))}
          >
            <Icon.Close aria-hidden className="size-3.5" />
          </Button>
        </div>
      ))}
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          const n = name.trim()
          if (!n || !formula.trim() || value.some((f) => f.name === n)) return
          onChange([...value, { name: n, formula: formula.trim() }])
          setName('')
          setFormula('')
        }}
      >
        <Input
          aria-label="Formula name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="h-8 w-24"
        />
        <Input
          aria-label="Formula"
          value={formula}
          onChange={(event) => setFormula(event.target.value)}
          className="h-8 min-w-0 flex-1"
        />
        <Button
          size="sm"
          type="submit"
          disabled={!name.trim() || !formula.trim()}
        >
          Add formula
        </Button>
      </form>
    </div>
  )
}

/** NP-QUERY-08: footer figures over a column. */
function SummarySettings({
  columns,
  value,
  onChange,
}: {
  columns: readonly { key: string; label: string }[]
  value: Summary[]
  onChange: (next: Summary[]) => void
}) {
  const [column, setColumn] = useState('')
  const [fn, setFn] = useState<SummaryFn>('sum')
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-ink-muted">Footer</span>
      {value.map((s) => (
        <div
          key={`${s.column}:${s.fn}`}
          className="flex items-center gap-2 text-sm"
        >
          <span className="min-w-0 flex-1 truncate">
            {FN_LABEL[s.fn]} {s.column}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Remove ${FN_LABEL[s.fn]} ${s.column}`}
            onClick={() => onChange(value.filter((x) => x !== s))}
          >
            <Icon.Close aria-hidden className="size-3.5" />
          </Button>
        </div>
      ))}
      <div className="flex items-center gap-1.5">
        <Pick label="Summary of" value={column} onChange={setColumn}>
          <option value="" />
          {columns.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </Pick>
        <Pick
          label="Summary"
          value={fn}
          onChange={(next) => setFn(next as SummaryFn)}
        >
          {SUMMARY_FUNCTIONS.map((f) => (
            <option key={f} value={f}>
              {FN_LABEL[f]}
            </option>
          ))}
        </Pick>
        <Button
          size="sm"
          disabled={!column}
          onClick={() => {
            if (value.some((s) => s.column === column && s.fn === fn)) return
            onChange([...value, { column, fn }])
            setColumn('')
          }}
        >
          Add summary
        </Button>
      </div>
    </div>
  )
}

/**
 * How a view arranges what its filter lets through: grouping, order, how
 * many, which properties and, for a calendar, which date. Nothing here
 * changes the objects.
 */
export function ViewOptions({
  fields,
  query,
  visible,
  onChange,
  onExport,
}: {
  fields: readonly ViewField[]
  query: LibraryQuery
  /** The properties the view shows now: its own choice, else its class's. */
  visible: readonly string[]
  onChange: (patch: Partial<LibraryQuery>) => void
  onExport: () => void
}) {
  const groupable = fields.filter((f) => f.kind !== 'text' || f.virtual)
  const dates = fields.filter((f) => f.kind === 'date')
  const by = query.groupBy
  const groupField = fields.find((f) => f.key === by?.field)
  const setGroup = (next: Partial<GroupBy> | undefined) =>
    onChange({ groupBy: next ? ({ ...by, ...next } as GroupBy) : undefined })
  const propertyFields = fields.filter((f) => f.key !== 'title')
  return (
    <Popover>
      <PopoverTrigger
        render={<Button size="sm" variant="ghost" aria-label="View options" />}
      >
        <Icon.Settings aria-hidden className="size-4" />
        Options
      </PopoverTrigger>
      <PopoverPopup
        align="end"
        className="flex w-[min(24rem,90vw)] flex-col gap-3"
      >
        <Row label="Group by">
          <Pick
            label="Group by"
            value={by?.field ?? ''}
            onChange={(field) =>
              setGroup(
                field
                  ? { field, step: undefined, order: undefined }
                  : undefined,
              )
            }
          >
            <option value="" />
            {groupable.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </Pick>
          {groupField?.kind === 'date' && (
            <Pick
              label="Group dates by"
              value={String(by?.step ?? 'day')}
              onChange={(step) =>
                setGroup({
                  step: step as NonNullable<GroupBy['step']>,
                  order: undefined,
                })
              }
            >
              {STEPS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </Pick>
          )}
        </Row>
        <Row label="Sort by">
          <Pick
            label="Order"
            value={
              query.sort === 'property'
                ? `p:${query.orderBy?.field ?? ''}`
                : query.sort
            }
            onChange={(next) =>
              next.startsWith('p:')
                ? onChange({
                    sort: 'property',
                    orderBy: {
                      field: next.slice(2),
                      direction: query.orderBy?.direction ?? 'asc',
                    },
                  })
                : onChange({ sort: next as LibraryQuery['sort'] })
            }
          >
            <option value="updated">Last updated</option>
            <option value="created">Created</option>
            <option value="title">Title</option>
            <option value="manual">Manual</option>
            {fields
              .filter((f) => !f.virtual)
              .map((f) => (
                <option key={f.key} value={`p:${f.key}`}>
                  {f.label}
                </option>
              ))}
          </Pick>
          {query.sort === 'property' && query.orderBy && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={
                query.orderBy.direction === 'asc' ? 'Ascending' : 'Descending'
              }
              onClick={() =>
                onChange({
                  orderBy: {
                    ...query.orderBy!,
                    direction:
                      query.orderBy!.direction === 'asc' ? 'desc' : 'asc',
                  },
                })
              }
            >
              {query.orderBy.direction === 'asc' ? (
                <Icon.ArrowUp aria-hidden className="size-4" />
              ) : (
                <Icon.ArrowDown aria-hidden className="size-4" />
              )}
            </Button>
          )}
        </Row>
        <Row label="Limit">
          <Input
            type="number"
            min={1}
            aria-label="Limit"
            value={query.limit ?? ''}
            onChange={(event) =>
              onChange({ limit: Number(event.target.value) || undefined })
            }
            className="h-8 w-24"
          />
        </Row>
        {query.layout === 'calendar' && (
          <Row label="Date">
            <Pick
              label="Date property"
              value={query.dateField ?? dates[0]?.key ?? ''}
              onChange={(dateField) => onChange({ dateField })}
            >
              {dates.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </Pick>
          </Row>
        )}
        <Row label="Week starts on">
          <Pick
            label="Week starts on"
            value={String(query.weekStart ?? 1)}
            onChange={(day) => onChange({ weekStart: day === '0' ? 0 : 1 })}
          >
            <option value="1">Monday</option>
            <option value="0">Sunday</option>
          </Pick>
        </Row>
        <FormulaSettings
          value={query.formulas ?? []}
          onChange={(formulas) => onChange({ formulas })}
        />
        <SummarySettings
          columns={[
            ...propertyFields.map((f) => ({ key: f.key, label: f.label })),
            ...(query.formulas ?? []).map((f) => ({
              key: f.name,
              label: f.name,
            })),
          ]}
          value={query.summaries ?? []}
          onChange={(summaries) => onChange({ summaries })}
        />
        <div className="flex items-center justify-between gap-3">
          <ColumnSettings
            fields={propertyFields}
            visible={visible}
            onChange={(next) => onChange({ visible: next })}
          />
          <Button size="sm" variant="ghost" onClick={onExport}>
            <Icon.Download aria-hidden className="size-4" />
            Export CSV
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  )
}
