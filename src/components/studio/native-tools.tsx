// SOURCING: Graphene's own list of a document's inputs (lib/studio/graphene.ts);
// the graph inspector's section and the app's fields. An input is bound by its
// node's id and its place, never by what it is called: a drawing has many alike.
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { useId, useMemo, useState } from 'react'
import { Input } from '@/components/coss/input'
import { Section } from '@/components/program/section'
import { Button } from '@/components/ui/button'
import type { Control, ControlKind, Limits } from '@/lib/studio/contract'
import { documentIdOf } from '@/lib/studio/graphene'
import type { NativeInput } from '@/lib/studio/graphene'
import { addControl, patchControl } from '@/lib/studio/interface'
import type { StudioInterface } from '@/lib/studio/interface'
import { nativeDocuments } from '@/lib/studio/native'
import type { Session } from '@/lib/studio/session'
import { base64Of } from '@/lib/theorem/artifact-store'
import { describeError } from '@/lib/theorem/client'
import { studioDrawings, studioKeys } from './use-studio'

const KIND: Partial<Record<string, ControlKind>> = { number: 'number', integer: 'number', bool: 'boolean', dvec2: 'point' }
const MOST_SHOWN = 30
/** Graphene takes an archive of this much at most. */
const MOST_BYTES = 5 * 1024 * 1024

/** The document's own bounds, and where it has none, room on either side of what it holds. */
function limitsOf(one: NativeInput): Limits | undefined {
  if (KIND[one.kind] !== 'number' || typeof one.value !== 'number') return undefined
  const reach = Math.max(Math.abs(one.value), 1)
  const min = one.hardMin ?? one.softMin ?? Math.floor(one.value - reach)
  const max = one.hardMax ?? one.softMax ?? Math.ceil(one.value + reach)
  const step = one.step ?? (one.kind === 'integer' ? 1 : undefined)
  return { ...(min < max && { min, max }), ...(step && step > 0 && { step }) }
}

const said = (value: unknown) =>
  typeof value === 'number' ? Number(value.toPrecision(6)).toString() : typeof value === 'boolean' ? (value ? 'on' : 'off') : Array.isArray(value) ? value.map((one) => (typeof one === 'number' ? Number(one.toPrecision(4)) : one)).join(', ') : ''

/** `Dune 3 Y`: nodes that share a name are counted, in the order the document has them. */
function namedInputs(inputs: ReadonlyArray<NativeInput>) {
  const order = new Map<string, Array<string>>()
  for (const { nodeName, nodeId } of inputs) {
    const ids = order.get(nodeName) ?? []
    if (!ids.includes(nodeId)) order.set(nodeName, [...ids, nodeId])
  }
  return inputs.flatMap((one) => {
    const kind = KIND[one.kind]
    if (!kind) return []
    const ids = order.get(one.nodeName)!
    const node = ids.length > 1 ? `${one.nodeName} ${ids.indexOf(one.nodeId) + 1}` : one.nodeName
    return [{ one, kind, label: `${node} ${one.name}`.trim() || `Input ${one.inputIndex + 1}` }]
  })
}

export function DrawingTools({ held, session }: { held: StudioInterface; session: Session }) {
  const file = useId()
  const client = useQueryClient()
  const [added, setAdded] = useState<ReadonlyArray<string>>([])
  const names = [...new Set([...nativeDocuments(held.controls), ...added])]
  const read = useQueries({
    queries: names.map((name) => ({
      queryKey: studioKeys.drawing(name),
      queryFn: () => studioDrawings.current.inspect(name),
    })),
  })
  const add = useMutation({
    mutationFn: async (chosen: File) => {
      if (chosen.size > MOST_BYTES) throw new Error('This file is larger than a drawing can be.')
      const title = chosen.name.replace(/\.[^.]+$/, '')
      const name = documentIdOf(title)
      await studioDrawings.current.add(name, base64Of(new Uint8Array(await chosen.arrayBuffer())), crypto.randomUUID())
      return { name, title }
    },
    onSuccess: ({ name, title }) => {
      setAdded((now) => [...now, name])
      session.apply((now) =>
        addControl(now, { label: title, kind: 'artwork', target: { kind: 'nativeRender', engine: 'graphene', documentId: name } }),
      )
    },
  })
  return (
    <Section title="On a drawing">
      <div className="flex flex-col gap-1 text-xs">
        <label htmlFor={file} className="text-ink-muted">
          Add a Graphite file
        </label>
        <input
          id={file}
          type="file"
          accept=".graphite"
          disabled={add.isPending}
          className="text-xs text-ink file:mr-2 file:h-7 file:rounded-md file:border file:border-solid file:border-border file:bg-background file:px-2 file:text-xs file:text-ink focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11 file:pointer-coarse:h-11"
          onChange={(event) => {
            const chosen = event.currentTarget.files?.[0]
            // The same file can be chosen again after a refusal.
            event.currentTarget.value = ''
            if (chosen) add.mutate(chosen)
          }}
        />
        {add.isPending && <p role="status" className="text-ink-muted">Adding the drawing…</p>}
        {add.isError && <p role="alert" className="text-destructive">{describeError(add.error)}</p>}
      </div>
      {names.map((name, at) => {
        const { data, error, refetch } = read[at]!
        if (error)
          return (
            <div key={name} role="alert" className="flex flex-wrap items-center gap-2 text-xs text-ink">
              <span className="min-w-0 flex-1">{describeError(error)}</span>
              <Button size="sm" variant="outline" onClick={() => void refetch()}>
                Try again
              </Button>
            </div>
          )
        if (!data) return <p key={name} role="status" className="text-xs text-ink-muted">Reading the drawing…</p>
        return (
          <InputList
            key={name}
            name={name}
            inputs={data.inputs}
            held={held}
            onBind={(label, kind, one, bound) => {
              const wanted = {
                kind,
                limits: limitsOf(one),
                unit: one.unit || undefined,
                target: { kind: 'nativeInput' as const, engine: 'graphene' as const, documentId: name, nodeId: one.nodeId, inputIndex: one.inputIndex, schema: one.schema },
              }
              // Bound again, it is still the same control: its place, its words and its id stay.
              session.apply((now) => (bound ? patchControl(now, bound.id, wanted) : addControl(now, { label, ...wanted })))
              void client.invalidateQueries({ queryKey: studioKeys.drawing(name) })
            }}
          />
        )
      })}
    </Section>
  )
}

function InputList({
  name,
  inputs,
  held,
  onBind,
}: {
  name: string
  inputs: ReadonlyArray<NativeInput>
  held: StudioInterface
  /** Binds an input: as a new control, or as the one it was `bound` to in another shape. */
  onBind: (label: string, kind: ControlKind, one: NativeInput, bound?: Control) => void
}) {
  const find = useId()
  const [text, setText] = useState('')
  const all = useMemo(() => namedInputs(inputs), [inputs])
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  const found = all.filter(({ label }) => words.every((word) => label.toLowerCase().includes(word)))
  return (
    <div className="flex flex-col gap-2 text-xs">
      <label htmlFor={find} className="text-ink-muted">
        Find an input among {all.length}
      </label>
      <Input id={find} size="sm" type="search" value={text} onChange={(event) => setText(event.currentTarget.value)} />
      <ul aria-label="Inputs of the drawing" className="flex flex-col gap-2">
        {found.slice(0, MOST_SHOWN).map(({ one, kind, label }) => {
          const bound = held.controls.find(
            ({ target }) => target.kind === 'nativeInput' && target.documentId === name && target.nodeId === one.nodeId && target.inputIndex === one.inputIndex,
          )
          const shared = one.scope !== 'instance'
          const reshaped = bound?.target.kind === 'nativeInput' && bound.target.schema !== one.schema
          return (
            <li key={`${one.nodeId}/${one.inputIndex}`} className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink">{label}</span>
                <span className="block truncate text-ink-muted">
                  {shared
                    ? `Shared by ${one.instances} places, so it is changed in the drawing itself.`
                    : `${reshaped ? 'Changed shape since it was bound. ' : ''}Now ${said(one.value)}`}
                </span>
              </span>
              {bound && !reshaped ? (
                <span className="text-ink-muted">In use</span>
              ) : (
                !shared && (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`${reshaped ? 'Bind again' : 'Expose'} ${label}`}
                    onClick={() => onBind(label, kind, one, bound)}
                  >
                    {reshaped ? 'Bind again' : 'Expose'}
                  </Button>
                )
              )}
            </li>
          )
        })}
      </ul>
      {found.length === 0 && <p className="text-ink-muted">Nothing in the drawing is called that.</p>}
      {found.length > MOST_SHOWN && <p className="text-ink-muted">{found.length - MOST_SHOWN} more. Type part of a name to find one.</p>}
    </div>
  )
}
