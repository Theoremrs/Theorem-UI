// SOURCING: bun:test mounting the page's meta row in the CRM's router harness (components/crm/test-harness) over the in-memory register fixture (components/crm/fixture), with installFakeTheorem answering Documents and test/workspace's fake vault counting whole-tree Files reads, as notes-panel-selection.test does.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { cleanup, waitFor } from '../../../test/blocks/render'
import { fakeWorkspace } from '../../../test/workspace'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { NotesVaultContext } from '@/lib/theorem/notes-index/paths'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { PageMeta } from './page-context'

const realFetch = window.fetch
let restore = () => {}
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const summary = {
  actors: [],
  collectionIds: [],
  createdPosition: 1,
  documentId: 'doc:1',
  documentKind: 'authored',
  origin: { kind: 'user_authored' },
  projectionDigest: 'sha256:p',
  readOnly: false,
  revision: { position: 1, contentDigest: 'sha256:c' },
  schema: 'theorem-document/2',
  title: 'Plan',
  updatedPosition: 1,
  createdAt: Date.UTC(2026, 11, 1),
  updatedAt: Date.UTC(2026, 11, 2),
}

beforeEach(() => {
  window.fetch = fixtureFetch(createFixtureServer())
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/documents': () => ({ documents: [summary] }),
    'GET /api/documents/v2/documents/:id': () => ({
      schema: 'theorem-document/2',
      summary,
      canonical: { placement: 'inline', bytesBase64: '' },
      markdownProjection: '# Plan\n',
    }),
  })
})
afterEach(async () => {
  restore()
  window.fetch = realFetch
  await cleanup()
})

// files-namespace Notes evidence (2026-12-18): an open note's meta row read
// the vault's whole Files tree and link graph, though it shows only what the
// note is and when it was written.
test("a page's meta row draws without listing the vault", async () => {
  const vault = fakeWorkspace(
    Object.fromEntries(
      Array.from({ length: 40 }, (_, n) => [`Notes/Other ${n}.md`, 'x']),
    ),
  )
  await mountAt('/', () => (
    <NotesVaultContext.Provider value={vault.client}>
      <PageMeta documentId="doc:1" />
    </NotesVaultContext.Provider>
  ))
  const row = await waitFor(() => document.querySelector('[data-page-meta]'))
  expect(row.textContent).toContain('Edited')
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(vault.treeReads()).toBe(0)
})
