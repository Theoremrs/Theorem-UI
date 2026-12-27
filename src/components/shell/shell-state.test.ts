// SOURCING: bun:test over the shell state's persistence, against happy-dom's
// localStorage.
import { expect, test } from 'bun:test'
import { PANEL_WIDTH, useShell } from './shell-state'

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

test('a panel left at the version 9 default of 210 opens at 240', async () => {
  const saved = (panelWidth: number) =>
    localStorage.setItem(
      'theorem-ui:shell',
      JSON.stringify({ state: { panelWidth }, version: 9 }),
    )
  saved(210)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(240)
  saved(300)
  await useShell.persist.rehydrate()
  expect(useShell.getState().panelWidth).toBe(300)
  localStorage.removeItem('theorem-ui:shell')
})

test('opening the workbench clears any lingering sideDrawer gallery overlay', () => {
  useShell.setState({ sideDrawer: 'outputs', workbench: 'closed' })
  useShell.getState().setWorkbench('side')
  expect(useShell.getState().workbench).toBe('side')
  expect(useShell.getState().sideDrawer).toBeUndefined()

  useShell.setState({ sideDrawer: 'outputs' })
  useShell.getState().setWorkbench('full')
  expect(useShell.getState().workbench).toBe('full')
  expect(useShell.getState().sideDrawer).toBeUndefined()
  localStorage.removeItem('theorem-ui:shell')
})

test('openWorkbenchForAgent marks closed-to-open agent opens without persisting and leaves already-open state alone', () => {
  const previous = useShell.getState()
  try {
    useShell.setState({
      workbench: 'closed',
      workbenchOpenedByAgent: false,
      workbenchAgentOpenSeq: 0,
    })
    useShell.getState().openWorkbenchForAgent('side')
    expect(useShell.getState().workbench).toBe('side')
    expect(useShell.getState().workbenchOpenedByAgent).toBe(true)
    expect(useShell.getState().workbenchAgentOpenSeq).toBe(1)
    const raw = localStorage.getItem('theorem-ui:shell')
    if (raw) {
      const saved = JSON.parse(raw) as { state?: Record<string, unknown> }
      expect(saved.state?.workbenchOpenedByAgent).toBeUndefined()
      expect(saved.state?.workbenchAgentOpenSeq).toBeUndefined()
    }
    // Calling openWorkbenchForAgent while already open does not bump the open sequence.
    useShell.getState().openWorkbenchForAgent('bottom')
    expect(useShell.getState().workbenchAgentOpenSeq).toBe(1)
    // Closing the workbench clears workbenchOpenedByAgent too.
    useShell.getState().setWorkbench('closed')
    expect(useShell.getState().workbenchOpenedByAgent).toBe(false)
    // Next closed -> agent open sets the flag and bumps the sequence.
    useShell.getState().openWorkbenchForAgent('side')
    expect(useShell.getState().workbenchOpenedByAgent).toBe(true)
    expect(useShell.getState().workbenchAgentOpenSeq).toBe(2)
    // Person open clears the flag, and a subsequent agent call while already open does not set it.
    useShell.getState().setWorkbench('side')
    expect(useShell.getState().workbenchOpenedByAgent).toBe(false)
    useShell.getState().openWorkbenchForAgent('side')
    expect(useShell.getState().workbenchOpenedByAgent).toBe(false)
    expect(useShell.getState().workbenchAgentOpenSeq).toBe(2)
  } finally {
    useShell.setState(previous, true)
    localStorage.removeItem('theorem-ui:shell')
  }
})
