// SOURCING: zod (the override record's schema, as lib/appearance validates the rest of the person's appearance); culori (OKLCH to read a pinned background as a ground, WCAG contrast for the notes); components/terminal/terminal-generate, which makes each theme through the same placement as the page's terminal (terminal-theme, terminal-roles, terminal-ladder). The derivation of the sixteen ANSI colours mirrors terminal/src/workbench.rs `ansi_of` (both tests hold the slate's sixteen equal).
//
// How a terminal looks where the person made it differ from the application's
// theme (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §5.2, §5.4): one record
// shape at three levels, resolved in order, application → workspace → pane.
// The application's record lives with the rest of the appearance
// (lib/appearance `overrides.terminal`); the workspace's and each pane's live in
// the layout document the workbench core keeps, so they are saved with the
// layout and with each saved arrangement, and a pane's travels with its tab.
//
// A record holds only what the person changed; everything else is inherited,
// and each field can be reset on its own without touching the rest. A level's
// theme is a preset and a few controls; every colour follows from them
// (terminal-generate.ts). A colour the person pins is drawn as pinned: one that
// reads poorly is told (`contrastNotes`), never quietly moved.
import { converter, wcagContrast } from 'culori'
import { z } from 'zod'
import {
  GROUND,
  PRESET_IDS,
  generate,
  mergeChoices,
  pagePalette,
} from '@/components/terminal/terminal-generate'
import type {
  GeneratedPalette,
  PageTerminal,
  ThemeChoice,
} from '@/components/terminal/terminal-generate'

const oklch = converter('oklch')

export type { PageTerminal, ThemeChoice }

/** The palette the Rust terminal reads (terminal/src/lib.rs `Palette`). */
export type TerminalPalette = GeneratedPalette & {
  cursor?: string
  ansi?: (string | null)[]
}

/** The colours a person may set, by the name the editor shows them under. */
export const TERMINAL_COLORS = [
  { key: 'bg', label: 'Background', group: 'surface' },
  { key: 'text', label: 'Text', group: 'surface' },
  { key: 'bright', label: 'Bright text', group: 'surface' },
  { key: 'muted', label: 'Muted text', group: 'surface' },
  { key: 'line', label: 'Rules', group: 'surface' },
  { key: 'selection', label: 'Selection', group: 'surface' },
  { key: 'accent', label: 'Accent', group: 'interaction' },
  { key: 'cursor', label: 'Cursor', group: 'interaction' },
  { key: 'focus', label: 'Focus', group: 'interaction' },
  { key: 'mark', label: 'Match', group: 'interaction' },
  { key: 'success', label: 'Success', group: 'state' },
  { key: 'warning', label: 'Warning', group: 'state' },
  { key: 'error', label: 'Error', group: 'state' },
  { key: 'link', label: 'Link', group: 'state' },
  { key: 'approval', label: 'Approval', group: 'state' },
  { key: 'keyword', label: 'Keyword', group: 'syntax' },
  { key: 'string', label: 'String', group: 'syntax' },
  { key: 'number', label: 'Number', group: 'syntax' },
  { key: 'function', label: 'Function', group: 'syntax' },
  { key: 'variable', label: 'Variable', group: 'syntax' },
  { key: 'type', label: 'Type', group: 'syntax' },
  { key: 'tag', label: 'Tag', group: 'syntax' },
  { key: 'comment', label: 'Comment', group: 'syntax' },
] as const
export type TerminalColor = (typeof TERMINAL_COLORS)[number]['key']

/** The ANSI colours' names, normal then bright. */
export const ANSI_NAMES = [
  'Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White',
  'Bright black', 'Bright red', 'Bright green', 'Bright yellow',
  'Bright blue', 'Bright magenta', 'Bright cyan', 'Bright white',
] as const // prettier-ignore

export const CURSOR_SHAPES = ['block', 'bar', 'underline'] as const
export type CursorShape = (typeof CURSOR_SHAPES)[number]

const hex = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, 'A colour is #rrggbb.')
  .transform((value) => value.toLowerCase())

/** A level's theme (terminal-generate.ts): a preset to start from, and the controls it moves. */
export const themeChoiceSchema = z.strictObject({
  preset: z.enum(PRESET_IDS).optional(),
  hue: z.number().min(0).max(360).optional(),
  tint: z.number().min(GROUND.tint.min).max(GROUND.tint.max).optional(),
  lightness: z
    .number()
    .min(GROUND.lightness.min)
    .max(GROUND.lightness.max)
    .optional(),
  accent: z.number().min(0).max(360).optional(),
  colour: z.number().min(0.3).max(1.6).optional(),
  contrast: z.number().min(0.8).max(1.5).optional(),
  depth: z.number().min(0.4).max(2.5).optional(),
})

export const terminalOverrideSchema = z.strictObject({
  /** The theme this level makes; every colour it does not pin follows from it. */
  theme: themeChoiceSchema.optional(),
  /** Colours pinned at this level: drawn as set, whatever the theme. */
  colors: z
    .partialRecord(
      z.enum(TERMINAL_COLORS.map(({ key }) => key) as [TerminalColor]),
      hex,
    )
    .optional(),
  /** Sixteen entries; null inherits that one. */
  ansi: z.array(hex.nullable()).length(16).optional(),
  cursorShape: z.enum(CURSOR_SHAPES).optional(),
  cursorBlink: z.boolean().optional(),
  /** The type is one grid, so these hold for the whole workspace, not a pane. */
  fontFamily: z.string().trim().min(1).max(80).optional(),
  fontScale: z.number().min(0.75).max(1.6).optional(),
  fontWeight: z.number().int().min(300).max(700).optional(),
  lineHeight: z.number().min(1).max(2.2).optional(),
})
export type TerminalOverride = z.infer<typeof terminalOverrideSchema>

/** The fields a pane may set: its colours and its cursor's; type is the grid's. */
export const PANE_FIELDS = [
  'theme',
  'colors',
  'ansi',
  'cursorShape',
  'cursorBlink',
] as const
export const TYPE_FIELDS = [
  'fontFamily',
  'fontScale',
  'fontWeight',
  'lineHeight',
] as const

/** A record as stored, or nothing when what was stored cannot be read. */
export function readOverride(value: unknown): TerminalOverride | undefined {
  if (value === null || value === undefined) return undefined
  const parsed = terminalOverrideSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

/** Whether a record changes nothing, so it need not be kept. */
export function isEmptyOverride(o: TerminalOverride | undefined) {
  if (!o) return true
  return Object.entries(o).every(([key, value]) => {
    if (value === undefined) return true
    if (key === 'colors' || key === 'theme')
      return Object.keys(value as object).length === 0
    if (key === 'ansi') return (value as unknown[]).every((c) => c === null)
    return false
  })
}

/** `o` with one colour reset to what it inherits. */
export function withoutColor(o: TerminalOverride, key: TerminalColor) {
  const { [key]: _, ...colors } = o.colors ?? {}
  return tidy({ ...o, colors })
}

/** `o` with one ANSI colour reset to what it inherits. */
export function withoutAnsi(o: TerminalOverride, index: number) {
  const ansi = (o.ansi ?? Array<string | null>(16).fill(null)).map((c, i) =>
    i === index ? null : c,
  )
  return tidy({ ...o, ansi })
}

/** `o` with one field reset to what it inherits. */
export function withoutField(o: TerminalOverride, key: keyof TerminalOverride) {
  const { [key]: _, ...rest } = o
  return tidy(rest)
}

/** `o` with its theme changed by `change`; a theme left choosing nothing is dropped. */
export function withTheme(o: TerminalOverride, change: Partial<ThemeChoice>) {
  const theme: ThemeChoice = { ...o.theme, ...change }
  for (const key of Object.keys(theme) as (keyof ThemeChoice)[])
    if (theme[key] === undefined) delete theme[key]
  return tidy({ ...o, theme })
}

/**
 * `o` starting again from `preset`: the controls it had moved go, and so does
 * a pinned background, which would hide the preset's ground.
 */
export function withPreset(o: TerminalOverride, preset: string | undefined) {
  const { bg: _, ...colors } = o.colors ?? {}
  return tidy({ ...o, colors, theme: preset ? { preset } : {} })
}

function tidy(o: TerminalOverride): TerminalOverride {
  const out: TerminalOverride = { ...o }
  if (out.theme && Object.keys(out.theme).length === 0) delete out.theme
  if (out.colors && Object.keys(out.colors).length === 0) delete out.colors
  if (out.ansi?.every((c) => c === null)) delete out.ansi
  for (const key of Object.keys(out) as (keyof TerminalOverride)[])
    if (out[key] === undefined) delete out[key]
  return out
}

/** Which palette keys each colour the person sets is drawn as. */
const KEYS: Record<TerminalColor, (keyof TerminalPalette)[]> = {
  bg: ['bg'],
  text: ['ink'],
  bright: ['bright', 'heading', 'completedInk'],
  muted: ['muted', 'textDisabled'],
  line: ['line'],
  selection: ['selection', 'selectedRow'],
  accent: ['accent', 'sage'],
  cursor: ['cursor'],
  focus: ['focus'],
  mark: ['mark'],
  success: ['success', 'diffAddedMark'],
  warning: ['warning', 'gold'],
  error: ['error', 'diffRemovedMark'],
  link: ['link', 'info'],
  approval: ['approval'],
  keyword: ['syntaxKeyword'],
  string: ['syntaxString'],
  number: ['syntaxNumber'],
  function: ['syntaxFunction'],
  variable: ['syntaxVariable'],
  type: ['syntaxType'],
  tag: ['syntaxTag'],
  comment: ['syntaxComment'],
}

/** What each colour the person may set currently draws as in `palette`. */
export function colorsOf(
  palette: TerminalPalette,
): Record<TerminalColor, string> {
  const out = {} as Record<TerminalColor, string>
  for (const { key } of TERMINAL_COLORS) {
    const first = KEYS[key][0]!
    out[key] =
      (palette[first] as string | undefined) ??
      (key === 'cursor' ? palette.accent : palette.ink)
  }
  return out
}

/**
 * What a level pins over the palette it inherits: each colour it sets
 * replaces, and each ANSI colour it sets replaces that one.
 */
export function overPalette(
  base: TerminalPalette,
  o: TerminalOverride | undefined,
): TerminalPalette {
  if (!o || (!o.colors && !o.ansi)) return base
  const next: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(o.colors ?? {}) as [
    TerminalColor,
    string,
  ][])
    for (const target of KEYS[key]) next[target] = value
  if (o.ansi) {
    const inherited = base.ansi ?? Array<string | null>(16).fill(null)
    next.ansi = o.ansi.map((c, i) => c ?? inherited[i] ?? null)
  }
  return next as TerminalPalette
}

/**
 * Each level's theme, with a pinned background read as the ground it names:
 * everything a step from the background (raised rows, rules, the canvas, call
 * blocks, diff rows) is placed again on it, not carried by a fixed step.
 */
function choiceOf(o: TerminalOverride | undefined): ThemeChoice | undefined {
  const bg = o?.colors?.bg
  if (!bg) return o?.theme
  const ground = oklch(bg)!
  return {
    ...o?.theme,
    hue: ground.h ?? 0,
    tint: Math.min(GROUND.tint.max, ground.c),
    lightness: Math.min(
      GROUND.lightness.max,
      Math.max(GROUND.lightness.min, ground.l),
    ),
  }
}

/** The theme the levels make together, in order; none when no level makes one. */
export function themeOf(...levels: (TerminalOverride | undefined)[]) {
  return mergeChoices(levels.map(choiceOf))
}

/**
 * Every level over the page's terminal, in order: application, workspace,
 * pane. Their theme is generated once (terminal-generate.ts), then each
 * level's pinned colours go over it.
 */
export function resolvePalette(
  page: PageTerminal,
  ...levels: (TerminalOverride | undefined)[]
): TerminalPalette {
  const theme = themeOf(...levels)
  const base: TerminalPalette = theme
    ? generate(page, theme).palette
    : pagePalette(page)
  return levels.reduce<TerminalPalette>(overPalette, base)
}

/** Whether a record changes how the terminal is coloured. */
const colours = (o: TerminalOverride | undefined) =>
  !!o && (!!o.theme || !!o.colors || !!o.ansi)

/** How the type and the cursor are set: the last level that says wins. */
export type TerminalLook = {
  cursorShape?: CursorShape
  cursorBlink?: boolean
  fontFamily?: string
  fontScale?: number
  fontWeight?: number
  lineHeight?: number
}

export function resolveLook(
  ...levels: (TerminalOverride | undefined)[]
): TerminalLook {
  const look: TerminalLook = {}
  for (const level of levels) {
    if (!level) continue
    for (const key of [
      'cursorShape',
      'cursorBlink',
      'fontFamily',
      'fontScale',
      'fontWeight',
      'lineHeight',
    ] as const) {
      if (level[key] !== undefined)
        (look as Record<string, unknown>)[key] = level[key]
    }
  }
  return look
}

/** The CSS custom properties the workspace's grid takes its type from (cell-grid.css). */
export function lookProperties(
  look: TerminalLook,
): Record<string, string | undefined> {
  return {
    '--terminal-font': look.fontFamily
      ? `${JSON.stringify(look.fontFamily)}, var(--appearance-font-mono, var(--font-mono))`
      : undefined,
    '--terminal-font-scale': look.fontScale?.toString(),
    '--terminal-font-weight': look.fontWeight?.toString(),
    '--terminal-line-height': look.lineHeight?.toString(),
  }
}

/** The bright eight sit this far from the normal toward the bright text (workbench.rs BRIGHT_LIFT). */
const BRIGHT_LIFT = 1 / 3

function mix(from: string, to: string, t: number) {
  const channel = (c: string, i: number) =>
    parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16)
  const parts = [0, 1, 2].map((i) => {
    const a = channel(from, i)
    const b = channel(to, i)
    return Math.round(a + (b - a) * t)
      .toString(16)
      .padStart(2, '0')
  })
  return `#${parts.join('')}`
}

/**
 * The sixteen ANSI colours `palette` draws: each one the person set, the rest
 * from the roles as the Rust terminal derives them (workbench.rs `ansi_of`).
 */
export function ansiOf(palette: TerminalPalette): string[] {
  const normal = [
    palette.deep,
    palette.error,
    palette.success,
    palette.warning,
    palette.link,
    palette.syntaxKeyword,
    palette.accent,
    palette.ink,
  ]
  const lift = (c: string) => mix(c, palette.bright, BRIGHT_LIFT)
  const derived = [
    ...normal,
    palette.muted,
    ...normal.slice(1, 7).map(lift),
    palette.bright,
  ]
  return derived.map((c, i) => palette.ansi?.[i] ?? c)
}

/** The readable-text threshold (WCAG 1.4.3), as terminal-roles holds it. */
const TEXT_RATIO = 4.5

/**
 * The colours a level sets that read below 4.5:1 on its background, so the
 * editor can say so. They are drawn as chosen.
 */
export function contrastNotes(
  palette: TerminalPalette,
  o: TerminalOverride | undefined,
) {
  const notes: { key: TerminalColor; ratio: number }[] = []
  const surface = new Set(['bg', 'line', 'selection', 'cursor', 'focus'])
  for (const key of Object.keys(o?.colors ?? {}) as TerminalColor[]) {
    if (surface.has(key)) continue
    const fg = palette[KEYS[key][0]!] as string
    const ratio = wcagContrast(fg, palette.bg)
    if (ratio < TEXT_RATIO) notes.push({ key, ratio })
  }
  if (o?.colors?.bg) {
    const ratio = wcagContrast(palette.ink, palette.bg)
    if (ratio < TEXT_RATIO) notes.push({ key: 'text', ratio })
  }
  return notes
}

/** The records a workbench's layout keeps (WorkbenchHandle `appearance_overrides`). */
export type WorkbenchRecords = {
  workspace: unknown
  panes: Record<string, unknown>
}

/**
 * Everything a workbench draws its terminals in, from the page's terminal,
 * the application's record and the records its layout keeps: the workspace's palette (none when
 * it sets no colour, so the page's own stands), each restyled pane's, and the
 * cursor for the focused pane. A record that cannot be read is left out, as if
 * it set nothing.
 */
export function resolveWorkbench(
  page: PageTerminal,
  appOverride: TerminalOverride | undefined,
  records: WorkbenchRecords,
  focused?: string,
) {
  const workspace = readOverride(records.workspace)
  const panes: Record<
    string,
    { override: TerminalOverride; palette: TerminalPalette }
  > = {}
  for (const [id, value] of Object.entries(records.panes)) {
    const override = readOverride(value)
    if (!override || isEmptyOverride(override)) continue
    panes[id] = {
      override,
      palette: resolvePalette(page, appOverride, workspace, override),
    }
  }
  return {
    workspace,
    /** None where the workspace colours nothing of its own, so the page's stands. */
    workspacePalette: colours(workspace)
      ? resolvePalette(page, appOverride, workspace)
      : undefined,
    panes,
    /** The cursor for the pane with focus; the type for the whole workspace. */
    look: resolveLook(
      appOverride,
      workspace,
      focused ? panes[focused]?.override : undefined,
    ),
    /** What the workspace itself sets of the type, to put on its root. */
    workspaceType: resolveLook(workspace && pick(workspace, TYPE_FIELDS)),
  }
}

function pick<T extends object, K extends keyof T>(o: T, keys: readonly K[]) {
  const out = {} as Pick<T, K>
  for (const key of keys) if (o[key] !== undefined) out[key] = o[key]
  return out
}
