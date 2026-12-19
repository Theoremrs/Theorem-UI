// SOURCING: bun:test mounting the real NotesWorkspace, so dockview-react itself decides which tool's tab is in front, in the CRM's router harness (components/crm/test-harness) over the register fixture and the Documents fake (blocks/fake-vault). Two stand-in tools are installed through the registry in place of the shipped ones, each counting its mounts, which is when a tool's loaders run.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act, useEffect } from 'react'
import { cleanup, waitFor } from '../../../test/blocks/render'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { useInspector } from '@/components/objects/object-inspector'
import { fakeVault } from './blocks/fake-vault'
import { NotesWorkspace } from './notes-workspace'
import { openInFocus, useNotesWorkspace } from './notes-workspace-state'
import { registerNotesTool, toolPaneId, useNotesTools } from './notes-tools'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch
const shipped = useNotesTools.getState().tools
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  useNotesTools.setState({ tools: shipped })
})

/** Installs a tool that records each time it mounts. */
function countingTool(id: string, order: number, mounted: string[]) {
  function Tool() {
    useEffect(() => void mounted.push(id), [])
    return <p>{id} tool</p>
  }
  registerNotesTool({
    id,
    label: id,
    order,
    applies: () => true,
    component: Tool,
  })
}

// files-namespace PLAN.md: the dock keeps every panel rendered, so the tools
// behind the one in front ran their loaders when a note opened, and some of
// those read the whole vault.
test('a tool behind another loads when its tab is first shown, not when a note opens', async () => {
  window.fetch = fixtureFetch(createFixtureServer())
  fakeVault({ a: '# A\n' }).install()
  useNotesTools.setState({ tools: new Map() })
  const mounted: string[] = []
  countingTool('front', 1, mounted)
  countingTool('behind', 2, mounted)
  useInspector.setState({ open: true })

  await mountAt('/', () => <NotesWorkspace />)
  const api = await waitFor(() => useNotesWorkspace.getState().api)
  await act(async () => openInFocus(api, 'a'))
  const behind = await waitFor(() => api.getPanel(toolPaneId('behind')))
  await waitFor(() => mounted.length > 0)
  expect(behind.api.isVisible).toBe(false)
  expect(mounted).toEqual(['front'])

  await act(async () => behind.api.setActive())
  expect(mounted).toEqual(['front', 'behind'])
  await act(async () => api.getPanel(toolPaneId('front'))!.api.setActive())
  expect(mounted).toEqual(['front', 'behind'])
})
