// SOURCING: Adapted from pingdotgg/t3code@3a40544ee3050019bbe0fb4b2be0c5e6321580fd (MIT License,
// packages/client-runtime/src/threadRowLayout.ts, apps/web/src/components/sidebar/sidebarRowLayout.ts,
// packages/shared/src/projectMonogram.ts, apps/web/src/projectIdentity.ts, apps/web/src/projectIconColors.ts)
// for SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 §7.2–7.3 (N-03, N-04, N-06).
// Maps T3's composable 3-band slot grammar (Top / Middle / Bottom / Hidden + Spacers + Fit each thread vs
// Same height) onto Theorem's actual domain fields so ordinary conversations fold absent metadata cleanly
// while multi-project, running, scheduled, and output-producing threads compose naturally across all three bands.
// The `start` lane beside the lines, and what a row shows until it is changed, follow Over9k Sidebar's agent row
// (components/agent-sidebar).
import type { ReactNode } from 'react'

/** `start` is the column of marks beside the lines; `hidden` is what the row leaves out. */
export const SIDEBAR_ROW_LINES = [
  'start',
  'top',
  'middle',
  'bottom',
  'hidden',
] as const
export type SidebarRowLine = (typeof SIDEBAR_ROW_LINES)[number]

export const SIDEBAR_VISIBLE_ROW_LINES = ['top', 'middle', 'bottom'] as const
export type SidebarVisibleRowLine = (typeof SIDEBAR_VISIBLE_ROW_LINES)[number]

export const SIDEBAR_ROW_ITEM_FORMS = [
  'wide',
  'compact',
  'truncate',
  'wrap',
] as const
export type SidebarRowItemForm = (typeof SIDEBAR_ROW_ITEM_FORMS)[number]

type SidebarRowItem = {
  readonly label: string
  readonly forms: readonly SidebarRowItemForm[] | null
  readonly defaultForm: SidebarRowItemForm | null
  /** Its forms in its own words, where "Icon and name" would be wrong. */
  readonly formLabels?: Partial<Record<SidebarRowItemForm, string>>
  /** It has a mark, so it can stand in the column beside the lines. */
  readonly mark?: boolean
  /** Where it goes when it is switched on. */
  readonly home: Exclude<SidebarRowLine, 'hidden'>
}

/**
 * Each distinct Theorem piece of thread-row metadata, plus `spacer` for flexible
 * horizontal gaps that push trailing items to the inline end of their band. In
 * the order the "Show on each thread" switches list them.
 */
export const SIDEBAR_ROW_ITEMS = {
  title: {
    label: 'Thread title',
    forms: ['truncate', 'wrap'],
    defaultForm: 'truncate',
    home: 'middle',
  },
  status: {
    label: 'Status',
    forms: ['compact', 'wide'],
    defaultForm: 'compact',
    formLabels: { compact: 'Mark only', wide: 'Mark and word' },
    mark: true,
    home: 'start',
  },
  provider: {
    label: 'Provider',
    forms: ['compact', 'wide'],
    defaultForm: 'compact',
    formLabels: { compact: 'Logo only', wide: 'Logo and name' },
    mark: true,
    home: 'start',
  },
  projectName: {
    label: 'Project name',
    forms: null,
    defaultForm: null,
    home: 'bottom',
  },
  model: { label: 'Model', forms: null, defaultForm: null, home: 'bottom' },
  effort: { label: 'Effort', forms: null, defaultForm: null, home: 'bottom' },
  context: {
    label: 'Context used',
    forms: ['wide', 'compact'],
    defaultForm: 'wide',
    formLabels: { wide: 'Percent', compact: 'Ring' },
    mark: true,
    home: 'bottom',
  },
  time: { label: 'Last reply', forms: null, defaultForm: null, home: 'bottom' },
  outputs: { label: 'Reviews', forms: null, defaultForm: null, home: 'bottom' },
  subagents: {
    label: 'Waiting on',
    forms: null,
    defaultForm: null,
    home: 'bottom',
  },
  machine: {
    label: 'Machine',
    forms: ['wide', 'compact'],
    defaultForm: 'wide',
    mark: true,
    home: 'bottom',
  },
  program: {
    label: 'Agent program',
    forms: null,
    defaultForm: null,
    home: 'bottom',
  },
  branch: {
    label: 'Session type',
    forms: ['wide', 'compact'],
    defaultForm: 'wide',
    home: 'bottom',
  },
  summary: { label: 'Summary', forms: null, defaultForm: null, home: 'bottom' },
  environment: {
    label: 'Workspace',
    forms: ['wide', 'compact'],
    defaultForm: 'wide',
    home: 'top',
  },
  projectIcon: {
    label: 'Project icon',
    forms: null,
    defaultForm: null,
    mark: true,
    home: 'top',
  },
} as const satisfies Record<string, SidebarRowItem>

export type SidebarRowFieldId = keyof typeof SIDEBAR_ROW_ITEMS
export type SidebarRowItemId = SidebarRowFieldId | 'spacer'

export interface SidebarRowToken {
  readonly id: SidebarRowItemId
  readonly form: SidebarRowItemForm | null
  readonly key: string
}

export interface SidebarRowLayout {
  readonly start: readonly SidebarRowToken[]
  readonly top: readonly SidebarRowToken[]
  readonly middle: readonly SidebarRowToken[]
  readonly bottom: readonly SidebarRowToken[]
  readonly hidden: readonly SidebarRowToken[]
  readonly keepLines: readonly SidebarVisibleRowLine[]
}

export type StoredSidebarRowToken =
  | SidebarRowItemId
  | {
      readonly id: SidebarRowItemId
      readonly form?: SidebarRowItemForm
    }

export interface StoredSidebarRowLayout {
  readonly start?: readonly unknown[]
  readonly top?: readonly unknown[]
  readonly middle?: readonly unknown[]
  readonly bottom?: readonly unknown[]
  readonly hidden?: readonly unknown[]
  readonly keepLines?: readonly unknown[]
}

const DEFAULT_STORED_LAYOUT: Required<StoredSidebarRowLayout> = {
  start: ['status', 'provider'],
  top: [],
  middle: ['title'],
  bottom: [
    'projectName',
    'model',
    'effort',
    'context',
    'time',
    'outputs',
    'subagents',
  ],
  hidden: [],
  keepLines: [],
}

const ALL_FIELD_IDS = Object.keys(
  SIDEBAR_ROW_ITEMS,
) as readonly SidebarRowFieldId[]

/** The item's description, with its optional parts readable whichever it is. */
export const sidebarRowItem = (id: SidebarRowFieldId): SidebarRowItem =>
  SIDEBAR_ROW_ITEMS[id]

/** Whether an item may stand in a lane: the column beside the lines takes marks, and the title is never hidden. */
export function sidebarRowLaneTakes(
  line: SidebarRowLine,
  id: SidebarRowItemId,
): boolean {
  if (line === 'hidden') return id !== 'title'
  if (line !== 'start') return true
  return id === 'spacer' || Boolean(sidebarRowItem(id).mark)
}

function isFieldId(value: unknown): value is SidebarRowFieldId {
  return typeof value === 'string' && Object.hasOwn(SIDEBAR_ROW_ITEMS, value)
}

function resolveForm(
  id: SidebarRowFieldId,
  candidate: unknown,
): SidebarRowItemForm | null {
  const spec = sidebarRowItem(id)
  if (!spec.forms) return null
  return typeof candidate === 'string' &&
    (spec.forms as readonly string[]).includes(candidate)
    ? (candidate as SidebarRowItemForm)
    : spec.defaultForm
}

function parseStoredLine(
  entries: readonly unknown[] | undefined,
  allowSpacers: boolean,
  seen: Set<SidebarRowFieldId>,
  nextSpacerKey: () => string,
): SidebarRowToken[] {
  if (!Array.isArray(entries)) return []
  const tokens: SidebarRowToken[] = []
  for (const entry of entries) {
    const rawId =
      typeof entry === 'string'
        ? entry
        : typeof entry === 'object' && entry !== null && 'id' in entry
          ? (entry as { id?: unknown }).id
          : undefined
    const rawForm =
      typeof entry === 'object' && entry !== null && 'form' in entry
        ? (entry as { form?: unknown }).form
        : undefined
    if (rawId === 'spacer') {
      if (allowSpacers) {
        tokens.push({ id: 'spacer', form: null, key: nextSpacerKey() })
      }
      continue
    }
    if (!isFieldId(rawId) || seen.has(rawId)) continue
    seen.add(rawId)
    tokens.push({
      id: rawId,
      form: resolveForm(rawId, rawForm),
      key: rawId,
    })
  }
  return tokens
}

function rekeySpacers(layout: SidebarRowLayout): SidebarRowLayout {
  let count = 0
  const rekey = (tokens: readonly SidebarRowToken[]) =>
    tokens.map((token) =>
      token.id === 'spacer'
        ? { id: 'spacer' as const, form: null, key: `spacer-${++count}` }
        : token,
    )
  return {
    start: layout.start.filter((token) => token.id !== 'spacer'),
    top: rekey(layout.top),
    middle: rekey(layout.middle),
    bottom: rekey(layout.bottom),
    hidden: layout.hidden.filter((token) => token.id !== 'spacer'),
    keepLines: layout.keepLines,
  }
}

export function resolveSidebarRowLayout(
  stored?: StoredSidebarRowLayout | SidebarRowLayout | null,
): SidebarRowLayout {
  const source = stored ?? DEFAULT_STORED_LAYOUT
  const seen = new Set<SidebarRowFieldId>()
  let spacerCount = 0
  const nextSpacerKey = () => `spacer-${++spacerCount}`

  const start = parseStoredLine(
    source.start?.filter((entry) => {
      const id = typeof entry === 'object' ? (entry as { id?: unknown } | null)?.id : entry
      return isFieldId(id) && sidebarRowLaneTakes('start', id)
    }),
    false,
    seen,
    nextSpacerKey,
  )
  const top = parseStoredLine(source.top, true, seen, nextSpacerKey)
  const middle = parseStoredLine(source.middle, true, seen, nextSpacerKey)
  const bottom = parseStoredLine(source.bottom, true, seen, nextSpacerKey)
  const hidden = parseStoredLine(source.hidden, false, seen, nextSpacerKey)

  // Title is primary identity (N-03) and cannot live in Hidden.
  const hiddenTitleIdx = hidden.findIndex((token) => token.id === 'title')
  if (hiddenTitleIdx >= 0) {
    const [rescued] = hidden.splice(hiddenTitleIdx, 1)
    if (rescued) middle.unshift(rescued)
  }

  // An item the stored layout does not name came later, and waits in Hidden.
  if (!seen.has('title')) {
    seen.add('title')
    middle.unshift({
      id: 'title',
      form: SIDEBAR_ROW_ITEMS.title.defaultForm,
      key: 'title',
    })
  }
  for (const id of ALL_FIELD_IDS) {
    if (seen.has(id)) continue
    seen.add(id)
    hidden.push({
      id,
      form: SIDEBAR_ROW_ITEMS[id].defaultForm,
      key: id,
    })
  }

  const keepSet = new Set<SidebarVisibleRowLine>()
  if (Array.isArray(source.keepLines)) {
    for (const candidate of source.keepLines) {
      if (
        candidate === 'top' ||
        candidate === 'middle' ||
        candidate === 'bottom'
      ) {
        keepSet.add(candidate)
      }
    }
  }

  return rekeySpacers({
    start,
    top,
    middle,
    bottom,
    hidden,
    keepLines: SIDEBAR_VISIBLE_ROW_LINES.filter((line) => keepSet.has(line)),
  })
}

export const DEFAULT_SIDEBAR_ROW_LAYOUT: SidebarRowLayout =
  resolveSidebarRowLayout(DEFAULT_STORED_LAYOUT)

export function serializeSidebarRowLayout(
  layout: SidebarRowLayout,
): StoredSidebarRowLayout {
  const pack = (tokens: readonly SidebarRowToken[]): StoredSidebarRowToken[] =>
    tokens.map((token) =>
      token.form ? { id: token.id, form: token.form } : token.id,
    )
  return {
    start: pack(layout.start),
    top: pack(layout.top),
    middle: pack(layout.middle),
    bottom: pack(layout.bottom),
    hidden: pack(layout.hidden.filter((t) => t.id !== 'spacer')),
    keepLines: [...layout.keepLines],
  }
}

export function moveSidebarRowToken(
  layout: SidebarRowLayout,
  key: string,
  toLine: SidebarRowLine,
  toIndex: number,
): SidebarRowLayout {
  let found: SidebarRowToken | undefined
  let fromLine: SidebarRowLine | undefined
  let fromIndex = -1

  for (const line of SIDEBAR_ROW_LINES) {
    const idx = layout[line].findIndex((t) => t.key === key)
    if (idx >= 0) {
      found = layout[line][idx]
      fromLine = line
      fromIndex = idx
      break
    }
  }
  if (!found || !fromLine) return layout
  if (!sidebarRowLaneTakes(toLine, found.id)) return layout

  const next: Record<SidebarRowLine, SidebarRowToken[]> = {
    start: [...layout.start],
    top: [...layout.top],
    middle: [...layout.middle],
    bottom: [...layout.bottom],
    hidden: [...layout.hidden],
  }
  next[fromLine].splice(fromIndex, 1)

  // A spacer means nothing in Hidden or beside the lines, so dropping it there deletes it.
  if ((toLine === 'hidden' || toLine === 'start') && found.id === 'spacer') {
    return rekeySpacers({ ...layout, ...next })
  }

  const targetList = next[toLine]
  const clamped = Math.max(0, Math.min(targetList.length, toIndex))
  targetList.splice(clamped, 0, found)
  return rekeySpacers({ ...layout, ...next })
}

export function setSidebarRowTokenForm(
  layout: SidebarRowLayout,
  key: string,
  form: SidebarRowItemForm,
): SidebarRowLayout {
  const update = (tokens: readonly SidebarRowToken[]) =>
    tokens.map((token) => {
      if (token.key !== key || token.id === 'spacer') return token
      return { ...token, form: resolveForm(token.id, form) }
    })
  return {
    ...layout,
    start: update(layout.start),
    top: update(layout.top),
    middle: update(layout.middle),
    bottom: update(layout.bottom),
    hidden: update(layout.hidden),
  }
}

export const sidebarRowShows = (
  layout: SidebarRowLayout,
  id: SidebarRowFieldId,
): boolean => !layout.hidden.some((token) => token.id === id)

/**
 * Switches one item on or off. On, it goes to its home lane, after the items
 * that come before it there by default, so off and on again changes nothing
 * for a row nobody rearranged.
 */
export function setSidebarRowItemShown(
  layout: SidebarRowLayout,
  id: SidebarRowFieldId,
  shown: boolean,
): SidebarRowLayout {
  if (sidebarRowShows(layout, id) === shown) return layout
  if (!shown) return moveSidebarRowToken(layout, id, 'hidden', 0)
  const { home } = sidebarRowItem(id)
  const order = DEFAULT_SIDEBAR_ROW_LAYOUT[home].map((token) => token.id)
  const place = order.indexOf(id)
  const before = new Set(place < 0 ? order : order.slice(0, place))
  const at = layout[home].findLastIndex((token) => before.has(token.id))
  return moveSidebarRowToken(
    layout,
    id,
    home,
    place < 0 ? layout[home].length : at + 1,
  )
}

export function insertSidebarRowSpacer(
  layout: SidebarRowLayout,
): SidebarRowLayout {
  return rekeySpacers({
    ...layout,
    top: [{ id: 'spacer', form: null, key: 'spacer-new' }, ...layout.top],
  })
}

export function setSidebarRowLineKept(
  layout: SidebarRowLayout,
  line: SidebarVisibleRowLine,
  kept: boolean,
): SidebarRowLayout {
  const set = new Set(layout.keepLines)
  if (kept) set.add(line)
  else set.delete(line)
  return {
    ...layout,
    keepLines: SIDEBAR_VISIBLE_ROW_LINES.filter((l) => set.has(l)),
  }
}

export interface ResolvedRowLineItem<T = ReactNode> {
  readonly key: string
  readonly node: T
}

export interface ResolvedRowLine<T = ReactNode> {
  readonly line: SidebarVisibleRowLine
  readonly items: readonly ResolvedRowLineItem<T>[]
}

/**
 * Evaluates each visible band against a thread's actual data, trimming dangling
 * leading/trailing/consecutive spacers and folding empty bands unless kept.
 * When both `status` and `time` are hidden, an active `topStatus` (e.g. Working
 * or Done) stays anchored at the inline end of the `top` band.
 */
export function resolveSidebarRowLines<T = ReactNode>(
  layout: SidebarRowLayout,
  options: {
    readonly render: (token: SidebarRowToken) => T | null | undefined
    readonly createSpacer?: (key: string) => T
    readonly topStatus?: T | null | undefined
  },
): ResolvedRowLine<T>[] {
  const statusHidden =
    !sidebarRowShows(layout, 'time') && !sidebarRowShows(layout, 'status')
  const makeSpacer =
    options.createSpacer ?? ((() => null) as unknown as (key: string) => T)

  const lines: ResolvedRowLine<T>[] = []
  for (const line of SIDEBAR_VISIBLE_ROW_LINES) {
    const raw: Array<{ key: string; isSpacer: boolean; node: T }> = []
    for (const token of layout[line]) {
      if (token.id === 'spacer') {
        raw.push({
          key: token.key,
          isSpacer: true,
          node: makeSpacer(token.key),
        })
        continue
      }
      const rendered = options.render(token)
      if (rendered !== null && rendered !== undefined) {
        raw.push({ key: token.key, isSpacer: false, node: rendered })
      }
    }

    if (
      line === 'top' &&
      statusHidden &&
      options.topStatus !== null &&
      options.topStatus !== undefined
    ) {
      raw.push({
        key: 'spacer:top-status',
        isSpacer: true,
        node: makeSpacer('spacer:top-status'),
      })
      raw.push({
        key: 'top-status',
        isSpacer: false,
        node: options.topStatus,
      })
    }

    // Trim leading, trailing, and consecutive spacers so absent trailing fields never leave dead space.
    const trimmed: ResolvedRowLineItem<T>[] = []
    for (const entry of raw) {
      if (entry.isSpacer) {
        if (trimmed.length === 0) continue
        const prev = raw[raw.indexOf(entry) - 1]
        if (prev?.isSpacer) continue
        // Only keep spacer if at least one non-spacer follows it.
        const hasFollowingContent = raw
          .slice(raw.indexOf(entry) + 1)
          .some((later) => !later.isSpacer)
        if (!hasFollowingContent) continue
      }
      trimmed.push({ key: entry.key, node: entry.node })
    }

    if (trimmed.length > 0 || layout.keepLines.includes(line)) {
      lines.push({ line, items: trimmed })
    }
  }
  return lines
}

/**
 * Flex sizing policy matching T3's `sidebarRowItemFlexClassName`:
 * Title gets `grow-[100]` so secondary metadata yields width before the title (N-03).
 */
export function sidebarRowItemFlexClassName(
  token: Pick<SidebarRowToken, 'id' | 'form'>,
  stretches = true,
): string {
  if (token.id === 'spacer') return 'min-w-1 flex-1'
  if (token.id === 'title') {
    return stretches ? 'min-w-0 shrink grow-[100] basis-0' : 'min-w-0 shrink'
  }
  // Enough of a name to know it by; what follows is cut at the row's edge.
  if (token.id === 'projectName' || token.id === 'model')
    return 'max-w-max shrink-0 grow basis-[7ch]'
  if (
    token.id === 'program' ||
    token.id === 'subagents' ||
    ((token.id === 'environment' ||
      token.id === 'machine' ||
      token.id === 'branch') &&
      token.form !== 'compact')
  ) {
    return 'min-w-0 max-w-max shrink grow basis-[3.5rem]'
  }
  if (token.id === 'summary') return 'min-w-0 shrink-[100] grow basis-0'
  return 'shrink-0'
}

// ---------------------------------------------------------------------------
// Project Monogram & Deterministic 18-Hue Palette (T3 ProjectMonogram parity)
// ---------------------------------------------------------------------------

export const PROJECT_ICON_COLORS = [
  { value: 'gray', className: 'text-zinc-600 dark:text-zinc-400' },
  { value: 'red', className: 'text-red-600 dark:text-red-400' },
  { value: 'orange', className: 'text-orange-600 dark:text-orange-400' },
  { value: 'amber', className: 'text-amber-600 dark:text-amber-400' },
  { value: 'yellow', className: 'text-yellow-600 dark:text-yellow-400' },
  { value: 'lime', className: 'text-lime-600 dark:text-lime-400' },
  { value: 'green', className: 'text-green-600 dark:text-green-400' },
  { value: 'emerald', className: 'text-emerald-600 dark:text-emerald-400' },
  { value: 'teal', className: 'text-teal-600 dark:text-teal-400' },
  { value: 'cyan', className: 'text-cyan-600 dark:text-cyan-400' },
  { value: 'sky', className: 'text-sky-600 dark:text-sky-400' },
  { value: 'blue', className: 'text-blue-600 dark:text-blue-400' },
  { value: 'indigo', className: 'text-indigo-600 dark:text-indigo-400' },
  { value: 'violet', className: 'text-violet-600 dark:text-violet-400' },
  { value: 'purple', className: 'text-purple-600 dark:text-purple-400' },
  { value: 'fuchsia', className: 'text-fuchsia-600 dark:text-fuchsia-400' },
  { value: 'pink', className: 'text-pink-600 dark:text-pink-400' },
  { value: 'rose', className: 'text-rose-600 dark:text-rose-400' },
] as const

export type ProjectIconColor = (typeof PROJECT_ICON_COLORS)[number]['value']

const PROJECT_COLOR_CLASS: Readonly<Record<ProjectIconColor, string>> =
  Object.fromEntries(
    PROJECT_ICON_COLORS.map(({ value, className }) => [value, className]),
  ) as Record<ProjectIconColor, string>

export function projectIconColorClassName(color: ProjectIconColor): string {
  return PROJECT_COLOR_CLASS[color]
}

const SINGLE_GLYPH_SCRIPT =
  /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]/u
const WORD_PATTERN = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu
const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: 'grapheme',
})

function splitGraphemes(text: string): string[] {
  return Array.from(graphemeSegmenter.segment(text), (s) => s.segment)
}

function upperInitial(glyph: string): string {
  return splitGraphemes(glyph.toUpperCase())[0] ?? glyph
}

/**
 * Derives a compact 1- or 2-character project monogram matching T3's rules:
 * - Repo slugs (`Owner/Theorem-UI`) use the repo leaf (`Theorem-UI` -> `TU`)
 * - Multi-word titles take first + last word initials (`Our Civic Atlas` -> `OA`)
 * - Single words take first + last letter (`Theorem` -> `TM`, `Platinum` -> `PM`)
 * - CJK / Hangul titles take a single compact character (`研究ノート` -> `研`)
 */
export function projectMonogram(projectName: string): string {
  const normalized = projectName.normalize('NFKC').trim()
  const leaf = normalized.includes('/')
    ? (normalized.split('/').filter(Boolean).at(-1) ?? normalized)
    : normalized
  const words = leaf.match(WORD_PATTERN) ?? []
  const firstWord = words[0]
  if (!firstWord) return 'PR'

  const glyphs = splitGraphemes(firstWord)
  const first = glyphs[0] ?? 'P'
  if (SINGLE_GLYPH_SCRIPT.test(first)) return first

  const second =
    glyphs.slice(1).find((g) => /\p{N}/u.test(g)) ??
    (words.length > 1 ? splitGraphemes(words.at(-1) ?? '')[0] : glyphs.at(-1)) ??
    first
  return `${upperInitial(first)}${upperInitial(second)}`
}

export function deriveProjectIdentity(projectName: string): {
  readonly monogram: string
  readonly color: ProjectIconColor
} {
  const seed =
    projectName.normalize('NFKC').trim().toLocaleLowerCase('en-US') || 'project'
  let index = 0
  for (const glyph of seed) {
    index =
      (index * 31 + (glyph.codePointAt(0) ?? 0)) % PROJECT_ICON_COLORS.length
  }
  return {
    monogram: projectMonogram(projectName),
    color: PROJECT_ICON_COLORS[index]?.value ?? 'blue',
  }
}

export function formatRelativeThreadAge(
  timestampMs: number | undefined,
  nowMs: number,
): string | null {
  if (timestampMs === undefined || !Number.isFinite(timestampMs)) return null
  const elapsedMs = Math.max(0, nowMs - timestampMs)
  const minutes = Math.floor(elapsedMs / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 14) return `${days}d`
  const weeks = Math.floor(days / 7)
  if (days < 60) return `${weeks}w`
  const months = Math.floor(days / 30)
  if (days < 365) return `${months}mo`
  return `${Math.floor(days / 365)}y`
}
