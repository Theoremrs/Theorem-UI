// SOURCING: bun:test over the custom Sidebar width's hand-off to the shell's saved panel
// width, with a fake split view; happy-dom's localStorage carries the persisted shell.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import type { SplitviewApi } from 'dockview-react'
import { DEFAULT_APPEARANCE, useAppearance } from '@/lib/appearance'
import { cleanup, render } from '../../../test/blocks/render'
import { useCustomNavigationWidth } from './chat-shell'
import { PANEL_WIDTH, useShell } from './shell-state'

const STORAGE = 'theorem-ui:shell'

function fakeSplit() {
  const sizes: number[] = []
  const split = {
    getPanel: () => ({
      api: { isVisible: true, setSize: ({ size }: { size: number }) => sizes.push(size) },
    }),
  } as unknown as SplitviewApi
  return { split, sizes }
}

function Harness({ split }: { split?: SplitviewApi }) {
  useCustomNavigationWidth(split)
  return null
}

function setCustomWidth(
  width: number,
  scope?: Parameters<ReturnType<typeof useAppearance.getState>['setOverrides']>[1],
) {
  useAppearance.getState().setOverrides({ geometry: { navigationWidthPx: width } }, scope)
}

describe('custom Sidebar width', () => {
  beforeEach(async () => {
    localStorage.removeItem(STORAGE)
    useAppearance.getState().loadSelection(DEFAULT_APPEARANCE)
    useAppearance.getState().setActiveWorkspaceId('project:alpha')
    useShell.setState({ panelWidth: PANEL_WIDTH.default, appliedNavWidth: undefined })
  })

  afterEach(async () => {
    await cleanup()
    localStorage.removeItem(STORAGE)
  })

  test('the first mount applies a custom width over the panel width', async () => {
    setCustomWidth(300)
    await render(<Harness />)
    expect(useShell.getState().panelWidth).toBe(300)
    expect(useShell.getState().appliedNavWidth).toBe(300)
  })

  test('a width dragged afterwards survives the next mount', async () => {
    setCustomWidth(300)
    await render(<Harness />)
    await cleanup()
    // The person drags the sidebar to 350 and reloads.
    useShell.getState().setPanelWidth(350)
    const saved = JSON.parse(localStorage.getItem(STORAGE)!)
    expect(saved.state.appliedNavWidth).toBe(300)
    await useShell.persist.rehydrate()
    expect(useShell.getState().panelWidth).toBe(350)
    const { split, sizes } = fakeSplit()
    await render(<Harness split={split} />)
    expect(useShell.getState().panelWidth).toBe(350)
    expect(sizes).toEqual([])
  })

  test('a change made on the settings route applies when the shell next mounts', async () => {
    setCustomWidth(300)
    await render(<Harness />)
    await cleanup()
    useShell.getState().setPanelWidth(350)
    // The settings route changes the setting while no shell is mounted.
    setCustomWidth(280)
    await render(<Harness />)
    expect(useShell.getState().panelWidth).toBe(280)
    expect(useShell.getState().appliedNavWidth).toBe(280)
  })

  test('a change made while the shell is mounted resizes the panel', async () => {
    const { split, sizes } = fakeSplit()
    setCustomWidth(300)
    await render(<Harness split={split} />)
    expect(sizes).toEqual([300])
    await act(async () => setCustomWidth(320))
    expect(sizes).toEqual([300, 320])
    expect(useShell.getState().panelWidth).toBe(320)
  })

  test('a workspace-specific width applies when switching workspace, and is not reapplied after', async () => {
    const { split, sizes } = fakeSplit()
    setCustomWidth(260, { level: 'this-workspace', workspaceId: 'project:beta' })
    await render(<Harness split={split} />)
    expect(useShell.getState().panelWidth).toBe(PANEL_WIDTH.default)
    await act(async () => useAppearance.getState().setActiveWorkspaceId('project:beta'))
    expect(useShell.getState().panelWidth).toBe(260)
    expect(sizes).toEqual([260])
    useShell.getState().setPanelWidth(310)
    await cleanup()
    await render(<Harness split={split} />)
    expect(useShell.getState().panelWidth).toBe(310)
  })
})
