// SOURCING: bun:test mounting the Notes sidebar in the CRM's router harness (components/crm/test-harness) over the in-memory register fixture (components/crm/fixture), with installFakeTheorem answering the Documents list; the selection store and SelectionBar are np-views'. NP-TYPE-06
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { act } from 'react'
import { cleanup, waitFor } from '../../../test/blocks/render'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { useSelection } from '@/components/objects/views/selection'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { NotesPanel } from './notes-panel'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch
let restore = () => {}
const SIZES = {
  clientWidth: 1024,
  clientHeight: 900,
  offsetWidth: 1024,
  offsetHeight: 900,
} as const
class StillObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  for (const [key, value] of Object.entries(SIZES))
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get: () => value,
    })
  window.ResizeObserver = StillObserver
})
afterAll(() => page.setURL('about:blank'))

const summary = (n: number) => ({
  actors: [],
  collectionIds: [],
  createdPosition: n,
  documentId: `doc:${n}`,
  documentKind: 'authored',
  origin: { kind: 'user_authored' },
  projectionDigest: 'sha256:p',
  readOnly: false,
  revision: { position: n, contentDigest: 'sha256:c' },
  schema: 'theorem-document/2',
  title: `Note ${n}`,
  updatedPosition: n,
})

beforeEach(() => {
  useSelection.getState().clear()
  window.fetch = fixtureFetch(createFixtureServer())
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/documents': () => ({
      documents: [summary(3), summary(2), summary(1)],
    }),
  })
})
afterEach(async () => {
  restore()
  window.fetch = realFetch
  await cleanup()
})

test('NP-TYPE-06: Shift-click in the sidebar marks a range and the selection bar offers the bulk actions', async () => {
  await mountAt('/', () => <NotesPanel />)
  const row = (n: number) =>
    waitFor(() =>
      document.querySelector<HTMLElement>(
        `[data-notes-nav] [data-note-id="doc:${n}"] button`,
      ),
    )
  const first = await row(3)
  const last = await row(1)
  // A first Shift-click marks that note; the next marks everything between.
  await act(async () =>
    first.dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true }),
    ),
  )
  await act(async () =>
    last.dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true }),
    ),
  )
  expect([...useSelection.getState().refs].sort()).toEqual([
    'doc:1',
    'doc:2',
    'doc:3',
  ])
  expect(document.querySelectorAll('[data-marked]')).toHaveLength(3)
  await waitFor(() =>
    document.querySelector('[role="toolbar"][aria-label="Selection"]'),
  )
  // With some marked, a plain click unmarks instead of opening.
  await act(async () => (await row(2)).click())
  expect(useSelection.getState().refs.has('doc:2')).toBe(false)
})
