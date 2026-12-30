// SOURCING: zustand (the installed tools, as blocks/registry keeps blocks and context-actions keeps actions); dockview-core's DockviewApi for the tools' own group (added to the right of the workspace, panels added and removed within it, so the document panes are never remounted). Paper reference 2026-11-28, artboards 02 to 04: the tools are a second Dockview group of tabs beside the document (Insert, Format, Style, Info, Explore, Graph), following whichever document has focus.
import type { ComponentType } from 'react'
import type { DockviewApi } from 'dockview-react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { paneId, specOfPane } from './notes-workspace-state'

/** What the tools act on: the pane last focused that is not itself a tool. */
export type ToolSubject = {
  kind: 'note' | 'record'
  /** The note's document id, or the record's object ref. */
  key: string
  /** The workspace pane it shows in, whose editor Insert and Format act in. */
  paneId: string
  /** The note's document kind, once read; a saved artifact has no page to write in. */
  documentKind?: string
}

export type NotesTool = {
  /** Stable, namespaced id; also its pane's key (`tool:<id>`). */
  id: string
  label: string
  /** Order in the group's tab row; lower first. */
  order: number
  /** Whether it is offered for this subject; nothing unavailable is shown. */
  applies: (subject: ToolSubject) => boolean
  component: ComponentType<{ subject: ToolSubject }>
}

export const useNotesTools = create<{
  tools: ReadonlyMap<string, NotesTool>
}>()(() => ({ tools: new Map() }))

/** Install a tool; returns its uninstall. A later install of the same id replaces it. */
export function registerNotesTool(tool: NotesTool) {
  useNotesTools.setState((s) => {
    const tools = new Map(s.tools)
    tools.set(tool.id, tool)
    return { tools }
  })
  return () =>
    useNotesTools.setState((s) => {
      if (s.tools.get(tool.id) !== tool) return s
      const tools = new Map(s.tools)
      tools.delete(tool.id)
      return { tools }
    })
}

/** The tools offered for `subject`, in tab order. */
export function toolsFor(
  tools: ReadonlyMap<string, NotesTool>,
  subject: ToolSubject | undefined,
) {
  if (!subject) return []
  return [...tools.values()]
    .filter((tool) => tool.applies(subject))
    .sort((a, b) => a.order - b.order)
}

/** Which tools were closed by their tab, kept on this device until the group is opened again. */
export const useClosedTools = create<{
  closed: readonly string[]
  /** A tool to bring forward once the workspace has it (Explore's Graph and History). */
  reveal: string | undefined
  close: (id: string) => void
  reset: () => void
  show: (id: string) => void
}>()(
  persist(
    (set) => ({
      closed: [],
      reveal: undefined,
      close: (id) =>
        set((s) => ({
          closed: s.closed.includes(id) ? s.closed : [...s.closed, id],
        })),
      reset: () => set({ closed: [] }),
      show: (id) =>
        set((s) => ({
          closed: s.closed.filter((closed) => closed !== id),
          reveal: id,
        })),
    }),
    {
      name: 'theorem-ui:notes-closed-tools',
      partialize: (s) => ({ closed: s.closed }),
    },
  ),
)

export const TOOL = 'tool'
export const toolPaneId = (id: string) => paneId({ kind: TOOL, key: id })
export const isToolPane = (panelId: string) =>
  specOfPane(panelId)?.kind === TOOL

/** Enough room for the tool switcher and the shell controls. */
export const MIN_TOOL_WIDTH = 260

/**
 * Makes the workspace's tools group show exactly `wanted`: the group is added
 * at the right edge when it has no panel, a missing tool is added inside it
 * without taking focus, and a tool no longer wanted is removed. Nothing else
 * in the dock is touched, except that closing tools that held focus gives it
 * back to `subject`, the pane they follow.
 */
export function reconcileTools(
  api: DockviewApi,
  wanted: readonly NotesTool[],
  subject?: string,
  width = MIN_TOOL_WIDTH,
) {
  const shown = api.panels.filter((panel) => isToolPane(panel.id))
  const want = new Set(wanted.map((tool) => toolPaneId(tool.id)))
  const leaving = shown.filter((panel) => !want.has(panel.id))
  const before = api.activePanel?.id
  for (const panel of leaving) api.removePanel(panel)
  // Removing a panel makes its group active, and removing that emptied group
  // gives focus to the first group (dockview-core's doRemoveGroup). Focus
  // goes back where it was; from a tool that left, to `subject`, the pane the
  // tools follow.
  const back =
    before === undefined || leaving.some((panel) => panel.id === before)
      ? subject
      : before
  if (leaving.length && back && api.activePanel?.id !== back)
    api.getPanel(back)?.api.setActive()
  let group = api.panels.find((panel) => isToolPane(panel.id))?.group
  for (const tool of wanted) {
    const id = toolPaneId(tool.id)
    if (api.getPanel(id)) continue
    const options = {
      id,
      component: TOOL,
      tabComponent: TOOL,
      params: { key: tool.id },
      title: tool.label,
      minimumWidth: MIN_TOOL_WIDTH,
    }
    const added = group
      ? api.addPanel({
          ...options,
          position: { referenceGroup: group, direction: 'within' },
          inactive: true,
        })
      : api.addPanel({
          ...options,
          position: { direction: 'right' },
          initialWidth: width,
          inactive: true,
        })
    group = added.group
  }
  // The tab row keeps the registry's order. Moving a tab must not choose it:
  // dockview's moveTo makes the moved tab the group's active one unless told
  // otherwise, which showed (and so mounted) each tool it moved.
  if (group)
    wanted.forEach((tool, index) => {
      const panel = api.getPanel(toolPaneId(tool.id))
      if (panel && group.panels.indexOf(panel) !== index)
        panel.api.moveTo({ group, index, skipSetActive: true })
    })
}
