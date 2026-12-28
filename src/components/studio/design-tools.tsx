// SOURCING: the graph inspector's own parts (program/section.tsx) and coss
// fields. These edit the same design the canvas does, one transaction at a time,
// so an interface can be arranged, bound and repaired where the canvas is off,
// loading or lost.
import { useId, useState } from 'react'
import { Input } from '@/components/coss/input'
import { Textarea } from '@/components/coss/textarea'
import { Choice as BareChoice, Section } from '@/components/program/section'
import { Button } from '@/components/ui/button'
import type { Control, ControlKind, Limits } from '@/lib/studio/contract'
import { editLayer, findLayer, layers, shiftLayer, textOf } from '@/lib/studio/design'
import type { Layer } from '@/lib/studio/design'
import type { Exposable, NotExposable } from '@/lib/studio/expose'
import { addControl, patchControl, removeControl } from '@/lib/studio/interface'
import type { StudioInterface } from '@/lib/studio/interface'
import type { Session } from '@/lib/studio/session'
import { cn } from '@/lib/utils'

function NumberRow({
  label,
  value,
  onCommit,
  min,
  placeholder,
}: {
  label: string
  value: number | undefined
  onCommit: (value: number | undefined) => void
  min?: number
  placeholder?: string
}) {
  const id = useId()
  const [text, setText] = useState<string>()
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={id} className="text-xs text-ink-muted">
        {label}
      </label>
      <Input
        id={id}
        size="sm"
        inputMode="decimal"
        placeholder={placeholder}
        value={text ?? (value === undefined ? '' : String(value))}
        onChange={(event) => setText(event.currentTarget.value)}
        onBlur={() => {
          if (text === undefined) return
          setText(undefined)
          const next = text.trim() === '' ? undefined : Number(text)
          if (next !== undefined && (!Number.isFinite(next) || (min !== undefined && next < min))) return
          if (next !== value) onCommit(next)
        }}
        onKeyDown={(event) => {
          if (
            !event.nativeEvent.isComposing &&
            event.keyCode !== 229 &&
            event.key === 'Enter'
          ) {
            event.currentTarget.blur()
          }
        }}
      />
    </div>
  )
}

function WordsRow({ label, value, long, onCommit }: { label: string; value: string; long?: boolean; onCommit: (value: string) => void }) {
  const id = useId()
  const [text, setText] = useState<string>()
  const Field = long ? Textarea : Input
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-ink-muted">
        {label}
      </label>
      <Field
        id={id}
        size="sm"
        value={text ?? value}
        onChange={(event: { currentTarget: { value: string } }) => setText(event.currentTarget.value)}
        onBlur={() => {
          if (text !== undefined && text !== value) onCommit(text)
          setText(undefined)
        }}
      />
    </div>
  )
}

/** A choice with its name on screen. */
function Choice<T extends string>(props: Parameters<typeof BareChoice<T>>[0]) {
  return (
    <div className="flex flex-col gap-1">
      <span aria-hidden className="text-xs text-ink-muted">
        {props.label}
      </span>
      <BareChoice {...props} />
    </div>
  )
}

const numberIn = (layer: Layer, key: string) =>
  typeof layer[key] === 'number' ? layer[key] : undefined

const KIND_WORDS: Partial<Record<ControlKind, string>> = {
  number: 'Number',
  text: 'Text',
  boolean: 'On or off',
  choice: 'Choice',
}

/** What a control takes: its kind, its range and its unit. Its address is not edited here. */
function ControlFields({ control, session }: { control: Control; session: Session }) {
  const patch = (next: Parameters<typeof patchControl>[2]) =>
    session.apply((held) => patchControl(held, control.id, next))
  const limit = (key: keyof Limits) => (value: number | undefined) => {
    const { [key]: _, ...rest } = control.limits ?? {}
    const limits = { ...rest, ...(value !== undefined && { [key]: value }) }
    patch({ limits: Object.keys(limits).length ? limits : undefined })
  }
  if (control.kind === 'action' || control.kind === 'artwork') return null
  return (
    <>
      {control.kind === 'number' && (
        <div className="flex gap-2">
          <NumberRow label="Smallest" value={control.limits?.min} onCommit={limit('min')} placeholder="None" />
          <NumberRow label="Largest" value={control.limits?.max} onCommit={limit('max')} placeholder="None" />
          <NumberRow label="Step" value={control.limits?.step} onCommit={limit('step')} min={0} placeholder="1" />
        </div>
      )}
      {(control.kind === 'number' || control.kind === 'output') && (
        <WordsRow label="Unit" value={control.unit ?? ''} onCommit={(unit) => patch({ unit: unit.trim() || undefined })} />
      )}
    </>
  )
}

function LayerFields({ layer, held, session }: { layer: Layer; held: StudioInterface; session: Session }) {
  const set = (patch: Record<string, unknown>) =>
    session.apply((one) => ({ ...one, design: editLayer(one.design, layer.id, patch) }))
  const control = held.controls.find(({ node }) => node === layer.id)
  const width = typeof layer.width === 'number' ? 'fixed' : layer.width === 'fill_container' ? 'fill' : 'fit'
  return (
    <div className="flex flex-col gap-3">
      {layer.type === 'text' && (
        <>
          <WordsRow label="Words" long value={textOf(layer)} onCommit={(content) => set({ content })} />
          <div className="flex gap-2">
            <NumberRow label="Size" value={numberIn(layer, 'fontSize')} min={6} onCommit={(fontSize) => fontSize && set({ fontSize })} />
            <NumberRow label="Weight" value={numberIn(layer, 'fontWeight')} min={100} onCommit={(fontWeight) => fontWeight && set({ fontWeight })} />
          </div>
        </>
      )}
      {(layer.type === 'frame' || layer.type === 'group') && !control && (
        <>
          <Choice
            label="Direction"
            value={layer.layout === 'horizontal' ? 'horizontal' : 'vertical'}
            options={[
              { value: 'vertical', label: 'Down' },
              { value: 'horizontal', label: 'Across, and down on a narrow screen' },
            ]}
            onChange={(layout) => set({ layout })}
          />
          <div className="flex gap-2">
            <NumberRow label="Gap" value={numberIn(layer, 'gap')} min={0} onCommit={(gap) => set({ gap: gap ?? 0 })} />
            <NumberRow label="Padding" value={numberIn(layer, 'padding')} min={0} onCommit={(padding) => set({ padding: padding ?? 0 })} />
          </div>
        </>
      )}
      <Choice
        label="Width"
        value={width}
        options={[
          { value: 'fill', label: 'All the room there is' },
          { value: 'fit', label: 'What it holds' },
          { value: 'fixed', label: 'Fixed' },
        ]}
        onChange={(next) =>
          set({ width: next === 'fill' ? 'fill_container' : next === 'fit' ? 'fit_content' : 240 })
        }
      />
      {width === 'fixed' && (
        <NumberRow label="Pixels" value={numberIn(layer, 'width')} min={1} onCommit={(value) => value && set({ width: value })} />
      )}
      {control && <ControlFields control={control} session={session} />}
      {control && (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => session.apply((one) => removeControl(one, control.id))}>
          Remove this control
        </Button>
      )}
    </div>
  )
}

const nameOf = (layer: Layer) => (layer.type === 'text' && textOf(layer)) || layer.name || layer.type

/** The interface's layers, and what can be set on the one chosen. */
export function DesignTools({
  held,
  session,
  chosen,
  onChoose,
}: {
  held: StudioInterface
  session: Session
  chosen: string | undefined
  onChoose: (layer: string | undefined) => void
}) {
  const board = findLayer(held.design, held.artboard)
  const inside = [...layers(held.design)].filter(
    ({ layer, path }) => layer.id === held.artboard || path.includes(held.artboard),
  )
  const layer = chosen === undefined ? undefined : findLayer(held.design, chosen)
  const siblings = layer?.parent?.children ?? []
  const at = layer ? siblings.findIndex(({ id }) => id === layer.layer.id) : -1
  const shift = (by: number) =>
    session.apply((one) => ({ ...one, design: shiftLayer(one.design, chosen!, by) }))
  if (!board) return null
  return (
    <>
      <Section title="Layers">
        <ul aria-label="Layers" className="flex flex-col">
          {inside.map(({ layer: one, path }) => (
            <li key={one.id}>
              <button
                type="button"
                aria-pressed={one.id === chosen}
                className={cn(
                  'flex min-h-7 w-full items-center gap-2 rounded-sm pe-2 text-start text-xs hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11',
                  one.id === chosen ? 'bg-selected text-ink' : 'text-ink-muted',
                )}
                style={{ paddingInlineStart: `${0.5 + path.length * 0.75}rem` }}
                onClick={() => onChoose(one.id === chosen ? undefined : one.id)}
              >
                <span className="min-w-0 flex-1 truncate">{nameOf(one)}</span>
                <span className="shrink-0 text-ink-muted">
                  {held.controls.some(({ node }) => node === one.id)
                    ? 'Control'
                    : one.type === 'ref'
                      ? 'Component copy'
                    : one.type === 'text'
                      ? 'Words'
                      : one.children
                        ? 'Group'
                        : 'Shape'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      {chosen !== undefined && !layer && (
        // A copy's inner layers are the component's, and exist only as the editor draws them.
        <p role="status" className="px-4 py-3 text-xs text-ink-muted">
          What you chose is inside a component, or is not applied yet. Change it in the canvas.
        </p>
      )}
      {layer && (
        <Section
          title={nameOf(layer.layer)}
          action={
            at >= 0 && layer.layer.id !== held.artboard ? (
              <span className="flex gap-1">
                <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11" disabled={at === 0} onClick={() => shift(-1)}>
                  Up
                </Button>
                <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11" disabled={at === siblings.length - 1} onClick={() => shift(1)}>
                  Down
                </Button>
              </span>
            ) : undefined
          }
        >
          <LayerFields key={layer.layer.id} layer={layer.layer} held={held} session={session} />
        </Section>
      )}
    </>
  )
}

/** The kinds a value can be. The graph does not say what a cell expects, so the person does. */
function ExposeRow({ one, onAdd }: { one: Exposable; onAdd: (kind: ControlKind, limits?: Limits) => void }) {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<ControlKind>('number')
  const [limits, setLimits] = useState<Limits>({ min: 0, max: 10, step: 1 })
  const [choices, setChoices] = useState('')
  if (one.kinds.length === 1)
    return (
      <Button size="sm" variant="outline" onClick={() => onAdd(one.kinds[0]!, one.limits)}>
        Expose
      </Button>
    )
  if (!open)
    return (
      <Button size="sm" variant="outline" aria-expanded={false} onClick={() => setOpen(true)}>
        Expose
      </Button>
    )
  const options = [...new Set(choices.split('\n').map((line) => line.trim()).filter(Boolean))]
  const set = (key: 'min' | 'max' | 'step') => (value: number | undefined) =>
    setLimits(({ [key]: _, ...rest }) => ({ ...rest, ...(value !== undefined && { [key]: value }) }))
  const wrong =
    kind === 'choice'
      ? options.length === 0 && 'Name at least one option.'
      : kind === 'number' &&
        limits.min !== undefined &&
        limits.max !== undefined &&
        limits.min >= limits.max &&
        'The smallest value is below the largest.'
  return (
    <div className="flex basis-full flex-col gap-3 rounded-md border border-separator p-3">
      <Choice
        label="What it takes"
        value={kind}
        options={one.kinds.map((value) => ({ value, label: KIND_WORDS[value] ?? value }))}
        onChange={setKind}
      />
      {kind === 'number' && (
        <div className="flex gap-2">
          <NumberRow label="Smallest" value={limits.min} onCommit={set('min')} placeholder="None" />
          <NumberRow label="Largest" value={limits.max} onCommit={set('max')} placeholder="None" />
          <NumberRow label="Step" value={limits.step} onCommit={set('step')} min={0} placeholder="1" />
        </div>
      )}
      {kind === 'choice' && <WordsRow label="Options, one on each line" long value={choices} onCommit={setChoices} />}
      {wrong && <p className="text-xs text-destructive">{wrong}</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={Boolean(wrong)}
          onClick={() => {
            onAdd(kind, kind === 'number' ? limits : kind === 'choice' ? { options } : undefined)
            setOpen(false)
          }}
        >
          Add control
        </Button>
      </div>
    </div>
  )
}

const sameTarget = (a: Control['target'], b: Control['target']) => JSON.stringify(a) === JSON.stringify(b)

/** What the graph offers an interface, and what it does not, with why. */
export function ExposeList({
  offered,
  withheld,
  held,
  session,
  onSource,
}: {
  offered: ReadonlyArray<Exposable>
  withheld: ReadonlyArray<NotExposable>
  held: StudioInterface
  session: Session
  onSource: (nodeId: string) => void
}) {
  return (
    <Section title="On this graph">
      <ul aria-label="On this graph" className="flex flex-col gap-2">
        {offered.map((one) => {
          const used = held.controls.some(({ target }) => sameTarget(target, one.target))
          return (
            <li key={one.key} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 text-xs">
                <span className="block truncate text-ink">{one.label}</span>
                <span className="block truncate text-ink-muted">
                  {one.kinds[0] === 'output' ? 'Result' : one.target.kind === 'runTweak' ? 'Set for one run' : 'Input'}
                </span>
              </span>
              {used ? (
                <span className="text-xs text-ink-muted">In use</span>
              ) : (
                <ExposeRow
                  one={one}
                  onAdd={(kind, limits) =>
                    session.apply((now) =>
                      addControl(now, {
                        label: one.label,
                        kind,
                        limits,
                        ...(one.initial !== undefined && { initial: one.initial }),
                        target: one.target,
                      }),
                    )
                  }
                />
              )}
            </li>
          )
        })}
        {withheld.map((one) => (
          <li key={one.key} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 text-xs">
              <span className="block truncate text-ink">{one.label}</span>
              <span className="block text-ink-muted">
                {one.reason === 'wired' ? 'A connection feeds this.' : 'Saved in the graph, so it is set there.'}
              </span>
            </span>
            <Button size="sm" variant="ghost" onClick={() => onSource(one.source)}>
              {one.reason === 'wired' ? 'Go to source' : 'Edit definition'}
            </Button>
          </li>
        ))}
      </ul>
    </Section>
  )
}
