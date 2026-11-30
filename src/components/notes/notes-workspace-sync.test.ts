// SOURCING: bun:test over the workspace state's own save, switch and restore, a minimal stand-in for dockview's DockviewApi, and installFakeTheorem answering the layouts/workspace route as one revisioned document that two devices share. NP-NAV-05
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { DockviewComponent } from 'dockview-core'
import type { DockviewApi } from 'dockview-react'
import { installFakeTheorem } from '@/stories/fake-theorem'
import {
  REVISION_KEY,
  flushWorkspace,
  notePaneId,
  openInFocus,
  restoreWorkspace,
  saveLayoutAs,
  switchLayout,
  useNotesWorkspace,
  useWorkspaceDoc,
} from './notes-workspace-state'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let restore = () => {}
let remote: Record<string, unknown> & { revision: number }
let puts = 0

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/layouts/workspace': () => remote,
    'PUT /api/documents/v2/layouts/workspace': async (_p, request) => {
      const match = Number(request.headers.get('If-Match'))
      if (match !== remote.revision) return new Response('{}', { status: 412 })
      const body = (await request.json()) as Record<string, unknown>
      puts++
      remote = {
        revision: remote.revision + 1,
        active: body.active,
        layouts: body.layouts,
        preferences: body.preferences,
        history: body.history,
      }
      return remote
    },
  })
})
afterAll(() => {
  restore()
  page.setURL('about:blank')
  // Later files open panes through the real workspace, not this file's stand-in.
  useNotesWorkspace.setState({ api: undefined })
})
beforeEach(() => {
  remote = {
    revision: 0,
    active: 'default',
    layouts: {},
    preferences: {},
    history: [],
  }
  puts = 0
  localStorage.clear()
  useWorkspaceDoc.setState({ doc: undefined })
})

/** Just enough of dockview for the state to save and show an arrangement. */
const fakeApi = (initial: unknown) => {
  const shown: unknown[] = []
  let current = initial
  const api = {
    panels: [{ id: 'note:a', params: { scroll: 40 } }],
    toJSON: () => current,
    fromJSON: (json: unknown) => {
      current = json
      shown.push(json)
    },
    clear: () => {
      current = { grid: 'empty' }
      shown.push(current)
    },
  } as unknown as DockviewApi
  return { api, shown }
}

test('NP-NAV-05: a layout saved as a name on one device is restored on another, with its view state', async () => {
  const one = fakeApi({ grid: 'one split' })
  useNotesWorkspace.setState({ api: one.api })
  await restoreWorkspace(one.api)
  await saveLayoutAs('writing')
  await flushWorkspace()
  expect(puts).toBeGreaterThan(0)
  expect(remote.active).toBe('writing')
  const saved = (
    remote.layouts as Record<string, { dockview: unknown; views: unknown }>
  ).writing!
  expect(saved.dockview).toEqual({ grid: 'one split' })
  expect(saved.views).toEqual({ 'note:a': { scroll: 40 } })

  // Another device: nothing seen yet.
  localStorage.removeItem(REVISION_KEY)
  useWorkspaceDoc.setState({ doc: undefined })
  const two = fakeApi({ grid: 'blank' })
  await restoreWorkspace(two.api)
  expect(two.shown).toEqual([{ grid: 'one split' }])
  expect(useWorkspaceDoc.getState().doc?.active).toBe('writing')
})

/** A real dockview, so a restored arrangement and what opened meanwhile are real panes. */
function dock(): DockviewApi {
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
  docks.push(component)
  return component.api
}
const docks: DockviewComponent[] = []
afterEach(() => {
  for (const component of docks.splice(0)) component.dispose()
})

test('NP-NAV-05: what opens while the saved arrangement is read stays open once it shows', async () => {
  const saved = dock()
  openInFocus(saved, 'doc-saved')
  remote = {
    revision: 3,
    active: 'default',
    layouts: { default: { dockview: saved.toJSON(), views: {} } },
    preferences: {},
    history: [],
  }
  // A new device: the route's note opens before Theorem's arrangement arrives.
  const api = dock()
  const restoring = restoreWorkspace(api)
  openInFocus(api, 'doc-route')
  await restoring
  expect(api.panels.map((p) => p.id).sort()).toEqual([
    notePaneId('doc-route'),
    notePaneId('doc-saved'),
  ])
  expect(api.activePanel?.id).toBe(notePaneId('doc-route'))
})

test('NP-NAV-05: switching to a named layout keeps the one it leaves and shows the other', async () => {
  const one = fakeApi({ grid: 'A' })
  useNotesWorkspace.setState({ api: one.api })
  await restoreWorkspace(one.api)
  await saveLayoutAs('first')
  const next = fakeApi({ grid: 'B' })
  useNotesWorkspace.setState({ api: next.api })
  await restoreWorkspace(next.api)
  await saveLayoutAs('second')
  await switchLayout('first')
  await flushWorkspace()
  expect(remote.active).toBe('first')
  expect(Object.keys(remote.layouts as object).sort()).toEqual([
    'first',
    'second',
  ])
})
