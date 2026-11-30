// SOURCING: ui/button and ui/input for the bar's controls, the selection store (views/selection) and useBulk (views/bulk) for one batched request and one Undo; the platform <select> through views/controls for the pickers. NP-TYPE-06
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ObjectClass } from '@/lib/objects/classes'
import type { CollectionEntry } from '@/lib/objects/collections'
import type { ObjectEntry } from '@/lib/objects/library'
import { describeError } from '@/lib/theorem/client'
import { planBulk, useBulk } from './bulk'
import type { BulkOp } from './bulk'
import { Pick } from './controls'
import { viewField } from './query'
import { useSelection } from './selection'

type Step = 'set' | 'tag' | 'collection' | 'type' | 'delete'

/** The value of a chosen property, typed as the property is. */
function ValueInput({
  field,
  value,
  onChange,
}: {
  field: ReturnType<typeof viewField>
  value: string
  onChange: (value: string) => void
}) {
  if (field.kind === 'choice' && field.options)
    return (
      <Pick label="Value" value={value} onChange={onChange}>
        <option value="" />
        {field.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Pick>
    )
  if (field.kind === 'boolean')
    return (
      <Pick label="Value" value={value} onChange={onChange}>
        <option value="" />
        <option value="true">Yes</option>
        <option value="false">No</option>
      </Pick>
    )
  return (
    <Input
      aria-label="Value"
      type={
        field.kind === 'number'
          ? 'number'
          : field.kind === 'date'
            ? 'date'
            : 'text'
      }
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-8 w-40"
    />
  )
}

const typed = (kind: string, raw: string): unknown =>
  raw === ''
    ? null
    : kind === 'number'
      ? Number(raw)
      : kind === 'boolean'
        ? raw === 'true'
        : raw

/**
 * What can be done to the objects marked in the library: each action is one
 * request to Theorem, and the last one has one Undo.
 */
export function SelectionBar({
  entries,
  classes,
  collections,
  collectionClass,
  children,
}: {
  /** Every object the library knows, for resolving the marked refs. */
  entries: readonly ObjectEntry[]
  /** The classes a record can change to. */
  classes: readonly ObjectClass[]
  collections: readonly CollectionEntry[]
  collectionClass: ObjectClass | undefined
  /** More actions on the marked objects, after the bar's own. */
  children?: ReactNode
}) {
  const refs = useSelection((s) => s.refs)
  const clear = useSelection((s) => s.clear)
  const bulk = useBulk()
  const [step, setStep] = useState<Step>()
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const picked = useMemo(
    () => entries.filter((e) => refs.has(e.ref)),
    [entries, refs],
  )
  const records = picked.filter((e) => e.record && !e.cls.native)
  // The properties the marked records have in common with any of them: a set skips those without.
  const fields = useMemo(() => {
    const seen = new Map<string, ReturnType<typeof viewField>>()
    for (const e of records)
      for (const f of e.cls.type.fields)
        if (!f.system && f.key !== e.cls.type.label_identifier_field)
          seen.set(f.key, seen.get(f.key) ?? viewField(f))
    return [...seen.values()]
  }, [records])
  const field = fields.find((f) => f.key === key)

  if (!refs.size && !bulk.done) return null

  const run = async (op: BulkOp, summary: string) => {
    const plan = planBulk(picked, op)
    if (!plan.calls.length) return
    await bulk.run({ plan, summary })
    setStep(undefined)
    setKey('')
    setValue('')
    if (op.kind === 'delete' || op.kind === 'type') clear()
  }
  const noun = `${picked.length} ${picked.length === 1 ? 'object' : 'objects'}`
  const action = (id: Step, label: string, disabled = false) => (
    <Button
      size="sm"
      variant={step === id ? 'secondary' : 'ghost'}
      disabled={disabled || bulk.pending}
      onClick={() => setStep(step === id ? undefined : id)}
    >
      {label}
    </Button>
  )
  const targets = classes.filter(
    (c) => !c.native && !c.system && records.some((e) => e.cls.id !== c.id),
  )
  return (
    <div
      role="toolbar"
      aria-label="Selection"
      className="sticky bottom-3 z-10 mx-auto flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border border-separator bg-(--notes-pane) px-2.5 py-1.5 shadow-md"
    >
      {refs.size > 0 && (
        <>
          <span className="px-1 text-sm tabular-nums">{noun}</span>
          {action('set', 'Set property', !fields.length)}
          {action('tag', 'Add tag', !records.length)}
          {action('collection', 'Add to collection', !collections.length)}
          {action('type', 'Change type', !targets.length)}
          {action('delete', 'Delete', !records.length)}
          {children}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Clear selection"
            onClick={clear}
          >
            <Icon.Close aria-hidden className="size-4" />
          </Button>
        </>
      )}
      {step === 'set' && (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (field)
              void run(
                {
                  kind: 'set',
                  field: field.key,
                  value: typed(field.kind, value),
                },
                `Set ${field.label.toLowerCase()} on ${noun}`,
              )
          }}
        >
          <Pick
            label="Property"
            value={key}
            onChange={(next) => {
              setKey(next)
              setValue('')
            }}
          >
            <option value="" />
            {fields.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </Pick>
          {field && (
            <ValueInput field={field} value={value} onChange={setValue} />
          )}
          <Button size="sm" type="submit" disabled={!field || bulk.pending}>
            Apply
          </Button>
        </form>
      )}
      {step === 'tag' && (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (value.trim())
              void run(
                { kind: 'tag', tag: value },
                `Tagged ${noun} ${value.trim()}`,
              )
          }}
        >
          <Input
            autoFocus
            aria-label="Tag"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="h-8 w-36"
          />
          <Button
            size="sm"
            type="submit"
            disabled={!value.trim() || bulk.pending}
          >
            Apply
          </Button>
        </form>
      )}
      {step === 'collection' && collectionClass && (
        <Pick
          label="Collection"
          value=""
          onChange={(id) => {
            const target = collections.find((c) => c.id === id)
            if (target)
              void run(
                {
                  kind: 'collection',
                  collection: {
                    id: target.id,
                    members: target.members,
                    typeId: collectionClass.id,
                    label: collectionClass.type.node_label,
                  },
                },
                `Added ${noun} to ${target.name}`,
              )
          }}
        >
          <option value="" />
          {collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Pick>
      )}
      {step === 'type' && (
        <Pick
          label="Type"
          value=""
          onChange={(id) => {
            const to = classes.find((c) => c.id === id)
            if (to)
              void run(
                {
                  kind: 'type',
                  to: {
                    typeId: to.id,
                    label: to.type.node_label,
                    fields: to.type.fields.map((f) => f.key),
                  },
                },
                `Changed ${noun} to ${to.plural.toLowerCase()}`,
              )
          }}
        >
          <option value="" />
          {targets.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Pick>
      )}
      {step === 'delete' && (
        <Button
          size="sm"
          variant="destructive"
          disabled={bulk.pending}
          onClick={() =>
            void run({ kind: 'delete' }, `Deleted ${records.length} objects`)
          }
        >
          Delete {records.length}
        </Button>
      )}
      {bulk.done && (
        <span role="status" className="flex items-center gap-1.5 ps-1 text-sm">
          <span className="text-ink-muted">{bulk.done.summary}</span>
          {bulk.done.inverse && (
            <Button
              size="sm"
              variant="ghost"
              disabled={bulk.pending}
              onClick={bulk.undo}
            >
              <Icon.Undo aria-hidden className="size-4" />
              Undo
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Dismiss"
            onClick={bulk.dismiss}
          >
            <Icon.Close aria-hidden className="size-4" />
          </Button>
        </span>
      )}
      {bulk.error != null && (
        <p role="alert" className="text-sm wrap-anywhere text-error-ink">
          {describeError(bulk.error)}
        </p>
      )}
    </div>
  )
}
