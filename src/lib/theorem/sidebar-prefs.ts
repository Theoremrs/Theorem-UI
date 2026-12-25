// SOURCING: zustand + zustand/middleware persist (cached per-browser, and synced across sessions/devices through Theorem's `/api/chat/v1/preferences` by `usePreferencesSync` in lib/theorem/models). The pin and session-type model is docs/plans/projects-sidebar-and-session-graph.md §5.2 and §5.4.
//
// Sidebar preferences that change nothing in Theorem's domain graph:
//
// - Pins: references to sessions and projects the person keeps at the top of
//   the sidebar, in their own order. A pin is not `Membership.pinned`, which
//   protects a thread's project placement from the Librarian. Pinning changes
//   no membership, ancestry, task, context or permission.
// - Session types: a stable label and mark per session, chosen by the person.
//   Nothing is guessed from a reply or an artifact; an unset session is a
//   Conversation. A type is appearance only: it grants no capability and
//   starts no run.
// - Row layout, sections, appearance, expansion state and custom labels: what
//   the sidebar shows, how rows are arranged, and what is open or collapsed.
//
// Stored locally for instant startup and synced to Theorem's `/api/chat/v1/preferences`
// so every customization persists across sessions, reloads, browsers and devices.
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { ModuleInstance, NavPlacement } from '@/lib/navigation/registry'
import type { MachineLabels } from './thread-agent'
import {
  DEFAULT_SIDEBAR_ROW_LAYOUT,
  isDefaultSidebarRowLayout,
  isFirstRowLayout,
  resolveSidebarRowLayout,
  serializeSidebarRowLayout,
} from './thread-row-layout'
import type {
  SidebarRowLayout,
  StoredSidebarRowLayout,
} from './thread-row-layout'

export const SIDEBAR_PREFS_STORAGE_KEY = 'theorem-sidebar-prefs'
export const SIDEBAR_SYNC_META_STORAGE_KEY = 'theorem-sidebar-sync-meta'
const SHELL_STORAGE_KEY = 'theorem-ui:shell'

export type PinKind = 'thread' | 'project'
export type Pin = { kind: PinKind; id: string }

export type SidebarDensity = 'compact' | 'comfortable' | 'spacious'
export type SidebarTitleWeight = 'semibold' | 'medium' | 'normal'
export type SidebarLetterSpacing = 'tight' | 'normal'
export type ContextThresholds = { readonly warn: number; readonly critical: number }
export type CodeSidebarTab = 'sessions' | 'review'

export const DEFAULT_CONTEXT_THRESHOLDS: ContextThresholds = {
  warn: 50,
  critical: 80,
}

export const DEFAULT_SIDEBAR_APPEARANCE = {
  density: 'compact' as SidebarDensity,
  titleWeight: 'semibold' as SidebarTitleWeight,
  letterSpacing: 'tight' as SidebarLetterSpacing,
  contextThresholds: DEFAULT_CONTEXT_THRESHOLDS,
  machineLabels: {} as MachineLabels,
}

/** The marks a session type can wear. Each maps to one drawn icon in components/organize/glyphs. */
export const TYPE_MARKS = [
  'document',
  'terminal-file',
  'checklist-file',
  'code-file',
  'cog-file',
  'image-file',
  'chat',
  'graph',
  'research',
] as const
export type TypeMark = (typeof TYPE_MARKS)[number]

export type SessionType = {
  id: string
  label: string
  mark: TypeMark
  /** One sentence on what the type is for, shown where it is chosen. */
  description?: string
  builtIn: boolean
}

export const DEFAULT_SESSION_TYPE = 'conversation'

export const BUILT_IN_TYPES: readonly SessionType[] = [
  {
    id: 'conversation',
    label: 'Conversation',
    mark: 'document',
    description: 'A general session.',
    builtIn: true,
  },
  {
    id: 'coding',
    label: 'Coding',
    mark: 'code-file',
    description: 'Work on code in a repository.',
    builtIn: true,
  },
  {
    id: 'agent-task',
    label: 'Agent task',
    mark: 'checklist-file',
    description:
      'Work the life agent carries out. Naming it so grants nothing.',
    builtIn: true,
  },
  {
    id: 'design',
    label: 'Image or design',
    mark: 'image-file',
    description: 'Make or change images, layouts and visual design.',
    builtIn: true,
  },
]

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isPlacement = (value: unknown): value is NavPlacement =>
  value === 'header' || value === 'body' || value === 'footer'

/** Validates stored `ModuleInstance[]` entries so corrupted storage cannot break sidebar rendering. */
export function sanitizeSections(
  raw: unknown,
): readonly ModuleInstance[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ModuleInstance[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isObject(item)) continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const module = typeof item.module === 'string' ? item.module.trim() : ''
    if (!id || !module || seen.has(id)) continue
    seen.add(id)
    const entry: ModuleInstance = {
      id,
      module,
      ...(typeof item.label === 'string' ? { label: item.label } : {}),
      ...(item.hidden === true ? { hidden: true } : {}),
      ...(isPlacement(item.placement) ? { placement: item.placement } : {}),
      ...(isObject(item.config) ? { config: item.config } : {}),
    }
    out.push(entry)
  }
  return out
}

function sanitizePins(raw: unknown): readonly Pin[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: Pin[] = []
  for (const entry of raw) {
    if (!isObject(entry)) continue
    if (
      (entry.kind === 'thread' || entry.kind === 'project') &&
      typeof entry.id === 'string' &&
      entry.id
    ) {
      out.push({ kind: entry.kind, id: entry.id })
    }
  }
  return out
}

function sanitizeBooleanMap(
  raw: unknown,
): Readonly<Record<string, boolean>> | undefined {
  if (!isObject(raw)) return undefined
  const out: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'boolean') out[k] = v
  }
  return out
}

function sanitizeStringMap(
  raw: unknown,
): Readonly<Record<string, string>> | undefined {
  if (!isObject(raw)) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') out[k] = v
  }
  return out
}

function sanitizeCustomTypes(raw: unknown): readonly SessionType[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const marks = new Set<string>(TYPE_MARKS)
  const out: SessionType[] = []
  for (const item of raw) {
    if (!isObject(item)) continue
    if (
      typeof item.id === 'string' &&
      item.id &&
      typeof item.label === 'string' &&
      typeof item.mark === 'string' &&
      marks.has(item.mark)
    ) {
      out.push({
        id: item.id,
        label: item.label,
        mark: item.mark as TypeMark,
        ...(typeof item.description === 'string'
          ? { description: item.description }
          : {}),
        builtIn: false,
      })
    }
  }
  return out
}

export function sanitizeContextThresholds(raw: unknown): ContextThresholds {
  if (!isObject(raw)) return DEFAULT_CONTEXT_THRESHOLDS
  const warnRaw =
    typeof raw.warn === 'number' && Number.isFinite(raw.warn)
      ? Math.round(raw.warn)
      : DEFAULT_CONTEXT_THRESHOLDS.warn
  const criticalRaw =
    typeof raw.critical === 'number' && Number.isFinite(raw.critical)
      ? Math.round(raw.critical)
      : DEFAULT_CONTEXT_THRESHOLDS.critical
  const warn = Math.max(1, Math.min(98, warnRaw))
  const critical = Math.max(warn + 1, Math.min(100, criticalRaw))
  return { warn, critical }
}

function sanitizeMachineLabels(raw: unknown): MachineLabels {
  if (!isObject(raw)) return {}
  const local = typeof raw.local === 'string' ? raw.local.trim() : ''
  const hosted = typeof raw.hosted === 'string' ? raw.hosted.trim() : ''
  return {
    ...(local ? { local } : {}),
    ...(hosted ? { hosted } : {}),
  }
}

function sanitizeDensity(raw: unknown): SidebarDensity {
  return raw === 'compact' || raw === 'comfortable' || raw === 'spacious'
    ? raw
    : DEFAULT_SIDEBAR_APPEARANCE.density
}

function sanitizeTitleWeight(raw: unknown): SidebarTitleWeight {
  return raw === 'semibold' || raw === 'medium' || raw === 'normal'
    ? raw
    : DEFAULT_SIDEBAR_APPEARANCE.titleWeight
}

function sanitizeLetterSpacing(raw: unknown): SidebarLetterSpacing {
  return raw === 'tight' || raw === 'normal'
    ? raw
    : DEFAULT_SIDEBAR_APPEARANCE.letterSpacing
}

function sanitizeCodeTab(raw: unknown): CodeSidebarTab {
  return raw === 'review' ? 'review' : 'sessions'
}

export function isDefaultSidebarAppearance(state: {
  density: SidebarDensity
  titleWeight: SidebarTitleWeight
  letterSpacing: SidebarLetterSpacing
  contextThresholds: ContextThresholds
  machineLabels: MachineLabels
}): boolean {
  return (
    state.density === DEFAULT_SIDEBAR_APPEARANCE.density &&
    state.titleWeight === DEFAULT_SIDEBAR_APPEARANCE.titleWeight &&
    state.letterSpacing === DEFAULT_SIDEBAR_APPEARANCE.letterSpacing &&
    state.contextThresholds.warn === DEFAULT_CONTEXT_THRESHOLDS.warn &&
    state.contextThresholds.critical === DEFAULT_CONTEXT_THRESHOLDS.critical &&
    !state.machineLabels.local &&
    !state.machineLabels.hosted
  )
}

/**
 * Which pins still point at something, from a read of the person's sessions
 * and projects. Undefined unless the read was complete: a pin missing from a
 * partial read may only be past the page that was read, and is kept.
 */
export function livePins(read: {
  complete: boolean
  threads: readonly { threadId: string }[]
  projects: readonly { projectId: string }[]
}): ((pin: Pin) => boolean) | undefined {
  if (!read.complete) return undefined
  const threads = new Set(read.threads.map((t) => t.threadId))
  const projects = new Set(read.projects.map((p) => p.projectId))
  return (pin) =>
    pin.kind === 'thread' ? threads.has(pin.id) : projects.has(pin.id)
}

/** Pins with this one added at the end, or removed when it is already there. */
export function togglePin(pins: readonly Pin[], pin: Pin): Pin[] {
  return isPinned(pins, pin)
    ? pins.filter((p) => !(p.kind === pin.kind && p.id === pin.id))
    : [...pins, pin]
}

export const isPinned = (pins: readonly Pin[], pin: Pin) =>
  pins.some((p) => p.kind === pin.kind && p.id === pin.id)

/** Pins with the one at `from` moved to `to`; out-of-range moves change nothing. */
export function movePin(pins: readonly Pin[], from: number, to: number): Pin[] {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= pins.length ||
    to >= pins.length
  )
    return [...pins]
  const next = [...pins]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  return next
}

/** Every type the person can pick: the built-ins, then their own in the order made. */
export const allTypes = (custom: readonly SessionType[]) => [
  ...BUILT_IN_TYPES,
  ...custom,
]

/** The type a session wears: its chosen one while that type exists, else Conversation. */
export function typeOf(
  threadId: string,
  chosen: Readonly<Record<string, string>>,
  custom: readonly SessionType[],
): SessionType {
  const id = chosen[threadId]
  return allTypes(custom).find((type) => type.id === id) ?? BUILT_IN_TYPES[0]!
}

/** A new type's id: its label as a slug, made unique among the existing ones. */
export function typeId(label: string, existing: readonly SessionType[]) {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'type'
  const taken = new Set(existing.map((type) => type.id))
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

function hasRememberedPlacements(layout: SidebarRowLayout): boolean {
  return Boolean(
    layout.remembered && Object.keys(layout.remembered).length > 0,
  )
}

function shouldPersistRowLayout(layout: SidebarRowLayout): boolean {
  return !isDefaultSidebarRowLayout(layout) || hasRememberedPlacements(layout)
}

/**
 * A stored row layout as this version reads it. One the person arranged keeps
 * its arrangement and gains the status mark, which its time used to stand for;
 * the untouched first default becomes today's.
 */
export function readStoredRowLayout(
  stored: StoredSidebarRowLayout | undefined,
): SidebarRowLayout {
  if (!stored || isFirstRowLayout(stored)) return DEFAULT_SIDEBAR_ROW_LAYOUT
  const resolved = resolveSidebarRowLayout(
    stored.start ? stored : { ...stored, start: ['status'] },
  )
  return shouldPersistRowLayout(resolved) ? resolved : DEFAULT_SIDEBAR_ROW_LAYOUT
}

/** Safe localStorage adapter that tolerates SSR, private browsing, and storage quota errors. */
const safeSidebarStorage = createJSONStorage(() => ({
  getItem: (name: string) => {
    try {
      return typeof window === 'undefined'
        ? null
        : window.localStorage.getItem(name)
    } catch {
      return null
    }
  },
  setItem: (name: string, value: string) => {
    try {
      if (typeof window !== 'undefined')
        window.localStorage.setItem(name, value)
    } catch {
      // Kept in memory for this visit only when storage is unavailable.
    }
  },
  removeItem: (name: string) => {
    try {
      if (typeof window !== 'undefined') window.localStorage.removeItem(name)
    } catch {
      // Nothing saved to remove.
    }
  },
}))

export type SidebarPrefsData = {
  pins: readonly Pin[]
  /** Session id → type id, only for sessions whose type the person chose. */
  sessionTypes: Readonly<Record<string, string>>
  customTypes: readonly SessionType[]
  /** Composable thread row layout (Start / Top / Middle / Bottom / End / Hidden + Spacers). */
  rowLayout: SidebarRowLayout
  /** The chat sidebar's sections as the person arranged them; its own arrangement when unset. */
  sections?: readonly ModuleInstance[]
  /** Default composition module ids known when `sections` was saved, so newly shipped sections still appear. */
  knownSectionModules?: readonly string[]
  density: SidebarDensity
  titleWeight: SidebarTitleWeight
  letterSpacing: SidebarLetterSpacing
  contextThresholds: ContextThresholds
  machineLabels: MachineLabels
  /** Expanded state of forked child thread trees, keyed by parent threadId. */
  expandedThreads: Readonly<Record<string, boolean>>
  /** Expanded state of "Show more" lists, keyed by list place. */
  expandedLists: Readonly<Record<string, boolean>>
  /** Active Code mode sidebar tab (`sessions` | `review`). */
  codeTab: CodeSidebarTab
}

type SidebarPrefs = SidebarPrefsData & {
  togglePin: (pin: Pin) => void
  movePin: (from: number, to: number) => void
  /** Drops pins whose session or project no longer exists, once the organization says so. */
  prunePins: (exists: (pin: Pin) => boolean) => void
  setSessionType: (threadId: string, typeId: string) => void
  addType: (type: {
    label: string
    mark: TypeMark
    description?: string
  }) => string
  updateType: (id: string, change: { label?: string; mark?: TypeMark }) => void
  removeType: (id: string) => void
  setRowLayout: (
    next: SidebarRowLayout | ((current: SidebarRowLayout) => SidebarRowLayout),
  ) => void
  resetRowLayout: () => void
  setSections: (
    sections: readonly ModuleInstance[] | undefined,
    knownSectionModules?: readonly string[],
  ) => void
  setDensity: (density: SidebarDensity) => void
  setTitleWeight: (weight: SidebarTitleWeight) => void
  setLetterSpacing: (spacing: SidebarLetterSpacing) => void
  setContextThresholds: (thresholds: Partial<ContextThresholds>) => void
  setMachineLabels: (labels: MachineLabels) => void
  setExpandedThread: (threadId: string, expanded: boolean) => void
  setExpandedList: (listKey: string, expanded: boolean) => void
  setCodeTab: (tab: CodeSidebarTab) => void
  resetAppearance: () => void
  resetAllCustomization: () => void
}

type PersistedSidebarPrefs = {
  pins: readonly Pin[]
  sessionTypes: Readonly<Record<string, string>>
  customTypes: readonly SessionType[]
  rowLayout?: StoredSidebarRowLayout
  sections?: readonly ModuleInstance[]
  knownSectionModules?: readonly string[]
  density?: SidebarDensity
  titleWeight?: SidebarTitleWeight
  letterSpacing?: SidebarLetterSpacing
  contextThresholds?: ContextThresholds
  machineLabels?: MachineLabels
  expandedThreads?: Readonly<Record<string, boolean>>
  expandedLists?: Readonly<Record<string, boolean>>
  codeTab?: CodeSidebarTab
}

function hydrateSidebarPrefs(
  raw: unknown,
  current: SidebarPrefs,
): SidebarPrefs {
  const stored = (isObject(raw) ? raw : {}) as Partial<PersistedSidebarPrefs>
  const pins = sanitizePins(stored.pins)
  const sessionTypes = sanitizeStringMap(stored.sessionTypes)
  const customTypes = sanitizeCustomTypes(stored.customTypes)
  const sections = sanitizeSections(stored.sections)
  const knownSectionModules = Array.isArray(stored.knownSectionModules)
    ? stored.knownSectionModules.filter((id): id is string => typeof id === 'string')
    : undefined
  const expandedThreads = sanitizeBooleanMap(stored.expandedThreads)
  const expandedLists = sanitizeBooleanMap(stored.expandedLists)
  return {
    ...current,
    ...(pins !== undefined ? { pins } : {}),
    ...(sessionTypes !== undefined ? { sessionTypes } : {}),
    ...(customTypes !== undefined ? { customTypes } : {}),
    sections,
    knownSectionModules,
    rowLayout: readStoredRowLayout(stored.rowLayout),
    density: sanitizeDensity(stored.density),
    titleWeight: sanitizeTitleWeight(stored.titleWeight),
    letterSpacing: sanitizeLetterSpacing(stored.letterSpacing),
    contextThresholds: sanitizeContextThresholds(stored.contextThresholds),
    machineLabels: sanitizeMachineLabels(stored.machineLabels),
    ...(expandedThreads !== undefined ? { expandedThreads } : {}),
    ...(expandedLists !== undefined ? { expandedLists } : {}),
    codeTab: sanitizeCodeTab(stored.codeTab),
  }
}

export const useSidebarPrefs = create<SidebarPrefs>()(
  persist(
    (set, get) => ({
      pins: [],
      sessionTypes: {},
      customTypes: [],
      rowLayout: DEFAULT_SIDEBAR_ROW_LAYOUT,
      sections: undefined,
      knownSectionModules: undefined,
      density: DEFAULT_SIDEBAR_APPEARANCE.density,
      titleWeight: DEFAULT_SIDEBAR_APPEARANCE.titleWeight,
      letterSpacing: DEFAULT_SIDEBAR_APPEARANCE.letterSpacing,
      contextThresholds: DEFAULT_CONTEXT_THRESHOLDS,
      machineLabels: {},
      expandedThreads: {},
      expandedLists: {},
      codeTab: 'sessions',
      togglePin: (pin) => set((s) => ({ pins: togglePin(s.pins, pin) })),
      movePin: (from, to) => set((s) => ({ pins: movePin(s.pins, from, to) })),
      prunePins: (exists) =>
        set((s) => {
          const pins = s.pins.filter(exists)
          return pins.length === s.pins.length ? s : { pins }
        }),
      setSessionType: (threadId, id) =>
        set((s) => {
          const { [threadId]: _, ...rest } = s.sessionTypes
          return {
            sessionTypes:
              id === DEFAULT_SESSION_TYPE ? rest : { ...rest, [threadId]: id },
          }
        }),
      addType: ({ label, mark, description }) => {
        const id = typeId(label, allTypes(get().customTypes))
        set((s) => ({
          customTypes: [
            ...s.customTypes,
            { id, label: label.trim(), mark, description, builtIn: false },
          ],
        }))
        return id
      },
      updateType: (id, change) =>
        set((s) => ({
          customTypes: s.customTypes.map((type) =>
            type.id === id ? { ...type, ...change } : type,
          ),
        })),
      removeType: (id) =>
        set((s) => ({
          customTypes: s.customTypes.filter((type) => type.id !== id),
          sessionTypes: Object.fromEntries(
            Object.entries(s.sessionTypes).filter(([, t]) => t !== id),
          ),
        })),
      setRowLayout: (next) =>
        set((s) => {
          const resolved = resolveSidebarRowLayout(
            typeof next === 'function' ? next(s.rowLayout) : next,
          )
          return {
            rowLayout: shouldPersistRowLayout(resolved)
              ? resolved
              : DEFAULT_SIDEBAR_ROW_LAYOUT,
          }
        }),
      resetRowLayout: () => set({ rowLayout: DEFAULT_SIDEBAR_ROW_LAYOUT }),
      setSections: (sections, knownSectionModules) =>
        set((s) => ({
          sections,
          knownSectionModules:
            sections === undefined
              ? undefined
              : (knownSectionModules ?? s.knownSectionModules),
        })),
      setDensity: (density) => set({ density }),
      setTitleWeight: (titleWeight) => set({ titleWeight }),
      setLetterSpacing: (letterSpacing) => set({ letterSpacing }),
      setContextThresholds: (change) =>
        set((s) => ({
          contextThresholds: sanitizeContextThresholds({
            ...s.contextThresholds,
            ...change,
          }),
        })),
      setMachineLabels: (machineLabels) =>
        set({ machineLabels: sanitizeMachineLabels(machineLabels) }),
      setExpandedThread: (threadId, expanded) =>
        set((s) => ({
          expandedThreads: { ...s.expandedThreads, [threadId]: expanded },
        })),
      setExpandedList: (listKey, expanded) =>
        set((s) => ({
          expandedLists: { ...s.expandedLists, [listKey]: expanded },
        })),
      setCodeTab: (codeTab) => set({ codeTab }),
      resetAppearance: () =>
        set({
          density: DEFAULT_SIDEBAR_APPEARANCE.density,
          titleWeight: DEFAULT_SIDEBAR_APPEARANCE.titleWeight,
          letterSpacing: DEFAULT_SIDEBAR_APPEARANCE.letterSpacing,
          contextThresholds: DEFAULT_CONTEXT_THRESHOLDS,
          machineLabels: {},
        }),
      resetAllCustomization: () =>
        set({
          sections: undefined,
          knownSectionModules: undefined,
          rowLayout: DEFAULT_SIDEBAR_ROW_LAYOUT,
          density: DEFAULT_SIDEBAR_APPEARANCE.density,
          titleWeight: DEFAULT_SIDEBAR_APPEARANCE.titleWeight,
          letterSpacing: DEFAULT_SIDEBAR_APPEARANCE.letterSpacing,
          contextThresholds: DEFAULT_CONTEXT_THRESHOLDS,
          machineLabels: {},
        }),
    }),
    {
      name: SIDEBAR_PREFS_STORAGE_KEY,
      version: 2,
      storage: safeSidebarStorage,
      migrate: (persisted) => (isObject(persisted) ? persisted : {}),
      partialize: ({
        pins,
        sessionTypes,
        customTypes,
        rowLayout,
        sections,
        knownSectionModules,
        density,
        titleWeight,
        letterSpacing,
        contextThresholds,
        machineLabels,
        expandedThreads,
        expandedLists,
        codeTab,
      }): PersistedSidebarPrefs => ({
        pins,
        sessionTypes,
        customTypes,
        // An untouched or restored-to-default layout is not stored, so it follows future defaults.
        ...(shouldPersistRowLayout(rowLayout) && {
          rowLayout: serializeSidebarRowLayout(rowLayout),
        }),
        ...(sections && { sections }),
        ...(sections && knownSectionModules && { knownSectionModules }),
        ...(density !== DEFAULT_SIDEBAR_APPEARANCE.density && { density }),
        ...(titleWeight !== DEFAULT_SIDEBAR_APPEARANCE.titleWeight && {
          titleWeight,
        }),
        ...(letterSpacing !== DEFAULT_SIDEBAR_APPEARANCE.letterSpacing && {
          letterSpacing,
        }),
        ...((contextThresholds.warn !== DEFAULT_CONTEXT_THRESHOLDS.warn ||
          contextThresholds.critical !==
            DEFAULT_CONTEXT_THRESHOLDS.critical) && {
          contextThresholds,
        }),
        ...((machineLabels.local || machineLabels.hosted) && { machineLabels }),
        ...(Object.keys(expandedThreads).length > 0 && { expandedThreads }),
        ...(Object.keys(expandedLists).length > 0 && { expandedLists }),
        ...(codeTab !== 'sessions' && { codeTab }),
      }),
      merge: (persisted, current) => hydrateSidebarPrefs(persisted, current),
    },
  ),
)

// ---------------------------------------------------------------------------
// Cross-tab localStorage synchronization
// ---------------------------------------------------------------------------

/**
 * Keeps `useSidebarPrefs` in sync across open browser tabs (e.g. changing
 * sidebar rows in `/settings/appearance` immediately updates open chat tabs).
 */
export function subscribeSidebarStorageSync(): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === SIDEBAR_PREFS_STORAGE_KEY) {
      void useSidebarPrefs.persist.rehydrate()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

if (typeof window !== 'undefined') {
  subscribeSidebarStorageSync()
}

// ---------------------------------------------------------------------------
// Cross-session server sync payload (`/api/chat/v1/preferences` -> `sidebar`)
// ---------------------------------------------------------------------------

export type SyncedSidebarShell = {
  readonly organizeOpen: Readonly<Record<string, boolean>>
  readonly projectOrder: readonly string[]
  readonly panelWidth?: number
  readonly panelCollapsed: Readonly<Record<string, boolean | undefined>>
}

export type SyncedSidebarPayload = {
  readonly v: 1
  readonly updatedAt?: number
  readonly prefs: PersistedSidebarPrefs
  readonly shell: SyncedSidebarShell
}

export type SidebarSyncMeta = {
  readonly dirty: boolean
  readonly updatedAt: number
  readonly baseRevision: number | null
  readonly prefsDirty?: boolean
  readonly shellDirty?: boolean
}

function safeReadLocal(key: string): string | null {
  try {
    return typeof window === 'undefined'
      ? null
      : window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeWriteLocal(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(key, value)
  } catch {
    // Tolerate private browsing or quota errors.
  }
}

function safeRemoveLocal(key: string): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(key)
  } catch {
    // Tolerate unavailable storage.
  }
}

export function readSidebarSyncMeta(): SidebarSyncMeta | null {
  const raw = safeReadLocal(SIDEBAR_SYNC_META_STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isObject(parsed) || typeof parsed.dirty !== 'boolean') return null
    const updatedAt =
      typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
        ? parsed.updatedAt
        : 0
    const baseRevision =
      typeof parsed.baseRevision === 'number' &&
      Number.isFinite(parsed.baseRevision)
        ? parsed.baseRevision
        : null
    const meta: SidebarSyncMeta = {
      dirty: parsed.dirty,
      updatedAt,
      baseRevision,
      ...(parsed.prefsDirty === true ? { prefsDirty: true } : {}),
      ...(parsed.shellDirty === true ? { shellDirty: true } : {}),
    }
    if (meta.dirty) {
      // If the underlying persisted store was removed (e.g. `localStorage.clear()`
      // or `localStorage.removeItem('theorem-sidebar-prefs')`), treat local dirty
      // state as cleared so a fresh session restores from Theorem.
      if (meta.prefsDirty && safeReadLocal(SIDEBAR_PREFS_STORAGE_KEY) === null) {
        safeRemoveLocal(SIDEBAR_SYNC_META_STORAGE_KEY)
        return null
      }
      if (
        !meta.prefsDirty &&
        meta.shellDirty &&
        safeReadLocal(SHELL_STORAGE_KEY) === null
      ) {
        safeRemoveLocal(SIDEBAR_SYNC_META_STORAGE_KEY)
        return null
      }
      if (
        !meta.prefsDirty &&
        !meta.shellDirty &&
        safeReadLocal(SIDEBAR_PREFS_STORAGE_KEY) === null
      ) {
        safeRemoveLocal(SIDEBAR_SYNC_META_STORAGE_KEY)
        return null
      }
    }
    return meta
  } catch {
    return null
  }
}

export function writeSidebarSyncMeta(meta: SidebarSyncMeta): void {
  safeWriteLocal(SIDEBAR_SYNC_META_STORAGE_KEY, JSON.stringify(meta))
}

export function markSidebarSyncDirty(change: {
  readonly prefs?: boolean
  readonly shell?: boolean
  readonly baseRevision: number | null
  readonly updatedAt?: number
}): SidebarSyncMeta {
  const existing = readSidebarSyncMeta()
  const now = change.updatedAt ?? Date.now()
  const meta: SidebarSyncMeta = {
    dirty: true,
    updatedAt: existing?.dirty ? Math.max(now, existing.updatedAt) : now,
    baseRevision:
      existing?.dirty && existing.baseRevision !== null
        ? existing.baseRevision
        : change.baseRevision,
    ...(existing?.dirty && existing.prefsDirty
      ? { prefsDirty: true }
      : change.prefs
        ? { prefsDirty: true }
        : {}),
    ...(existing?.dirty && existing.shellDirty
      ? { shellDirty: true }
      : change.shell
        ? { shellDirty: true }
        : {}),
  }
  writeSidebarSyncMeta(meta)
  return meta
}

export function clearSidebarSyncMeta(): void {
  safeRemoveLocal(SIDEBAR_SYNC_META_STORAGE_KEY)
}

export function readSyncedSidebarUpdatedAt(raw: unknown): number | undefined {
  if (!isObject(raw)) return undefined
  return typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
    ? raw.updatedAt
    : undefined
}

/** Cap individual boolean maps so the synced `sidebar` key stays far below Theorem's 64 KiB preferences limit. */
const MAX_SYNCED_MAP_ENTRIES = 250
const MAX_SYNCED_SIDEBAR_BYTES = 16_000

function capBooleanMap(
  map: Readonly<Record<string, boolean>>,
  limit = MAX_SYNCED_MAP_ENTRIES,
): Record<string, boolean> {
  const entries = Object.entries(map)
  if (entries.length <= limit) return { ...map }
  return Object.fromEntries(entries.slice(entries.length - limit))
}

/** True when the user has any non-default sidebar state worth syncing to Theorem. */
export function hasCustomSidebarState(
  prefs: SidebarPrefsData,
  shell: SyncedSidebarShell,
): boolean {
  return (
    prefs.pins.length > 0 ||
    Object.keys(prefs.sessionTypes).length > 0 ||
    prefs.customTypes.length > 0 ||
    shouldPersistRowLayout(prefs.rowLayout) ||
    prefs.sections !== undefined ||
    !isDefaultSidebarAppearance(prefs) ||
    Object.keys(prefs.expandedThreads).length > 0 ||
    Object.keys(prefs.expandedLists).length > 0 ||
    prefs.codeTab !== 'sessions' ||
    Object.keys(shell.organizeOpen).length > 0 ||
    shell.projectOrder.length > 0 ||
    shell.panelWidth !== undefined ||
    Object.keys(shell.panelCollapsed).length > 0
  )
}

/** Builds the versioned, size-bounded `sidebar` object for `PUT /api/chat/v1/preferences`. */
export function buildSyncedSidebarPrefs(
  prefs: SidebarPrefsData,
  shell: SyncedSidebarShell,
  updatedAt = Date.now(),
): SyncedSidebarPayload {
  const build = (mapCap: number): SyncedSidebarPayload => ({
    v: 1,
    updatedAt,
    prefs: {
      pins: [...prefs.pins],
      sessionTypes: { ...prefs.sessionTypes },
      customTypes: [...prefs.customTypes],
      ...(shouldPersistRowLayout(prefs.rowLayout) && {
        rowLayout: serializeSidebarRowLayout(prefs.rowLayout),
      }),
      ...(prefs.sections && { sections: [...prefs.sections] }),
      ...(prefs.sections &&
        prefs.knownSectionModules && {
          knownSectionModules: [...prefs.knownSectionModules],
        }),
      density: prefs.density,
      titleWeight: prefs.titleWeight,
      letterSpacing: prefs.letterSpacing,
      contextThresholds: prefs.contextThresholds,
      ...(prefs.machineLabels.local || prefs.machineLabels.hosted
        ? { machineLabels: prefs.machineLabels }
        : {}),
      expandedThreads: capBooleanMap(prefs.expandedThreads, mapCap),
      expandedLists: capBooleanMap(prefs.expandedLists, mapCap),
      codeTab: prefs.codeTab,
    },
    shell: {
      organizeOpen: capBooleanMap(shell.organizeOpen, mapCap),
      projectOrder: [...shell.projectOrder],
      ...(typeof shell.panelWidth === 'number' &&
      Number.isFinite(shell.panelWidth)
        ? { panelWidth: shell.panelWidth }
        : {}),
      panelCollapsed: Object.fromEntries(
        Object.entries(shell.panelCollapsed).filter(
          ([, v]) => typeof v === 'boolean',
        ),
      ),
    },
  })

  let payload = build(MAX_SYNCED_MAP_ENTRIES)
  if (JSON.stringify(payload).length > MAX_SYNCED_SIDEBAR_BYTES) {
    payload = build(60)
  }
  return payload
}

/** Parses and validates a `sidebar` object returned by `GET /api/chat/v1/preferences`. */
export function readSyncedSidebarPrefs(raw: unknown):
  | {
      readonly prefs: Partial<SidebarPrefsData>
      readonly shell?: Partial<SyncedSidebarShell>
    }
  | undefined {
  if (!isObject(raw)) return undefined
  const prefsSource = isObject(raw.prefs) ? raw.prefs : raw
  const pins = sanitizePins(prefsSource.pins)
  const sessionTypes = sanitizeStringMap(prefsSource.sessionTypes)
  const customTypes = sanitizeCustomTypes(prefsSource.customTypes)
  const sections = sanitizeSections(prefsSource.sections)
  const knownSectionModules = Array.isArray(prefsSource.knownSectionModules)
    ? prefsSource.knownSectionModules.filter(
        (id): id is string => typeof id === 'string',
      )
    : undefined
  const expandedThreads = sanitizeBooleanMap(prefsSource.expandedThreads)
  const expandedLists = sanitizeBooleanMap(prefsSource.expandedLists)

  const prefs: Partial<SidebarPrefsData> = {
    ...(pins !== undefined ? { pins } : {}),
    ...(sessionTypes !== undefined ? { sessionTypes } : {}),
    ...(customTypes !== undefined ? { customTypes } : {}),
    sections,
    knownSectionModules,
    rowLayout: readStoredRowLayout(
      prefsSource.rowLayout as StoredSidebarRowLayout | undefined,
    ),
    density: sanitizeDensity(prefsSource.density),
    titleWeight: sanitizeTitleWeight(prefsSource.titleWeight),
    letterSpacing: sanitizeLetterSpacing(prefsSource.letterSpacing),
    contextThresholds: sanitizeContextThresholds(prefsSource.contextThresholds),
    machineLabels: sanitizeMachineLabels(prefsSource.machineLabels),
    ...(expandedThreads !== undefined ? { expandedThreads } : {}),
    ...(expandedLists !== undefined ? { expandedLists } : {}),
    codeTab: sanitizeCodeTab(prefsSource.codeTab),
  }

  let shell: Partial<SyncedSidebarShell> | undefined
  if (isObject(raw.shell)) {
    const organizeOpen = sanitizeBooleanMap(raw.shell.organizeOpen)
    const projectOrder = Array.isArray(raw.shell.projectOrder)
      ? raw.shell.projectOrder.filter(
          (id): id is string => typeof id === 'string',
        )
      : undefined
    const panelWidth =
      typeof raw.shell.panelWidth === 'number' &&
      Number.isFinite(raw.shell.panelWidth)
        ? raw.shell.panelWidth
        : undefined
    const panelCollapsed = sanitizeBooleanMap(raw.shell.panelCollapsed)
    shell = {
      ...(organizeOpen !== undefined ? { organizeOpen } : {}),
      ...(projectOrder !== undefined ? { projectOrder } : {}),
      ...(panelWidth !== undefined ? { panelWidth } : {}),
      ...(panelCollapsed !== undefined ? { panelCollapsed } : {}),
    }
  }

  return { prefs, ...(shell ? { shell } : {}) }
}

/** The type one session wears, kept current as the person changes it. */
export function useSessionType(threadId: string) {
  const chosen = useSidebarPrefs((s) => s.sessionTypes)
  const custom = useSidebarPrefs((s) => s.customTypes)
  return typeOf(threadId, chosen, custom)
}
