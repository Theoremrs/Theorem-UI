// SOURCING: zustand (the notes workspace's dock, set while Notes mode shows it), dockview-core's DockviewApi (where each open note sits); the workspace document in Theorem (lib/theorem/notes-index/layout: the arrangement, view state, preferences and open history follow the person across devices), zustand persist's own getOptions and rehydrate for the stores whose preferences travel with it
import type { DockviewApi, IDockviewPanel } from 'dockview-react'
import { create } from 'zustand'
import { useClassPrefs } from '@/lib/objects/prefs'
import {
  EMPTY_WORKSPACE,
  readWorkspace,
  saveWorkspace,
  withLayout,
  withOpened,
} from '@/lib/theorem/notes-index/layout'
import type {
  NamedLayout,
  WorkspaceChange,
  WorkspaceDoc,
} from '@/lib/theorem/notes-index/layout'
import { rememberScroll } from './commands/pane-scroll'
import { useNotesPrefs } from './commands/notes-prefs'
import { usePageStyles } from './page-style'

/**
 * What a pane shows: a document (any standard-library object), a register
 * record, a library of objects, the graph, a class's editor, or the list of
 * classes. The pane's id is `<kind>:<key>`, so the same thing opens once.
 */
export type PaneSpec =
  | { kind: 'note'; key: string }
  /** `all`, `class:<id>` or `collection:<id>`. */
  | { kind: 'library'; key: string }
  /** `record:<class name>/<id>` (records/model recordItemId). */
  | { kind: 'record'; key: string }
  /** `global`, `local:<object ref>` or `collection:<id>`. */
  | { kind: 'graph'; key: string }
  /** A class id, or `new`. */
  | { kind: 'class'; key: string }
  | { kind: 'classes'; key: 'all' }
  /** A writing tool beside the document (notes-tools.ts): `insert`, `explore`, a contribution's id. */
  | { kind: 'tool'; key: string }

export type PaneKind = PaneSpec['kind']

const KINDS: readonly PaneKind[] = [
  'note',
  'library',
  'record',
  'graph',
  'class',
  'classes',
  'tool',
]

/** A note's pane id in the notes workspace. */
export const NOTE_PANE = 'note:'
export const notePaneId = (documentId: string) => `${NOTE_PANE}${documentId}`
export const documentOfPane = (panelId: string) =>
  panelId.startsWith(NOTE_PANE) ? panelId.slice(NOTE_PANE.length) : undefined

export const paneId = (spec: PaneSpec) => `${spec.kind}:${spec.key}`

export function specOfPane(panelId: string): PaneSpec | undefined {
  const at = panelId.indexOf(':')
  const kind = panelId.slice(0, at) as PaneKind
  return at > 0 && KINDS.includes(kind)
    ? ({ kind, key: panelId.slice(at + 1) } as PaneSpec)
    : undefined
}

/** Where the workspace's layout is kept on this device. */
export const LAYOUT_KEY = 'theorem-ui:notes-workspace'

/** Keeps the arrangement, and every pane's view state with it, on this device and in Theorem. */
export const saveLayout = (api: DockviewApi) => {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(api.toJSON()))
  } catch {
    // A private window or a full store keeps the layout for this visit only.
  }
  syncLayout(api)
}

const paneOptions = (spec: PaneSpec) => ({
  id: paneId(spec),
  component: spec.kind,
  tabComponent: spec.kind,
  // A note's params keep their old name, so a kept layout still opens.
  params: spec.kind === 'note' ? { documentId: spec.key } : { key: spec.key },
  title: spec.kind === 'note' ? 'Note' : spec.kind,
  minimumWidth: 320,
})

const asSpec = (target: string | PaneSpec): PaneSpec =>
  typeof target === 'string' ? { kind: 'note', key: target } : target

const isTool = (panel: IDockviewPanel | undefined | null) =>
  !!panel && panel.id.startsWith('tool:')

/** The first document beside the tools: to their left, never inside their group. */
const firstPane = (api: DockviewApi, spec: PaneSpec) =>
  api.panels.length
    ? { ...paneOptions(spec), position: { direction: 'left' as const } }
    : paneOptions(spec)

/**
 * The pane being worked in: the focused one, or, while a tool's tab has
 * focus, the one the tools follow. A tool is never replaced or split by what
 * the list opens.
 */
function workingPanel(api: DockviewApi): IDockviewPanel | undefined {
  const focused = api.activePanel ?? undefined
  if (focused && !isTool(focused)) return focused
  const subject = useNotesWorkspace.getState().active
  return (
    (subject && api.getPanel(subject)) || api.panels.find((p) => !isTool(p))
  )
}

/** A pinned tab keeps its note: what would replace it opens as a new tab instead. */
export const isPinned = (panel: IDockviewPanel | undefined | null) =>
  panel?.params?.pinned === true

export const setPinned = (panel: IDockviewPanel, pinned: boolean) =>
  panel.api.updateParameters({ pinned })

/** Where a link opens: this pane, a new tab, a split to the right, or a new window. */
export type OpenTarget = 'here' | 'tab' | 'split' | 'window'

/** Mod chooses a tab, Mod+Alt a split to the right, Mod+Alt+Shift a window. */
export function openTargetOf(modifiers: {
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}): OpenTarget {
  if (!modifiers.metaKey && !modifiers.ctrlKey) return 'here'
  if (!modifiers.altKey) return 'tab'
  return modifiers.shiftKey ? 'window' : 'split'
}

/** What a pane (a Dockview group) has shown before, for Back and Forward. */
type History = { back: string[]; forward: string[] }
const histories = new WeakMap<DockviewApi, Map<string, History>>()
const HISTORY_LIMIT = 100

const historiesOf = (api: DockviewApi) => {
  let groups = histories.get(api)
  if (!groups) histories.set(api, (groups = new Map()))
  return groups
}

const historyOf = (api: DockviewApi, groupId: string) => {
  const groups = historiesOf(api)
  let history = groups.get(groupId)
  if (!history) groups.set(groupId, (history = { back: [], forward: [] }))
  return history
}

/**
 * Opens a note or other pane in the pane that has focus (or `from`, the pane
 * a link was pressed in), in place of what it shows: the list browses in the
 * pane you are working in. The pane remembers what it showed, for Back. A
 * pinned pane keeps its note and the new one opens as a tab beside it. One
 * already open anywhere is focused where it is.
 */
export function openInFocus(
  api: DockviewApi,
  target: string | PaneSpec,
  options: { from?: string; history?: 'push' | 'keep' } = {},
) {
  const spec = asSpec(target)
  const existing = api.getPanel(paneId(spec))
  if (existing) {
    existing.api.setActive()
    return existing
  }
  const replaced =
    (options.from && api.getPanel(options.from)) || workingPanel(api)
  if (isPinned(replaced)) return openWithin(api, replaced!.group, spec)
  const added = replaced
    ? api.addPanel({
        ...paneOptions(spec),
        position: { referencePanel: replaced.id, direction: 'within' },
      })
    : api.addPanel(firstPane(api, spec))
  if (replaced) {
    rememberScroll(replaced.id)
    if (options.history !== 'keep') {
      const history = historyOf(api, added.group.id)
      history.back = [...history.back, replaced.id].slice(-HISTORY_LIMIT)
      history.forward = []
    }
    api.removePanel(replaced)
  }
  added.api.setActive()
  return added
}

/**
 * Back or forward in the focused pane's own history; false when there is
 * nowhere to go or the pane is pinned.
 */
export function goHistory(api: DockviewApi, direction: 'back' | 'forward') {
  const panel = workingPanel(api)
  if (!panel || isPinned(panel)) return false
  const history = historiesOf(api).get(panel.group.id)
  const id = history?.[direction].at(-1)
  const spec = id ? specOfPane(id) : undefined
  if (!history || !spec) return false
  history[direction].pop()
  const other = direction === 'back' ? history.forward : history.back
  const added = openInFocus(api, spec, { from: panel.id, history: 'keep' })
  other.push(panel.id)
  // The group a replaced pane lived in can be a new one when it was the last pane.
  if (added.group.id !== panel.group.id)
    historiesOf(api).set(added.group.id, history)
  return true
}

/** Opens a note or other pane in a new pane to the right of the one that has focus (or `from`). */
export function openBeside(
  api: DockviewApi,
  target: string | PaneSpec,
  from?: string,
) {
  const spec = asSpec(target)
  const existing = api.getPanel(paneId(spec))
  if (existing) {
    existing.api.setActive()
    return existing
  }
  const reference = ((from && api.getPanel(from)) || workingPanel(api))?.group
  const added = reference
    ? api.addPanel({
        ...paneOptions(spec),
        position: { referenceGroup: reference, direction: 'right' },
      })
    : api.addPanel(firstPane(api, spec))
  added.api.setActive()
  return added
}

/** Opens a note or other pane as a new tab of `group`, as its tab row's add button does. */
export function openWithin(
  api: DockviewApi,
  group: IDockviewPanel['group'],
  target: string | PaneSpec,
) {
  const spec = asSpec(target)
  const existing = api.getPanel(paneId(spec))
  if (existing) {
    existing.api.setActive()
    return existing
  }
  const added = api.addPanel({
    ...paneOptions(spec),
    position: { referenceGroup: group, direction: 'within' },
  })
  added.api.setActive()
  return added
}

/**
 * Opens a note or other pane where `where` says, from the pane `from` when a
 * link in it was pressed. A pinned pane's plain click opens a tab. A window is
 * the browser's, and falls back to a tab where the shell blocks it.
 */
export function openAt(
  api: DockviewApi,
  target: string | PaneSpec,
  where: OpenTarget,
  from?: string,
) {
  const spec = asSpec(target)
  if (where === 'window' && spec.kind === 'note') {
    // `noopener` makes window.open return null even when the window opens, so
    // the new window is cut from this one after it opens instead.
    const opened = window.open(
      `/notes/${encodeURIComponent(spec.key)}`,
      '_blank',
    )
    if (opened) {
      opened.opener = null
      return undefined
    }
  }
  if (where === 'split') return openBeside(api, spec, from)
  if (where === 'here') return openInFocus(api, spec, { from })
  const group = ((from && api.getPanel(from)) || workingPanel(api))?.group
  return group ? openWithin(api, group, spec) : openInFocus(api, spec)
}

type NotesWorkspace = {
  /** Set while Notes mode shows the workspace. */
  api: DockviewApi | undefined
  /** What a phone shows in place of the workspace, when it is not a note. */
  phone: PaneSpec | undefined
  /** The focused pane's id, so the navigator can mark what is open. */
  active: string | undefined
  /**
   * Opens a note in a new pane beside the focused one. False without the
   * workspace on screen (a phone), where the caller opens it the usual way.
   */
  openBeside: (documentId: string) => boolean
  /**
   * Opens any pane: in the focused one, or beside it. Without the workspace
   * (a phone) it becomes what Notes shows.
   */
  open: (spec: PaneSpec, options?: { beside?: boolean }) => void
  /** Opens a note where a link's modifiers say, from the pane it was pressed in. */
  openFrom: (
    documentId: string,
    modifiers: Parameters<typeof openTargetOf>[0],
    from?: string,
  ) => void
  /** Closes the note's pane, if it is open. */
  close: (documentId: string) => void
}

export const useNotesWorkspace = create<NotesWorkspace>()((set, get) => ({
  api: undefined,
  phone: undefined,
  active: undefined,
  openBeside: (documentId) => {
    const { api } = get()
    if (api) openBeside(api, documentId)
    return Boolean(api)
  },
  open: (spec, options) => {
    const { api } = get()
    if (!api) return set({ phone: spec, active: paneId(spec) })
    if (options?.beside) openBeside(api, spec)
    else openInFocus(api, spec)
  },
  openFrom: (documentId, modifiers, from) => {
    const { api } = get()
    if (api) openAt(api, documentId, openTargetOf(modifiers), from)
    else get().open({ kind: 'note', key: documentId })
  },
  close: (documentId) => {
    const { api } = get()
    const panel = api?.getPanel(notePaneId(documentId))
    if (api && panel) api.removePanel(panel)
  },
}))

// The workspace document: the same arrangement on every device (NP-NAV-05).

/** The last revision of the workspace document this device has seen. */
export const REVISION_KEY = 'theorem-ui:notes-workspace-revision'
const SAVE_DELAY_MS = 800

/** Stores whose persisted preferences travel with the workspace. */
const SYNCED_STORES = [usePageStyles, useNotesPrefs, useClassPrefs] as const

/** The workspace document as this device knows it; undefined until it is read. */
export const useWorkspaceDoc = create<{ doc: WorkspaceDoc | undefined }>()(
  () => ({ doc: undefined }),
)

const readRevision = () => {
  try {
    return Number(localStorage.getItem(REVISION_KEY) ?? 0)
  } catch {
    return 0
  }
}
const keepRevision = (revision: number) => {
  try {
    localStorage.setItem(REVISION_KEY, String(revision))
  } catch {
    // Without it, the next load takes Theorem's arrangement again.
  }
}

/** The layout and each pane's view state as `api` holds them now. */
export const layoutOf = (api: DockviewApi): NamedLayout => ({
  dockview: api.toJSON(),
  views: Object.fromEntries(api.panels.map((p) => [p.id, p.params ?? {}])),
})

/** Every synced store's persisted text, by the key it is kept under. */
const preferencesOf = () =>
  Object.fromEntries(
    SYNCED_STORES.flatMap((store) => {
      const name = store.persist.getOptions().name
      const value = name && localStorage.getItem(name)
      return name && value ? [[name, value] as const] : []
    }),
  )

let pending: WorkspaceChange[] = []
let timer: ReturnType<typeof setTimeout> | undefined
let chain: Promise<unknown> = Promise.resolve()
/** Saves wait for the first read, so a new device's empty layout never replaces the saved one. */
let settled: Promise<unknown> = Promise.resolve()

const onWorkspace = (doc: WorkspaceDoc) => {
  keepRevision(doc.revision)
  useWorkspaceDoc.setState({ doc })
}

/**
 * Changes the workspace document: shown at once, saved after a pause (or now
 * with `now`) over whatever revision Theorem holds, so two devices' edits to
 * different parts both stay.
 */
export function editWorkspace(change: WorkspaceChange, now = false) {
  const base = useWorkspaceDoc.getState().doc ?? EMPTY_WORKSPACE
  useWorkspaceDoc.setState({ doc: change(base) })
  pending.push(change)
  clearTimeout(timer)
  if (now) return flushWorkspace()
  timer = setTimeout(() => void flushWorkspace(), SAVE_DELAY_MS)
  return Promise.resolve()
}

export function flushWorkspace() {
  clearTimeout(timer)
  const changes = pending
  pending = []
  if (!changes.length) return chain
  chain = chain.then(async () => {
    await settled
    const base = useWorkspaceDoc.getState().doc ?? EMPTY_WORKSPACE
    try {
      onWorkspace(
        await saveWorkspace(
          (doc) => changes.reduce((next, c) => c(next), doc),
          base,
        ),
      )
    } catch {
      // Kept on this device; the next change tries again.
    }
  })
  return chain
}

let lastApi: DockviewApi | undefined
/** Keeps the active layout and the synced preferences in Theorem. */
function syncLayout(api: DockviewApi) {
  lastApi = api
  void editWorkspace((doc) => ({
    ...withLayout(doc, doc.active, layoutOf(api)),
    preferences: { ...doc.preferences, local: preferencesOf() },
  }))
}

/** Puts a saved arrangement on the screen; false when the name has none. */
function show(api: DockviewApi, layout: NamedLayout | undefined) {
  if (!layout) return false
  try {
    api.fromJSON(layout.dockview as Parameters<DockviewApi['fromJSON']>[0])
    return true
  } catch {
    return false
  }
}

/** Saves the arrangement as `name` and makes it the active one. */
export function saveLayoutAs(name: string) {
  const api = useNotesWorkspace.getState().api
  if (!api || !name.trim()) return Promise.resolve()
  return editWorkspace(
    (doc) => withLayout(doc, name.trim(), layoutOf(api)),
    true,
  )
}

/** Switches to a named layout, keeping the one being left as it is. */
export function switchLayout(name: string) {
  const api = useNotesWorkspace.getState().api
  const doc = useWorkspaceDoc.getState().doc
  if (!api || !doc || name === doc.active) return Promise.resolve()
  const target = doc.layouts[name]
  void editWorkspace((d) => withLayout(d, d.active, layoutOf(api)))
  if (target) show(api, target)
  else api.clear()
  return editWorkspace((d) => ({ ...d, active: name }), true)
}

/**
 * On the first Notes screen of a device: reads the workspace document, and
 * when Theorem holds a newer arrangement than this device last saw, shows it
 * and the preferences that went with it.
 */
export async function restoreWorkspace(api: DockviewApi) {
  const before = new Set(api.panels.map((p) => p.id))
  const read = readWorkspace().then(async (remote) => {
    const seen = readRevision()
    useWorkspaceDoc.setState({ doc: remote })
    if (remote.revision > seen) {
      // What opened while Theorem was read (the route's note, a click in the
      // list) stays open, as tabs of the arrangement that replaces the screen.
      const opened = api.panels
        .filter((p) => !before.has(p.id))
        .map((p) => specOfPane(p.id))
        .filter((spec): spec is PaneSpec => spec !== undefined)
      const focused = api.activePanel?.id
      if (show(api, remote.layouts[remote.active])) {
        for (const spec of opened) openAt(api, spec, 'tab')
        if (focused) api.getPanel(focused)?.api.setActive()
      }
      const local = remote.preferences.local
      if (local && typeof local === 'object')
        for (const store of SYNCED_STORES) {
          const name = store.persist.getOptions().name
          const value = name && (local as Record<string, unknown>)[name]
          if (name && typeof value === 'string') {
            localStorage.setItem(name, value)
            await store.persist.rehydrate()
          }
        }
    }
    keepRevision(remote.revision)
  })
  settled = read.catch(() => undefined)
  await settled
}

// A workspace on screen restores itself; what is opened is remembered, and
// so is each change to a synced preference.
useNotesWorkspace.subscribe((state, before) => {
  if (state.api && state.api !== before.api) void restoreWorkspace(state.api)
  if (state.active && state.active !== before.active) {
    const spec = specOfPane(state.active)
    if (spec?.kind === 'note' || spec?.kind === 'record')
      void editWorkspace((doc) =>
        withOpened(
          doc,
          spec.kind === 'note' ? `doc:${spec.key}` : state.active!,
        ),
      )
  }
})
for (const store of SYNCED_STORES)
  store.subscribe(() => lastApi && syncLayout(lastApi))
