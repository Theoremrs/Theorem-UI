// SOURCING: CADrs's Part Studio through studio/ (lib/patch/studio): its features, their
// dialog numbers, choices and picks, and its commands for every change. Astryx's NumberInput,
// Switch, Selector, DropdownMenu and Text, as the dossier's other rows use them; the scrub on
// a number's name is the dossier's own (part-dossier.tsx).
//
// The features a person adds to a part, in CADrs's order, each opening to a form: its
// numbers as CADrs's dialog lists them, its switches, its choices, and what it is applied to,
// picked by pressing the solid. Nothing here is made for one feature.
import '@astryxdesign/core/astryx.css'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Selector } from '@astryxdesign/core/Selector'
import { Switch } from '@astryxdesign/core/Switch'
import { Text } from '@astryxdesign/core/Text'
import { useState } from 'react'
import {
  choicesOf,
  numberText,
  optionLabel,
  pathLabel,
  pickedCount,
  picksOf,
  switchesOf,
  valueAt,
} from '@/lib/patch/studio-form'
import type { StudioPick } from '@/lib/patch/studio-form'
import type { StudioAddable, StudioEdit, StudioFeature, StudioNumber, StudioStep } from '@/lib/patch/studio'
import { useScrub } from './part-dossier'

/** A pick waiting for a press on the solid: the feature, and which of its parameters. */
export type Arming = { id: string; pick: StudioPick } | null

/** The numbers a feature's form opens with, as the dossier opens with a part's first few. */
const FIRST_NUMBERS = 2

const quiet =
  '-mx-1 rounded-sm px-1 text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus aria-pressed:text-ink'

const samePath = (a: Array<StudioStep>, b: Array<StudioStep>) =>
  a.length === b.length && a.every((step, i) => step === b[i])

export function StudioFeatures({
  features,
  addable,
  open,
  onOpen,
  arming,
  onArm,
  onEdit,
}: {
  features: Array<StudioFeature>
  addable: Array<StudioAddable>
  open: string | null
  onOpen: (id: string | null) => void
  arming: Arming
  onArm: (next: Arming) => void
  /** Applies an edit; rejects with CADrs's reason when it refuses. */
  onEdit: (edit: StudioEdit) => Promise<void>
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const edit = (next: StudioEdit) =>
    onEdit(next).then(
      () => setProblem(null),
      (error: unknown) => setProblem(error instanceof Error ? error.message : String(error)),
    )
  return (
    <ul
      role="list"
      aria-label="Part Studio features"
      className="col-span-2 m-0 flex list-none flex-col p-0"
    >
      {features.map((feature) => {
        const isOpen = open === feature.id
        const broken = feature.error !== null
        return (
          <li key={feature.id} className="flex flex-col">
            <button
              type="button"
              data-slot="studio-feature"
              aria-expanded={isOpen}
              data-off={feature.suppressed || feature.rolledBack || undefined}
              className="-mx-1 flex items-baseline justify-between gap-3 rounded-sm px-1 py-0.5 text-start hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-focus data-[off]:line-through data-[off]:opacity-60"
              onClick={() => onOpen(isOpen ? null : feature.id)}
            >
              <span style={broken ? { color: 'var(--color-error-ink)' } : undefined}>
                <Text size="sm" color={broken ? 'inherit' : isOpen ? 'primary' : 'secondary'}>
                  {feature.name}
                </Text>
              </span>
              {feature.name !== feature.label && (
                <span className="truncate text-[11px] text-ink-faint">{feature.label}</span>
              )}
            </button>
            {isOpen && (
              <StudioForm
                feature={feature}
                arming={arming}
                onArm={onArm}
                onEdit={edit}
                onGone={() => onOpen(null)}
              />
            )}
          </li>
        )
      })}
      {problem && (
        <li role="alert" style={{ color: 'var(--color-error-ink)' }}>
          <Text size="xsm" color="inherit">{problem}</Text>
        </li>
      )}
      {addable.length > 0 && (
        <li className="flex">
          <DropdownMenu
            menuMaxHeight={280}
            placement="below"
            alignment="start"
            renderTrigger={(trigger) => (
              <button type="button" data-slot="studio-add" className={quiet} {...trigger}>
                <Text size="xsm" color="inherit">Add feature</Text>
              </button>
            )}
            items={addable.map((a) => ({
              id: a.kind,
              label: a.label,
              onClick: () => {
                void edit({ op: 'add', kind: a.kind })
              },
            }))}
          />
        </li>
      )}
    </ul>
  )
}

function StudioForm({
  feature,
  arming,
  onArm,
  onEdit,
  onGone,
}: {
  feature: StudioFeature
  arming: Arming
  onArm: (next: Arming) => void
  onEdit: (edit: StudioEdit) => Promise<void>
  onGone: () => void
}) {
  const { id } = feature
  const [more, setMore] = useState(false)
  // What it is applied to and its first numbers lead; the rest of CADrs's dialog waits.
  const picks = picksOf(feature)
  // The pick that leads: one already holding something, else the one taking the most kinds of
  // thing (a fillet's edges or faces before the faces that bound it), lists before singles.
  const lead = [...picks].sort(
    (a, b) =>
      Number(pickedCount(feature, b) > 0) - Number(pickedCount(feature, a) > 0) ||
      b.takes.length - a.takes.length ||
      Number(a.single) - Number(b.single),
  )[0]
  const numbers = feature.numbers.map((number, index) => ({ number, index }))
  const switches = switchesOf(feature)
  const choices = choicesOf(feature)
  const later =
    numbers.length - Math.min(numbers.length, FIRST_NUMBERS) +
    switches.length +
    choices.length +
    picks.length -
    (lead ? 1 : 0)
  const shownNumbers = more ? numbers : numbers.slice(0, FIRST_NUMBERS)
  const shownPicks = more ? picks : lead ? [lead] : []
  const say = (text: string | null) =>
    text ? (
      <p className="col-span-2 m-0" style={{ color: 'var(--color-error-ink)' }}>
        <Text size="xsm" color="inherit">{text}</Text>
      </p>
    ) : null
  return (
    <div className="mb-1 ms-2 grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 border-s border-separator ps-2">
      {say(feature.error)}
      {feature.warning && (
        <p className="col-span-2 m-0">
          <Text size="xsm" color="secondary">{feature.warning}</Text>
        </p>
      )}
      {shownNumbers.map(({ number, index }) => (
        <NumberRow
          // A number's place in CADrs's list is what an edit names it by.
          key={`${index}:${number.label}`}
          number={number}
          onSet={(expr) => onEdit({ op: 'number', id, index, expr })}
        />
      ))}
      {more && switches.map((s) => (
        <div key={s.path.join('.')} className="col-span-2 flex items-center justify-between">
          <Text size="sm" color="secondary">{s.label}</Text>
          <Switch
            label={s.label}
            isLabelHidden
            value={s.value}
            onChange={(next: boolean) => {
              void onEdit({ op: 'set', id, sets: [[s.path, String(next)]] })
            }}
          />
        </div>
      ))}
      {more && choices.map((choice) => {
        const label = pathLabel(choice.path) || 'Kind'
        const held = valueAt(feature, choice.path)
        return (
          <div key={choice.path.join('.')} className="contents">
            <Text size="sm" color="secondary">{label}</Text>
            <Selector
              label={label}
              isLabelHidden
              size="sm"
              width={132}
              value={choice.current}
              options={choice.options.map((o) => ({ value: o, label: optionLabel(o) }))}
              onChange={(next: string) => {
                if (next === choice.current) return
                const named = JSON.stringify(next)
                // A variant with nothing inside is its name; one with fields starts from them
                // defaulted, where CADrs gives them defaults.
                const tries =
                  held !== null && typeof held === 'object' ? [`{${named}:{}}`, named] : [named, `{${named}:{}}`]
                void tries.reduce<Promise<void>>(
                  (was, value) => was.catch(() => onEdit({ op: 'set', id, sets: [[choice.path, value]] })),
                  Promise.reject(new Error('')),
                )
              }}
            />
          </div>
        )
      })}
      {shownPicks.map((pick) => {
        const label = pathLabel(pick.path) || 'Applied to'
        const count = pickedCount(feature, pick)
        const armed = arming?.id === id && samePath(arming.pick.path, pick.path)
        const what = pick.takes.map((t) => t.what)
        return (
          <div key={pick.path.join('.')} className="col-span-2 flex items-center justify-between gap-2">
            <Text size="sm" color="secondary">{label}</Text>
            <span className="flex items-baseline gap-2">
              <Text size="xsm" color="secondary" hasTabularNumbers>
                {count === 0 ? 'None' : pick.single ? `1 ${what[0]}` : `${count}`}
              </Text>
              <button
                type="button"
                data-slot="studio-pick"
                aria-pressed={armed}
                aria-label={`Pick ${what.join(' or ')} for ${label}`}
                className={quiet}
                onClick={() => onArm(armed ? null : { id, pick })}
              >
                <Text size="xsm" color="inherit">{armed ? 'Picking' : 'Pick'}</Text>
              </button>
              {!pick.single && count > 0 && (
                <button
                  type="button"
                  data-slot="studio-clear"
                  className={quiet}
                  onClick={() => {
                    void onEdit({ op: 'set', id, sets: [[pick.path, '[]']] })
                  }}
                >
                  <Text size="xsm" color="inherit">Clear</Text>
                </button>
              )}
            </span>
          </div>
        )
      })}
      <div className="col-span-2 flex gap-2">
        {(later > 0 || more) && (
          <button
            type="button"
            data-slot="studio-more"
            aria-expanded={more}
            className={quiet}
            onClick={() => setMore(!more)}
          >
            <Text size="xsm" color="inherit">{more ? 'Fewer' : `${later} more`}</Text>
          </button>
        )}
        <button
          type="button"
          data-slot="studio-suppress"
          aria-pressed={feature.suppressed}
          className={quiet}
          onClick={() => {
            void onEdit({ op: 'suppress', id, suppressed: !feature.suppressed })
          }}
        >
          <Text size="xsm" color="inherit">{feature.suppressed ? 'Unsuppress' : 'Suppress'}</Text>
        </button>
        <button
          type="button"
          data-slot="studio-delete"
          className={quiet}
          onClick={() => {
            void onEdit({ op: 'delete', id }).then(onGone)
          }}
        >
          <Text size="xsm" color="inherit">Delete</Text>
        </button>
      </div>
    </div>
  )
}

/** The unit a typed number was written in, kept when the number changes. */
const unitIn = (expr: string) => /^\s*-?[\d.]+\s*([a-zA-Z°]+)\s*$/.exec(expr)?.[1]

function NumberRow({
  number,
  onSet,
}: {
  number: StudioNumber
  onSet: (expr: string) => Promise<void>
}) {
  const [live, setLive] = useState<number | null>(null)
  const unit = unitIn(number.expr)
  // In the unit it was typed in, when that is millimetres or degrees; else in CADrs's own.
  const written = (next: number) => {
    const n = Number(next.toFixed(6))
    return unit && unit !== 'mm' && unit !== 'deg' ? `${n} ${unit}` : numberText(n, number.quantity)
  }
  const shown = unit && unit !== 'mm' && unit !== 'deg' ? Number(/-?[\d.]+/.exec(number.expr)![0]) : number.value
  const step = number.quantity === 'count' ? 1 : number.quantity === 'angle' ? 1 : 0.5
  const scrub = useScrub({
    value: shown,
    step,
    bounded: (next) => (number.quantity === 'count' ? Math.max(1, Math.round(next)) : next),
    onLive: setLive,
    onCommit: (next) => {
      void onSet(written(next))
    },
  })
  const units = unit ?? (number.quantity === 'length' ? 'mm' : number.quantity === 'angle' ? '°' : undefined)
  return (
    <>
      <span
        data-slot="part-scrub"
        aria-hidden
        className="-mx-1 cursor-ew-resize select-none rounded-sm px-1"
        style={{ touchAction: 'none' }}
        {...scrub}
      >
        <Text size="sm" color="secondary">{number.label}</Text>
      </span>
      <NumberInput
        label={number.label}
        isLabelHidden
        size="sm"
        width={104}
        value={live ?? shown}
        step={step}
        units={units === 'deg' ? '°' : units}
        onChange={(next: number | null) => {
          if (typeof next === 'number' && next !== shown) void onSet(written(next))
        }}
      />
    </>
  )
}
