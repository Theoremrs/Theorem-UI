// SOURCING: bun:test mounting the real ObjectPage in the CRM's router harness over the in-memory register fixture, with installFakeTheorem answering the Documents v2 create and the block registration. A record's body is a page its `document` field names: none is made until someone starts writing.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import {
  createFixtureServer,
  fixtureFetch,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { installFakeTheorem } from '@/stories/fake-theorem'
import registrationJson from '../../../packages/document-engine/fixtures/blocks-registration.json'
import { ObjectPage } from './object-page'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

let server: ReturnType<typeof createFixtureServer>
let restore: (() => void) | undefined
const realFetch = window.fetch
beforeEach(() => {
  server = createFixtureServer()
  const { handle } = server
  // Theorem takes a write that names no revision; the CRM's fixture does not.
  server.handle = (body) => {
    const { input } = body.variables as { input?: Record<string, unknown> }
    const node = server.state.nodes.find((n) => n.id === input?.id)
    return handle(
      node
        ? {
            ...body,
            variables: {
              ...body.variables,
              input: { ...input, expected_revision: node.version },
            },
          }
        : body,
    )
  }
  window.fetch = fixtureFetch(server)
})
afterEach(async () => {
  await cleanup()
  restore?.()
  restore = undefined
  window.fetch = realFetch
})

/** Answers note creation with `doc:1`, `doc:2`…; the first `failures` are refused. */
function serveNotes(failures = 0) {
  const asked = { creates: 0 }
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/blocks': () => registrationJson,
    'POST /api/documents/v2/documents': () => {
      asked.creates += 1
      if (asked.creates <= failures) return new Response('no', { status: 500 })
      return {
        document: {
          documentId: `doc:${asked.creates}`,
          title: 'Untitled note',
          revision: { position: 1, contentDigest: 'sha256:1' },
          origin: { kind: 'user_authored' },
        },
      }
    },
  })
  return asked
}

const personType = () =>
  server.state.types.find((t) => t.object_type_id === FIXTURE_TYPE.person)!

function person(values: Record<string, unknown> = {}) {
  server.handle({
    query: 'mutation { invokeRecordVerb }',
    variables: {
      objectTypeId: FIXTURE_TYPE.person,
      verb: 'create_one',
      input: { name: 'Maren Holt', ...values },
    },
  })
  return server.state.nodes.find((n) => n.properties.name === 'Maren Holt')!
}

const open = (id: string) =>
  mountAt('/', () => (
    <ObjectPage
      objectRef={`record:${personType().name_singular}/${id}`}
      inspector={false}
    />
  ))

const START = 'Start writing…'

test('opening a record makes no page; starting one makes it, gives the class its field and links the record', async () => {
  const asked = serveNotes()
  const row = person()
  const view = await open(row.id)
  const start = await waitFor(() => buttonNamed(view.container, START))
  expect(asked.creates).toBe(0)
  expect(server.state.declares).toHaveLength(0)
  await click(start)
  await waitFor(() => row.properties.body === 'doc:1')
  const declared = server.state.declares[0] as {
    fields: { key: string; field_type: { kind: string } }[]
  }
  expect(declared.fields.find((f) => f.key === 'body')?.field_type.kind).toBe(
    'document',
  )
  await waitFor(() => !buttonNamed(view.container, START))
})

test('a class that has the field is not declared again, and a refused page says why and can be tried again', async () => {
  const asked = serveNotes(1)
  personType().fields.push({
    key: 'body',
    label: 'Body',
    field_type: { kind: 'document' },
    required: false,
    system: false,
  })
  const row = person()
  const view = await open(row.id)
  await click(await waitFor(() => buttonNamed(view.container, START)))
  await waitFor(() => view.container.querySelector('[role="alert"]'))
  expect(row.properties.body).toBeUndefined()
  await click(buttonNamed(view.container, START)!)
  await waitFor(() => row.properties.body === 'doc:2')
  expect(asked.creates).toBe(2)
  expect(server.state.declares).toHaveLength(0)
})

test('long text stays a plain field beside the page', async () => {
  serveNotes()
  const long = personType().fields.find(
    (f) => f.field_type.kind === 'long_text' && !f.system,
  )!
  const row = person({ [long.key]: 'Met at the **fair**' })
  const view = await open(row.id)
  const box = await waitFor(() =>
    view.container.querySelector<HTMLTextAreaElement>(
      `textarea[aria-label="${long.label}"]`,
    ),
  )
  expect(box.value).toBe('Met at the **fair**')
  expect(buttonNamed(view.container, START)).toBeTruthy()
})
