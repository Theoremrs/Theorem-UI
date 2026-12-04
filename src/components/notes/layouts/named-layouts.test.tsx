// SOURCING: bun:test mounting NamedLayouts with React into happy-dom (test/blocks/render) as the shell mounts it, the Notes command registry the palette reads, a minimal stand-in for dockview's DockviewApi, and installFakeTheorem answering the layouts/workspace route as one revisioned document. NP-NAV-05
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../../test/blocks/render'
import type { DockviewApi } from 'dockview-react'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { useNotesCommands } from '../commands/registry'
import { useNotesWorkspace, useWorkspaceDoc } from '../notes-workspace-state'
import { NamedLayouts } from './named-layouts'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let restore = () => {}
let remote: Record<string, unknown> & { revision: number }

/** Two panes, a and b; the arrangement is whichever of them is open. */
function fakeApi(open: string[]) {
  let panes = [...open]
  return {
    get panels() {
      return panes.map((id) => ({ id }))
    },
    toJSON: () => ({ panes: [...panes] }),
    fromJSON: (layout: { panes: string[] }) => {
      panes = [...layout.panes]
    },
    clear: () => {
      panes = []
    },
    set: (next: string[]) => {
      panes = [...next]
    },
  }
}

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/layouts/workspace': () => remote,
    'PUT /api/documents/v2/layouts/workspace': async (_p, request) => {
      const body = (await request.json()) as Record<string, unknown>
      remote = { ...body, revision: remote.revision + 1 }
      return remote
    },
  })
})
afterAll(async () => {
  await cleanup()
  restore()
  page.setURL('about:blank')
  useNotesWorkspace.setState({ api: undefined })
})
beforeEach(async () => {
  await cleanup()
  remote = {
    revision: 0,
    active: 'default',
    layouts: {},
    preferences: {},
    history: [],
  }
  localStorage.clear()
  useWorkspaceDoc.setState({ doc: undefined })
  useNotesWorkspace.setState({ api: undefined })
})

const command = (label: string) =>
  [...useNotesCommands.getState().commands.values()].find(
    (entry) => entry.label === label,
  )
const settle = () => act(() => new Promise((done) => setTimeout(done, 50)))

test('Save layout as… names the arrangement and Open layout brings it back', async () => {
  // The arrangement the workspace has been keeping as the default one.
  remote.layouts = { default: { dockview: { panes: ['d'] }, views: {} } }
  const api = fakeApi(['a', 'b'])
  useNotesWorkspace.setState({ api: api as unknown as DockviewApi })
  await render(<NamedLayouts />)

  await act(async () => void command('Save layout as…')!.run({} as never))
  const name = await waitFor(() =>
    document.querySelector<HTMLInputElement>('[aria-label="Layout name"]'),
  )
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(name, 'Writing')
    name.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click(buttonNamed(document.body, 'Save')!)
  await settle()
  expect(useWorkspaceDoc.getState().doc?.active).toBe('Writing')
  expect(Object.keys(useWorkspaceDoc.getState().doc!.layouts)).toContain(
    'Writing',
  )
  // The layout on screen has no Open command of its own.
  expect(command('Open layout: Writing')).toBeUndefined()

  // Back to the default arrangement, rearranged, and then to Writing again.
  await act(async () => void command('Open layout: Default')!.run({} as never))
  await settle()
  expect(useWorkspaceDoc.getState().doc?.active).toBe('default')
  expect(api.panels.map((panel) => panel.id)).toEqual(['d'])
  api.set(['c'])
  await act(async () => void command('Open layout: Writing')!.run({} as never))
  await settle()
  expect(useWorkspaceDoc.getState().doc?.active).toBe('Writing')
  expect(api.panels.map((panel) => panel.id)).toEqual(['a', 'b'])
  expect(remote.active).toBe('Writing')
  // The default arrangement was kept as it was left.
  const layouts = remote.layouts as Record<string, { dockview: unknown }>
  expect(layouts.default?.dockview).toEqual({ panes: ['c'] })
})

test('the commands do nothing without a Notes workspace on screen', async () => {
  await render(<NamedLayouts />)
  expect(command('Save layout as…')!.run({} as never)).toBe(false)
  expect(document.querySelector('[aria-label="Layout name"]')).toBeNull()
})
