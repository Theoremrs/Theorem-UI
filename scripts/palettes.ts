// SOURCING: culori (Okhsl, OKLCH, sRGB gamut tests, alpha blending and hex
// output). The rules that place each colour are the palettes' own; each mode's
// terminal colours come from src/components/terminal/terminal-theme.ts, drawn
// as the palette's dark editor (terminal-editor.ts).
// Vitesse's neutrals and accent hues are Anthony Fu's Vitesse (MIT): the dark
// side as franmc01's JetBrains theme "Vitesse Dark Theme" 0.0.1 gives them
// (vitesse.dark.theme.json and the vitesse.dark.xml editor scheme), the light
// side as Fu's own Vitesse Light (shiki's bundled vitesse-light).
//
// Writes src/palettes.css: the colours of every palette, placed by a few rules
// so that their tints and chromas agree. Edit the spec below, then run
// `bun scripts/palettes.ts`; palettes.test.ts fails while the two disagree.
//
// Neutrals (surfaces, inks, lines): one hue per palette and one Okhsl
// saturation per mode. Okhsl's saturation is relative to what sRGB can show at
// that hue and lightness, so every grey carries the same tint, fading toward
// white and black as the gamut narrows. Each keeps the lightness it was drawn
// at, which keeps the hierarchy and the contrast.
//
// Accents: each family keeps its hue, and each tier (strong, ink, container,
// the graph's kinds) has one OKLCH lightness and one chroma per mode, shared by
// every family in it. The chroma is the most all of the tier's hues reach in
// sRGB, up to the tier's ceiling, so no family is brighter or louder than
// another in the same role.
//
// A palette translated from a theme can take a neutral as that theme gives it,
// written as its hex, in place of a lightness; a translucent one is seen over
// the mode's ground, as it is in the theme.
import { blend, converter, displayable, formatHex, wcagContrast } from 'culori'
import type { Okhsl, Oklch } from 'culori'
import {
  CALM_COLORS,
  COLOR_PAIRS,
  COLOR_ROLES,
} from '../src/lib/appearance-policy'
import {
  terminalCss,
  terminalTheme,
  workspaceOf,
} from '../src/components/terminal/terminal-theme'
import { editorFor } from '../src/components/terminal/terminal-editor'

type Family =
  'redwood' | 'teal' | 'ochre' | 'error' | 'focus' | 'action' | 'insight'
type Tier = 'strong' | 'ink' | 'container' | 'graph' | 'focus'
type Role = 'strong' | 'hover' | 'pressed' | 'ink' | 'container'

/**
 * The tokens each family has; `strong` is the family's own name. "redwood" is
 * the accent's role name, and each palette gives it its own hue: GitHub's is
 * blue.
 */
const roles: Record<Family, Array<Role>> = {
  redwood: ['strong', 'hover', 'pressed', 'ink', 'container'],
  teal: ['strong', 'ink', 'container'],
  ochre: ['strong', 'ink', 'container'],
  error: ['ink', 'container'],
  focus: [],
  // The response system's two semantic accents (interactive-responses plan):
  // an action available now or a pending decision, and a learned insight.
  action: ['ink', 'container'],
  insight: ['ink', 'container'],
}

/**
 * The Vault graph's kinds of node, after Obsidian's: green tags, yellow
 * attachments; from Theorem, teal plans and violet agents' documents. Written
 * as plain hex like every token here, since WebGL reads them.
 */
const graphHues = {
  'graph-plan': 185,
  'graph-agent': 292,
  'graph-tag': 135,
  'graph-attachment': 90,
}

/**
 * The five categorical data-series hues, evenly spread so neighbouring
 * series stay distinct. Placed at the graph tier (one lightness and chroma
 * per mode), exposed as `series-1..5` so a person can recolour every slot;
 * the chart's lines, markers and legend swatches all read these.
 */
const seriesHues = [265, 175, 90, 20, 320]

interface Mode {
  selector: string
  dark: boolean
  /** Okhsl saturation of every neutral. */
  saturation: number
  /** Okhsl lightness of each neutral token, or the hex a source theme gives it. */
  neutrals: Record<string, number | string>
  /** What a translucent source colour is seen over: the source theme's background. */
  ground?: string
  /** A selected row is tinted with redwood's hue at this saturation, where the palette says so. */
  selected?: number
  hues: Record<Family, number>
  /**
   * OKLCH lightness and chroma ceiling of each tier. The focus ring is a tier
   * of its own, drawn where it keeps 3:1 against the surfaces it rings.
   */
  tiers: Record<Tier, { l: number; c: number }>
  /** The family whose ink links are drawn in. */
  link: Family
  /** What wants a person: warmer than ochre, which is the warning family. */
  attention: { strong: { l: number; c: number }; ink: { l: number; c: number } }
}

/** Hover and pressed sit one or two of these from their strong colour. */
const STEP = 0.045

const githubNeutrals = {
  light: {
    'surface-neutral': 0.958,
    'surface-sidebar': 0.958,
    'surface-frame': 0.913,
    'surface-raised': 1,
    'surface-hover': 0.942,
    'surface-selected': 0.888,
    'surface-composer': 1,
    'surface-artifact': 0.979,
    'surface-rail': 0.929,
    'sheet-from': 1,
    'sheet-to': 0.947,
    'ink-faint-top': 0.48,
    'ink-faint-bottom': 0.433,
    ink: 0.175,
    'ink-muted': 0.404,
    'ink-faint': 0.433,
    'line-control': 0.818,
    'line-separator': 0.904,
    'on-redwood': 1,
    'graph-note': 0.319,
    'graph-unresolved': 0.545,
    'graph-link': 0.62,
  },
  dark: {
    'surface-neutral': 0.127,
    'surface-sidebar': 0.127,
    'surface-frame': 0.084,
    'surface-raised': 0.171,
    'surface-hover': 0.163,
    'surface-selected': 0.22,
    'surface-composer': 0.163,
    'surface-artifact': 0.142,
    'surface-rail': 0.084,
    'sheet-from': 0.178,
    'sheet-to': 0.119,
    'ink-faint-top': 0.606,
    'ink-faint-bottom': 0.564,
    ink: 0.796,
    'ink-muted': 0.674,
    'ink-faint': 0.564,
    'line-control': 0.301,
    'line-separator': 0.195,
    'on-redwood': 0.078,
    'graph-note': 0.809,
    'graph-unresolved': 0.401,
    'graph-link': 0.318,
    'graph-label': 0.856,
  },
}

/** GitHub Sharp's cool grey and Stone's warm one. */
const GITHUB_HUE = 250
// Taupe, owner's pick on 2026-11-22. At 70 Stone light's mid-lightness greys
// read olive (a darkened yellow); 40 keeps the same faint tint, turned toward
// rose-brown.
const STONE_HUE = 40
const ATTENTION_HUE = 75

const modes: Array<Mode & { hue: number }> = [
  // GitHub Sharp is the default (the owner rolled the Ember experiment back,
  // 2026-11-20): crisp white surfaces, GitHub ink and hairlines, the theme's
  // blue for the accent. Ember stays a named, selectable palette below.
  {
    selector: ':root',
    dark: false,
    hue: GITHUB_HUE,
    saturation: 0.1,
    neutrals: githubNeutrals.light,
    selected: 0.4,
    hues: {
      redwood: 247,
      teal: 150,
      ochre: 95,
      error: 18,
      focus: 247,
      action: 13,
      insight: 85,
    },
    tiers: {
      strong: { l: 0.558, c: 0.132 },
      ink: { l: 0.485, c: 0.108 },
      container: { l: 0.936, c: 0.03 },
      graph: { l: 0.534, c: 0.12 },
      focus: { l: 0.558, c: 0.123 },
    },
    link: 'redwood',
    attention: { strong: { l: 0.62, c: 0.145 }, ink: { l: 0.47, c: 0.105 } },
  },
  {
    selector: '.dark',
    dark: true,
    hue: GITHUB_HUE,
    saturation: 0.034,
    neutrals: githubNeutrals.dark,
    selected: 0.12,
    hues: {
      redwood: 247,
      teal: 150,
      ochre: 95,
      error: 18,
      focus: 247,
      action: 13,
      insight: 85,
    },
    tiers: {
      strong: { l: 0.633, c: 0.123 },
      ink: { l: 0.779, c: 0.105 },
      container: { l: 0.324, c: 0.048 },
      graph: { l: 0.745, c: 0.125 },
      focus: { l: 0.558, c: 0.123 },
    },
    link: 'redwood',
    attention: { strong: { l: 0.8, c: 0.14 }, ink: { l: 0.86, c: 0.105 } },
  },
  // Ember: the interactive-responses plan's candidate colors, kept as a named
  // option. Warm parchment light, violet-tinted graphite dark; violet brand,
  // oxblood action, gold insight, teal success.
  {
    selector: "[data-palette='ember']",
    dark: false,
    hue: 76,
    saturation: 0.1,
    neutrals: {
      'surface-neutral': 0.9709,
      'surface-sidebar': 0.9502,
      'surface-frame': 0.8982,
      'surface-raised': 0.933,
      'surface-hover': 0.9468,
      'surface-selected': 0.8842,
      'surface-composer': 0.988,
      'surface-artifact': 0.9555,
      'surface-rail': 0.9166,
      'sheet-from': 0.988,
      'sheet-to': 0.9389,
      'ink-faint-top': 0.3982,
      'ink-faint-bottom': 0.3445,
      ink: 0.1923,
      'ink-muted': 0.3982,
      'ink-faint': 0.3445,
      'line-control': 0.5581,
      'line-separator': 0.8877,
      'on-redwood': 0.9985,
      'graph-note': githubNeutrals.light['graph-note'],
      'graph-unresolved': githubNeutrals.light['graph-unresolved'],
      'graph-link': githubNeutrals.light['graph-link'],
    },
    selected: 0.35,
    hues: {
      redwood: 311,
      teal: 177,
      ochre: 95,
      error: 18,
      focus: 311,
      action: 9,
      insight: 80,
    },
    tiers: {
      strong: { l: 0.558, c: 0.132 },
      ink: { l: 0.485, c: 0.108 },
      container: { l: 0.936, c: 0.03 },
      graph: { l: 0.534, c: 0.12 },
      focus: { l: 0.558, c: 0.123 },
    },
    link: 'redwood',
    attention: { strong: { l: 0.62, c: 0.145 }, ink: { l: 0.47, c: 0.105 } },
  },
  {
    selector: ".dark[data-palette='ember']",
    dark: true,
    hue: 312,
    saturation: 0.06,
    neutrals: {
      'surface-neutral': 0.126,
      'surface-sidebar': 0.126,
      'surface-frame': 0.0652,
      'surface-raised': 0.1668,
      'surface-hover': 0.1582,
      'surface-selected': 0.2101,
      'surface-composer': 0.1582,
      'surface-artifact': 0.1411,
      'surface-rail': 0.0652,
      'sheet-from': 0.1755,
      'sheet-to': 0.1117,
      'ink-faint-top': 0.5436,
      'ink-faint-bottom': 0.4935,
      ink: 0.9232,
      'ink-muted': 0.7106,
      'ink-faint': 0.4935,
      'line-control': 0.3883,
      'line-separator': 0.1971,
      'on-redwood': 0.0454,
      'graph-note': githubNeutrals.dark['graph-note'],
      'graph-unresolved': githubNeutrals.dark['graph-unresolved'],
      'graph-link': githubNeutrals.dark['graph-link'],
      'graph-label': githubNeutrals.dark['graph-label'],
    },
    selected: 0.25,
    hues: {
      redwood: 307,
      teal: 169,
      ochre: 95,
      error: 18,
      focus: 307,
      action: 7,
      insight: 84,
    },
    tiers: {
      strong: { l: 0.633, c: 0.123 },
      ink: { l: 0.779, c: 0.105 },
      container: { l: 0.324, c: 0.048 },
      graph: { l: 0.745, c: 0.125 },
      focus: { l: 0.633, c: 0.1 },
    },
    link: 'redwood',
    attention: { strong: { l: 0.8, c: 0.14 }, ink: { l: 0.86, c: 0.105 } },
  },
  {
    selector: "[data-palette='stone']",
    dark: false,
    hue: STONE_HUE,
    saturation: 0.045,
    neutrals: {
      'surface-neutral': 0.72,
      'surface-sidebar': 0.705,
      'surface-frame': 0.677,
      'surface-raised': 0.772,
      'surface-hover': 0.747,
      'surface-selected': 0.655,
      'surface-composer': 0.772,
      'surface-artifact': 0.742,
      'surface-rail': 0.862,
      'sheet-from': 0.823,
      'sheet-to': 0.698,
      'ink-faint-top': 0.367,
      'ink-faint-bottom': 0.246,
      // A clear step (1.5:1) above ink-muted, which is already as light as
      // 4.5:1 on surface-selected allows; at 0.21 the two read as one colour
      // (1.08:1). Owner, 2026-11-21.
      ink: 0.1,
      'ink-muted': 0.274,
      'ink-faint': 0.384,
      'line-control': 0.338,
      'line-separator': 0.635,
      'on-redwood': 0.951,
      'graph-note': githubNeutrals.light['graph-note'],
      'graph-unresolved': githubNeutrals.light['graph-unresolved'],
      'graph-link': githubNeutrals.light['graph-link'],
    },
    hues: {
      redwood: 13,
      teal: 182,
      ochre: 85,
      error: 12,
      focus: 226,
      action: 13,
      insight: 85,
    },
    tiers: {
      strong: { l: 0.476, c: 0.108 },
      ink: { l: 0.394, c: 0.087 },
      container: { l: 0.809, c: 0.032 },
      graph: { l: 0.534, c: 0.12 },
      focus: { l: 0.395, c: 0.063 },
    },
    link: 'teal',
    attention: { strong: { l: 0.56, c: 0.125 }, ink: { l: 0.4, c: 0.09 } },
  },
  {
    selector: ".dark[data-palette='stone']",
    dark: true,
    hue: STONE_HUE,
    saturation: 0.03,
    neutrals: {
      'surface-neutral': 0.087,
      'surface-sidebar': 0.11,
      'surface-frame': 0.062,
      'surface-raised': 0.139,
      'surface-hover': 0.123,
      'surface-selected': 0.173,
      'surface-composer': 0.135,
      'surface-artifact': 0.111,
      'surface-rail': 0.062,
      'sheet-from': 0.156,
      'sheet-to': 0.099,
      'ink-faint-top': 0.582,
      'ink-faint-bottom': 0.536,
      ink: 0.82,
      'ink-muted': 0.616,
      'ink-faint': 0.512,
      'line-control': 0.251,
      'line-separator': 0.208,
      'on-redwood': 0.062,
      popover: 0.144,
      'graph-note': githubNeutrals.dark['graph-note'],
      'graph-unresolved': githubNeutrals.dark['graph-unresolved'],
      'graph-link': githubNeutrals.dark['graph-link'],
      'graph-label': githubNeutrals.dark['graph-label'],
    },
    hues: {
      redwood: 222,
      teal: 182,
      ochre: 85,
      error: 12,
      focus: 197,
      action: 13,
      insight: 85,
    },
    tiers: {
      strong: { l: 0.666, c: 0.108 },
      ink: { l: 0.822, c: 0.092 },
      container: { l: 0.311, c: 0.041 },
      graph: { l: 0.745, c: 0.125 },
      focus: { l: 0.666, c: 0.095 },
    },
    link: 'teal',
    attention: { strong: { l: 0.8, c: 0.13 }, ink: { l: 0.86, c: 0.1 } },
  },
  // Vitesse Light: Fu's white editor, #f7f7f7 rows and #393a34 ink. Its greys
  // are untinted, so the greys it does not name are too.
  {
    selector: "[data-palette='vitesse']",
    dark: false,
    hue: 0,
    saturation: 0,
    ground: '#ffffff',
    neutrals: {
      'surface-neutral': '#f7f7f7',
      'surface-sidebar': '#f7f7f7',
      'surface-frame': githubNeutrals.light['surface-frame'],
      'surface-raised': '#ffffff',
      'surface-hover': '#f0f0f0',
      'surface-selected': githubNeutrals.light['surface-selected'],
      'surface-composer': '#ffffff',
      'surface-artifact': '#f7f7f7',
      'surface-rail': githubNeutrals.light['surface-rail'],
      // The sheet falls as far as GitHub Sharp's, so the page keeps its gradient.
      'sheet-from': '#ffffff',
      'sheet-to': githubNeutrals.light['sheet-to'],
      'ink-faint-top': '#6a737d',
      'ink-faint-bottom': githubNeutrals.light['ink-faint-bottom'],
      ink: '#393a34',
      'ink-muted': '#4e4f47',
      // Vitesse's preformatted text: its breadcrumbs' #6a737d falls short of
      // 4.5:1 on the hovered row.
      'ink-faint': '#586069',
      'line-control': '#d1d5da',
      'line-separator': '#e1e4e8',
      'on-redwood': '#ffffff',
      'graph-note': githubNeutrals.light['graph-note'],
      'graph-unresolved': githubNeutrals.light['graph-unresolved'],
      'graph-link': githubNeutrals.light['graph-link'],
    },
    selected: 0.4,
    // Its accent and links #1c6b48, functions #59873a, warnings #bda437,
    // errors #ab5959.
    hues: {
      redwood: 160,
      teal: 134,
      ochre: 96,
      error: 21,
      focus: 160,
      action: 21,
      insight: 96,
    },
    tiers: {
      strong: { l: 0.471, c: 0.095 },
      ink: { l: 0.44, c: 0.09 },
      container: { l: 0.94, c: 0.03 },
      graph: { l: 0.534, c: 0.12 },
      focus: { l: 0.471, c: 0.095 },
    },
    link: 'redwood',
    attention: { strong: { l: 0.62, c: 0.145 }, ink: { l: 0.47, c: 0.105 } },
  },
  // Vitesse Dark, as franmc01's JetBrains theme has it: the #222222 charcoal,
  // #292929 for what is raised or hovered, warm #dbd7caee ink. The rail is the
  // #121212 of Fu's own Vitesse Dark, so the sheet lifts off it as elsewhere.
  {
    selector: ".dark[data-palette='vitesse']",
    dark: true,
    hue: 0,
    saturation: 0,
    ground: '#222222',
    neutrals: {
      'surface-neutral': '#222222',
      'surface-sidebar': '#222222',
      'surface-frame': '#121212',
      'surface-raised': '#292929',
      'surface-hover': '#292929',
      'surface-selected': 0.215,
      'surface-composer': '#292929',
      'surface-artifact': '#252525',
      'surface-rail': '#121212',
      // Around Vitesse's #222222, as far apart as GitHub Sharp's sheet.
      'sheet-from': githubNeutrals.dark['sheet-from'],
      'sheet-to': githubNeutrals.dark['sheet-to'],
      'ink-faint-top': 0.64,
      'ink-faint-bottom': 0.6,
      ink: '#dbd7caee',
      // The editor's caret-row line number: Vitesse's quieter warm ink.
      'ink-muted': '#bfbaaa',
      // Vitesse's secondary text, #dedcd590 over #222222 (#8c8b87), lit to
      // keep 4.5:1 on the raised #292929.
      'ink-faint': '#9a9893',
      // Vitesse's component border divides; a control's outline is the grey
      // GitHub Sharp's dark draws, as Vitesse names none brighter.
      'line-control': githubNeutrals.dark['line-control'],
      'line-separator': '#2f363d',
      // Fu's Vitesse Dark background: Vitesse's own #222222 falls short of
      // 4.5:1 on its accent.
      'on-redwood': '#121212',
      'graph-note': githubNeutrals.dark['graph-note'],
      'graph-unresolved': githubNeutrals.dark['graph-unresolved'],
      'graph-link': githubNeutrals.dark['graph-link'],
      'graph-label': githubNeutrals.dark['graph-label'],
    },
    selected: 0.12,
    // Its accent, links and focus #4d9375, functions #80a665, warnings
    // #e6cc77, errors #cb7676.
    hues: {
      redwood: 164,
      teal: 133,
      ochre: 93,
      error: 20,
      focus: 164,
      action: 20,
      insight: 93,
    },
    tiers: {
      strong: { l: 0.609, c: 0.085 },
      ink: { l: 0.77, c: 0.095 },
      container: { l: 0.32, c: 0.03 },
      graph: { l: 0.745, c: 0.125 },
      focus: { l: 0.609, c: 0.085 },
    },
    link: 'redwood',
    attention: { strong: { l: 0.8, c: 0.13 }, ink: { l: 0.86, c: 0.1 } },
  },
]

/** The most chroma sRGB shows at this OKLCH lightness and hue. */
export function maxChroma(l: number, h: number) {
  let low = 0
  let high = 0.4
  for (let i = 0; i < 24; i++) {
    const c = (low + high) / 2
    if (displayable({ mode: 'oklch', l, c, h })) low = c
    else high = c
  }
  return low
}

/** One chroma for a tier: the ceiling, or less where one of its hues cannot reach it. */
function tierChroma(l: number, ceiling: number, hues: Array<number>) {
  return Math.min(ceiling, ...hues.map((h) => maxChroma(l, h)))
}

const toOklch = converter('oklch')
const hex = (color: Okhsl | Oklch) => formatHex(color)

/** Every colour token of one mode, by name. */
export function modeTokens(mode: Mode & { hue: number }) {
  const tokens: Record<string, string> = {}
  for (const [name, l] of Object.entries(mode.neutrals))
    tokens[name] =
      typeof l === 'string'
        ? formatHex(blend([mode.ground ?? '#000000', l]))
        : hex({ mode: 'okhsl', h: mode.hue, s: mode.saturation, l })
  const selected = mode.neutrals['surface-selected']
  if (mode.selected !== undefined && typeof selected === 'number')
    tokens['surface-selected'] = hex({
      mode: 'okhsl',
      h: mode.hues.redwood,
      s: mode.selected,
      l: selected,
    })

  const tierHues = (tier: 'strong' | 'ink' | 'container') =>
    (Object.keys(roles) as Array<Family>)
      .filter((family) => roles[family].includes(tier))
      .map((family) => mode.hues[family])
  const chroma = {
    strong: tierChroma(
      mode.tiers.strong.l,
      mode.tiers.strong.c,
      tierHues('strong'),
    ),
    ink: tierChroma(mode.tiers.ink.l, mode.tiers.ink.c, tierHues('ink')),
    container: tierChroma(
      mode.tiers.container.l,
      mode.tiers.container.c,
      tierHues('container'),
    ),
  }
  const lightness: Record<Role, number> = {
    strong: mode.tiers.strong.l,
    hover: mode.tiers.strong.l + (mode.dark ? STEP : -STEP),
    pressed: mode.tiers.strong.l - (mode.dark ? STEP : 2 * STEP),
    ink: mode.tiers.ink.l,
    container: mode.tiers.container.l,
  }
  for (const family of Object.keys(roles) as Array<Family>)
    for (const role of roles[family]) {
      const tier = role === 'hover' || role === 'pressed' ? 'strong' : role
      const name = role === 'strong' ? family : `${family}-${role}`
      tokens[name] = hex({
        mode: 'oklch',
        l: lightness[role],
        c: Math.min(
          chroma[tier],
          maxChroma(lightness[role], mode.hues[family]),
        ),
        h: mode.hues[family],
      })
    }

  const focus = mode.tiers.focus
  tokens.focus = hex({
    mode: 'oklch',
    l: focus.l,
    c: Math.min(focus.c, maxChroma(focus.l, mode.hues.focus)),
    h: mode.hues.focus,
  })

  for (const [name, { l, c }] of [
    ['attention', mode.attention.strong],
    ['attention-ink', mode.attention.ink],
  ] as const)
    tokens[name] = hex({
      mode: 'oklch',
      l,
      c: Math.min(c, maxChroma(l, ATTENTION_HUE)),
      h: ATTENTION_HUE,
    })

  const graph = mode.tiers.graph
  const graphChroma = tierChroma(graph.l, graph.c, Object.values(graphHues))
  for (const [name, h] of Object.entries(graphHues))
    tokens[name] = hex({ mode: 'oklch', l: graph.l, c: graphChroma, h })
  const seriesChroma = tierChroma(graph.l, graph.c, seriesHues)
  seriesHues.forEach((h, index) => {
    tokens[`series-${index + 1}`] = hex({
      mode: 'oklch',
      l: graph.l,
      c: seriesChroma,
      h,
    })
  })
  return tokens
}

/**
 * A mode's tokens as the page paints them: `calm` lays Calm's fixed
 * assignments over the default palette, all of them (true) or only those given
 * (a palette recipe drops the ones its controls move), then every registered
 * edge is repaired.
 */
export function appearanceTokens(
  mode: (typeof modes)[number],
  calm: boolean | Record<string, string> = false,
) {
  const tokens = modeTokens(mode)
  if (calm === true)
    Object.assign(tokens, CALM_COLORS[mode.dark ? 'dark' : 'light'])
  else if (calm) Object.assign(tokens, calm)
  tokens['surface-user-message'] ??= tokens['surface-composer']!
  tokens['popover'] ??= tokens['surface-raised']!
  tokens['error-solid'] = tokens['error-ink']!
  tokens['on-error'] = mode.dark ? '#101112' : '#ffffff'

  // Darken/lighten in the authored hue until the quantized output meets every
  // registered edge. Fixed Calm assignments already pass and stay unchanged.
  const readable = [
    'ink-muted',
    // The accent's fills carry on-accent text; a made palette's accent hue
    // (generatePalette) can leave them too light for it.
    'redwood',
    'redwood-hover',
    'redwood-ink',
    // The focus ring keeps 3:1 on every surface; a made palette's depth and
    // tint can move a surface close to it.
    'focus',
    'line-control',
    'redwood-pressed',
    // Inline code's ink (COLOR_ROLES.code) reads on every reading surface.
    'attention-ink',
    // The response accents read as text on every reading surface too.
    'action-ink',
    'insight-ink',
    // Categorical series marks keep 3:1 on every surface they plot on; on a
    // mid-grey palette (Stone light) the graph tier alone is too light.
    'series-1',
    'series-2',
    'series-3',
    'series-4',
    'series-5',
  ]
  for (const token of readable) {
    const color = toOklch(tokens[token])
    if (!color) throw new Error(`Invalid ${token} color in ${mode.selector}`)
    const { l, c, h } = color
    const edges = COLOR_PAIRS.filter(
      ({ foreground, background }) =>
        COLOR_ROLES[foreground] === token || COLOR_ROLES[background] === token,
    )
    for (
      let step = 1;
      edges.some(
        ({ foreground, background, minimum }) =>
          wcagContrast(
            tokens[COLOR_ROLES[foreground]]!,
            tokens[COLOR_ROLES[background]]!,
          ) < minimum,
      ) && step <= 100;
      step++
    ) {
      const nextL = Math.max(
        0,
        Math.min(1, l + ((mode.dark ? 1 : -1) * step) / 100),
      )
      tokens[token] = hex({
        mode: 'oklch',
        l: nextL,
        c: Math.min(c, maxChroma(nextL, h ?? 0)),
        h,
      })
    }
  }
  return tokens
}

/** The dark editor a mode's terminal is drawn as: its palette's (terminal-editor.ts). */
export function modeEditor(mode: Mode) {
  const palette = /data-palette='([\w-]+)'/.exec(mode.selector)?.[1]
  return editorFor(palette ?? 'github-sharp')
}

export function palettesCss() {
  const DEFAULT_PALETTE = ":where(:not([data-palette]), [data-palette='github-sharp'])"
  const CALM = ":where(:not([data-appearance-preset]), [data-appearance-preset='calm'])"
  const calmModes = modes.slice(0, 2).map((mode) => ({
    ...mode,
    selector: `${mode.dark ? '.dark' : ':root'}${CALM}${DEFAULT_PALETTE}`,
  }))
  // The default palette's light colours sit on :root, which nothing inside a
  // dark page can match. A light stage scope is such an element (styles.css,
  // "A stage scope": glass over a light artifact stage is read in the theme's
  // light ink whatever the page's mode), so it is given the same two blocks
  // under its own name. Every other mode's selector already matches a scope
  // that carries the root's data-palette and, for dark, the class.
  const LIGHT_SCOPE = "[data-theme-scope='light']"
  const scopeModes = [
    { ...modes[0]!, selector: `${LIGHT_SCOPE}${DEFAULT_PALETTE}` },
    { ...calmModes[0]!, selector: `${LIGHT_SCOPE}${CALM}${DEFAULT_PALETTE}` },
  ]
  const calm = new Set<Mode>([...calmModes, scopeModes[1]!])
  const blocks = [...modes, ...calmModes, ...scopeModes].map((mode) => {
    const tokens = appearanceTokens(mode, calm.has(mode))
    const lines = Object.entries(tokens).map(
      ([name, value]) => `  --${name}: ${value};`,
    )
    lines.push(`  --link: var(--${mode.link}-ink);`)
    // The graph labels nodes in the ink, where a mode gives it no grey of its own.
    if (!('graph-label' in mode.neutrals))
      lines.push('  --graph-label: var(--ink);')
    // Popovers are the raised surface, where a mode gives them no grey of their own.
    if (!('popover' in mode.neutrals))
      lines.push('  --popover: var(--surface-raised);')
    // The terminal, related to this mode as pi's slate is to GitHub Sharp's,
    // drawn as the palette's dark editor. The page works it out again when a
    // person's own colours change.
    for (const [name, value] of Object.entries(
      terminalCss(
        terminalTheme(
          workspaceOf((token) => tokens[token]!),
          modeEditor(mode),
        ),
      ),
    ))
      lines.push(`  ${name}: ${value};`)
    return `${mode.selector} {\n${lines.join('\n')}\n}\n`
  })
  return `/* Generated by scripts/palettes.ts, which says how each colour is placed.
   Edit the spec there and run \`bun scripts/palettes.ts\`. */
${blocks.join('\n')}\n${['light', 'dark']
    .map((mode) => {
      const tokens = [...new Set(Object.values(COLOR_ROLES))]
      const selector =
        mode === 'dark'
          ? '.dark[data-palette="custom"]'
          : '[data-palette="custom"]:not(.dark)'
      return `${selector} {\n${tokens.map((token) => `  --${token}: var(--custom-${mode}-${token});`).join('\n')}\n}`
    })
    .join('\n')}\n`
}

export { modes }

/** One built-in palette's light and dark modes. */
function paletteModes(value: string) {
  const light = modes.find(
    (mode) =>
      !mode.dark &&
      (mode.selector === `[data-palette='${value}']` ||
        (value === 'github-sharp' && mode.selector === ':root')),
  )
  const dark = modes.find(
    (mode) =>
      mode.dark &&
      (mode.selector === `.dark[data-palette='${value}']` ||
        (value === 'github-sharp' && mode.selector === '.dark')),
  )
  return light && dark ? { light, dark } : undefined
}

/**
 * One built-in palette's tokens in both modes, by token name: what a
 * person's custom palette starts from when they edit the colours of the
 * palette they are looking at. Calm's fixed assignments are included for
 * the default palette unless the active expression opts out; a named
 * palette always paints its own tokens.
 */
export function paletteTokens(value: string, calm = true) {
  const both = paletteModes(value)
  if (!both) return undefined
  return {
    light: appearanceTokens(both.light, value === 'github-sharp' && calm),
    dark: appearanceTokens(both.dark, value === 'github-sharp' && calm),
  }
}

/**
 * A palette a person makes (Settings > Appearance): a built-in to start
 * from, and the few inputs this file places every colour by, moved.
 * - hue, tint: the neutrals' one hue and their saturation (a multiple of
 *   each mode's own), so every grey keeps the same tint, as the built-ins do;
 * - depth: how far the surfaces step from the canvas;
 * - contrast: how far the inks and lines stand from it;
 * - accent: the accent's and the focus ring's hue;
 * - colourfulness: every tier's chroma ceiling, scaled;
 * - success, warning, error, action, insight: each family's hue.
 * Lightness, the tiers and the edge repair are the base's, so a made palette
 * keeps the built-ins' hierarchy and contrast. `pins` are colours the person
 * set one by one; they go over everything.
 */
export type PaletteRecipe = {
  base: string
  hue?: number
  tint?: number
  depth?: number
  contrast?: number
  accent?: number
  colour?: number
  success?: number
  warning?: number
  error?: number
  action?: number
  insight?: number
  pins?: { light?: Record<string, string>; dark?: Record<string, string> }
}

/** Where each of a base's controls starts: its light mode's hues, and 1 for every scale. */
export function recipeStart(base: string) {
  const light = paletteModes(base)?.light ?? modes[0]!
  return {
    hue: light.hue,
    tint: 1,
    depth: 1,
    contrast: 1,
    accent: light.hues.redwood,
    colour: 1,
    success: light.hues.teal,
    warning: light.hues.ochre,
    error: light.hues.error,
    action: light.hues.action,
    insight: light.hues.insight,
  }
}

/** The controls that place the neutrals again. */
const NEUTRAL_CONTROLS = ['hue', 'tint', 'depth', 'contrast'] as const
const toOkhsl = converter('okhsl')
const unit = (v: number) => Math.min(1, Math.max(0, v))

/** `mode` with the recipe's controls moved. */
function recipeMode<TMode extends (typeof modes)[number]>(
  mode: TMode,
  r: PaletteRecipe,
): TMode {
  const regrounds = NEUTRAL_CONTROLS.some((key) => r[key] !== undefined)
  // A neutral a source theme gives as hex is read as its lightness once the
  // neutrals are placed again, so it takes the hue and tint like the rest.
  const lightness = (v: number | string) =>
    typeof v === 'number' ? v : toOkhsl(blend([mode.ground ?? '#000000', v])).l
  const canvas = lightness(mode.neutrals['surface-neutral'] ?? 0.5)
  const neutrals = regrounds
    ? Object.fromEntries(
        Object.entries(mode.neutrals).map(([name, v]) => {
          const l = lightness(v)
          const spread = /^(surface-|sheet-)/.test(name)
            ? (r.depth ?? 1)
            : /^(ink|line-)/.test(name)
              ? (r.contrast ?? 1)
              : 1
          return [name, unit(canvas + (l - canvas) * spread)]
        }),
      )
    : mode.neutrals
  const colour = r.colour ?? 1
  const tiers = Object.fromEntries(
    Object.entries(mode.tiers).map(([tier, { l, c }]) => [
      tier,
      { l, c: c * colour },
    ]),
  ) as Mode['tiers']
  return {
    ...mode,
    hue: r.hue ?? mode.hue,
    saturation: unit(mode.saturation * (r.tint ?? 1)),
    neutrals,
    hues: {
      ...mode.hues,
      redwood: r.accent ?? mode.hues.redwood,
      focus: r.accent ?? mode.hues.focus,
      teal: r.success ?? mode.hues.teal,
      ochre: r.warning ?? mode.hues.ochre,
      error: r.error ?? mode.hues.error,
      action: r.action ?? mode.hues.action,
      insight: r.insight ?? mode.hues.insight,
    },
    tiers,
    attention: {
      strong: { ...mode.attention.strong, c: mode.attention.strong.c * colour },
      ink: { ...mode.attention.ink, c: mode.attention.ink.c * colour },
    },
  }
}

/** Calm's fixed assignments the recipe leaves alone: those its controls do not move. */
function calmLeft(dark: boolean, r: PaletteRecipe) {
  const regrounds = NEUTRAL_CONTROLS.some((key) => r[key] !== undefined)
  const accent = r.accent !== undefined || r.colour !== undefined
  return Object.fromEntries(
    Object.entries(CALM_COLORS[dark ? 'dark' : 'light']).filter(([token]) => {
      if (regrounds && /^(surface-|ink|line-)/.test(token)) return false
      if (accent && /^(redwood|on-redwood|focus|surface-selected)/.test(token))
        return false
      if (r.colour !== undefined && token === 'attention-ink') return false
      return true
    }),
  ) as Record<string, string>
}

/**
 * The palette `recipe` makes, in both modes, by token name; undefined for an
 * unknown base. With nothing moved and nothing pinned it is the base's own
 * tokens (paletteTokens), Calm's included where `calm` says.
 */
export function generatePalette(recipe: PaletteRecipe, calm = true) {
  const both = paletteModes(recipe.base)
  if (!both) return undefined
  const withCalm = recipe.base === 'github-sharp' && calm
  const make = (
    mode: (typeof modes)[number],
    pins?: Record<string, string>,
  ) => ({
    ...appearanceTokens(
      recipeMode(mode, recipe),
      withCalm ? calmLeft(mode.dark, recipe) : false,
    ),
    ...pins,
  })
  return {
    light: make(both.light, recipe.pins?.light),
    dark: make(both.dark, recipe.pins?.dark),
  }
}

// A function, not a module constant: the app imports this module (settings'
// palette editor), and the theorem.rs Worker has no file URL for it, so
// resolving the path at load threw "Invalid URL string" on every request.
export const palettesCssUrl = () =>
  new URL('../src/palettes.css', import.meta.url)

if (import.meta.main) await Bun.write(palettesCssUrl(), palettesCss())
