// SOURCING: bun:test over the shell state's persistence, against happy-dom's
// localStorage.
import { afterEach, expect, test } from 'bun:test'
import { PANEL_WIDTH, useShell } from './shell-state'

const initial = useShell.getState()
afterEach(() => {
  useShell.setState(initial, true)
  localStorage.removeItem('theorem-ui:shell')
})

test('a reload opens the panel on its own list, not the files', async () => {
  localStorage.setItem(
    'theorem-ui:shell',
    JSON.stringify({
      state: { filesShown: true, explorerOpen: false },
      version: 3,
    }),
  )
  await useShell.persist.rehydrate()
  expect(useShell.getState().filesShown).toBe(false)
  expect(useShell.getState().explorerOpen).toBe(false)

  useShell.getState().setFilesShown(true)
  const saved = JSON.parse(localStorage.getItem('theorem-ui:shell')!)
  expect(saved.state.filesShown).toBeUndefined()
  localStorage.removeItem('theorem-ui:shell')
})

test('a layout saved under either version 4 takes the wider panel and folds the files', async () => {
  localStorage.setItem(
    'theorem-ui:shell',
    JSON.stringify({
      state: { panelWidth: 200, explorerOpen: true },
      version: 4,
    }),
  )
  await useShell.persist.rehydrate()
  expect(useShell.getState().explorerOpen).toBe(false)
  expect(useShell.getState().panelWidth).not.toBe(200)
  localStorage.removeItem('theorem-ui:shell')
})

test('a panel left at the old default width takes the new one, and a dragged width is kept', async () => {
  const saved = (panelWidth: number) =>
    localStorage.setItem(
      'theorem-ui:shell',
      JSON.stringify({ state: { panelWidth }, version: 6 }),
    )
  saved(354)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(PANEL_WIDTH.default)
  saved(320)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(320)
  localStorage.removeItem('theorem-ui:shell')
})

test('a panel left at the version 7 default of 280 takes the narrower one', async () => {
  const saved = (panelWidth: number) =>
    localStorage.setItem(
      'theorem-ui:shell',
      JSON.stringify({ state: { panelWidth }, version: 7 }),
    )
  saved(280)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(PANEL_WIDTH.default)
  expect(PANEL_WIDTH.default).toBeLessThan(280)
  saved(300)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(300)
  localStorage.removeItem('theorem-ui:shell')
})

test('a panel left at the version 8 default of 248 takes the current default', async () => {
  const saved = (panelWidth: number) =>
    localStorage.setItem(
      'theorem-ui:shell',
      JSON.stringify({ state: { panelWidth }, version: 8 }),
    )
  saved(248)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(PANEL_WIDTH.default)
  expect(PANEL_WIDTH.min).toBeLessThan(PANEL_WIDTH.default)
  saved(260)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(260)
  localStorage.removeItem('theorem-ui:shell')
})

test('a panel left at the version 9 default of 210 opens at the current default', async () => {
  const saved = (panelWidth: number) =>
    localStorage.setItem(
      'theorem-ui:shell',
      JSON.stringify({ state: { panelWidth }, version: 9 }),
    )
  saved(210)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(PANEL_WIDTH.default)
  saved(300)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(300)
  localStorage.removeItem('theorem-ui:shell')
})

test('version 10 keeps every saved choice and moves only an untouched width', async () => {
  const saved = (state: Record<string, unknown>) =>
    localStorage.setItem(
      'theorem-ui:shell',
      JSON.stringify({ state, version: 10 }),
    )
  const kept = {
    panelCollapsed: { chat: true },
    railOrder: ['ide', 'chat'],
    organizeOpen: { 'project:a': true },
    projectOrder: ['a', 'b'],
    sideWidth: 700,
    noteOrder: 'title',
  }
  saved({ ...kept, panelWidth: 240 })
  await useShell.persist.rehydrate()
  const state = useShell.getState()
  expect(state.panelWidth).toBe(PANEL_WIDTH.default)
  expect(state).toMatchObject(kept)
  // Nothing arranged yet: every application shows its default.
  expect(state.navigation).toEqual({})
  expect(state.railPresentation).toBe('icons')

  saved({ ...kept, panelWidth: 330 })
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(330)

  // Dragged under the new minimum: raised to it, not reset to the default.
  saved({ ...kept, panelWidth: 190 })
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(PANEL_WIDTH.min)
  localStorage.removeItem('theorem-ui:shell')
})

test('an arrangement persists, and restoring returns the default', async () => {
  const shell = useShell.getState()
  shell.setNavigation('chat', [{ id: 'recent', module: 'theorem.recent' }])
  shell.setRailPresentation('labels')
  let saved = JSON.parse(localStorage.getItem('theorem-ui:shell')!)
  expect(saved.version).toBe(11)
  expect(saved.state.navigation).toEqual({
    chat: [{ id: 'recent', module: 'theorem.recent' }],
  })
  expect(saved.state.railPresentation).toBe('labels')

  await useShell.persist.rehydrate()
  expect(useShell.getState().navigation.chat).toHaveLength(1)

  useShell.getState().restoreNavigation('chat')
  saved = JSON.parse(localStorage.getItem('theorem-ui:shell')!)
  expect('chat' in saved.state.navigation).toBe(false)
  useShell.getState().setRailPresentation('icons')
  localStorage.removeItem('theorem-ui:shell')
})
