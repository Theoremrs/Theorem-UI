// SOURCING: culori (OKLCH, WCAG contrast, gamut clamping, hex output) and terminal-editor.ts's editors (GitHub Dark, Vitesse Dark) for the terminal's depth and the code colours it draws. No library derives one palette from another by preserved relationships; the rules here are the terminal's own, measured from pi's slate in GitHub Sharp.
//
// The terminal's colours as a function of the workspace around it. pi's slate
// was set in GitHub Sharp; each colour keeps the relationship it has there,
// so a palette, a mode, or a person's own colours move the terminal with them:
// - background: the workspace's tint (the mean of its neutrals in OKLab,
//   since a near-grey hex colour alone carries little reliable hue), turned
//   as the slate is turned from GitHub Sharp's. The slate is about four times
//   as tinted as GitHub Sharp, and that extra tint is a cool one: at a cool
//   hue a dark surface carries it as slate, while at a warm hue the same
//   chroma reads as brown, a colour of its own beside the workspace. So the
//   tint is raised toward the slate's in proportion to how near the
//   workspace's hue is to the slate's (the cosine of the angle between them),
//   and a workspace a right angle or more away, Stone among them, keeps its
//   own tint: graphite in its own warmth. In a light workspace, a shade below
//   its ink, never lighter than the slate, where the diff rows already use
//   all the lightness their text allows. In a dark one, a canvas step
//   (CANVAS_STEP) above the ground of the palette's dark editor
//   (terminal-editor.ts), so that the canvas the conversation sits on is that
//   editor's ground, below the main screen rather than level with it. A
//   palette built on its editor's colours (Vitesse) does the same with the
//   ground as it is, its hue and chroma too, in both modes;
// - the mark, the colour of the letters of what is chosen or matched: the
//   slate's burnt orange carried by its relationships. Its hue is the
//   background's plus the offset it has from the slate background's hue, so
//   it sits opposite the surface as on the slate, moved the least that keeps
//   it clear of every state colour's hue; its chroma is the slate's own; its
//   lightness is the one that keeps the contrast it has on the slate, lifted
//   until it also reads on the raised surface;
// - raised rows, rules and the idle cursor: the slate's steps from its
//   background;
// - text and status colours: their hue and chroma, at the lightness that
//   keeps the contrast each has on the slate, and at least 4.5:1 on every
//   surface they are drawn on; code takes the editor's own colours;
// - diff tints: GitHub Dark's diff hues, each with at least the chroma it has
//   on the slate and more where it needs it to keep the distance (ΔE00) it has
//   there from what it sits on: a row from the background, changed words from
//   their row. A fixed chroma would lose a red row on a warm background. Each
//   keeps the slate's lightness step from what it sits on, lowered where its
//   text would fall below 4.5:1. Changed words that need more distance take
//   it in lightness first, as far as their text allows, then in chroma, so
//   they stay off the edge of sRGB, where a red reads as an alarm.
import {
  clampChroma,
  converter,
  differenceCiede2000,
  formatHex,
  inGamut,
  wcagContrast,
} from 'culori'
import type { Oklch } from 'culori'
import { GITHUB_DARK } from './terminal-editor'
import type { TerminalEditor } from './terminal-editor'

const oklch = converter('oklch')
const oklab = converter('oklab')
const deltaE = differenceCiede2000()
const displayable = inGamut('rgb')

/**
 * The workspace colours the terminal relates to: every neutral the palettes
 * place (scripts/palettes.ts), read as CSS colours from the live tokens.
 */
export const WORKSPACE_TOKENS = [
  'surface-neutral',
  'surface-sidebar',
  'surface-frame',
  'surface-raised',
  'surface-hover',
  'surface-composer',
  'surface-artifact',
  'surface-rail',
  'sheet-from',
  'sheet-to',
  'ink',
  'ink-muted',
  'ink-faint',
  'line-control',
  'line-separator',
] as const
type WorkspaceToken = (typeof WORKSPACE_TOKENS)[number]
export type Workspace = Record<WorkspaceToken, string>

/** A workspace from its tokens, looked up by name. */
export const workspaceOf = (token: (name: WorkspaceToken) => string) =>
  Object.fromEntries(
    WORKSPACE_TOKENS.map((name) => [name, token(name)]),
  ) as Workspace

export type TerminalTheme = {
  bg: string
  raised: string
  line: string
  ink: string
  bright: string
  muted: string
  /** The prompt's cursor while the terminal is not focused. */
  idle: string
  sage: string
  gold: string
  error: string
  /** The letters of the thing that is chosen or matched. */
  mark: string
  removedLine: string
  addedLine: string
  removedWords: string
  addedWords: string
  commentOnWords: string
}

/** pi's slate as it is drawn in GitHub Sharp. */
const SLATE: TerminalTheme = {
  bg: '#202733',
  raised: '#273042',
  line: '#3a4458',
  ink: '#c8d0d8',
  bright: '#e4eaee',
  muted: '#8f98a0',
  idle: '#6c747c',
  sage: '#8aa8a0',
  gold: '#d6bc8a',
  error: '#e08a8f',
  mark: '#e2813f',
  removedLine: '#362927',
  addedLine: '#262f26',
  removedWords: '#5e211d',
  addedWords: '#0e4318',
  commentOnWords: '#9aa4ae',
}

/**
 * GitHub Sharp, where the slate was set, measured as `measure` reads a
 * workspace: its tint, and the lightness of the ink (light) and the main
 * screen (dark). terminal-theme.test.ts measures them again from
 * scripts/palettes.ts.
 */
export const GITHUB_SHARP = {
  tint: { c: 0.0058461, h: 250.75 },
  anchor: { light: 0.277623, dark: 0.280696 },
}

/** GitHub Dark's diff red (#da3633) and green (#238636), as OKLCH hues. */
const DIFF_HUE = { removed: 26.8, added: 146.3 }

/** GitHub Dark's success green and link blue, the hues those families keep. */
export const SUCCESS = '#7ee787'
export const LINK = '#58a6ff'

const READABLE = 4.5
/**
 * Lightness the canvas, where the conversation sits, takes below the
 * terminal's background (terminal-ladder.ts lays it).
 */
export const CANVAS_STEP = -0.06

/** The canvas the conversation sits on, a canvas step below the terminal's background `bg`. */
export function canvasOf(bg: string) {
  const colour = at(bg)
  return hex({ ...colour, l: colour.l + CANVAS_STEP })
}

function at(colour: string): Oklch {
  const parsed = oklch(colour)
  if (!parsed) throw new Error(`not a colour: ${colour}`)
  return { ...parsed, h: parsed.h ?? 0 }
}
const hex = (colour: Oklch) => formatHex(clampChroma(colour, 'oklch'))
/**
 * What the terminal relates to in a workspace: its tint (the mean of its
 * neutrals in OKLab, since a near-grey hex colour alone carries little
 * reliable hue), whether it is dark, and the lightness of the darkest large
 * colour around the terminal: the main screen when it is dark, the ink
 * otherwise.
 */
export function measure(workspace: Workspace) {
  const colours = WORKSPACE_TOKENS.map((token) => {
    const colour = oklab(workspace[token])
    if (!colour)
      throw new Error(`--${token} is not a colour: ${workspace[token]}`)
    return colour
  })
  const a = colours.reduce((sum, colour) => sum + colour.a, 0) / colours.length
  const b = colours.reduce((sum, colour) => sum + colour.b, 0) / colours.length
  const dark = at(workspace['sheet-from']).l < 0.5
  return {
    tint: {
      c: Math.hypot(a, b),
      h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
    },
    dark,
    anchor: at(dark ? workspace['sheet-from'] : workspace.ink).l,
  }
}

const slate = at(SLATE.bg)
/** How much more tinted the slate is than GitHub Sharp, and how much bluer. */
const TINT = slate.c / GITHUB_SHARP.tint.c
const HUE_STEP = slate.h! - GITHUB_SHARP.tint.h
/**
 * How much of the slate's extra tint a background at hue `h` takes: all of
 * it at the slate's hue, less as the hue turns away, none from a right angle
 * on, where the background keeps the workspace's own tint.
 */
function raise(h: number) {
  const apart = Math.abs(((h - slate.h! + 540) % 360) - 180)
  return 1 + (TINT - 1) * Math.max(0, Math.cos((apart * Math.PI) / 180))
}
/** How far below its anchor the slate sits in a light workspace. */
const SHADE = { light: slate.l - GITHUB_SHARP.anchor.light }

/**
 * How a generated theme departs from the slate's relationships
 * (terminal-generate.ts): `depth` scales the lightness steps of the raised
 * rows, rules and idle cursor from the background; `contrast` scales the
 * contrast each text colour keeps on it, never below 4.5:1. Both default to 1,
 * the slate's own.
 */
export type ThemeShape = { depth?: number; contrast?: number }

/** `colour` in the background's terms: lightness above it, chroma as a share of it, hue from it. */
function step(name: keyof TerminalTheme, bg: Oklch, depth = 1): Oklch {
  const colour = at(SLATE[name])
  return {
    mode: 'oklch',
    l: bg.l + (colour.l - slate.l) * depth,
    c: slate.c > 0 ? (bg.c * colour.c) / slate.c : 0,
    h: bg.h! + colour.h! - slate.h!,
  }
}

/** The lightest `colour` can be (lightness only, from its own) while it reads at `ratio` on every surface. */
function lift(colour: Oklch, surfaces: string[], ratio: number): string {
  const reads = (l: number) =>
    surfaces.every(
      (surface) => wcagContrast(hex({ ...colour, l }), surface) >= ratio,
    )
  if (reads(colour.l)) return hex(colour)
  let low = colour.l
  let high = 1
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2
    if (reads(mid)) high = mid
    else low = mid
  }
  return hex({ ...colour, l: high })
}

/** Text that keeps the contrast it has on the slate, lightness only, and reads on every surface. */
function text(
  colour: Oklch,
  name: keyof TerminalTheme,
  bg: string,
  raised: string,
  contrast = 1,
) {
  const ratio = Math.max(READABLE, wcagContrast(SLATE[name], SLATE.bg) * contrast)
  let low = 0
  let high = 1
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2
    if (wcagContrast(hex({ ...colour, l: mid }), bg) >= ratio) high = mid
    else low = mid
  }
  return lift({ ...colour, l: high }, [bg, raised], READABLE)
}

/** How far the mark's hue stays from each state colour's hue, in degrees. */
const KEEP_CLEAR = 28
/** The hues the mark keeps clear of: error, warning, success, the accent and link. */
const STATE_HUES = [SLATE.error, SLATE.gold, SUCCESS, SLATE.sage, LINK].map(
  (colour) => at(colour).h!,
)
const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)
/** The hue nearest `h` that is at least KEEP_CLEAR from every state hue. */
function clearOfState(h: number) {
  for (let away = 0; away <= 180; away += 0.25)
    for (const turned of [h + away, h - away]) {
      const hue = (turned + 360) % 360
      if (STATE_HUES.every((state) => apart(hue, state) >= KEEP_CLEAR))
        return hue
    }
  return h
}
const MARK_OFFSET = at(SLATE.mark).h! - slate.h!
/** The mark's hue on `bg`: the one rule to change to put the mark at the slate's hue everywhere. */
const markHue = (bg: Oklch) => clearOfState(bg.h! + MARK_OFFSET)

/** The distance (ΔE00) each tint keeps on the slate from what it sits on. */
const DISTANCE = {
  removedLine: deltaE(SLATE.removedLine, SLATE.bg),
  addedLine: deltaE(SLATE.addedLine, SLATE.bg),
  removedWords: deltaE(SLATE.removedWords, SLATE.removedLine),
  addedWords: deltaE(SLATE.addedWords, SLATE.addedLine),
}

/**
 * The least chroma, from `floor`, at which a tint at `l` and `h` stands
 * `distance` from `from`. Past the chroma nearest `from` the distance only
 * grows; where `floor` already stands further, the tint keeps `floor`, and
 * where sRGB runs out first, the most it shows.
 */
function chromaFor(
  l: number,
  h: number,
  from: string,
  distance: number,
  floor: number,
) {
  // On the grid floor + k·STEP, the distance falls to its nearest point and
  // only grows past it, so both points are found by bisection on k.
  const STEP = 0.0005
  const top = Math.floor((0.2 - floor) / STEP + 1e-9)
  const c = (k: number) => floor + k * STEP
  const away = (k: number) => deltaE(hex({ mode: 'oklch', l, c: c(k), h }), from)
  let low = 0
  let high = top
  while (low < high) {
    const mid = (low + high) >> 1
    if (away(mid + 1) < away(mid)) low = mid + 1
    else high = mid
  }
  const nearest = low
  if (away(top) < distance) return 0.2
  high = top
  while (low < high) {
    const mid = (low + high) >> 1
    if (away(mid) >= distance) high = mid
    else low = mid + 1
  }
  return c(Math.max(nearest, low))
}

const readsOn = (tint: string, texts: string[]) =>
  texts.every((colour) => wcagContrast(colour, tint) >= READABLE)

/**
 * A row at hue `h`, `distance` from the background `from`, at lightness `l`
 * where it can: lowered until every colour in `texts` reads on it, or raised
 * (while they still read) when sRGB cannot reach the distance at `l`.
 */
function placeRow(
  h: number,
  l: number,
  from: string,
  distance: number,
  floor: number,
  texts: string[],
) {
  const tint = (lightness: number) =>
    hex({
      mode: 'oklch',
      l: lightness,
      h,
      c: chromaFor(lightness, h, from, distance, floor),
    })
  let lightness = l
  while (!readsOn(tint(lightness), texts)) {
    lightness -= 0.0005
    if (lightness <= 0) throw new Error(`no readable diff row for ${from}`)
  }
  while (
    deltaE(tint(lightness), from) < distance - 0.05 &&
    readsOn(tint(lightness + 0.0005), texts)
  )
    lightness += 0.0005
  return tint(lightness)
}

/** The lightest a tint at chroma `c` and hue `h` can be while every colour in `texts` reads on it. */
function lightest(c: number, h: number, texts: string[]) {
  let low = 0
  let high = 1
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2
    if (readsOn(hex({ mode: 'oklch', l: mid, c, h }), texts)) low = mid
    else high = mid
  }
  return low
}

/**
 * Changed words at hue `h`, `distance` from their `row`: at lightness `l` and
 * chroma `floor` where that stands far enough; otherwise lighter, as far as
 * `texts` allow, and then more chromatic, up to the most sRGB shows there.
 */
function placeWords(
  h: number,
  l: number,
  row: string,
  distance: number,
  floor: number,
  texts: string[],
) {
  const far = (colour: string) => deltaE(colour, row) >= distance - 0.05
  const top = lightest(floor, h, texts)
  for (let lightness = Math.min(l, top); lightness < top; lightness += 0.0005) {
    const colour = hex({ mode: 'oklch', l: lightness, c: floor, h })
    if (far(colour)) return colour
  }
  let shown = hex({ mode: 'oklch', l: top, c: floor, h })
  for (let c = floor; c <= 0.2; c += 0.001) {
    const colour: Oklch = { mode: 'oklch', l: lightest(c, h, texts), c, h }
    if (!displayable(colour)) return shown
    shown = hex(colour)
    if (far(shown)) return shown
  }
  return shown
}

/**
 * The code colours the crate draws on `bg` and `raised`, plain text aside:
 * the editor's own, each lightened only as far as it needs to read there.
 */
export function codeColours(
  editor: TerminalEditor,
  bg: string,
  raised: string,
) {
  const drawn = (colour: string) => lift(at(colour), [bg, raised], READABLE)
  return {
    code: [...new Set(Object.values(editor.syntax).map(drawn))],
    comment: drawn(editor.syntax.comment),
  }
}

export function terminalTheme(
  workspace: Workspace,
  editor: TerminalEditor = GITHUB_DARK,
): TerminalTheme {
  return themeOnGround(groundOf(workspace, editor), editor)
}

/** The terminal's background in `workspace`, drawn with `editor`. */
export function groundOf(
  workspace: Workspace,
  editor: TerminalEditor = GITHUB_DARK,
) {
  const around = measure(workspace)
  const h = around.tint.h + HUE_STEP
  const ground = at(editor.ground)
  const overGround = ground.l - CANVAS_STEP
  return hex(
    editor.onGround
      ? { ...ground, l: overGround }
      : {
          mode: 'oklch',
          l: around.dark
            ? overGround
            : Math.min(slate.l, around.anchor + SHADE.light),
          c: Math.min(slate.c, raise(h) * around.tint.c),
          h,
        },
  )
}

/**
 * Every terminal colour placed on the background `bg`, by the slate's
 * relationships: the one function a workspace's terminal and a generated
 * theme (terminal-generate.ts) both go through.
 */
export function themeOnGround(
  bg: string,
  editor: TerminalEditor = GITHUB_DARK,
  { depth = 1, contrast = 1 }: ThemeShape = {},
): TerminalTheme {
  const surface = at(bg)
  const raised = hex(step('raised', surface, depth))
  const { code: CODE, comment: COMMENT } = codeColours(editor, bg, raised)
  const line = hex(step('line', surface, depth))
  const grey = (name: 'ink' | 'bright' | 'muted') =>
    text(step(name, surface), name, bg, raised, contrast)
  const status = (name: 'sage' | 'gold' | 'error') =>
    text(at(SLATE[name]), name, bg, raised, contrast)
  const ink = grey('ink')
  const mark = text(
    { mode: 'oklch', l: 0.5, c: at(SLATE.mark).c, h: markHue(surface) },
    'mark',
    bg,
    raised,
  )
  const lightStep = (name: keyof TerminalTheme) => at(SLATE[name]).l - slate.l

  const rowTexts = [...CODE, ink]
  const wordTexts = [...CODE.filter((colour) => colour !== COMMENT), ink]
  const row = (which: 'removed' | 'added') =>
    placeRow(
      DIFF_HUE[which],
      surface.l + lightStep(`${which}Line`),
      bg,
      DISTANCE[`${which}Line`],
      at(SLATE[`${which}Line`]).c,
      rowTexts,
    )
  const rows = { removed: row('removed'), added: row('added') }
  const word = (which: 'removed' | 'added') =>
    placeWords(
      DIFF_HUE[which],
      at(rows[which]).l +
        lightStep(`${which}Words`) -
        lightStep(`${which}Line`),
      rows[which],
      DISTANCE[`${which}Words`],
      Math.max(at(rows[which]).c, at(SLATE[`${which}Words`]).c),
      wordTexts,
    )
  const words = { removed: word('removed'), added: word('added') }
  return {
    bg,
    raised,
    line,
    ink,
    bright: grey('bright'),
    muted: grey('muted'),
    idle: hex(step('idle', surface, depth)),
    sage: status('sage'),
    gold: status('gold'),
    error: status('error'),
    mark,
    removedLine: rows.removed,
    addedLine: rows.added,
    removedWords: words.removed,
    addedWords: words.added,
    commentOnWords: lift(
      at(editor.syntax.comment),
      [words.removed, words.added],
      READABLE,
    ),
  }
}

/** The colours the page's own terminal surfaces use, as CSS custom properties (styles.css maps them to Tailwind's `term` colours). */
const CSS_COLOURS = [
  'bg',
  'raised',
  'line',
  'ink',
  'bright',
  'muted',
  'sage',
  'gold',
  'error',
] as const

export function terminalCss(theme: TerminalTheme): Record<string, string> {
  return {
    ...Object.fromEntries(
      CSS_COLOURS.map((name) => [`--term-${name}`, theme[name]]),
    ),
    '--term-canvas': canvasOf(theme.bg),
  }
}

export { SLATE }
