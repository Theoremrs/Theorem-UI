// SOURCING: lib/workbench/terminal-appearance (the record, its resolution over the inherited palette, per-field resets, contrast notes); coss ui SegmentedControl and Input, the shadcn Slider and Button the settings pages use; the platform's colour input. One editor for every level of a terminal's look, application (settings), workspace and pane (WorkbenchAppearance): it shows what each colour draws as, marks what this level sets, and resets one field at a time.
import { RotateCcw } from 'lucide-react'
import { useState } from 'react'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@/components/coss/segmented-control'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import {
  ANSI_NAMES,
  CURSOR_SHAPES,
  TERMINAL_COLORS,
  ansiOf,
  colorsOf,
  contrastNotes,
  overPalette,
  terminalOverrideSchema,
  withoutAnsi,
  withoutColor,
  withoutField,
} from '@/lib/workbench/terminal-appearance'
import type {
  TerminalColor,
  TerminalLook,
  TerminalOverride,
  TerminalPalette,
} from '@/lib/workbench/terminal-appearance'

const GROUPS = [
  { group: 'surface', title: 'Surface' },
  { group: 'interaction', title: 'Cursor and focus' },
  { group: 'state', title: 'States' },
  { group: 'syntax', title: 'Syntax' },
] as const

const LABEL = Object.fromEntries(
  TERMINAL_COLORS.map(({ key, label }) => [key, label]),
) as Record<TerminalColor, string>

export type EditorProps = {
  /** What this level sets. */
  value: TerminalOverride
  /** The palette this level inherits: the levels below it, resolved. */
  inherited: TerminalPalette
  /** The type and cursor this level inherits. */
  inheritedLook: TerminalLook
  /** A pane sets colours and its cursor; the type is the whole grid's. */
  fields: 'pane' | 'all'
  onChange: (next: TerminalOverride) => void
}

function ResetButton({
  label,
  onPress,
}: {
  label: string
  onPress: () => void
}) {
  return (
    <button
      type="button"
      aria-label={`Reset ${label}`}
      title={`Reset ${label} to what it inherits`}
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
      onClick={onPress}
    >
      <RotateCcw className="size-3" aria-hidden="true" />
    </button>
  )
}

function Swatch({
  label,
  colour,
  set,
  onPick,
}: {
  label: string
  colour: string
  set: boolean
  onPick: (value: string) => void
}) {
  return (
    <input
      type="color"
      aria-label={label}
      title={`${label} ${colour}${set ? ' (set here)' : ''}`}
      data-set={set || undefined}
      className="size-6 shrink-0 cursor-pointer rounded-sm border border-separator bg-transparent p-0 data-set:outline-2 data-set:outline-offset-1 data-set:outline-focus"
      value={colour}
      onChange={(event) => onPick(event.currentTarget.value.toLowerCase())}
    />
  )
}

/** The editor itself: grouped colours, the sixteen ANSI colours, the cursor, and (for a workspace or the application) the type. */
export function TerminalAppearanceEditor({
  value,
  inherited,
  inheritedLook,
  fields,
  onChange,
}: EditorProps) {
  const shown = overPalette(inherited, value)
  const colours = colorsOf(shown)
  const ansi = ansiOf(shown)
  const notes = contrastNotes(shown, value)
  const set = (next: TerminalOverride) => {
    const parsed = terminalOverrideSchema.safeParse(next)
    if (parsed.success) onChange(parsed.data)
  }
  const setColour = (key: TerminalColor, colour: string) =>
    set({ ...value, colors: { ...value.colors, [key]: colour } })
  const setAnsi = (index: number, colour: string) => {
    const next = [...(value.ansi ?? Array<string | null>(16).fill(null))]
    next[index] = colour
    set({ ...value, ansi: next })
  }

  return (
    <div className="flex flex-col gap-3" data-terminal-appearance-editor="">
      {GROUPS.map(({ group, title }) => (
        <fieldset key={group} className="flex flex-col gap-1.5">
          <legend
            data-appearance-recipe="metadata"
            className="mb-1 text-ink-muted"
          >
            {title}
          </legend>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            {TERMINAL_COLORS.filter((c) => c.group === group).map(
              ({ key, label }) => {
                const own = value.colors?.[key] !== undefined
                return (
                  <div key={key} className="flex min-w-0 items-center gap-1.5">
                    <Swatch
                      label={label}
                      colour={colours[key]}
                      set={own}
                      onPick={(colour) => setColour(key, colour)}
                    />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {label}
                    </span>
                    {own ? (
                      <ResetButton
                        label={label}
                        onPress={() => onChange(withoutColor(value, key))}
                      />
                    ) : null}
                  </div>
                )
              },
            )}
          </div>
        </fieldset>
      ))}

      <fieldset className="flex flex-col gap-1.5">
        <legend
          data-appearance-recipe="metadata"
          className="mb-1 text-ink-muted"
        >
          ANSI colours
        </legend>
        {[0, 8].map((start) => {
          // A row keeps room for reset controls only while one of its colours is set.
          const rowSet = value.ansi
            ?.slice(start, start + 8)
            .some((c) => c != null)
          return (
            <div key={start} className="flex items-center gap-1">
              {ansi.slice(start, start + 8).map((colour, offset) => {
                const index = start + offset
                const own = value.ansi?.[index] != null
                return (
                  <div key={index} className="flex flex-col items-center">
                    <Swatch
                      label={ANSI_NAMES[index]!}
                      colour={colour}
                      set={own}
                      onPick={(c) => setAnsi(index, c)}
                    />
                    {own ? (
                      <ResetButton
                        label={ANSI_NAMES[index]!}
                        onPress={() => onChange(withoutAnsi(value, index))}
                      />
                    ) : rowSet ? (
                      <span className="size-5" aria-hidden="true" />
                    ) : null}
                  </div>
                )
              })}
            </div>
          )
        })}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend
          data-appearance-recipe="metadata"
          className="mb-1 text-ink-muted"
        >
          Cursor
        </legend>
        <Row
          label="Shape"
          own={value.cursorShape !== undefined}
          onReset={() => onChange(withoutField(value, 'cursorShape'))}
        >
          <SegmentedControl size="sm" aria-label="Cursor shape">
            {CURSOR_SHAPES.map((shape) => (
              <Pick
                key={shape}
                label={shape[0]!.toUpperCase() + shape.slice(1)}
                pressed={
                  (value.cursorShape ?? inheritedLook.cursorShape) === shape
                }
                onPress={() => set({ ...value, cursorShape: shape })}
              />
            ))}
          </SegmentedControl>
        </Row>
        <Row
          label="Blink"
          own={value.cursorBlink !== undefined}
          onReset={() => onChange(withoutField(value, 'cursorBlink'))}
        >
          <SegmentedControl size="sm" aria-label="Cursor blink">
            <Pick
              label="Blink"
              pressed={
                (value.cursorBlink ?? inheritedLook.cursorBlink) !== false
              }
              onPress={() => set({ ...value, cursorBlink: true })}
            />
            <Pick
              label="Steady"
              pressed={
                (value.cursorBlink ?? inheritedLook.cursorBlink) === false
              }
              onPress={() => set({ ...value, cursorBlink: false })}
            />
          </SegmentedControl>
        </Row>
      </fieldset>

      {fields === 'all' ? (
        <TypeFields
          value={value}
          inheritedLook={inheritedLook}
          set={set}
          onChange={onChange}
        />
      ) : null}

      {notes.length > 0 ? (
        <ul
          role="status"
          data-appearance-recipe="metadata"
          className="flex flex-col gap-0.5 text-ochre-ink"
        >
          {notes.map(({ key, ratio }) => (
            <li key={key}>
              {LABEL[key]} reads at {ratio.toFixed(1)}:1 on the background; text
              wants 4.5:1. It is drawn as you chose.
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function Pick({
  label,
  pressed,
  onPress,
}: {
  label: string
  pressed: boolean
  onPress: () => void
}) {
  return (
    <SegmentedControlItem
      size="sm"
      aria-pressed={pressed}
      data-pressed={pressed ? '' : undefined}
      onClick={onPress}
    >
      {label}
    </SegmentedControlItem>
  )
}

function Row({
  label,
  own,
  onReset,
  children,
}: {
  label: string
  own: boolean
  onReset: () => void
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0 text-sm">{label}</span>
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
      {own ? (
        <ResetButton label={label} onPress={onReset} />
      ) : (
        <span className="size-5" />
      )}
    </div>
  )
}

const SLIDERS = [
  {
    key: 'fontScale',
    label: 'Size',
    min: 0.75,
    max: 1.6,
    step: 0.05,
    fallback: 1,
    unit: '×',
  },
  {
    key: 'fontWeight',
    label: 'Weight',
    min: 300,
    max: 700,
    step: 50,
    fallback: 450,
    unit: '',
  },
  {
    key: 'lineHeight',
    label: 'Line height',
    min: 1,
    max: 2.2,
    step: 0.05,
    fallback: 1.4,
    unit: '',
  },
] as const

function TypeFields({
  value,
  inheritedLook,
  set,
  onChange,
}: {
  value: TerminalOverride
  inheritedLook: TerminalLook
  set: (next: TerminalOverride) => void
  onChange: (next: TerminalOverride) => void
}) {
  const [family, setFamily] = useState(value.fontFamily ?? '')
  const commitFamily = () => {
    const trimmed = family.trim()
    if (trimmed === (value.fontFamily ?? '')) return
    if (trimmed) set({ ...value, fontFamily: trimmed })
    else onChange(withoutField(value, 'fontFamily'))
  }
  return (
    <fieldset className="flex flex-col gap-2">
      <legend data-appearance-recipe="metadata" className="mb-1 text-ink-muted">
        Type
      </legend>
      <Row
        label="Font"
        own={value.fontFamily !== undefined}
        onReset={() => {
          setFamily('')
          onChange(withoutField(value, 'fontFamily'))
        }}
      >
        <Input
          size="sm"
          className="font-mono"
          aria-label="Terminal font family"
          placeholder={inheritedLook.fontFamily ?? 'The code font'}
          spellCheck={false}
          value={family}
          onChange={(event) => setFamily(event.currentTarget.value)}
          onBlur={commitFamily}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitFamily()
          }}
        />
      </Row>
      {SLIDERS.map(({ key, label, min, max, step, fallback, unit }) => {
        const current = value[key] ?? inheritedLook[key] ?? fallback
        return (
          <Row
            key={key}
            label={label}
            own={value[key] !== undefined}
            onReset={() => onChange(withoutField(value, key))}
          >
            <div className="flex w-full items-center gap-2">
              <Slider
                aria-label={`Terminal ${label.toLowerCase()}`}
                min={min}
                max={max}
                step={step}
                value={current}
                onValueChange={(next) => {
                  const n = Array.isArray(next) ? next[0] : next
                  if (typeof n === 'number')
                    set({ ...value, [key]: Number(n.toFixed(2)) })
                }}
              />
              <span className="w-10 shrink-0 text-right font-mono text-sm tabular-nums">
                {key === 'fontWeight' ? current : current.toFixed(2)}
                {unit}
              </span>
            </div>
          </Row>
        )
      })}
    </fieldset>
  )
}

/** A reset-everything control the hosts place beside their own title. */
export function ResetAll({
  onPress,
  disabled,
}: {
  onPress: () => void
  disabled: boolean
}) {
  return (
    <Button size="sm" variant="outline" onClick={onPress} disabled={disabled}>
      Reset all
    </Button>
  )
}
