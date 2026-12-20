// SOURCING: none — bun:test over happy-dom, the CRM's in-memory register (components/crm/fixture) behind window.fetch, installFakeTheorem for the Files search, the template application route and documents. One test per acceptance ID: NP-TMPL-01, NP-TMPL-03, NP-MODEL-02
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import * as A from '@automerge/automerge'
import { act } from 'react'
import { cleanup, click, waitFor } from '../../../../test/blocks/render'
import {
  createFixtureServer,
  fixtureFetch,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { ObjectLibrary } from '@/components/objects/object-library'
import { ObjectPage } from '@/components/objects/object-page'
import type { ObjectEntry } from '@/lib/objects/library'
import { encodeNote } from '@/lib/theorem/note-canonical'
import { seedPage } from '@/lib/sync/automerge/test-pages'
import {
  saveAsTemplate,
  withTemplateFor,
} from '@/lib/theorem/notes-index/templates'
import { installFakeTheorem } from '@/stories/fake-theorem'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NewFromTemplate } from './template-picker'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const SIZES = {
  clientWidth: 1024,
  clientHeight: 900,
  offsetWidth: 1024,
  offsetHeight: 900,
} as const
const realSizes = Object.keys(SIZES).map(
  (key) =>
    [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)] as const,
)
const realObserver = window.ResizeObserver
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
afterAll(() => {
  page.setURL('about:blank')
  for (const [key, descriptor] of realSizes)
    if (descriptor)
      Object.defineProperty(HTMLElement.prototype, key, descriptor)
    else
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  window.ResizeObserver = realObserver
})

let server: ReturnType<typeof createFixtureServer>
const realFetch = window.fetch
let restore: (() => void) | undefined
beforeEach(() => {
  server = createFixtureServer()
  window.fetch = fixtureFetch(server)
})
afterEach(async () => {
  await cleanup()
  restore?.()
  restore = undefined
  window.fetch = realFetch
})

const applications: Array<{ id: string; body: Record<string, unknown> }> = []
const templatesRoutes = {
  'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
  'GET /api/files/v1/search': () => ({
    hits: [
      { entryId: 'doc:tpl-1', title: 'Intro call', path: 'Intro call.md' },
    ],
  }),
  'POST /api/schema/v1/templates/:id/applications': async (
    p: Record<string, string>,
    request: Request,
  ) => {
    applications.push({ id: p.id!, body: (await request.json()) as never })
    return { object_id: 'person:new-1', id: 'person:new-1', class: 'person' }
  },
}
const personType = () =>
  server.state.types.find((t) => t.object_type_id === FIXTURE_TYPE.person)!

test('NP-TMPL-01: a class with templates offers them on create, and applying one posts the class and title to the schema register', async () => {
  applications.length = 0
  restore = installFakeTheorem(templatesRoutes)
  const view = await mountAt('/', () => <NewFromTemplate type={personType()} />)
  await click(
    await waitFor(() =>
      view.container.querySelector<HTMLElement>(
        '[aria-label="New person from a template"]',
      ),
    ),
  )
  await click(
    await waitFor(() =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (i) => i.textContent === 'Intro call',
      ),
    ),
  )
  await waitFor(() => applications.length > 0)
  expect(applications[0]).toEqual({
    id: 'tpl-1',
    body: {
      class: 'Person',
      title: 'Untitled person',
      values: {},
      // Minutes east of UTC as the JSON body carries them, so never -0.
      utcOffsetMinutes: 0 - new Date().getTimezoneOffset(),
    },
  })
})

test('NP-TMPL-01: a class default template makes the plain New button start from it', async () => {
  applications.length = 0
  restore = installFakeTheorem(templatesRoutes)
  ;(personType() as unknown as { default_template: string }).default_template =
    'tpl-1'
  const view = await mountAt('/', () => (
    <ObjectLibrary scope={`class:${FIXTURE_TYPE.person}`} />
  ))
  await click(
    await waitFor(() =>
      view.container.querySelector<HTMLElement>('[aria-label="New person"]'),
    ),
  )
  await waitFor(() => applications.length > 0)
  expect(applications[0]!.id).toBe('tpl-1')
  expect(applications[0]!.body.class).toBe('Person')
})

// Known failure until pages carry document properties: a new note is a page, and a page has no
// frontmatter to keep `template_for` in (asked of the backend owner, 2026-12-16). `test.failing` turns
// red when it passes, so the gap cannot close unnoticed.
test.failing(
  'NP-TMPL-03: Save as template copies a note with template_for, and a record with the same value, leaving the source alone',
  async () => {
    expect(withTemplateFor('# Call\n', 'Person')).toBe(
      '---\ntemplate_for: Person\n---\n# Call\n',
    )
    expect(
      withTemplateFor('---\ntags: a\ntemplate_for: Old\n---\nbody', 'Person'),
    ).toBe('---\ntags: a\ntemplate_for: Person\n---\nbody')

    const created: string[] = []
    restore = installFakeTheorem({
      'GET /api/chat/v1/bootstrap': () => ({
        csrfToken: 'csrf',
        tenantId: 't',
      }),
      // A new note is a page, built against the native block registration.
      'GET /api/documents/v2/blocks': () => registrationJson,
      'GET /api/documents/v2/documents/:id': () => ({
        summary: {
          documentId: 'doc:src',
          title: 'Call',
          documentKind: 'authored',
          readOnly: false,
          origin: { kind: 'user_authored' },
          revision: { position: 1, contentDigest: 'sha256:1' },
          schema: 'theorem-document/2',
        },
        canonical: {
          placement: 'inline',
          bytesBase64: btoa(
            Array.from(encodeNote('# Call\n'), (b) =>
              String.fromCharCode(b),
            ).join(''),
          ),
          size: 1,
          digest: 'sha256:x',
        },
        markdownProjection: '# Call\n',
      }),
      'POST /api/documents/v2/documents': async (_p, request) => {
        const body = (await request.json()) as {
          body: { markdownProjection: string }
        }
        created.push(body.body.markdownProjection)
        return {
          document: {
            documentId: 'doc:copy',
            title: 'Call',
            revision: { position: 1, contentDigest: 'sha256:2' },
            origin: { kind: 'user_authored' },
          },
        }
      },
    })
    const note = {
      documentId: 'doc:src',
      cls: { native: 'page', label: 'Page', type: { name_singular: 'Page' } },
    } as unknown as ObjectEntry
    expect(await saveAsTemplate(note)).toBe('doc:copy')
    expect(created[0]).toContain('template_for: Page')

    // A record: create_one with template_for = its class.
    const type = personType()
    const record = {
      cls: { type, label: 'Person' },
      record: { id: 'p1', values: { name: 'Noor' }, relations: {} },
    } as unknown as ObjectEntry
    await saveAsTemplate(record)
    const made = server.state.verbs
      .filter((v) => v.verb === 'create_one')
      .at(-1)!
    expect(made.input).toMatchObject({ name: 'Noor', template_for: 'Person' })
  },
)

test('NP-MODEL-02: a record whose class has a document field shows that document in the note editor on its page', async () => {
  const fetched: string[] = []
  const note = '# Visit notes\n\nBring the glaze samples.\n'
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/blocks': () => registrationJson,
    'GET /api/documents/v2/documents/:id': (p) => {
      fetched.push(p.id!)
      return {
        summary: {
          documentId: p.id,
          title: 'Visit notes',
          documentKind: 'authored',
          readOnly: false,
          origin: { kind: 'user_authored' },
          revision: { position: 1, contentDigest: 'sha256:1' },
          schema: 'theorem-document/2',
        },
        canonical: {
          placement: 'inline',
          bytesBase64: btoa(
            Array.from(
              A.save(seedPage('p1', 'Bring the glaze samples.')),
              (b) => String.fromCharCode(b),
            ).join(''),
          ),
          size: 1,
          digest: 'sha256:x',
        },
        markdownProjection: note,
      }
    },
  })
  const type = personType()
  type.fields.push({
    key: 'body',
    label: 'Body',
    field_type: { kind: 'document' } as never,
    required: false,
    system: false,
  })
  server.handle({
    query: 'mutation { invokeRecordVerb }',
    variables: {
      objectTypeId: FIXTURE_TYPE.person,
      verb: 'create_one',
      input: { name: 'Rosa Vega', body: 'doc:visit-1' },
    },
  })
  const row = server.state.nodes.find((n) => n.properties.name === 'Rosa Vega')!
  const view = await mountAt('/', () => (
    <ObjectPage objectRef={`record:Person/${row.id}`} />
  ))
  await waitFor(() => fetched.length > 0)
  await act(async () => new Promise((r) => setTimeout(r, 300)))
  expect(
    view.container.querySelector('section[aria-label="Page"]'),
  ).toBeTruthy()
  // The document opens as the page it is, in the Notes page editor. (Its blocks are drawn by that editor's
  // own sync, which page/note-page-editor.test.tsx runs against a pages server; this harness has none.)
  await waitFor(
    () =>
      view.container.querySelector(
        'section[aria-label="Page"] [data-note-page="true"]',
      ),
    20_000,
  )
}, 40_000)
