// SOURCING: culori (OKLCH, gamut clamping, WCAG contrast, hex output); terminal-theme.ts's themeOnGround, terminal-roles.ts's rolesOfTheme and terminal-ladder.ts's ladderPalette, the one path a workspace's terminal is already worked out by; terminal-editor.ts's editors for the code colours. No colour is placed here that those do not place: a theme is a ground and a few departures from the slate's relationships, and everything else follows from them.
//
// A terminal theme a person makes (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0
// §5.2): a preset or the page's own terminal to start from, then a handful of
// controls, each with one meaning:
// - the ground: the background's hue, how tinted it is, and how light. The
//   terminal is a dark surface in every workspace (terminal-theme.ts), so its
//   lightness stays dark;
// - depth: how far the raised rows, rules and the idle cursor step from it;
// - contrast: how strongly each text colour stands on it, in the theme and in
//   the ladder's registers, never below 4.5:1;
// - accent: the hue of the prompt, focus and accent;
// - colour: how colourful the state and code colours are.
// The ground goes through the same placement as a workspace's terminal
// (themeOnGround, rolesOfTheme, ladderPalette), so text keeps its contrast,
// diff rows their distance, the mark its place opposite the ground, and the
// canvas and call blocks their steps. Accent and colour then move the
// chromatic colours in hue and chroma only, and a colour that would no longer
// read is lifted until it does.
import { clampChroma, converter, formatHex, wcagContrast } from 'culori'
import type { Oklch } from 'culori'
import { CANVAS_STEP, themeOnGround } from './terminal-theme'
import { GITHUB_DARK, VITESSE_DARK } from './terminal-editor'
import type { TerminalEditor } from './terminal-editor'
import { rolesOfTheme } from './terminal-roles'
import type { TerminalRoles } from './terminal-roles'
import { ladderPalette } from './terminal-ladder'

const oklch = converter('oklch')

function at(colour: string): Oklch {
  const parsed = oklch(colour)
  if (!parsed) throw new Error(`not a colour: ${colour}`)
  return { ...parsed, h: parsed.h ?? 0 }
}
const hex = (colour: Oklch) => formatHex(clampChroma(colour, 'oklch'))

/** What the page's terminals are drawn in before any theme: its roles and its editor. */
export type PageTerminal = { roles: TerminalRoles; editor: TerminalEditor }

/** The palette the Rust terminal reads (terminal/src/lib.rs `Palette`). */
export type GeneratedPalette = ReturnType<typeof ladderPalette>

/** The ground's bounds: dark enough that every rule placing text on it holds. */
export const GROUND = {
  lightness: { min: 0.12, max: 0.36 },
  tint: { min: 0, max: 0.1 },
} as const

type Preset = {
  id: string
  label: string
  /** The ground, as OKLCH lightness, chroma and hue. */
  ground: { l: number; c: number; h: number }
  editor: TerminalEditor
  /** The accent's hue, where the preset turns it from the slate's sage. */
  accent?: number
}

const vitesse = at(VITESSE_DARK.ground)

/**
 * The themes a person starts from. Slate is pi's, where every relationship
 * was measured; Graphite and Vitesse are the grounds the built-in palettes
 * draw their terminals on (scripts/palettes.ts); the rest turn the ground and
 * the accent together, so the accent belongs to the ground it sits on.
 */
export const THEME_PRESETS: readonly Preset[] = [
  { id: 'slate', label: 'Slate', ground: { l: 0.2617, c: 0.0233, h: 262.4 }, editor: GITHUB_DARK },
  { id: 'graphite', label: 'Graphite', ground: { l: 0.245, c: 0.006, h: 60 }, editor: GITHUB_DARK },
  {
    id: 'vitesse',
    label: 'Vitesse',
    ground: { l: vitesse.l - CANVAS_STEP, c: vitesse.c, h: vitesse.h! },
    editor: VITESSE_DARK,
  },
  { id: 'midnight', label: 'Midnight', ground: { l: 0.2, c: 0.045, h: 268 }, editor: GITHUB_DARK, accent: 235 },
  { id: 'burgundy', label: 'Burgundy', ground: { l: 0.235, c: 0.055, h: 12 }, editor: GITHUB_DARK, accent: 35 },
  { id: 'moss', label: 'Moss', ground: { l: 0.235, c: 0.035, h: 150 }, editor: GITHUB_DARK, accent: 135 },
  { id: 'plum', label: 'Plum', ground: { l: 0.225, c: 0.045, h: 318 }, editor: GITHUB_DARK, accent: 330 },
  { id: 'ember', label: 'Ember', ground: { l: 0.24, c: 0.035, h: 55 }, editor: GITHUB_DARK, accent: 65 },
] // prettier-ignore

export const PRESET_IDS = THEME_PRESETS.map(({ id }) => id) as [string, ...string[]]

/**
 * One level's theme, as stored: only what the person chose. A level that
 * chooses a preset starts again from it, so what a level below chose of the
 * ground or the controls no longer applies; a level that only moves a control
 * moves it over what it inherits.
 */
export type ThemeChoice = {
  preset?: string
  hue?: number
  tint?: number
  lightness?: number
  accent?: number
  colour?: number
  contrast?: number
  depth?: number
}

export const CONTROLS = [
  'hue',
  'tint',
  'lightness',
  'accent',
  'colour',
  'contrast',
  'depth',
] as const satisfies readonly (keyof ThemeChoice)[]

/** The levels' choices, in order, as one: a preset starts again, a control goes over. */
export function mergeChoices(
  levels: readonly (ThemeChoice | undefined)[],
): ThemeChoice | undefined {
  let merged: ThemeChoice | undefined
  for (const level of levels) {
    if (!level || Object.keys(level).length === 0) continue
    merged = level.preset !== undefined ? { ...level } : { ...merged, ...level }
  }
  return merged
}

const presetOf = (id: string | undefined) =>
  THEME_PRESETS.find((preset) => preset.id === id)

/** Every control's value as `choice` draws it: what it sets, else its start's. */
export function settled(page: PageTerminal, choice: ThemeChoice | undefined) {
  const preset = presetOf(choice?.preset)
  const start = preset?.ground ?? at(page.roles.chrome.bg)
  const clamp = (v: number, { min, max }: { min: number; max: number }) =>
    Math.min(max, Math.max(min, v))
  return {
    preset,
    editor: preset?.editor ?? page.editor,
    hue: choice?.hue ?? start.h ?? 0,
    tint: clamp(choice?.tint ?? start.c, GROUND.tint),
    lightness: clamp(choice?.lightness ?? start.l, GROUND.lightness),
    accent: choice?.accent ?? preset?.accent,
    colour: choice?.colour ?? 1,
    contrast: choice?.contrast ?? 1,
    depth: choice?.depth ?? 1,
  }
}

/** The colours the accent is drawn in; the cursor follows the accent unless pinned. */
const ACCENT_KEYS = ['accent', 'sage', 'focus'] as const
/** The colours that carry hue: the accent, the states, the mark and the code. */
const CHROMATIC = [
  ...ACCENT_KEYS,
  'success',
  'error',
  'warning',
  'approval',
  'gold',
  'link',
  'info',
  'mark',
  'diffAddedMark',
  'diffRemovedMark',
  'syntaxKeyword',
  'syntaxString',
  'syntaxNumber',
  'syntaxFunction',
  'syntaxVariable',
  'syntaxType',
  'syntaxTag',
] as const

const READABLE = 4.5

/** `colour` at the least lightness from its own at which it reads on every surface. */
function reading(colour: Oklch, surfaces: string[]) {
  const reads = (l: number) =>
    surfaces.every((s) => wcagContrast(hex({ ...colour, l }), s) >= READABLE)
  if (reads(colour.l)) return hex(colour)
  let low = colour.l
  let high = 1
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2
    if (reads(mid)) high = mid
    else low = mid
  }
  return hex({ ...colour, l: high })
}

/** The accent turned to `accent` and every chromatic colour's chroma scaled by `colour`. */
function tuned(
  palette: GeneratedPalette,
  accent: number | undefined,
  colour: number,
): GeneratedPalette {
  if (accent === undefined && colour === 1) return palette
  const next: Record<string, unknown> = { ...palette }
  const surfaces = [palette.bg, palette.raised, palette.selectedRow, palette.canvas]
  for (const key of CHROMATIC) {
    const value = palette[key]
    if (typeof value !== 'string') continue
    const c = at(value)
    const turned =
      accent !== undefined && (ACCENT_KEYS as readonly string[]).includes(key)
        ? { ...c, h: accent, c: Math.max(c.c, 0.07) }
        : c
    next[key] = reading({ ...turned, c: turned.c * colour }, surfaces)
  }
  const call = at(palette.callInk)
  next.callInk = reading({ ...call, c: call.c * colour }, [palette.call])
  return next as GeneratedPalette
}

const cache = new Map<string, { palette: GeneratedPalette; fallback: boolean }>()
const CACHED = 64

/**
 * The palette `choice` draws over `page`. `fallback` says the roles could not
 * be made to read and the known valid profile stands in (terminal-roles.ts).
 */
export function generate(page: PageTerminal, choice: ThemeChoice) {
  const s = settled(page, choice)
  const key = JSON.stringify([page.roles.revision, page.editor.ground, s.preset?.id, s.hue, s.tint, s.lightness, s.accent, s.colour, s.contrast, s.depth]) // prettier-ignore
  const kept = cache.get(key)
  if (kept) return kept
  const bg = hex({ mode: 'oklch', l: s.lightness, c: s.tint, h: s.hue })
  const roles = rolesOfTheme(
    () => themeOnGround(bg, s.editor, { depth: s.depth, contrast: s.contrast }),
    () => at(bg).l < 0.5,
    s.editor,
  )
  const fallback = roles.diagnostics.some((d) => d.startsWith('fallback'))
  const made = {
    palette: tuned(ladderPalette(roles, s.contrast), s.accent, s.colour),
    fallback,
  }
  if (cache.size >= CACHED) cache.delete(cache.keys().next().value!)
  cache.set(key, made)
  return made
}

/** The page's own palette, before any theme. */
export function pagePalette(page: PageTerminal): GeneratedPalette {
  return ladderPalette(page.roles)
}
