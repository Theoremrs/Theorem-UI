// SOURCING: the notes tools registry (notes-tools: a pane beside the document), the property catalog and rename routes (lib/theorem/notes-index/properties), @tanstack/react-query useMutation for the plan, apply and undo steps as class-migration.tsx runs its preview and apply, ui/button and ui/input, views/controls Pick for the type. The preview, apply and undo steps follow the class migration's; the plan itself is Theorem's (POST /properties/renames), not lib/objects/migration, which converts register records. NP-PROP-03
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Icon } from '@/components/icons'
import { Pick } from '@/components/objects/views/controls'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { describeError } from '@/lib/theorem/client'
import {
  PROPERTY_TYPES,
  applyPropertyRename,
  catalogKey,
  planPropertyRename,
  undoPropertyRename,
  useCatalog,
  useSetCatalogType,
} from '@/lib/theorem/notes-index/properties'
import type {
  CatalogEntry,
  PropertyType,
  RenamePlan,
  RenameReceipt,
} from '@/lib/theorem/notes-index/properties'

/** What the person did last, and the one Undo that puts it back. */
type Done =
  | { kind: 'rename'; from: string; to: string; receipt: RenameReceipt }
  | { kind: 'retype'; name: string; was: PropertyType; now: PropertyType }

function RenameRow({
  entry,
  onDone,
}: {
  entry: CatalogEntry
  onDone: (done: Done) => void
}) {
  const client = useQueryClient()
  const [to, setTo] = useState('')
  const [plan, setPlan] = useState<RenamePlan>()
  const preview = useMutation({
    mutationFn: () => planPropertyRename(entry.name, to.trim()),
    onSuccess: setPlan,
  })
  const apply = useMutation({
    mutationFn: (current: RenamePlan) =>
      applyPropertyRename(entry.name, to.trim(), current.planId),
    onSuccess: (receipt) => {
      onDone({ kind: 'rename', from: entry.name, to: to.trim(), receipt })
      setPlan(undefined)
      setTo('')
      void client.invalidateQueries({ queryKey: catalogKey })
    },
  })
  const error = preview.error ?? apply.error
  return (
    <div className="flex flex-col gap-1.5 ps-2">
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          if (to.trim() && to.trim() !== entry.name) preview.mutate()
        }}
      >
        <Input
          aria-label={`New name for ${entry.name}`}
          value={to}
          onChange={(event) => {
            setTo(event.target.value)
            setPlan(undefined)
          }}
          className="h-7 min-w-0 flex-1"
        />
        <Button
          size="xs"
          type="submit"
          variant="secondary"
          disabled={!to.trim() || to.trim() === entry.name || preview.isPending}
        >
          Preview
        </Button>
      </form>
      {plan && (
        <div role="status" className="flex flex-col gap-1 text-xs">
          <p>
            {plan.changes.length}{' '}
            {plan.changes.length === 1 ? 'note changes' : 'notes change'}
          </p>
          <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto text-ink-muted">
            {plan.changes.map((change) => (
              <li key={change.path} className="truncate">
                {change.path}: {change.before} to {change.after}
              </li>
            ))}
          </ul>
          <Button
            size="xs"
            className="self-start"
            disabled={apply.isPending}
            onClick={() => apply.mutate(plan)}
          >
            Rename in {plan.changes.length}{' '}
            {plan.changes.length === 1 ? 'note' : 'notes'}
          </Button>
        </div>
      )}
      {error != null && (
        <p role="alert" className="text-xs wrap-anywhere text-error-ink">
          {describeError(error)}
        </p>
      )}
    </div>
  )
}

/**
 * Every property in the vault with its type and how many notes carry it.
 * Renaming one previews the notes it changes, applies as one revision per
 * note, and has one Undo; retyping sets the type for notes without a class.
 */
export function PropertiesPane() {
  const client = useQueryClient()
  const catalog = useCatalog()
  const retype = useSetCatalogType()
  const [open, setOpen] = useState<string>()
  const [done, setDone] = useState<Done>()
  const undo = useMutation({
    mutationFn: async (last: Done) => {
      if (last.kind === 'rename')
        await undoPropertyRename(last.from, last.to, last.receipt.undoPlanId)
      else await retype.mutateAsync({ name: last.name, type: last.was })
    },
    onSuccess: () => {
      setDone(undefined)
      void client.invalidateQueries({ queryKey: catalogKey })
    },
  })
  return (
    <section
      aria-label="Properties"
      data-properties-pane=""
      className="flex flex-col gap-1 p-3"
    >
      {catalog.isError && (
        <p role="alert" className="text-sm text-error-ink">
          {describeError(catalog.error)}
        </p>
      )}
      <ul className="flex flex-col gap-1">
        {catalog.data?.map((entry) => (
          <li key={entry.name} className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-expanded={open === entry.name}
                aria-label={`Rename ${entry.name}`}
                onClick={() =>
                  setOpen(open === entry.name ? undefined : entry.name)
                }
                className="flex min-w-0 flex-1 items-center gap-1 rounded-md px-1.5 py-1 text-start text-sm outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
              >
                <Icon.ChevronRight
                  aria-hidden
                  className={
                    open === entry.name
                      ? 'size-3.5 rotate-90 transition-transform'
                      : 'size-3.5 transition-transform'
                  }
                />
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                <span className="text-xs text-ink-faint tabular-nums">
                  {entry.count}
                </span>
              </button>
              <Pick
                label={`Type of ${entry.name}`}
                value={entry.type}
                onChange={(next) => {
                  if (next === entry.type) return
                  retype.mutate(
                    { name: entry.name, type: next as PropertyType },
                    {
                      onSuccess: () =>
                        setDone({
                          kind: 'retype',
                          name: entry.name,
                          was: entry.type,
                          now: next as PropertyType,
                        }),
                    },
                  )
                }}
                className="h-7"
              >
                {PROPERTY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Pick>
            </div>
            {open === entry.name && (
              <RenameRow entry={entry} onDone={setDone} />
            )}
          </li>
        ))}
      </ul>
      {done && (
        <p role="status" className="flex items-center gap-1.5 pt-2 text-sm">
          <span className="text-ink-muted">
            {done.kind === 'rename'
              ? `Renamed ${done.from} to ${done.to} in ${done.receipt.applied} notes`
              : `${done.name} is now ${done.now}`}
          </span>
          <Button
            size="xs"
            variant="ghost"
            disabled={undo.isPending}
            onClick={() => undo.mutate(done)}
          >
            <Icon.Undo aria-hidden />
            Undo
          </Button>
        </p>
      )}
      {(undo.error ?? retype.error) != null && (
        <p role="alert" className="text-xs wrap-anywhere text-error-ink">
          {describeError(undo.error ?? retype.error)}
        </p>
      )}
    </section>
  )
}
