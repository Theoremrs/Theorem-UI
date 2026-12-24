// SOURCING: zustand + zustand/middleware persist (per-browser preferences, as components/shell/shell-state keeps the rest). The pin and session-type model is docs/plans/projects-sidebar-and-session-graph.md §5.2 and §5.4.
//
// Sidebar preferences that change nothing in Theorem:
//
// - Pins: references to sessions and projects the person keeps at the top of
//   the sidebar, in their own order. A pin is not `Membership.pinned`, which
//   protects a thread's project placement from the Librarian. Pinning changes
//   no membership, ancestry, task, context or permission.
// - Session types: a stable label and mark per session, chosen by the person.
//   Nothing is guessed from a reply or an artifact; an unset session is a
//   Conversation. A type is appearance only: it grants no capability and
//   starts no run.
//
// - Row layout and sections: what a thread's row shows and where, and which of
//   the chat sidebar's sections show, in what order and with which settings.
//
// Theorem has no per-user preference route for these yet, so they live in
// this browser. When it serves one, this store becomes its cache.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ModuleInstance } from '@/lib/navigation/registry'
import {
  DEFAULT_SIDEBAR_ROW_LAYOUT,
  resolveSidebarRowLayout,
  serializeSidebarRowLayout,
} from './thread-row-layout'
import type {
  SidebarRowLayout,
  StoredSidebarRowLayout,
} from './thread-row-layout'

export type PinKind = 'thread' | 'project'
export type Pin = { kind: PinKind; id: string }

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

/** The row layout this browser stored before the `start` lane existed, for a person who never changed it. */
const FIRST_ROW_LAYOUT: StoredSidebarRowLayout = {
  top: ['projectName', { id: 'environment', form: 'wide' }, 'spacer', 'outputs'],
  middle: [{ id: 'title', form: 'truncate' }],
  bottom: [
    'provider',
    { id: 'branch', form: 'wide' },
    'subagents',
    'spacer',
    'time',
  ],
  hidden: ['projectIcon'],
  keepLines: [],
}

/**
 * A stored row layout as this version reads it. One the person arranged keeps
 * its arrangement and gains the status mark, which its time used to stand for;
 * the untouched first default becomes today's.
 */
export function readStoredRowLayout(
  stored: StoredSidebarRowLayout | undefined,
): SidebarRowLayout {
  if (!stored || JSON.stringify(stored) === JSON.stringify(FIRST_ROW_LAYOUT))
    return DEFAULT_SIDEBAR_ROW_LAYOUT
  return resolveSidebarRowLayout(
    stored.start ? stored : { ...stored, start: ['status'] },
  )
}

type SidebarPrefs = {
  pins: readonly Pin[]
  /** Session id → type id, only for sessions whose type the person chose. */
  sessionTypes: Readonly<Record<string, string>>
  customTypes: readonly SessionType[]
  /** Composable 3-band thread row layout (Top / Middle / Bottom / Hidden + Spacers). */
  rowLayout: SidebarRowLayout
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
  /** The chat sidebar's sections as the person arranged them; its own arrangement when unset. */
  sections?: readonly ModuleInstance[]
  setSections: (sections: readonly ModuleInstance[] | undefined) => void
}

export const useSidebarPrefs = create<SidebarPrefs>()(
  persist(
    (set, get) => ({
      pins: [],
      sessionTypes: {},
      customTypes: [],
      rowLayout: DEFAULT_SIDEBAR_ROW_LAYOUT,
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
        set((s) => ({
          rowLayout: resolveSidebarRowLayout(
            typeof next === 'function' ? next(s.rowLayout) : next,
          ),
        })),
      resetRowLayout: () => set({ rowLayout: DEFAULT_SIDEBAR_ROW_LAYOUT }),
      setSections: (sections) => set({ sections }),
    }),
    {
      name: 'theorem-sidebar-prefs',
      version: 1,
      partialize: ({
        pins,
        sessionTypes,
        customTypes,
        rowLayout,
        sections,
      }) => ({
        pins,
        sessionTypes,
        customTypes,
        // An untouched layout is not stored, so it follows the default.
        ...(rowLayout !== DEFAULT_SIDEBAR_ROW_LAYOUT && {
          rowLayout: serializeSidebarRowLayout(rowLayout),
        }),
        ...(sections && { sections }),
      }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<{
          pins: readonly Pin[]
          sessionTypes: Readonly<Record<string, string>>
          customTypes: readonly SessionType[]
          rowLayout: StoredSidebarRowLayout
          sections: readonly ModuleInstance[]
        }>
        return {
          ...current,
          ...(Array.isArray(stored.pins) ? { pins: stored.pins } : {}),
          ...(stored.sessionTypes && typeof stored.sessionTypes === 'object'
            ? { sessionTypes: stored.sessionTypes }
            : {}),
          ...(Array.isArray(stored.customTypes)
            ? { customTypes: stored.customTypes }
            : {}),
          ...(Array.isArray(stored.sections)
            ? { sections: stored.sections }
            : {}),
          rowLayout: readStoredRowLayout(stored.rowLayout),
        }
      },
    },
  ),
)

/** The type one session wears, kept current as the person changes it. */
export function useSessionType(threadId: string) {
  const chosen = useSidebarPrefs((s) => s.sessionTypes)
  const custom = useSidebarPrefs((s) => s.customTypes)
  return typeOf(threadId, chosen, custom)
}
