// SOURCING: bun:test over the tools registry (notes-tools) and its defaults (notes-tool-defaults), with a stand-in for the part of dockview-core's DockviewApi that reconcileTools uses (panels, getPanel, addPanel, removePanel, a panel's group and moveTo). Paper reference 2026-11-28, artboards 02 to 04: the tools are their own group of tabs beside the document, in the registry's order, following the document in focus.
import { afterEach, expect, test } from 'bun:test'
import { createDockview } from 'dockview-core'
import type { DockviewApi } from 'dockview-react'
import { APP_KIND } from '@/lib/theorem/notes'
import { DEFAULT_NOTES_TOOLS } from './notes-tool-defaults'
import {
  reconcileTools,
  registerNotesTool,
  toolPaneId,
  toolsFor,
  useClosedTools,
  useNotesTools,
} from './notes-tools'
import type { NotesTool, ToolSubject } from './notes-tools'

afterEach(() => {
  useNotesTools.setState({ tools: new Map() })
  useClosedTools.setState({ closed: [], reveal: undefined })
})

const tool = (
  id: string,
  order: number,
  applies: NotesTool['applies'] = () => true,
): NotesTool => ({
  id,
  label: id,
  order,
  applies,
  component: () => null,
})

const page: ToolSubject = {
  kind: 'note',
  key: 'doc-1',
  paneId: 'note:doc-1',
  documentKind: 'authored',
}

test('the tools offered are the ones that apply, in their order', () => {
  const tools = new Map(
    [
      tool('b', 20),
      tool('a', 10),
      tool('records-only', 5, (s) => s.kind === 'record'),
    ].map((t) => [t.id, t]),
  )
  expect(toolsFor(tools, page).map((t) => t.id)).toEqual(['a', 'b'])
  expect(toolsFor(tools, undefined)).toEqual([])
})

test('a later install of the same id replaces a tool, and an old uninstall leaves the new one', () => {
  const first = tool('graph', 10)
  const second = tool('graph', 15)
  const removeFirst = registerNotesTool(first)
  registerNotesTool(second)
  removeFirst()
  expect(useNotesTools.getState().tools.get('graph')).toBe(second)
})

test('the defaults are Insert, Format, Style, Info, Graph, Backlinks, Outgoing, Mentions, Calendar, Tags, Annotations and Explore on a page and on an object page; a saved artifact has no page to write in', () => {
  const tools = new Map(DEFAULT_NOTES_TOOLS.map((t) => [t.id, t]))
  expect(toolsFor(tools, page).map((t) => t.label)).toEqual([
    'Insert',
    'Format',
    'Style',
    'Info',
    'Graph',
    'Backlinks',
    'Outgoing',
    'Mentions',
    'Calendar',
    'Tags',
    'Annotations',
    'Explore',
  ])
  const record: ToolSubject = {
    kind: 'record',
    key: 'record:Benchmark/r1',
    paneId: 'record:x',
  }
  expect(toolsFor(tools, record).map((t) => t.label)).toEqual([
    'Insert',
    'Format',
    'Style',
    'Info',
    'Graph',
    'Calendar',
    'Explore',
  ])
  expect(
    toolsFor(tools, { ...page, documentKind: APP_KIND }).map((t) => t.label),
  ).toEqual([
    'Info',
    'Graph',
    'Backlinks',
    'Outgoing',
    'Mentions',
    'Calendar',
    'Tags',
    'Annotations',
    'Explore',
  ])
})

test('Explore bringing a closed tool forward opens it again and asks for it to be shown', () => {
  useClosedTools.getState().close('graph')
  useClosedTools.getState().close('info')
  useClosedTools.getState().show('graph')
  expect(useClosedTools.getState().closed).toEqual(['info'])
  expect(useClosedTools.getState().reveal).toBe('graph')
})

type FakeGroup = { id: string; panels: FakePanel[] }
type FakePanel = {
  id: string
  group: FakeGroup
  api: {
    moveTo: (to: { group: FakeGroup; index: number }) => void
    setActive: () => void
  }
}

/** Just enough of a dock: groups of panels, and the calls reconcileTools makes. */
function fakeDock(documents: string[]) {
  const docs: FakeGroup = { id: 'docs', panels: [] }
  const groups = [docs]
  const panels: FakePanel[] = []
  const added: Array<Record<string, unknown>> = []
  let active: FakePanel | undefined
  const place = (id: string, group: FakeGroup) => {
    const panel: FakePanel = {
      id,
      group,
      api: {
        moveTo: ({ group: to, index }) => {
          panel.group.panels.splice(panel.group.panels.indexOf(panel), 1)
          to.panels.splice(index, 0, panel)
          panel.group = to
        },
        setActive: () => {
          active = panel
        },
      },
    }
    group.panels.push(panel)
    panels.push(panel)
    return panel
  }
  for (const id of documents) place(id, docs)
  const api = {
    get panels() {
      return [...panels]
    },
    get activePanel() {
      return active
    },
    getPanel: (id: string) => panels.find((p) => p.id === id),
    // As dockview-core does: removing a panel makes its group active, and a
    // group it empties goes, giving focus to the first group's last tab.
    removePanel: (panel: FakePanel) => {
      panels.splice(panels.indexOf(panel), 1)
      const group = panel.group
      group.panels.splice(group.panels.indexOf(panel), 1)
      active = group.panels.at(-1) ?? groups[0]!.panels.at(-1)
    },
    addPanel: (options: {
      id: string
      position: { referenceGroup?: FakeGroup; direction: string }
    }) => {
      added.push(options)
      let group = options.position.referenceGroup
      if (!group) {
        group = { id: `group-${groups.length}`, panels: [] }
        groups.push(group)
      }
      return place(options.id, group)
    },
  }
  return { api: api as unknown as DockviewApi, docs, groups, added }
}

test('the tools open as one group at the right, inactive, at the allocated width, and the documents are untouched', () => {
  const dock = fakeDock(['note:doc-1', 'note:doc-2'])
  reconcileTools(dock.api, [tool('insert', 10), tool('info', 40)], undefined, 304)
  expect(dock.docs.panels.map((p) => p.id)).toEqual([
    'note:doc-1',
    'note:doc-2',
  ])
  expect(dock.groups).toHaveLength(2)
  expect(dock.groups[1]!.panels.map((p) => p.id)).toEqual([
    toolPaneId('insert'),
    toolPaneId('info'),
  ])
  expect(dock.added[0]).toMatchObject({
    position: { direction: 'right' },
    initialWidth: 304,
    inactive: true,
  })
  expect(dock.added[1]).toMatchObject({
    position: { direction: 'within', referenceGroup: dock.groups[1] },
    inactive: true,
  })
})

test('a tool no longer offered leaves the group, a new one joins it, and the tabs keep the registry order', () => {
  const dock = fakeDock(['note:doc-1'])
  reconcileTools(dock.api, [tool('insert', 10), tool('info', 40)])
  reconcileTools(dock.api, [tool('info', 40), tool('graph', 45)])
  const tools = dock.groups[1]!
  expect(tools.panels.map((p) => p.id)).toEqual([
    toolPaneId('info'),
    toolPaneId('graph'),
  ])
  reconcileTools(dock.api, [
    tool('insert', 10),
    tool('info', 40),
    tool('graph', 45),
  ])
  expect(tools.panels.map((p) => p.id)).toEqual([
    toolPaneId('insert'),
    toolPaneId('info'),
    toolPaneId('graph'),
  ])
  expect(dock.groups).toHaveLength(2)
})

test('hiding the tools hands focus back to the page they followed, not to whichever pane Dockview picks', () => {
  const dock = fakeDock(['note:doc-1', 'library:books'])
  reconcileTools(dock.api, [tool('insert', 10), tool('info', 40)], 'note:doc-1')
  // Hide tools is pressed in the tools' own header, so they hold focus.
  dock.api.getPanel(toolPaneId('insert'))!.api.setActive()
  reconcileTools(dock.api, [], 'note:doc-1')
  expect(dock.api.activePanel?.id).toBe('note:doc-1')
})

test('hiding the tools while writing keeps the page in focus', () => {
  const dock = fakeDock(['note:doc-1', 'library:books'])
  reconcileTools(dock.api, [tool('insert', 10)], 'note:doc-1')
  dock.api.getPanel('note:doc-1')!.api.setActive()
  reconcileTools(dock.api, [], 'note:doc-1')
  expect(dock.api.activePanel?.id).toBe('note:doc-1')
})

test('closing the tools leaves focus where it was when another pane has it', () => {
  const dock = fakeDock(['library:books', 'note:doc-1'])
  reconcileTools(dock.api, [tool('insert', 10)], 'note:doc-1')
  dock.api.getPanel('library:books')!.api.setActive()
  reconcileTools(dock.api, [], 'note:doc-1')
  expect(dock.api.activePanel?.id).toBe('library:books')
})

// Opening /notes once mounted Info though Outline was the tab in front.
// Putting the tabs in the registry's order moved each tool with dockview's
// moveTo, which makes the moved tab the group's active one, so every tool it
// moved was shown for a moment (and the last one moved stayed in front). A tool
// mounts the first time it is shown.
test('putting the tool tabs in order shows none of them and keeps the one in front', () => {
  const element = document.createElement('div')
  document.body.append(element)
  const api = createDockview(element, {
    createComponent: () => ({
      element: document.createElement('div'),
      init: () => {},
    }),
  })
  api.layout(1440, 900)
  api.addPanel({ id: 'note:doc-1', component: 'note' })
  reconcileTools(api, [tool('insert', 10), tool('info', 40)])
  const shown: string[] = []
  for (const panel of api.panels)
    panel.api.onDidVisibilityChange(({ isVisible }) => {
      if (isVisible) shown.push(panel.id)
    })

  // Outline arrives later and sorts between them: it joins at the end and moves.
  reconcileTools(api, [
    tool('insert', 10),
    tool('outline', 15),
    tool('info', 40),
  ])
  const tools = api.getPanel(toolPaneId('insert'))!.group
  expect(tools.panels.map((p) => p.id)).toEqual([
    toolPaneId('insert'),
    toolPaneId('outline'),
    toolPaneId('info'),
  ])
  expect(tools.activePanel?.id).toBe(toolPaneId('insert'))
  expect(shown).toEqual([])
  expect(api.getPanel(toolPaneId('outline'))!.api.isVisible).toBe(false)
  element.remove()
})
