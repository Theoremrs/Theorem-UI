import { describe, expect, test } from 'bun:test'
import { wcagContrast } from 'culori'
import { ladderPalette } from '@/components/terminal/terminal-ladder'
import { FALLBACK_ROLES } from '@/components/terminal/terminal-roles'
import { GITHUB_DARK } from '@/components/terminal/terminal-editor'
import { THEME_PRESETS } from '@/components/terminal/terminal-generate'
import {
  ansiOf,
  colorsOf,
  contrastNotes,
  isEmptyOverride,
  lookProperties,
  readOverride,
  resolveLook,
  resolveWorkbench,
  resolvePalette,
  themeOf,
  type TerminalPalette,
  withPreset,
  withTheme,
  withoutAnsi,
  withoutColor,
  withoutField,
} from './terminal-appearance'

/** The page's terminal every level is made over: the known readable slate. */
const PAGE = { roles: FALLBACK_ROLES, editor: GITHUB_DARK }
const BASE = ladderPalette(FALLBACK_ROLES)

/** The roles terminal/src/lib.rs SLATE holds, as far as the ANSI derivation reads them. */
const SLATE = {
  ...ladderPalette(FALLBACK_ROLES),
  bg: '#202733',
  deep: '#121924',
  error: '#e08a8f',
  success: '#7ee787',
  warning: '#d6bc8a',
  link: '#58a6ff',
  syntaxKeyword: '#ff7b72',
  accent: '#8aa8a0',
  ink: '#c8d0d8',
  muted: '#8f98a0',
  bright: '#e4eaee',
} as TerminalPalette

describe('the sixteen ANSI colours', () => {
  test('derive as the Rust terminal derives them, so the editor shows what the grid draws', () => {
    // workbench.rs `the_bright_ansi_colours_differ_from_the_normal_ones_and_the_pages_own_win`
    expect(ansiOf(SLATE)).toEqual(
      '#121924 #e08a8f #7ee787 #d6bc8a #58a6ff #ff7b72 #8aa8a0 #c8d0d8 #8f98a0 #e1aaaf #a0e8a9 #dbcbab #87bdf9 #f6a09b #a8beba #e4eaee'.split(
        ' ',
      ),
    )
  })

  test('every bright differs from its normal', () => {
    const ansi = ansiOf(ladderPalette(FALLBACK_ROLES))
    for (let i = 0; i < 8; i++) expect(ansi[i + 8]).not.toBe(ansi[i])
  })

  test('one the person set is drawn as set; the rest still derive', () => {
    const ansi = Array<string | null>(16).fill(null)
    ansi[1] = '#ff0000'
    const palette = resolvePalette(PAGE, { ansi })
    expect(palette.ansi?.[1]).toBe('#ff0000')
    expect(ansiOf(palette)[1]).toBe('#ff0000')
    expect(ansiOf(palette)[2]).toBe(ansiOf(BASE)[2]!)
  })

  test('a pane inherits the ANSI colours its workspace set and replaces only its own', () => {
    const workspace = Array<string | null>(16).fill(null)
    workspace[1] = '#aa0000'
    workspace[2] = '#00aa00'
    const pane = Array<string | null>(16).fill(null)
    pane[2] = '#00ff00'
    const palette = resolvePalette(PAGE, { ansi: workspace }, { ansi: pane })
    expect(palette.ansi?.slice(0, 3)).toEqual([null, '#aa0000', '#00ff00'])
  })
})

describe('resolution, application → workspace → pane', () => {
  test('the nearest level that sets a colour wins', () => {
    const app = { colors: { error: '#ff1111', link: '#1111ff' } }
    const workspace = { colors: { error: '#ff2222' } }
    const pane = { colors: { error: '#ff3333' } }
    const palette = resolvePalette(PAGE, app, workspace, pane)
    expect(palette.error).toBe('#ff3333')
    expect(palette.diffRemovedMark).toBe('#ff3333')
    expect(palette.link).toBe('#1111ff')
  })

  test('a level that sets nothing returns the palette it inherits', () => {
    expect(resolvePalette(PAGE, undefined, {})).toEqual(BASE)
  })

  test('a pinned background is the ground every surface is placed again on, so rows still read as rows', () => {
    const palette = resolvePalette(PAGE, { colors: { bg: '#3a1020' } })
    expect(palette.bg).toBe('#3a1020')
    for (const key of ['raised', 'deep', 'canvas', 'call', 'addedLine'] as const)
      expect(palette[key]).not.toBe(BASE[key])
    expect(wcagContrast(palette.raised, '#000')).toBeGreaterThan(
      wcagContrast(palette.bg, '#000'),
    )
    expect(wcagContrast(palette.deep, '#000')).toBeLessThan(
      wcagContrast(palette.bg, '#000'),
    )
    // Text is placed again too: it reads on the new ground.
    expect(wcagContrast(palette.ink, palette.bg)).toBeGreaterThanOrEqual(4.5)
  })

  test('a selection the person set is not carried over by their background', () => {
    const palette = resolvePalette(PAGE, {
      colors: { bg: '#3a1020', selection: '#445566' },
    })
    expect(palette.selection).toBe('#445566')
  })

  test('colorsOf reads back what each colour draws as', () => {
    const palette = resolvePalette(PAGE, {
      colors: { keyword: '#123456', cursor: '#abcdef' },
    })
    const colors = colorsOf(palette)
    expect(colors.keyword).toBe('#123456')
    expect(colors.cursor).toBe('#abcdef')
    expect(colorsOf(SLATE).cursor).toBe(SLATE.accent)
  })
})

describe('type and cursor', () => {
  test('the last level that says wins, field by field', () => {
    const look = resolveLook(
      { cursorShape: 'bar', fontScale: 1.1, lineHeight: 1.5 },
      { cursorShape: 'underline' },
      { cursorBlink: false },
    )
    expect(look).toEqual({
      cursorShape: 'underline',
      fontScale: 1.1,
      lineHeight: 1.5,
      cursorBlink: false,
    })
  })

  test('the grid reads its type from custom properties; an unset one is left to the stylesheet', () => {
    const props = lookProperties({
      fontFamily: 'Berkeley Mono',
      lineHeight: 1.6,
    })
    expect(props['--terminal-font']).toStartWith('"Berkeley Mono", ')
    expect(props['--terminal-line-height']).toBe('1.6')
    expect(props['--terminal-font-scale']).toBeUndefined()
  })
})

describe('the stored record', () => {
  test('reads what it can, refuses what it cannot', () => {
    expect(readOverride({ colors: { bg: '#ABCDEF' } })).toEqual({
      colors: { bg: '#abcdef' },
    })
    expect(readOverride({ colors: { bg: 'red' } })).toBeUndefined()
    expect(readOverride({ colors: { nonsense: '#000000' } })).toBeUndefined()
    expect(readOverride({ ansi: ['#000000'] })).toBeUndefined()
    expect(readOverride(null)).toBeUndefined()
  })

  test('each field resets on its own, and a record left empty is empty', () => {
    const ansi = Array<string | null>(16).fill(null)
    ansi[3] = '#333333'
    const o = {
      colors: { bg: '#101010', text: '#eeeeee' },
      ansi,
      cursorShape: 'bar' as const,
    }
    expect(withoutColor(o, 'bg')).toEqual({
      colors: { text: '#eeeeee' },
      ansi,
      cursorShape: 'bar',
    })
    expect(withoutAnsi(o, 3).ansi).toBeUndefined()
    const bare = withoutField(
      withoutAnsi(withoutColor(withoutColor(o, 'bg'), 'text'), 3),
      'cursorShape',
    )
    expect(bare).toEqual({})
    expect(isEmptyOverride(bare)).toBe(true)
    expect(isEmptyOverride(o)).toBe(false)
  })
})

describe('contrast notes', () => {
  test('a chosen colour that reads poorly is told, and still drawn as chosen', () => {
    const o = { colors: { comment: '#262d38' } }
    const palette = resolvePalette(PAGE, o)
    expect(palette.syntaxComment).toBe('#262d38')
    expect(contrastNotes(palette, o).map((n) => n.key)).toEqual(['comment'])
  })

  test('a background that sinks the text tells of the text', () => {
    const o = { colors: { bg: '#c0c8d0' } }
    expect(
      contrastNotes(resolvePalette(PAGE, o), o).map((n) => n.key),
    ).toContain('text')
  })
})

describe('a whole workbench', () => {
  test('the workspace goes over the application and each pane over the workspace', () => {
    const resolved = resolveWorkbench(
      PAGE,
      { cursorShape: 'bar' },
      {
        workspace: { colors: { error: '#ff2222' }, lineHeight: 1.6 },
        panes: {
          'p:1': { colors: { link: '#00ffff' }, cursorShape: 'underline' },
          'p:2': { colors: { bg: 'not a colour' } },
        },
      },
      'p:1',
    )
    expect(resolved.workspacePalette?.error).toBe('#ff2222')
    expect(resolved.panes['p:1']?.palette.error).toBe('#ff2222')
    expect(resolved.panes['p:1']?.palette.link).toBe('#00ffff')
    expect(resolved.panes['p:2']).toBeUndefined()
    expect(resolved.look.cursorShape).toBe('underline')
    expect(resolved.workspaceType).toEqual({ lineHeight: 1.6 })
  })

  test('a workspace that sets no colour leaves the page palette standing', () => {
    const resolved = resolveWorkbench(PAGE, undefined, {
      workspace: { cursorShape: 'bar' },
      panes: {},
    })
    expect(resolved.workspacePalette).toBeUndefined()
    expect(resolved.look.cursorShape).toBe('bar')
  })
})

describe('a theme, chosen and made the person\'s own', () => {
  test('every preset is generated readable, with no fallback to the slate', () => {
    for (const preset of THEME_PRESETS) {
      const palette = resolvePalette(PAGE, { theme: { preset: preset.id } })
      for (const key of ['ink', 'accent', 'success', 'error', 'syntaxKeyword'] as const)
        expect(wcagContrast(palette[key], palette.bg)).toBeGreaterThanOrEqual(4.5)
      expect(wcagContrast(palette.callInk, palette.call)).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('a preset sets the ground, and the canvas and call blocks follow it', () => {
    const burgundy = resolvePalette(PAGE, { theme: { preset: 'burgundy' } })
    const moss = resolvePalette(PAGE, { theme: { preset: 'moss' } })
    for (const key of ['bg', 'canvas', 'call', 'raised'] as const)
      expect(burgundy[key]).not.toBe(moss[key])
  })

  test('a control moves over what a level below chose; a preset starts again', () => {
    const app = { theme: { preset: 'burgundy' } }
    expect(themeOf(app, { theme: { contrast: 1.3 } })).toEqual({
      preset: 'burgundy',
      contrast: 1.3,
    })
    expect(
      themeOf({ theme: { preset: 'burgundy', hue: 40 } }, { theme: { preset: 'moss' } }),
    ).toEqual({ preset: 'moss' })
    expect(themeOf(undefined, {})).toBeUndefined()
  })

  test('the accent hue turns the accent and keeps it readable', () => {
    const turned = resolvePalette(PAGE, { theme: { accent: 300 } })
    expect(turned.accent).not.toBe(BASE.accent)
    expect(turned.error).toBe(BASE.error)
    expect(wcagContrast(turned.accent, turned.bg)).toBeGreaterThanOrEqual(4.5)
  })

  test('contrast raises text above the slate, depth spreads the raised rows', () => {
    const strong = resolvePalette(PAGE, { theme: { contrast: 1.4 } })
    expect(wcagContrast(strong.muted, strong.bg)).toBeGreaterThan(
      wcagContrast(BASE.muted, BASE.bg),
    )
    const deep = resolvePalette(PAGE, { theme: { depth: 2 } })
    const flat = resolvePalette(PAGE, { theme: { depth: 0.5 } })
    expect(wcagContrast(deep.raised, deep.bg)).toBeGreaterThan(
      wcagContrast(flat.raised, flat.bg),
    )
  })

  test('choosing a preset drops the controls and a pinned background, and keeps other pins', () => {
    const o = {
      theme: { hue: 40, contrast: 1.2 },
      colors: { bg: '#101010', error: '#ff0000' },
      cursorShape: 'bar' as const,
    }
    expect(withPreset(o, 'moss')).toEqual({
      theme: { preset: 'moss' },
      colors: { error: '#ff0000' },
      cursorShape: 'bar',
    })
    expect(withPreset({ theme: { preset: 'moss' } }, undefined)).toEqual({})
    expect(withTheme({ theme: { hue: 40 } }, { hue: undefined })).toEqual({})
    expect(readOverride({ theme: { preset: 'nonsense' } })).toBeUndefined()
    expect(readOverride({ theme: { lightness: 0.9 } })).toBeUndefined()
  })
})
