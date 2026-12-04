// SOURCING: bun:test mounting the query views in the CRM's router harness (components/crm/test-harness) with window.fetch as the in-memory register fixture (components/crm/fixture); a wrapper answers only what Theorem's Data door would (dataViews, dataView with run, upsertDataView) and records each document sent, as no Theorem is running. The Collection and Query classes are added to the fixture's types as the register declares them. Synthetic records only. NP-QUERY-03, 04, 06, 11
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../../test/blocks/render'
import {
  createFixtureServer,
  fixtureFetch,
  fixtureTypes,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import type { ObjectEntry } from '@/lib/objects/library'
import { objectClass } from '@/lib/objects/classes'
import { dataViewSpec, queryFromSpec } from '@/lib/objects/views'
import type { LibraryQuery } from '@/lib/objects/views'
import { parseEmbed } from '@/lib/theorem/embeds'
import { rendererFor } from '@/components/notes/blocks/registry'
import type { NoteTools } from '@/components/notes/note-tools'
import { DescribeQueryForm, describeRequest } from './describe-query'
import {
  HostObjectContext,
  QUERY_BLOCK,
  QueryBlock,
  QueryPickerHost,
  registerQueryBlock,
} from './query-block'
import { QueryPanel } from './query-page'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

type Body = { query?: string; variables?: Record<string, unknown> }
let server: ReturnType<typeof createFixtureServer>
let sent: Body[] = []
let savedViews: unknown[] = []
let runAnswer: unknown = { records: [] }
const realFetch = window.fetch

const library = (extra: Partial<LibraryQuery> = {}): LibraryQuery => ({
  scope: 'all',
  classes: [],
  search: '',
  sort: 'updated',
  layout: 'table',
  ...extra,
})
const savedView = (id: string, title: string, query: LibraryQuery) => ({
  id,
  fields: {
    view_id: id,
    title,
    query: { ...dataViewSpec(query), 'theorem.notes.library': query },
  },
})

const wrapped = (inner: typeof fetch): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname !== '/graphql') return inner(input, init)
    const raw =
      input instanceof Request
        ? await input.clone().text()
        : String(init?.body ?? '{}')
    const body = JSON.parse(raw) as Body
    sent.push(body)
    if (body.query?.includes('dataViews('))
      return Response.json({ data: { dataViews: { records: savedViews } } })
    if (body.query?.includes('dataView('))
      return Response.json({ data: { dataView: runAnswer } })
    return inner(input, init)
  }) as typeof fetch

/** A Collection and a Query class beside the fixture's own, as the register declares them. */
function declareClasses() {
  const [template] = fixtureTypes()
  const declare = (name: string, role: string | undefined, keys: string[]) => ({
    ...template!,
    object_type_id: `type:${name.toLowerCase()}`,
    name_singular: name.toLowerCase(),
    name_plural: `${name.toLowerCase()}s`,
    label_singular: name,
    label_plural: `${name}s`,
    node_label: name,
    label_identifier_field: keys[0]!,
    fields: keys.map((key) => ({
      ...template!.fields[0]!,
      key,
      label: key,
      field_type: { kind: 'text' as const },
    })),
    extensions: {
      'theorem.notes': { standard: true, ...(role ? { role } : {}) },
    },
  })
  server.state.types.push(
    declare('Collection', 'collection', ['name', 'members', 'purpose']),
    declare('Query', undefined, ['name', 'data_view_id']),
  )
}

beforeEach(() => {
  server = createFixtureServer()
  sent = []
  savedViews = []
  runAnswer = { records: [] }
  declareClasses()
  window.fetch = wrapped(fixtureFetch(server))
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

const BOOKS = savedView(
  'q-books',
  'Reading list',
  library({
    sources: [{ class: 'Book' }, { class: 'Page' }, { blocks: true }],
    visible: ['pages'],
    formulas: [{ name: 'weeks', formula: 'pages / 30' }],
    summaries: [{ column: 'weeks', fn: 'sum' }],
  }),
)
const ANSWER = {
  records: [
    {
      id: 'b1',
      class: 'Book',
      title: 'Piranesi',
      fields: { pages: 272 },
      computed: { weeks: 9 },
    },
    {
      kind: 'block',
      entry_id: 'doc-1',
      block_id: 'blk-1',
      text: 'The tide came in at night',
      heading_path: 'Journal > November',
    },
  ],
  summaries: [{ column: 'weeks', fn: 'sum', value: 9 }],
}

describe('NP-QUERY-04: a query over all classes and blocks', () => {
  test('the spec names every source, and a saved dataView of that shape opens as a library view', () => {
    const query = BOOKS.fields.query as Record<string, unknown>
    expect(query.sources).toEqual([
      { class: 'Book' },
      { class: 'Page' },
      { blocks: true },
    ])
    expect(query.columns).toEqual([
      'pages',
      { formula: 'pages / 30', name: 'weeks' },
    ])
    expect(queryFromSpec(query)).toMatchObject({
      sources: [{ class: 'Book' }, { class: 'Page' }, { blocks: true }],
      formulas: [{ name: 'weeks', formula: 'pages / 30' }],
    })
  })

  test('record rows and block rows are drawn together, a block with the headings above it', async () => {
    savedViews = [BOOKS]
    runAnswer = ANSWER
    const view = await mountAt('/', () => (
      <QueryBlock embed={{ kind: 'query', id: 'q-books', v: 1 }} />
    ))
    await waitFor(() => view.container.textContent.includes('Piranesi'))
    const rows = [...view.container.querySelectorAll('tbody tr')]
    expect(rows.map((r) => r.getAttribute('data-row-kind'))).toEqual([
      'record',
      'block',
    ])
    expect(rows[1]!.textContent).toContain('The tide came in at night')
    expect(rows[1]!.textContent).toContain('Journal > November')
  })
})

describe('NP-QUERY-08: the footer in an embedded query', () => {
  test('shows the computed column and the figure Theorem returned', async () => {
    savedViews = [BOOKS]
    runAnswer = ANSWER
    const view = await mountAt('/', () => (
      <QueryBlock embed={{ kind: 'query', id: 'q-books' }} />
    ))
    await waitFor(() => view.container.querySelector('tfoot'))
    expect(
      view.container.querySelector('tbody [data-column="weeks"]')!.textContent,
    ).toBe('9')
    expect(
      view.container.querySelector('tfoot [data-summary="weeks"]')!.textContent,
    ).toBe('Sum 9')
  })
})

describe('NP-QUERY-06: this object', () => {
  test('a block passes the object it sits in as `this`, and a query run elsewhere passes none', async () => {
    savedViews = [BOOKS]
    runAnswer = ANSWER
    const run = () =>
      sent.filter((b) => b.query?.includes('dataView(')).map((b) => b.variables)
    const inside = await mountAt('/', () => (
      <HostObjectContext.Provider value="record:project/p1">
        <QueryBlock embed={{ kind: 'query', id: 'q-books' }} />
      </HostObjectContext.Provider>
    ))
    await waitFor(() => inside.container.textContent.includes('Piranesi'))
    expect(run().at(-1)).toMatchObject({
      id: 'q-books',
      this: 'record:project/p1',
    })
    await cleanup()
    sent = []
    const alone = await mountAt('/', () => (
      <QueryBlock embed={{ kind: 'query', id: 'q-books' }} />
    ))
    await waitFor(() => alone.container.textContent.includes('Piranesi'))
    expect(run().at(-1)).toMatchObject({ id: 'q-books', this: null })
  })
})

describe('NP-QUERY-03: a saved query is an object', () => {
  test('it embeds in a note: the block is installed, drawn by the fence, and inserted from a picker of saved queries', async () => {
    const off = registerQueryBlock()
    try {
      expect(rendererFor('query')).toBe(QueryBlock)
      savedViews = [BOOKS, savedView('q-2', 'Open tasks', library())]
      const inserted: string[] = []
      const tools = {
        insertMarkdown: (markdown: string) => inserted.push(markdown),
      } as unknown as NoteTools
      const view = await mountAt('/', () => <QueryPickerHost />)
      await act(async () => QUERY_BLOCK.insert(tools))
      await click(
        await waitFor(() => document.querySelector('[role="option"]')),
      )
      // Opened on the first saved query.
      const fence = inserted[0]!
      const embed = parseEmbed(fence.split('\n')[1]!)
      expect(embed).toMatchObject({
        kind: 'query',
        id: 'q-books',
        title: 'Reading list',
      })
      expect(embed!.block).toBeTruthy()
      void view
    } finally {
      off()
    }
  })

  test('Pin puts the Query object in Favorites, made the first time, and the results show on its page', async () => {
    savedViews = [BOOKS]
    runAnswer = ANSWER
    const queryType = server.state.types.find(
      (t) => t.name_singular === 'query',
    )!
    const entry: ObjectEntry = {
      ref: 'record:query/qq1',
      cls: objectClass(queryType),
      title: 'Reading list',
      record: {
        id: 'qq1',
        values: { name: 'Reading list', data_view_id: 'q-books' },
        relations: {},
      },
      origin: 'unknown',
    }
    const view = await mountAt('/', () => <QueryPanel entry={entry} />)
    await waitFor(() => view.container.textContent.includes('Piranesi'))
    const pin = await waitFor(() => buttonNamed(view.container, 'Pin'))
    await click(pin)
    await waitFor(() =>
      server.state.verbs.some(
        (v) => v.verb === 'create_one' && v.input.purpose === 'favorites',
      ),
    )
    expect(
      server.state.verbs.find((v) => v.verb === 'create_one')!.input.members,
    ).toEqual(['record:query/qq1'])
  })
})

describe('NP-QUERY-11: describe a query in words', () => {
  test('the words go to the agent as a request, naming the query when one is being changed, and no model is called here', async () => {
    const asked: string[] = []
    const fetched = mock(realFetch)
    window.fetch = fetched as unknown as typeof fetch
    const view = await mountAt('/', () => (
      <DescribeQueryForm
        query={{ id: 'q-books', title: 'Reading list' }}
        onSend={(text) => void asked.push(text)}
      />
    ))
    const field = await waitFor(() =>
      view.container.querySelector<HTMLTextAreaElement>('textarea'),
    )
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(field, 'only the ones I have not finished')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(buttonNamed(view.container, 'Ask Theorem')!)
    expect(asked).toEqual([
      describeRequest('only the ones I have not finished', {
        id: 'q-books',
        title: 'Reading list',
      }),
    ])
    expect(asked[0]).toContain('q-books')
    expect(describeRequest('books by year')).toBe(
      'Make a query in Notes: books by year',
    )
    // Nothing left the page: the request is the chat's to send.
    expect(fetched).not.toHaveBeenCalled()
  })
})
