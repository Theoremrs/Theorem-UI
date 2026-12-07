// SOURCING: components/terminal/terminal-generate (the presets and controls a theme is made of, and the generation every preview and the grid share); lib/workbench/terminal-appearance (the record, its resolution, per-field resets, contrast notes); coss ui SegmentedControl, Input and Collapsible, the shadcn Slider and Button the settings pages use; the platform's colour input for a pinned colour. One editor for every level of a terminal's look, application (settings), workspace and pane (WorkbenchAppearance): choose a theme, make it yours with a few controls, and pin a colour only where nothing else will do.
import { ChevronRight, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@/components/coss/segmented-control'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@/components/coss/collapsible'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import {
  GROUND,
  THEME_PRESETS,
  generate,
  settled,
} from '@/components/terminal/terminal-generate'
import {
  ANSI_NAMES,
  CURSOR_SHAPES,
  TERMINAL_COLORS,
  ansiOf,
  colorsOf,
  contrastNotes,
  resolvePalette,
  terminalOverrideSchema,
  themeOf,
  withPreset,
  withTheme,
  withoutAnsi,
  withoutColor,
  withoutField,
} from '@/lib/workbench/terminal-appearance'
import type {
  PageTerminal,
  TerminalColor,
  TerminalLook,
  TerminalOverride,
  TerminalPalette,
  ThemeChoice,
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
  /** The page's terminal every level is made over. */
  page: PageTerminal
  /** The levels below this one, lowest first: none for the application. */
  below: (TerminalOverride | undefined)[]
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
      title={`${label} ${colour}${set ? ' (pinned here)' : ''}`}
      data-set={set || undefined}
      className="size-6 shrink-0 cursor-pointer rounded-sm border border-separator bg-transparent p-0 data-set:outline-2 data-set:outline-offset-1 data-set:outline-focus"
      value={colour}
      onChange={(event) => onPick(event.currentTarget.value.toLowerCase())}
    />
  )
}

function Legend({ children }: { children: React.ReactNode }) {
  return (
    <legend data-appearance-recipe="metadata" className="mb-1 text-ink-muted">
      {children}
    </legend>
  )
}

/**
 * A few lines of a terminal in `palette`: the conversation's canvas with a
 * call block on it, then the panel with a prompt, results, code and a diff.
 */
export function TerminalPreview({ palette }: { palette: TerminalPalette }) {
  const p = palette
  const row = 'flex gap-[1ch] whitespace-pre px-2'
  return (
    <div
      aria-hidden="true"
      data-terminal-preview=""
      className="overflow-hidden rounded-md border border-separator font-mono text-xs leading-5"
      style={{ background: p.bg, color: p.ink }}
    >
      <div className="py-1" style={{ background: p.canvas }}>
        <div className={row}>
          <span style={{ background: p.call, color: p.callInk }} className="px-1">
            read
          </span>
          <span style={{ color: p.muted }}>src/app.ts</span>
        </div>
        <div className={row}>
          <span>The tests pass; one note on the build.</span>
        </div>
      </div>
      <div className="py-1">
        <div className={row}>
          <span style={{ color: p.accent }}>❯</span>
          <span style={{ color: p.bright }}>bun test</span>
        </div>
        <div className={row}>
          <span style={{ color: p.success }}>✓ 42 pass</span>
          <span style={{ color: p.error }}>✗ 1 fail</span>
          <span style={{ color: p.warning }}>! 2 skip</span>
        </div>
        <div className={row}>
          <span style={{ color: p.syntaxKeyword }}>const</span>
          <span>
            <span style={{ color: p.syntaxVariable }}>n</span> ={' '}
            <span style={{ color: p.syntaxFunction }}>count</span>(
            <span style={{ color: p.syntaxString }}>'tests'</span>,{' '}
            <span style={{ color: p.syntaxNumber }}>42</span>)
          </span>
          <span style={{ color: p.syntaxComment }}>// ok</span>
        </div>
        <div className={row} style={{ background: p.removedLine }}>
          <span style={{ color: p.diffRemovedMark }}>-</span>
          <span>return build(old)</span>
        </div>
        <div className={row} style={{ background: p.addedLine }}>
          <span style={{ color: p.diffAddedMark }}>+</span>
          <span>return build(next)</span>
        </div>
        <div className={row}>
          <span style={{ color: p.mark }}>matched</span>
          <span style={{ color: p.link }}>https://theorem.rs</span>
        </div>
      </div>
    </div>
  )
}

/** One preset as a choice: its ground, accent and states, and its name in its own ink. */
function PresetCard({
  label,
  palette,
  pressed,
  onPress,
}: {
  label: string
  palette: TerminalPalette
  pressed: boolean
  onPress: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      data-terminal-preset={label}
      onClick={onPress}
      className="flex min-w-0 flex-col gap-1 rounded-md border border-separator p-1.5 text-left outline-offset-2 hover:border-control focus-visible:outline-2 focus-visible:outline-focus aria-pressed:border-focus aria-pressed:outline-1 aria-pressed:outline-focus"
      style={{ background: palette.bg }}
    >
      <span className="flex gap-1" aria-hidden="true">
        {[palette.accent, palette.success, palette.error, palette.mark].map(
          (colour, index) => (
            <span
              key={index}
              className="h-1.5 flex-1 rounded-full"
              style={{ background: colour }}
            />
          ),
        )}
      </span>
      <span
        className="truncate font-mono text-xs"
        style={{ color: palette.ink }}
      >
        {label}
      </span>
    </button>
  )
}

type Control = {
  key: keyof ThemeChoice
  label: string
  min: number
  max: number
  step: number
  /** How the value is said beside the slider. */
  show: (value: number) => string
  /** A strip of what the slider moves through, under it. */
  strip?: (value: ReturnType<typeof settled>) => string
}

const hues = (l: number, c: number) =>
  `linear-gradient(to right, ${Array.from({ length: 13 }, (_, i) => `oklch(${l} ${c} ${i * 30})`).join(', ')})`

const percent = (value: number) => `${Math.round(value * 100)}%`

const CONTROL_ROWS: Control[] = [
  {
    key: 'hue',
    label: 'Background hue',
    min: 0,
    max: 359,
    step: 1,
    show: (v) => `${Math.round(v)}°`,
    strip: (s) => hues(0.55, Math.max(0.08, s.tint * 2)),
  },
  {
    key: 'tint',
    label: 'Tint',
    min: GROUND.tint.min,
    max: GROUND.tint.max,
    step: 0.002,
    show: (v) => percent(v / GROUND.tint.max),
  },
  {
    key: 'lightness',
    label: 'Brightness',
    min: GROUND.lightness.min,
    max: GROUND.lightness.max,
    step: 0.005,
    show: (v) =>
      percent(
        (v - GROUND.lightness.min) / (GROUND.lightness.max - GROUND.lightness.min),
      ),
  },
  {
    key: 'accent',
    label: 'Accent hue',
    min: 0,
    max: 359,
    step: 1,
    show: (v) => `${Math.round(v)}°`,
    strip: () => hues(0.72, 0.12),
  },
  {
    key: 'colour',
    label: 'Colourfulness',
    min: 0.3,
    max: 1.6,
    step: 0.05,
    show: percent,
  },
  { key: 'contrast', label: 'Contrast', min: 0.8, max: 1.5, step: 0.05, show: percent },
  { key: 'depth', label: 'Depth', min: 0.4, max: 2.5, step: 0.05, show: percent },
]

/** The accent's hue as `palette` draws it, for the slider before the person moves it. */
function accentHue(palette: TerminalPalette) {
  const match = /^#([0-9a-f]{6})$/i.exec(palette.accent)
  if (!match) return 0
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(match[1]!.slice(i, i + 2), 16) / 255) as [number, number, number] // prettier-ignore
  // OKLab's hue, from linear sRGB (Björn Ottosson's matrices).
  const lin = (u: number) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4)
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return ((Math.atan2(Bb, A) * 180) / Math.PI + 360) % 360
}

/**
 * The editor itself: a theme to start from, the controls that make it the
 * person's, the cursor and (for a workspace or the application) the type, and
 * under Advanced, colours pinned one by one.
 */
export function TerminalAppearanceEditor({
  value,
  page,
  below,
  inheritedLook,
  fields,
  onChange,
}: EditorProps) {
  const inherited = useMemo(
    () => resolvePalette(page, ...below),
    [page, below],
  )
  const shown = useMemo(
    () => resolvePalette(page, ...below, value),
    [page, below, value],
  )
  const theme = themeOf(...below, value)
  const now = settled(page, theme)
  const fallback = theme ? generate(page, theme).fallback : false
  const presets = useMemo(
    () =>
      THEME_PRESETS.map((preset) => ({
        ...preset,
        palette: generate(page, { preset: preset.id }).palette,
      })),
    [page],
  )
  const colours = colorsOf(shown)
  const ansi = ansiOf(shown)
  const notes = contrastNotes(shown, value)
  const pinned =
    Object.keys(value.colors ?? {}).length +
    (value.ansi?.filter((c) => c != null).length ?? 0)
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
  const own = value.theme?.preset

  return (
    <div className="flex flex-col gap-4" data-terminal-appearance-editor="">
      <TerminalPreview palette={shown} />

      <fieldset className="flex flex-col gap-1.5">
        <Legend>Theme</Legend>
        <div
          className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-1.5"
          data-terminal-presets=""
        >
          <PresetCard
            label={below.length === 0 ? 'Your palette' : 'Inherited'}
            palette={inherited}
            pressed={own === undefined}
            onPress={() => onChange(withPreset(value, undefined))}
          />
          {presets.map((preset) => (
            <PresetCard
              key={preset.id}
              label={preset.label}
              palette={preset.palette}
              pressed={own === preset.id}
              onPress={() => onChange(withPreset(value, preset.id))}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2" data-terminal-controls="">
        <Legend>Make it yours</Legend>
        {CONTROL_ROWS.map((control) => {
          const current =
            control.key === 'accent'
              ? (now.accent ?? accentHue(shown))
              : (now[control.key as Exclude<keyof typeof now, 'preset' | 'editor'>] as number)
          const setHere = value.theme?.[control.key] !== undefined
          return (
            <Row
              key={control.key}
              label={control.label}
              own={setHere}
              onReset={() => onChange(withTheme(value, { [control.key]: undefined }))}
            >
              <div className="flex w-full min-w-0 items-center gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Slider
                    aria-label={`Terminal ${control.label.toLowerCase()}`}
                    min={control.min}
                    max={control.max}
                    step={control.step}
                    value={[current]}
                    onValueChange={(next) => {
                      const n = Array.isArray(next) ? next[0] : next
                      if (typeof n === 'number')
                        set(withTheme(value, { [control.key]: Number(n.toFixed(3)) }))
                    }}
                    getAriaValueText={(_, n) => control.show(n)}
                  />
                  {control.strip ? (
                    <span
                      aria-hidden="true"
                      className="h-1 rounded-full"
                      style={{ background: control.strip(now) }}
                    />
                  ) : null}
                </div>
                <span className="w-11 shrink-0 text-right font-mono text-sm tabular-nums">
                  {control.show(current)}
                </span>
              </div>
            </Row>
          )
        })}
        {fallback ? (
          <p role="status" data-appearance-recipe="metadata" className="text-ochre-ink">
            Not every colour can be made to read on this ground, so the terminal
            shows the known readable slate instead. Lower the tint or the
            contrast, or move the brightness.
          </p>
        ) : null}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <Legend>Cursor</Legend>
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

      <Collapsible defaultOpen={pinned > 0}>
        <CollapsibleTrigger className="group flex w-full items-center gap-1 rounded-sm text-left text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus">
          <ChevronRight
            aria-hidden="true"
            className="size-3.5 transition-transform group-data-panel-open:rotate-90"
          />
          <span data-appearance-recipe="metadata">
            Advanced: pin colours{pinned > 0 ? ` (${pinned} pinned)` : ''}
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="flex flex-col gap-3 pt-2" data-terminal-pins="">
            <p data-appearance-recipe="metadata" className="text-ink-muted">
              A pinned colour is drawn as you set it, whatever the theme does.
              Everything you leave unpinned keeps following the theme.
            </p>
            {GROUPS.map(({ group, title }) => (
              <fieldset key={group} className="flex flex-col gap-1.5">
                <Legend>{title}</Legend>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                  {TERMINAL_COLORS.filter((c) => c.group === group).map(
                    ({ key, label }) => {
                      const ownColour = value.colors?.[key] !== undefined
                      return (
                        <div
                          key={key}
                          className="flex min-w-0 items-center gap-1.5"
                        >
                          <Swatch
                            label={label}
                            colour={colours[key]}
                            set={ownColour}
                            onPick={(colour) => setColour(key, colour)}
                          />
                          <span className="min-w-0 flex-1 truncate text-sm">
                            {label}
                          </span>
                          {ownColour ? (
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
              <Legend>ANSI colours</Legend>
              {[0, 8].map((start) => {
                // A row keeps room for reset controls only while one of its colours is set.
                const rowSet = value.ansi
                  ?.slice(start, start + 8)
                  .some((c) => c != null)
                return (
                  <div key={start} className="flex items-center gap-1">
                    {ansi.slice(start, start + 8).map((colour, offset) => {
                      const index = start + offset
                      const ownAnsi = value.ansi?.[index] != null
                      return (
                        <div key={index} className="flex flex-col items-center">
                          <Swatch
                            label={ANSI_NAMES[index]!}
                            colour={colour}
                            set={ownAnsi}
                            onPick={(c) => setAnsi(index, c)}
                          />
                          {ownAnsi ? (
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
          </div>
        </CollapsiblePanel>
      </Collapsible>

      {notes.length > 0 ? (
        <ul
          role="status"
          data-appearance-recipe="metadata"
          className="flex flex-col gap-0.5 text-ochre-ink"
        >
          {notes.map(({ key, ratio }) => (
            <li key={key}>
              {LABEL[key]} reads at {ratio.toFixed(1)}:1 on the background; text
              wants 4.5:1. It is drawn as you pinned it.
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
      <span className="w-28 shrink-0 text-sm">{label}</span>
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
    label: 'Text size',
    min: 0.75,
    max: 1.6,
    step: 0.05,
    fallback: 1,
    unit: '×',
  },
  {
    key: 'lineHeight',
    label: 'Density',
    min: 1,
    max: 2.2,
    step: 0.05,
    fallback: 1.4,
    unit: '',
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
      <Legend>Type</Legend>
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
                value={[current]}
                onValueChange={(next) => {
                  const n = Array.isArray(next) ? next[0] : next
                  if (typeof n === 'number')
                    set({ ...value, [key]: Number(n.toFixed(2)) })
                }}
              />
              <span className="w-11 shrink-0 text-right font-mono text-sm tabular-nums">
                {key === 'fontWeight' ? current : current.toFixed(2)}
                {unit}
              </span>
            </div>
          </Row>
        )
      })}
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
