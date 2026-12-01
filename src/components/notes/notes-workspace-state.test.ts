// SOURCING: bun:test over a headless dockview-core DockviewComponent, the
// engine under the notes workspace's DockviewReact, so the panes are real groups.
import { afterEach, expect, test } from 'bun:test'
import { DockviewComponent } from 'dockview-core'
import type { DockviewApi } from 'dockview-core'
import {
  documentOfPane,
  goHistory,
  isPinned,
  notePaneId,
  openAt,
  openBeside,
  openInFocus,
  openTargetOf,
  setPinned,
  useNotesWorkspace,
} from './notes-workspace-state'

const opened: Array<DockviewComponent> = []
afterEach(() => {
  for (const component of opened.splice(0)) component.dispose()
  useNotesWorkspace.setState({ api: undefined })
  document.body.innerHTML = ''
})

function workspace(): DockviewApi {
  const element = document.createElement('div')
  document.body.append(element)
  const part = () => ({
    element: document.createElement('div'),
    init: () => undefined,
  })
  const component = new DockviewComponent(element, {
    createComponent: part,
    createTabComponent: part,
  })
  component.layout(1200, 800)
  opened.push(component)
  return component.api
}

/** Each pane's notes, in the order dockview lists the groups. */
const panes = (api: DockviewApi) =>
  api.groups.map((group) =>
    group.panels.map((panel) => documentOfPane(panel.id)),
  )

test('the first note opens as the only pane, and has focus', () => {
  const api = workspace()
  openInFocus(api, 'doc-a')
  expect(panes(api)).toEqual([['doc-a']])
  expect(api.activePanel?.id).toBe(notePaneId('doc-a'))
})

test('the list opens a note in place of the focused pane’s note, leaving the other panes be', () => {
  const api = workspace()
  openInFocus(api, 'doc-a')
  openBeside(api, 'doc-b')
  openInFocus(api, 'doc-c')
  expect(panes(api)).toEqual([['doc-a'], ['doc-c']])
  expect(api.activePanel?.id).toBe(notePaneId('doc-c'))
})

test('a note already open is focused where it is, not opened twice', () => {
  const api = workspace()
  openInFocus(api, 'doc-a')
  openBeside(api, 'doc-b')
  openInFocus(api, 'doc-a')
  expect(panes(api)).toEqual([['doc-a'], ['doc-b']])
  expect(api.activePanel?.id).toBe(notePaneId('doc-a'))
  openBeside(api, 'doc-b')
  expect(api.groups).toHaveLength(2)
  expect(api.activePanel?.id).toBe(notePaneId('doc-b'))
})

test('open to the side adds a pane to the right of the focused one', () => {
  const api = workspace()
  openInFocus(api, 'doc-a')
  openBeside(api, 'doc-b')
  const { root, orientation } = api.toJSON().grid
  expect<string>(orientation).toBe('HORIZONTAL')
  expect(
    Array.isArray(root.data) && root.data.map((leaf) => leaf.data),
  ).toEqual([
    expect.objectContaining({ views: [notePaneId('doc-a')] }),
    expect.objectContaining({ views: [notePaneId('doc-b')] }),
  ])
})

test('the store opens beside only while the workspace is on screen, and closes a note’s pane', () => {
  expect(useNotesWorkspace.getState().openBeside('doc-a')).toBe(false)
  const api = workspace()
  useNotesWorkspace.setState({ api })
  openInFocus(api, 'doc-a')
  expect(useNotesWorkspace.getState().openBeside('doc-b')).toBe(true)
  expect(panes(api)).toEqual([['doc-a'], ['doc-b']])
  useNotesWorkspace.getState().close('doc-a')
  expect(panes(api)).toEqual([['doc-b']])
})

const keys = (modifiers: Partial<Parameters<typeof openTargetOf>[0]>) =>
  openTargetOf({
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  })

test('each modifier chooses where a link opens', () => {
  expect(keys({})).toBe('here')
  expect(keys({ shiftKey: true })).toBe('here')
  expect(keys({ metaKey: true })).toBe('tab')
  expect(keys({ ctrlKey: true })).toBe('tab')
  expect(keys({ metaKey: true, altKey: true })).toBe('split')
  expect(keys({ ctrlKey: true, altKey: true, shiftKey: true })).toBe('window')
})

test('each target opens the note in its stated place', () => {
  const api = workspace()
  openInFocus(api, 'doc-a')
  openAt(api, 'doc-b', 'here')
  expect(panes(api)).toEqual([['doc-b']])
  openAt(api, 'doc-c', 'tab')
  expect(panes(api)).toEqual([['doc-b', 'doc-c']])
  openAt(api, 'doc-d', 'split')
  expect(panes(api)).toEqual([['doc-b', 'doc-c'], ['doc-d']])
  const windows: unknown[][] = []
  const opened = { opener: window as unknown }
  const original = window.open
  // As a browser does: a window opened with `noopener` comes back as null.
  window.open = ((...args: unknown[]) => (
    windows.push(args),
    String(args[2] ?? '').includes('noopener') ? null : opened
  )) as typeof window.open
  openAt(api, 'doc-e', 'window')
  window.open = () => null
  openAt(api, 'doc-f', 'window')
  window.open = original
  expect(windows[0]?.[0]).toBe('/notes/doc-e')
  // The window it opened is cut from this one, and the note is not also a tab.
  expect(opened.opener).toBeNull()
  expect(panes(api).flat()).not.toContain('doc-e')
  // Where the shell blocks a window, the note opens as a tab instead.
  expect(panes(api).flat()).toContain('doc-f')
})

test('Back and Forward walk the focused pane’s own history', () => {
  const api = workspace()
  openInFocus(api, 'doc-a')
  openBeside(api, 'doc-x')
  openInFocus(api, 'doc-a')
  openInFocus(api, 'doc-b')
  openInFocus(api, 'doc-c')
  expect(panes(api)).toEqual([['doc-c'], ['doc-x']])
  expect(goHistory(api, 'back')).toBe(true)
  expect(panes(api)).toEqual([['doc-b'], ['doc-x']])
  expect(goHistory(api, 'back')).toBe(true)
  expect(panes(api)).toEqual([['doc-a'], ['doc-x']])
  expect(goHistory(api, 'back')).toBe(false)
  expect(goHistory(api, 'forward')).toBe(true)
  expect(panes(api)).toEqual([['doc-b'], ['doc-x']])
  // The other pane never had a history.
  openInFocus(api, 'doc-x')
  expect(goHistory(api, 'back')).toBe(false)
})

test('a pinned tab keeps its note, and what would replace it opens as a new tab', () => {
  const api = workspace()
  openInFocus(api, 'doc-a')
  setPinned(api.getPanel(notePaneId('doc-a'))!, true)
  expect(isPinned(api.getPanel(notePaneId('doc-a')))).toBe(true)
  openAt(api, 'doc-b', 'here')
  expect(panes(api)).toEqual([['doc-a', 'doc-b']])
  expect(api.activePanel?.id).toBe(notePaneId('doc-b'))
  setPinned(api.getPanel(notePaneId('doc-a'))!, false)
  expect(isPinned(api.getPanel(notePaneId('doc-a')))).toBe(false)
})
