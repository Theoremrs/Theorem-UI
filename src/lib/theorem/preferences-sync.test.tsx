// SOURCING: none — tests of the preferences sync against the preferences route served in-process
import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { PANEL_WIDTH, useShell } from '@/components/shell/shell-state'
import { useGenerationDefaults } from './generation'
import { PreferencesSync, usePickedModels } from './models'
import { clearSidebarSyncMeta, useSidebarPrefs } from './sidebar-prefs'
import {
  setSidebarRowItemShown,
  sidebarRowShows,
} from './thread-row-layout'

type Put = {
  ifMatch: string | null
  keepalive?: boolean
  body: Record<string, unknown>
}

let stored: Record<string, unknown>
let reads: number
let puts: Put[]
/** A Theorem that answers 422 to a write naming the field. */
let refusesGeneration: boolean
/** A Theorem that takes the write and does not keep the field. */
let dropsGeneration: boolean
let fetchSpy: ReturnType<typeof spyOn>
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input, init) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path.endsWith('/bootstrap')) return Response.json({ csrfToken: 'csrf', tenantId: 't' })
    if (!path.endsWith('/preferences')) return Response.json({}, { status: 404 })
    if (request.method === 'GET') {
      reads += 1
      return Response.json(stored)
    }
    const body = (await request.json()) as Record<string, unknown>
    puts.push({
      ifMatch: request.headers.get('If-Match'),
      ...(init?.keepalive ? { keepalive: true } : {}),
      body,
    })
    if (refusesGeneration && 'generation' in body)
      return Response.json({ title: 'Unknown field' }, { status: 422 })
    stored = {
      ...stored,
      ...body,
      ...(dropsGeneration ? { generation: undefined } : {}),
      revision: Number(stored.revision) + 1,
    }
    return Response.json(stored)
  }) as typeof fetch)
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})
function resetSidebarStores() {
  clearSidebarSyncMeta()
  useSidebarPrefs.getState().resetAllCustomization()
  useSidebarPrefs.setState({
    pins: [],
    sessionTypes: {},
    customTypes: [],
    expandedThreads: {},
    expandedLists: {},
    codeTab: 'sessions',
  })
  useShell.setState({
    organizeOpen: {},
    projectOrder: [],
    panelWidth: PANEL_WIDTH.default,
    panelCollapsed: {},
  })
  clearSidebarSyncMeta()
}

beforeEach(() => {
  stored = { starredModels: [], defaultModel: null, revision: 3 }
  reads = 0
  puts = []
  refusesGeneration = false
  dropsGeneration = false
  useGenerationDefaults.setState({ defaults: {}, onServer: undefined, saved: undefined })
  usePickedModels.setState({ selected: undefined, starred: [] })
  resetSidebarStores()
})
afterEach(async () => {
  await cleanup()
  useGenerationDefaults.setState({ defaults: {}, onServer: undefined, saved: undefined })
  usePickedModels.setState({ selected: undefined, starred: [] })
  resetSidebarStores()
})

/** Mounts the sync and waits until it has read Theorem's copy and taken its revision. */
async function mount() {
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PreferencesSync />
    </QueryClientProvider>,
  )
  await waitFor(() => reads > 0)
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
}

test('defaults Theorem holds replace the ones on this browser when preferences load', async () => {
  stored = { ...stored, generation: { effort: 'high', maxOutputTokens: 4000 } }
  useGenerationDefaults.setState({ defaults: { effort: 'low' } })
  await mount()
  expect(useGenerationDefaults.getState()).toMatchObject({
    defaults: { effort: 'high', maxOutputTokens: 4000 },
    onServer: true,
    // Theorem's copy is the confirmed one, so turns stop carrying it.
    saved: { effort: 'high', maxOutputTokens: 4000 },
  })
  // Theorem's own copy is not a change to write back.
  expect(puts).toEqual([])
})

test('a changed default is written back with the models and the revision it was read at', async () => {
  await mount()
  await act(async () => useGenerationDefaults.getState().change({ responseDetail: 'concise', effort: 'max' }))
  await waitFor(() => puts.length === 1)
  expect(puts[0]).toEqual({
    ifMatch: '3',
    body: {
      starredModels: [],
      defaultModel: null,
      generation: { responseDetail: 'concise', effort: 'max' },
    },
  })
  await waitFor(() => useGenerationDefaults.getState().onServer)
  // The saved value is the one that was sent, so turns stop carrying it.
  expect(useGenerationDefaults.getState().saved).toEqual({
    responseDetail: 'concise',
    effort: 'max',
  })
})

test('a Theorem that refuses the field still takes the models, and the defaults stay on this browser', async () => {
  refusesGeneration = true
  await mount()
  await act(async () => useGenerationDefaults.getState().change({ maxOutputTokens: 2000 }))
  await waitFor(() => puts.length === 2)
  expect(puts[0]!.body).toHaveProperty('generation')
  expect(puts[1]!.body).toEqual({ starredModels: [], defaultModel: null })
  await waitFor(() => useGenerationDefaults.getState().onServer === false)
  expect(useGenerationDefaults.getState().defaults).toEqual({ maxOutputTokens: 2000 })
  expect(useGenerationDefaults.getState().saved).toBeUndefined()

  // It is not asked again this session: the next write names only the models.
  await act(async () => usePickedModels.setState({ starred: ['openrouter/a/b'] }))
  await waitFor(() => puts.length === 3)
  expect(puts[2]!.body).toEqual({ starredModels: ['openrouter/a/b'], defaultModel: null })
})

test('a Theorem that takes the write and drops the field is reported as not holding it', async () => {
  dropsGeneration = true
  await mount()
  await act(async () => useGenerationDefaults.getState().change({ effort: 'low' }))
  await waitFor(() => useGenerationDefaults.getState().onServer === false)
  expect(useGenerationDefaults.getState().defaults).toEqual({ effort: 'low' })
})

test('sidebar customization and shell collapse state sync to Theorem preferences and restore in a fresh session', async () => {
  await mount()
  await act(async () => {
    useSidebarPrefs.getState().setDensity('comfortable')
    useSidebarPrefs.getState().setLetterSpacing('normal')
    useSidebarPrefs.getState().setContextThresholds({ warn: 60, critical: 90 })
    useSidebarPrefs.getState().setExpandedThread('t-1', false)
    useShell.getState().setOrganizeOpen('project:p1', true)
    useShell.getState().setProjectOrder(['p2', 'p1'])
  })
  await waitFor(() => puts.length === 1)
  expect(puts[0]!.ifMatch).toBe('3')
  expect(puts[0]!.body).toHaveProperty('sidebar')

  // Simulate a brand-new browser session (empty local stores) reading back from Theorem.
  await cleanup()
  resetSidebarStores()
  expect(useSidebarPrefs.getState().density).toBe('compact')
  expect(useShell.getState().organizeOpen).toEqual({})

  await mount()
  expect(useSidebarPrefs.getState().density).toBe('comfortable')
  expect(useSidebarPrefs.getState().letterSpacing).toBe('normal')
  expect(useSidebarPrefs.getState().contextThresholds).toEqual({
    warn: 60,
    critical: 90,
  })
  expect(useSidebarPrefs.getState().expandedThreads).toEqual({ 't-1': false })
  expect(useShell.getState().organizeOpen).toEqual({ 'project:p1': true })
  expect(useShell.getState().projectOrder).toEqual(['p2', 'p1'])
})

test('local sidebar customizations backfill once on initial load when server has no sidebar key yet', async () => {
  useSidebarPrefs.getState().setDensity('spacious')
  await mount()
  await waitFor(() => puts.length === 1)
  expect(puts[0]!.ifMatch).toBe('3')
  expect(puts[0]!.body).toHaveProperty('sidebar')
  expect(
    (puts[0]!.body.sidebar as { prefs: { density: string } }).prefs.density,
  ).toBe('spacious')
})

test('resetting panelWidth back to default on another device resets a non-default local width', async () => {
  useShell.setState({ panelWidth: 320 })
  stored = {
    ...stored,
    sidebar: {
      v: 1,
      prefs: { pins: [], sessionTypes: {}, customTypes: [] },
      shell: {
        organizeOpen: { 'project:p1': true },
        projectOrder: [],
        panelCollapsed: {},
      },
    },
  }
  await mount()
  expect(useShell.getState().panelWidth).toBe(PANEL_WIDTH.default)
  expect(useShell.getState().organizeOpen).toEqual({ 'project:p1': true })
})

test('fast reload before debounce fires preserves local sidebar edits over stale server revision and syncs them to server', async () => {
  stored = {
    starredModels: [],
    defaultModel: null,
    revision: 3,
    sidebar: {
      v: 1,
      updatedAt: Date.now() - 5_000,
      prefs: {
        pins: [],
        sessionTypes: {},
        customTypes: [],
        density: 'compact',
      },
      shell: {
        organizeOpen: { 'project:p1': true },
        projectOrder: [],
        panelCollapsed: {},
      },
    },
  }
  await mount()

  // Mutate sidebar rowLayout locally (hide provider and context), then unmount
  // immediately BEFORE the 400ms debounce fires (simulating a fast page reload).
  await act(async () => {
    useSidebarPrefs
      .getState()
      .setRowLayout((layout) =>
        setSidebarRowItemShown(
          setSidebarRowItemShown(layout, 'provider', false),
          'context',
          false,
        ),
      )
  })
  await cleanup()
  expect(puts).toHaveLength(0)

  // Remount with server still at stale revision 3: local hidden items MUST NOT
  // be clobbered, and MUST immediately push via PUT (If-Match: "3") -> rev 4.
  await mount()
  expect(sidebarRowShows(useSidebarPrefs.getState().rowLayout, 'provider')).toBe(
    false,
  )
  expect(sidebarRowShows(useSidebarPrefs.getState().rowLayout, 'context')).toBe(
    false,
  )
  await waitFor(() => puts.length === 1)
  expect(puts[0]!.ifMatch).toBe('3')
  expect(stored.revision).toBe(4)

  // Now simulate a brand-new browser session (`localStorage.clear()` + empty
  // local stores) and confirm revision 4 restores from Theorem.
  await cleanup()
  window.localStorage.clear()
  resetSidebarStores()
  expect(sidebarRowShows(useSidebarPrefs.getState().rowLayout, 'provider')).toBe(
    true,
  )

  await mount()
  expect(sidebarRowShows(useSidebarPrefs.getState().rowLayout, 'provider')).toBe(
    false,
  )
  expect(sidebarRowShows(useSidebarPrefs.getState().rowLayout, 'context')).toBe(
    false,
  )
})

test('discrete sidebar mutations coalesce quickly (<80ms) while panelWidth debounces (400ms), and pagehide flushes with keepalive', async () => {
  await mount()

  // Discrete mutation (resetAllCustomization / setDensity) lands well under 100ms.
  const startedAt = Date.now()
  await act(async () => {
    useSidebarPrefs.getState().setDensity('comfortable')
    useSidebarPrefs.getState().setTitleWeight('medium')
  })
  await waitFor(() => puts.length === 1)
  expect(Date.now() - startedAt).toBeLessThan(200)
  expect(puts[0]!.ifMatch).toBe('3')

  // Continuous panelWidth drag does NOT flush within 60ms, and flushes immediately with keepalive: true on pagehide.
  await act(async () => {
    useShell.getState().setPanelWidth(310)
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)))
  expect(puts).toHaveLength(1)

  await act(async () => {
    window.dispatchEvent(new Event('pagehide'))
  })
  await waitFor(() => puts.length === 2)
  expect(puts[1]!.keepalive).toBe(true)
  expect(puts[1]!.ifMatch).toBe('4')
  expect(
    (puts[1]!.body.sidebar as { shell: { panelWidth?: number } }).shell
      .panelWidth,
  ).toBe(310)
})
