// SOURCING: ui/dialog, ui/button and ui/input, views/bulk (useBulk: the one request and the one Undo), views/controls Pick (the platform select), the class registry (use-scope/useClassRegistry) and useClassObjects for the objects a merge can take, zustand for the one open request (as context-actions keeps its own), the context-actions registry for the entries in the object's menu. NP-TYPE-01, NP-TYPE-02
import { useState } from 'react'
import { create } from 'zustand'
import { registerContextAction } from '@/components/context-actions/context-actions'
import { Icon } from '@/components/icons'
import { useBulk } from '@/components/objects/views/bulk'
import { Pick } from '@/components/objects/views/controls'
import { isEmpty } from '@/components/objects/views/query'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'
import { useClassObjects } from '@/lib/objects/scoped'
import { describeError } from '@/lib/theorem/client'
import { movable, planChangeType, planMerge, suggestMap } from './plan'

type Request = { mode: 'type' | 'merge'; entry: ObjectEntry } | undefined

export const useTypeChange = create<{
  request: Request
  open: (mode: 'type' | 'merge', entry: ObjectEntry) => void
  close: () => void
}>()((set) => ({
  request: undefined,
  open: (mode, entry) => set({ request: { mode, entry } }),
  close: () => set({ request: undefined }),
}))

/** What the object holds, per property, that a mapping decides the place of. */
const held = (entry: ObjectEntry) =>
  movable(entry.cls).filter((f) => !isEmpty(entry.record?.values[f.key]))

const NOWHERE = ''

/** Change type: pick the class, then say where each value goes. */
function ChangeType({ entry }: { entry: ObjectEntry }) {
  const { registry } = useClassRegistry()
  const bulk = useBulk()
  const close = useTypeChange((s) => s.close)
  const targets = registry.workspace.filter(
    (c) => !c.system && !c.retired && c.id !== entry.cls.id,
  )
  const [toId, setToId] = useState('')
  const [edited, setEdited] = useState<Record<string, string>>({})
  const to = targets.find((c) => c.id === toId)
  const fields = held(entry)
  // The suggestion is for this target; the person's own choices win.
  const map = to ? { ...suggestMap(fields, movable(to)), ...edited } : {}
  const submit = async () => {
    if (!to) return
    await bulk.run({
      plan: planChangeType(entry, to, map),
      summary: `${entry.title} is now ${to.label.toLowerCase()}`,
    })
  }
  const unmapped = fields.filter((f) => !map[f.key])
  return (
    <>
      <DialogHeader>
        <DialogTitle>Change type</DialogTitle>
      </DialogHeader>
      <Pick
        label="Type"
        value={toId}
        onChange={(next) => {
          setToId(next)
          setEdited({})
        }}
      >
        <option value="" />
        {targets.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </Pick>
      {to && fields.length > 0 && (
        <table aria-label="Field mapping" className="w-full text-sm">
          <tbody>
            {fields.map((f) => (
              <tr key={f.key}>
                <th scope="row" className="py-1 pe-3 text-start font-normal">
                  {f.label}
                </th>
                <td className="py-1">
                  <Pick
                    label={`Where ${f.label} goes`}
                    value={map[f.key] ?? NOWHERE}
                    onChange={(next) => setEdited({ ...edited, [f.key]: next })}
                  >
                    <option value={NOWHERE}>Previous fields</option>
                    {movable(to).map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
                      </option>
                    ))}
                  </Pick>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {to && unmapped.length > 0 && (
        <p role="status" className="text-xs text-ink-muted">
          {unmapped.map((f) => f.label).join(', ')} will show under Previous
          fields.
        </p>
      )}
      <Result bulk={bulk} />
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          {bulk.done ? 'Close' : 'Cancel'}
        </Button>
        {!bulk.done && (
          <Button disabled={!to || bulk.pending} onClick={() => void submit()}>
            Change type
          </Button>
        )}
      </DialogFooter>
    </>
  )
}

/** Merge into...: pick another object of the same class; this one folds into it. */
function Merge({ entry }: { entry: ObjectEntry }) {
  const { registry } = useClassRegistry()
  const bulk = useBulk()
  const close = useTypeChange((s) => s.close)
  const [search, setSearch] = useState('')
  const objects = useClassObjects(registry, entry.cls, search, 'title')
  const [keepRef, setKeepRef] = useState('')
  const keep = objects.entries.find((e) => e.ref === keepRef)
  return (
    <>
      <DialogHeader>
        <DialogTitle>Merge into</DialogTitle>
      </DialogHeader>
      <Input
        autoFocus
        aria-label="Search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <ul
        aria-label="Objects"
        className="flex max-h-56 flex-col gap-0.5 overflow-y-auto"
      >
        {objects.entries
          .filter((e) => e.ref !== entry.ref)
          .map((e) => (
            <li key={e.ref}>
              <button
                type="button"
                aria-pressed={e.ref === keepRef}
                onClick={() => setKeepRef(e.ref)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-start text-sm outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus aria-pressed:bg-hover"
              >
                <span className="min-w-0 flex-1 truncate">{e.title}</span>
                {e.ref === keepRef && (
                  <Icon.Check aria-hidden className="size-4" />
                )}
              </button>
            </li>
          ))}
      </ul>
      <Result bulk={bulk} />
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          {bulk.done ? 'Close' : 'Cancel'}
        </Button>
        {!bulk.done && (
          <Button
            variant="destructive"
            disabled={!keep || bulk.pending}
            onClick={() =>
              keep &&
              void bulk.run({
                plan: planMerge(keep, entry),
                summary: `${entry.title} is merged into ${keep.title}`,
              })
            }
          >
            Merge
          </Button>
        )}
      </DialogFooter>
    </>
  )
}

function Result({ bulk }: { bulk: ReturnType<typeof useBulk> }) {
  return (
    <>
      {bulk.done && (
        <p role="status" className="flex items-center gap-1.5 text-sm">
          <span className="text-ink-muted">{bulk.done.summary}</span>
          {bulk.done.inverse && (
            <Button
              size="xs"
              variant="ghost"
              disabled={bulk.pending}
              onClick={bulk.undo}
            >
              <Icon.Undo aria-hidden />
              Undo
            </Button>
          )}
        </p>
      )}
      {bulk.error != null && (
        <p role="alert" className="text-sm wrap-anywhere text-error-ink">
          {describeError(bulk.error)}
        </p>
      )}
    </>
  )
}

/** The Change type and Merge into dialogs, mounted once where Notes shows. */
export function TypeChangeDialogs() {
  const request = useTypeChange((s) => s.request)
  const close = useTypeChange((s) => s.close)
  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        {request?.mode === 'type' && (
          <ChangeType key={request.entry.ref} entry={request.entry} />
        )}
        {request?.mode === 'merge' && (
          <Merge key={request.entry.ref} entry={request.entry} />
        )}
      </DialogContent>
    </Dialog>
  )
}

const isObject = (cls: ObjectClass) => !cls.system

let installed = false
/** Change type... and Merge into... in an object's right-click menu; once. */
export function installTypeChange() {
  if (installed) return
  installed = true
  registerContextAction({
    id: 'objects.change-type',
    group: 'edit',
    label: 'Change type',
    order: 60,
    applies: (t) => !!t.entry && isObject(t.entry.cls),
    run: ({ target }) =>
      target.entry && useTypeChange.getState().open('type', target.entry),
  })
  registerContextAction({
    id: 'objects.merge-into',
    group: 'edit',
    label: 'Merge into',
    order: 61,
    applies: (t) => !!t.entry && isObject(t.entry.cls),
    run: ({ target }) =>
      target.entry && useTypeChange.getState().open('merge', target.entry),
  })
}
