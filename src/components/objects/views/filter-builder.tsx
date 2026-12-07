// SOURCING: the owner's filter model in lib/objects/views (FilterGroup) built with the platform's controls (./controls) inside coss Popover; the operators by field type and the relative date values come from ./query, so what is built here is what runs there and what the view saves. NP-QUERY-01, NP-QUERY-07
import { useDeferredValue, useState } from 'react'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { Icon } from '@/components/icons'
import { ItemSearch } from '@/components/notes/note-picker'
import { Button } from '@/components/ui/button'
import { useClassRegistry } from '@/lib/objects/register'
import { useEveryObject } from '@/lib/objects/scoped'
import { THIS_OBJECT, isThisObject } from '@/lib/objects/views'
import type {
  FilterCondition,
  FilterGroup,
  FilterOperator,
} from '@/lib/objects/views'
import { Pick, textField } from './controls'
import {
  OPERATORS,
  RELATIVE_CHOICES,
  emptyGroup,
  isRelativeDate,
  newCondition,
} from './query'
import type { ViewField } from './query'
import { cn } from '@/lib/utils'

const PICK_DATE = 'pick'

function DateValue({
  value,
  onChange,
}: {
  value: unknown
  onChange: (value: string) => void
}) {
  const relative = isRelativeDate(value)
  const mode = relative ? String(value) : PICK_DATE
  return (
    <span className="flex items-center gap-1">
      <Pick
        label="Date"
        value={mode}
        onChange={(v) => onChange(v === PICK_DATE ? '' : v)}
      >
        <option value={PICK_DATE}>A date</option>
        {RELATIVE_CHOICES.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </Pick>
      {!relative && (
        <input
          type="date"
          aria-label="Day"
          value={typeof value === 'string' ? value.slice(0, 10) : ''}
          onChange={(event) => onChange(event.target.value)}
          className={textField}
        />
      )}
    </span>
  )
}

/** The id a link filter holds for an object: its note, record or reference. */
const objectId = (entry: {
  documentId?: string
  record?: { id: string }
  ref: string
}) => entry.documentId ?? entry.record?.id ?? entry.ref

/** An object picked by name, kept by its id (NP-QUERY-05). */
function ObjectChoice({
  value,
  onChange,
}: {
  value: string
  onChange: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const { registry } = useClassRegistry()
  const objects = useEveryObject(
    registry,
    useDeferredValue(search),
    'title',
    true,
  )
  const named = objects.entries.find((e) => objectId(e) === value)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button size="sm" variant="outline" aria-label="Linked object" />
        }
      >
        {named?.title ?? (value || 'Choose')}
      </PopoverTrigger>
      <PopoverPopup align="start" className="w-72">
        <ItemSearch
          placeholder="Find an object"
          items={objects.entries}
          itemKey={(entry) => entry.ref}
          itemLabel={(entry) => entry.title}
          ItemIcon={Icon.Link}
          empty={objects.isPending ? 'Searching…' : 'No objects match.'}
          query={search}
          onQueryChange={setSearch}
          onPick={(entry) => {
            onChange(objectId(entry))
            setOpen(false)
          }}
        />
      </PopoverPopup>
    </Popover>
  )
}

/** NP-QUERY-05, 06: an object picked, or the object the query is embedded in. */
function ObjectValue({
  value,
  onChange,
}: {
  value: unknown
  onChange: (value: unknown) => void
}) {
  const host = isThisObject(value)
  return (
    <span className="flex items-center gap-1">
      <Pick
        label="Object"
        value={host ? 'this' : 'pick'}
        onChange={(v) => onChange(v === 'this' ? THIS_OBJECT : '')}
      >
        <option value="pick">An object</option>
        <option value="this">This object</option>
      </Pick>
      {!host && (
        <ObjectChoice
          value={typeof value === 'string' ? value : ''}
          onChange={onChange}
        />
      )}
    </span>
  )
}

function Value({
  field,
  condition,
  onChange,
}: {
  field: ViewField
  condition: FilterCondition
  onChange: (value: unknown) => void
}) {
  const takes = OPERATORS[field.kind].find(
    (o) => o.op === condition.op,
  )?.takesValue
  if (!takes) return null
  if (field.kind === 'link' || field.kind === 'relation')
    return <ObjectValue value={condition.value} onChange={onChange} />
  if (field.kind === 'date')
    return <DateValue value={condition.value} onChange={onChange} />
  if (field.options)
    return (
      <Pick
        label="Value"
        value={String(
          (condition.op === 'in'
            ? [condition.value].flat()[0]
            : condition.value) ?? '',
        )}
        onChange={(v) => onChange(condition.op === 'in' ? [v] : v)}
      >
        <option value="" />
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </Pick>
    )
  return (
    <input
      type={field.kind === 'number' ? 'number' : 'text'}
      aria-label="Value"
      value={String(condition.value ?? '')}
      onChange={(event) =>
        onChange(
          field.kind === 'number' && event.target.value !== ''
            ? Number(event.target.value)
            : event.target.value,
        )
      }
      className={cn(textField, 'w-32')}
    />
  )
}

function Row({
  fields,
  condition,
  onChange,
  onRemove,
}: {
  fields: readonly ViewField[]
  condition: FilterCondition
  onChange: (next: FilterCondition) => void
  onRemove: () => void
}) {
  const field = fields.find((f) => f.key === condition.field) ?? fields[0]!
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Pick
        label="Property"
        value={field.key}
        onChange={(key) => {
          const next = fields.find((f) => f.key === key)!
          onChange(newCondition(next))
        }}
      >
        {fields.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
      </Pick>
      <Pick
        label="Operator"
        value={condition.op}
        onChange={(op) =>
          onChange({ ...condition, op: op as FilterOperator, value: undefined })
        }
      >
        {OPERATORS[field.kind].map((o) => (
          <option key={o.op} value={o.op}>
            {o.label}
          </option>
        ))}
      </Pick>
      <Value
        field={field}
        condition={condition}
        onChange={(value) => onChange({ ...condition, value })}
      />
      <button
        type="button"
        aria-label="Remove filter"
        onClick={onRemove}
        className="flex size-7 items-center justify-center rounded-md text-ink-muted outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
      >
        <Icon.Close className="size-3.5" />
      </button>
    </div>
  )
}

function Group({
  fields,
  group,
  onChange,
  onRemove,
}: {
  fields: readonly ViewField[]
  group: FilterGroup
  onChange: (next: FilterGroup) => void
  onRemove?: () => void
}) {
  const set = (items: FilterGroup['items']) => onChange({ ...group, items })
  return (
    <div
      role="group"
      aria-label={group.op === 'and' ? 'All of' : 'Any of'}
      className={cn(
        'flex flex-col gap-2',
        onRemove && 'rounded-lg border border-separator p-2',
      )}
    >
      <div className="flex items-center gap-2 text-sm text-ink-muted">
        <span>Match</span>
        <Pick
          label="Match"
          value={group.op}
          onChange={(op) => onChange({ ...group, op: op as 'and' | 'or' })}
        >
          <option value="and">all</option>
          <option value="or">any</option>
        </Pick>
        <span>of these</span>
        {onRemove && (
          <button
            type="button"
            aria-label="Remove group"
            onClick={onRemove}
            className="ms-auto flex size-7 items-center justify-center rounded-md outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Icon.Close className="size-3.5" />
          </button>
        )}
      </div>
      {group.items.map((item, index) =>
        item.kind === 'group' ? (
          <Group
            key={index}
            fields={fields}
            group={item}
            onChange={(next) =>
              set(group.items.map((x, i) => (i === index ? next : x)))
            }
            onRemove={() => set(group.items.filter((_, i) => i !== index))}
          />
        ) : (
          <Row
            key={index}
            fields={fields}
            condition={item}
            onChange={(next) =>
              set(group.items.map((x, i) => (i === index ? next : x)))
            }
            onRemove={() => set(group.items.filter((_, i) => i !== index))}
          />
        ),
      )}
      <div className="flex gap-1">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => set([...group.items, newCondition(fields[0]!)])}
        >
          <Icon.Add aria-hidden className="size-3.5" />
          Add filter
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            set([
              ...group.items,
              {
                ...emptyGroup(group.op === 'and' ? 'or' : 'and'),
                items: [newCondition(fields[0]!)],
              },
            ])
          }
        >
          Add group
        </Button>
      </div>
    </div>
  )
}

/** The filter of a view, built as AND and OR groups of conditions typed by their property. */
export function FilterBuilder({
  fields,
  value,
  onChange,
}: {
  fields: readonly ViewField[]
  value: FilterGroup | undefined
  onChange: (next: FilterGroup | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const count = value?.items.length ?? 0
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button size="sm" variant="ghost" aria-label="Filter" />}
      >
        <Icon.Filter aria-hidden className="size-4" />
        Filter
        {count > 0 && (
          <span className="text-xs text-ink-faint tabular-nums">{count}</span>
        )}
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-[min(34rem,90vw)]">
        <Group
          fields={fields}
          group={value ?? emptyGroup()}
          onChange={(next) => onChange(next.items.length ? next : undefined)}
        />
        {count > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="mt-2"
            onClick={() => onChange(undefined)}
          >
            Clear filter
          </Button>
        )}
      </PopoverPopup>
    </Popover>
  )
}
