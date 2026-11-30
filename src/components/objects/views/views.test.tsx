// SOURCING: bun:test mounting the Notes library in the CRM's router harness (components/crm/test-harness) with React into happy-dom, over the in-memory register fixture (components/crm/fixture); window.fetch wraps fixtureFetch only to split the one aliased batch mutation into the register's single verbs and to count requests, as no Theorem is running. Synthetic records only. NP-QUERY-01, NP-QUERY-02, NP-QUERY-09, NP-QUERY-10, NP-IO-04, NP-TYPE-03, NP-TYPE-04, NP-TYPE-06, NP-PROP-04
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test'
import { act } from 'react'
import { cleanup, click, render, waitFor } from '../../../../test/blocks/render'
import {
  createFixtureServer,
  fixtureFetch,
  fixtureTypes,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { objectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { ClassEditor } from '../class-editor'
import { ObjectLibrary } from '../object-library'
import { ObjectPage } from '../object-page'
import ViewCalendar, { dayAtPoint } from './view-calendar'
import { copyMarkdown, duplicateEntry } from './duplicate'
import { pageProperties } from './page-properties'
import { useSelection } from './selection'
import { ClassTabs } from './view-tabs'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
// happy-dom lays nothing out: every box is a screen's size, as in a pane.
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
const realRect = HTMLElement.prototype.getBoundingClientRect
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
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1024,
      bottom: 900,
      width: 1024,
      height: 900,
    }) as DOMRect
  window.ResizeObserver = StillObserver
})
afterAll(() => {
  page.setURL('about:blank')
  for (const [key, descriptor] of realSizes)
    if (descriptor)
      Object.defineProperty(HTMLElement.prototype, key, descriptor)
    else
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  HTMLElement.prototype.getBoundingClientRect = realRect
  window.ResizeObserver = realObserver
})

type Body = { query?: string; variables?: Record<string, unknown> }
let server: ReturnType<typeof createFixtureServer>
/** Requests that carried an aliased batch, and every document sent to /graphql. */
let batches = 0
let sent: Body[] = []
let savedViews: unknown[] = []
/** What Theorem answers a query it is asked to run (dataQuery). */
let queryAnswer: unknown = { records: [] }
const realFetch = window.fetch

/** The fixture, with a batch mutation answered by running each of its verbs. */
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
    if (body.query?.includes('dataQuery('))
      return Response.json({ data: { dataQuery: queryAnswer } })
    if (body.query?.includes('dataViews('))
      return Response.json({ data: { dataViews: { records: savedViews } } })
    if (body.query?.startsWith('mutation Batch(')) {
      batches++
      const data: Record<string, unknown> = {}
      const v = body.variables ?? {}
      for (let i = 0; v[`t${i}`] !== undefined; i++) {
        // The CRM fixture names the revision it read; the records path does
        // not send one, so the wrapper supplies the node's current version.
        const args = v[`i${i}`] as Record<string, unknown>
        const node = server.state.nodes.find((n) => n.id === args.id)
        const answer = server.handle({
          query: 'mutation($objectTypeId: String!) { invokeRecordVerb }',
          variables: {
            objectTypeId: v[`t${i}`],
            verb: v[`v${i}`],
            input: node ? { ...args, expected_revision: node.version } : args,
          },
        })
        if ('errors' in answer) return Response.json(answer)
        data[`r${i}`] = answer.data.invokeRecordVerb
      }
      return Response.json({ data })
    }
    return inner(input, init)
  }) as typeof fetch

const verbs = (name: string) =>
  server.state.verbs.filter((v) => v.verb === name)
const seed = (title: string, status: string) =>
  server.handle({
    query: 'mutation { invokeRecordVerb }',
    variables: {
      objectTypeId: FIXTURE_TYPE.commitment,
      verb: 'create_one',
      input: { title, status },
    },
  })

beforeEach(() => {
  server = createFixtureServer()
  batches = 0
  sent = []
  savedViews = []
  queryAnswer = { records: [] }
  useSelection.getState().clear()
  window.localStorage.clear()
  window.sessionStorage.clear()
  seed('Pay the kiln deposit', 'open')
  seed('Book the glaze order', 'done')
  seed('Call Noor back', 'open')
  server.state.verbs.length = 0
  window.fetch = wrapped(fixtureFetch(server))
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  localStorage.clear()
})

const COMMITMENTS = `class:${FIXTURE_TYPE.commitment}`
const text = (view: { container: HTMLElement }) => view.container.textContent
const body = () => document.body
const control = (label: string) =>
  body().querySelector<HTMLElement>(`[aria-label="${label}"]`)
const select = async (label: string, value: string) => {
  const element = await waitFor(() =>
    body().querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`),
  )
  await act(async () => {
    element.value = value
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
const named = (name: string | RegExp, root: ParentNode = document) =>
  [
    ...root.querySelectorAll<HTMLElement>(
      'button, [role^="menuitem"], [role="radio"], [role="tab"]',
    ),
  ].find((b) =>
    typeof name === 'string'
      ? b.textContent.trim() === name
      : name.test(b.textContent),
  )
const typeInto = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
const submit = (form: HTMLFormElement) =>
  act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
const ready = (view: { container: HTMLElement }) =>
  waitFor(() => text(view).includes('Pay the kiln deposit'))

describe('NP-QUERY-01 and NP-QUERY-10: a filter, saved, pre-fills a new object', () => {
  test('narrows by a typed property, is saved in the view, and a new object takes its value', async () => {
    const view = await mountAt('/', () => <ObjectLibrary scope={COMMITMENTS} />)
    await ready(view)
    await click(control('Filter')!)
    await click(await waitFor(() => named('Add filter')))
    await select('Property', 'status')
    await select('Operator', 'is')
    await select('Value', 'open')
    await waitFor(() => !text(view).includes('Book the glaze order'))
    expect(text(view)).toContain('Call Noor back')

    // Saved with the view.
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
    )
    await click(await waitFor(() => named('Views')))
    await click(await waitFor(() => named(/Save this view/)))
    await typeInto(
      await waitFor(() =>
        body().querySelector<HTMLInputElement>('input[aria-label="View name"]'),
      ),
      'Open',
    )
    await submit(await waitFor(() => body().querySelector('form')))
    const saved = await waitFor(() =>
      sent.find((b) => b.query?.includes('upsertDataView')),
    )
    const query = (
      saved.variables!.query as Record<
        string,
        {
          filter: {
            op: string
            items: { field: string; op: string; value: string }[]
          }
        }
      >
    )['theorem.notes.library']!
    expect(query.filter.op).toBe('and')
    expect(query.filter.items[0]).toMatchObject({
      field: 'status',
      op: 'is',
      value: 'open',
    })

    // New from this view takes the class and the filter's value.
    await click(control('New commitment')!)
    await waitFor(() => verbs('create_one').length === 1)
    expect(verbs('create_one')[0]!.input).toMatchObject({ status: 'open' })
  })
})

describe('NP-QUERY-02: grouping', () => {
  test('groups by a choice, reorders the groups, and New in a group fills its value', async () => {
    const view = await mountAt('/', () => <ObjectLibrary scope={COMMITMENTS} />)
    await ready(view)
    await click(control('View options')!)
    await select('Group by', 'status')
    await waitFor(() => view.container.querySelector('[data-group="open"]'))
    const order = () =>
      [...view.container.querySelectorAll('[data-group]')].map((s) =>
        s.getAttribute('data-group'),
      )
    expect(order()).toEqual(['done', 'open'])
    expect(
      view.container.querySelector('[data-group="open"]')!.textContent,
    ).toContain('Call Noor back')
    expect(
      view.container.querySelector('[data-group="done"]')!.textContent,
    ).not.toContain('Call Noor back')

    await click(control('Move open up')!)
    await waitFor(() => order()[0] === 'open')

    await click(control('New in done')!)
    await waitFor(() => verbs('create_one').length === 1)
    expect(verbs('create_one')[0]!.input).toMatchObject({ status: 'done' })
  })
})

describe('NP-QUERY-09 and NP-IO-04: the table and its CSV', () => {
  test('shows the chosen properties as columns and exports one row per result', async () => {
    let csv = ''
    const make = URL.createObjectURL
    URL.createObjectURL = (blob: Blob) => {
      void blob.text().then((t) => (csv = t))
      return 'blob:test'
    }
    // A real click on a blob link would navigate the test page away.
    const realClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = () => {}
    try {
      const view = await mountAt('/', () => (
        <ObjectLibrary scope={COMMITMENTS} />
      ))
      await ready(view)
      await click(await waitFor(() => named('Table')))
      await waitFor(() => view.container.querySelector('table'))
      expect(view.container.querySelector('table')!.textContent).toContain(
        'Pay the kiln deposit',
      )

      // Column settings: tick a property and it becomes a column.
      await click(await waitFor(() => control('View options')))
      await click(await waitFor(() => control('Properties')))
      await click(
        await waitFor(() =>
          [...body().querySelectorAll('label')]
            .find((l) => /Due/.test(l.textContent))
            ?.querySelector('input'),
        ),
      )
      await click(await waitFor(() => named(/Export CSV/)))
      await waitFor(() => csv.length > 0)
      const [header, ...rows] = csv.trim().split('\n')
      expect(header!.startsWith('Title')).toBe(true)
      expect(rows).toHaveLength(4)
      expect(header).toContain('Due')
      expect(csv).toContain('Pay the kiln deposit')
    } finally {
      HTMLAnchorElement.prototype.click = realClick
      URL.createObjectURL = make
    }
  })
})

describe('NP-QUERY-09: manual order', () => {
  test('rows get drag handles, and a row moved by keyboard is kept in the view', async () => {
    const view = await mountAt('/', () => <ObjectLibrary scope={COMMITMENTS} />)
    await ready(view)
    await click(await waitFor(() => named('Table')))
    await click(await waitFor(() => control('View options')))
    await select('Order', 'manual')
    const rows = () =>
      [...view.container.querySelectorAll('tbody tr[data-object-ref]')].map(
        (r) => r.textContent.trim().slice(0, 12),
      )
    const handle = await waitFor(() => control('Drag Pay the kiln deposit'))
    // Rows sit one under another, so the keyboard has somewhere to move to.
    const fixed = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function () {
      const at = [
        ...(this.closest('tbody')?.querySelectorAll('tr') ?? []),
      ].indexOf(this.closest('tr') as HTMLTableRowElement)
      const top = Math.max(at, 0) * 40
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 1024,
        bottom: top + 40,
        width: 1024,
        height: 40,
      } as DOMRect
    }
    try {
      const before = rows()
      handle.focus()
      for (const code of ['Space', 'ArrowDown', 'Space'])
        await act(async () => {
          handle.dispatchEvent(
            new KeyboardEvent('keydown', { code, bubbles: true }),
          )
        })
      await waitFor(() => rows().join() !== before.join())
      expect(rows().indexOf('Pay the kiln')).toBeGreaterThan(
        before.indexOf('Pay the kiln'),
      )
    } finally {
      HTMLElement.prototype.getBoundingClientRect = fixed
    }
  })
})

const idOf = (title: string) =>
  server.state.nodes.find((n) => n.properties?.title === title)?.id as string
const asked = () =>
  sent
    .filter((b) => b.query?.includes('dataQuery('))
    .map((b) => b.variables!.input as Record<string, unknown>)

describe('NP-QUERY-05 and NP-QUERY-06: links, tags and this object', () => {
  test('a filter on what an object links to takes a typed object or this object, and Theorem decides what passes', async () => {
    queryAnswer = { records: [{ id: idOf('Call Noor back') }] }
    const view = await mountAt('/', () => (
      <ObjectLibrary scope={COMMITMENTS} hostRef="record:note/host-1" />
    ))
    await ready(view)
    await click(control('Filter')!)
    await click(await waitFor(() => named('Add filter')))
    await select('Property', 'links')
    await select('Operator', 'links_to')
    await select('Object', 'this')
    // Only what Theorem returned stays.
    await waitFor(() => !text(view).includes('Pay the kiln deposit'))
    expect(text(view)).toContain('Call Noor back')
    expect(text(view)).not.toContain('Book the glaze order')
    const spec = asked().at(-1)!
    expect(spec.filter).toMatchObject({
      items: [{ field: 'links', op: 'links_to', value: { $this: true } }],
    })
    // The host the embedding block passes, which `$this` names.
    expect(spec.this).toBe('record:note/host-1')
  })

  test('has tag takes a tag, nested tags included, and is evaluated by Theorem', async () => {
    queryAnswer = { records: [{ id: idOf('Book the glaze order') }] }
    const view = await mountAt('/', () => <ObjectLibrary scope={COMMITMENTS} />)
    await ready(view)
    await click(control('Filter')!)
    await click(await waitFor(() => named('Add filter')))
    await select('Property', 'tag')
    await select('Operator', 'has_tag')
    await typeInto(
      await waitFor(() =>
        body().querySelector<HTMLInputElement>('input[aria-label="Value"]'),
      ),
      'reading/novel',
    )
    await waitFor(() => !text(view).includes('Call Noor back'))
    expect(text(view)).toContain('Book the glaze order')
    expect(asked().at(-1)!.filter).toMatchObject({
      items: [{ field: 'tag', op: 'has_tag', value: 'reading/novel' }],
    })
  })
})

describe('NP-QUERY-08: formula columns and footer summaries', () => {
  test('are asked of Theorem and drawn as returned, never computed in the browser', async () => {
    queryAnswer = {
      records: [
        { id: idOf('Pay the kiln deposit'), computed: { weeks: 4 } },
        { id: idOf('Book the glaze order'), computed: { weeks: 8 } },
        { id: idOf('Call Noor back'), computed: { weeks: 1 } },
      ],
      summaries: [{ column: 'weeks', fn: 'sum', value: 13 }],
    }
    const view = await mountAt('/', () => <ObjectLibrary scope={COMMITMENTS} />)
    await ready(view)
    await click(await waitFor(() => named('Table')))
    await click(await waitFor(() => control('View options')))
    await typeInto(
      await waitFor(() =>
        body().querySelector<HTMLInputElement>(
          'input[aria-label="Formula name"]',
        ),
      ),
      'weeks',
    )
    await typeInto(control('Formula') as HTMLInputElement, 'pages / 30')
    await click(await waitFor(() => named('Add formula')))
    await select('Summary of', 'weeks')
    await select('Summary', 'sum')
    await click(await waitFor(() => named('Add summary')))

    await waitFor(() =>
      view.container.querySelector('tfoot [data-summary="formula:weeks"]'),
    )
    const cell = (title: string) =>
      view.container
        .querySelector(`tr[data-object-ref$="${idOf(title)}"]`)
        ?.querySelector('[data-column="formula:weeks"]')?.textContent
    expect(cell('Pay the kiln deposit')).toBe('4')
    expect(cell('Book the glaze order')).toBe('8')
    expect(
      view.container.querySelector('tfoot [data-summary="formula:weeks"]')!
        .textContent,
    ).toBe('Sum 13')
    // The spec Theorem was sent: the contract's own shapes.
    const spec = asked().at(-1)!
    expect(spec.columns).toContainEqual({
      formula: 'pages / 30',
      name: 'weeks',
    })
    expect(spec.summaries).toEqual([{ column: 'weeks', fn: 'sum' }])
  })
})

describe('NP-TYPE-06: bulk actions', () => {
  test('set property on a selection is one request with one Undo', async () => {
    const view = await mountAt('/', () => <ObjectLibrary scope={COMMITMENTS} />)
    await ready(view)
    await click(await waitFor(() => named('List')))
    for (const title of ['Pay the kiln deposit', 'Call Noor back'])
      await click(await waitFor(() => control(`Select ${title}`)))
    await click(await waitFor(() => named('Set property')))
    await select('Property', 'status')
    await select('Value', 'dropped')
    await click(await waitFor(() => named('Apply')))
    await waitFor(() => verbs('update_one').length === 2)
    expect(batches).toBe(1)
    expect(verbs('update_one').map((v) => v.input.status)).toEqual([
      'dropped',
      'dropped',
    ])

    await click(await waitFor(() => named('Undo')))
    await waitFor(() => verbs('update_one').length === 4)
    expect(batches).toBe(2)
    expect(
      verbs('update_one')
        .slice(2)
        .map((v) => v.input.status),
    ).toEqual(['open', 'open'])
  })

  test('delete is one request', async () => {
    const view = await mountAt('/', () => <ObjectLibrary scope={COMMITMENTS} />)
    await ready(view)
    await click(await waitFor(() => named('List')))
    for (const title of ['Pay the kiln deposit', 'Call Noor back'])
      await click(await waitFor(() => control(`Select ${title}`)))
    await click(await waitFor(() => named('Delete')))
    await click(await waitFor(() => named('Delete 2')))
    await waitFor(() => verbs('delete_one').length === 2)
    expect(batches).toBe(1)
  })
})

describe('NP-TYPE-03: duplicate', () => {
  const entry = (): ObjectEntry => {
    const type = fixtureTypes().find(
      (t) => t.object_type_id === FIXTURE_TYPE.person,
    )!
    const answer = server.handle({
      query: 'mutation { invokeRecordVerb }',
      variables: {
        objectTypeId: type.object_type_id,
        verb: 'find_one',
        input: { id: 'person:noor' },
      },
    }) as {
      data: {
        invokeRecordVerb: {
          record: {
            id: string
            version: number
            values?: Record<string, unknown>
            properties?: Record<string, unknown>
          }
        }
      }
    }
    const raw = answer.data.invokeRecordVerb.record
    return {
      ref: 'record:Person/person:noor',
      cls: objectClass(type),
      title: 'Noor',
      record: {
        id: raw.id,
        relations: {},
        values: raw.values ?? raw.properties ?? {},
      },
      origin: 'unknown',
    }
  }
  test('a record is made again through create_one with its values, never touching the source', async () => {
    const source = entry()
    await duplicateEntry(source)
    expect(verbs('update_one')).toHaveLength(0)
    expect(verbs('delete_one')).toHaveLength(0)
    const [made] = verbs('create_one')
    expect(made!.input).toMatchObject({ name: 'Noor copy', phone: '555-0100' })
    expect(made!.input.id).toBeUndefined()
  })
  test('a note is copied under a new first line, keeping its frontmatter', () => {
    expect(copyMarkdown('---\ntags: [a]\n---\n# Plan\n\nBody')).toBe(
      '---\ntags: [a]\n---\n# Plan copy\n\nBody',
    )
    expect(copyMarkdown('Just text')).toBe('Just text copy')
  })
})

describe('NP-TYPE-04: a class page with its pinned views', () => {
  const pinnedView = (id: string, title: string, pinnedTo?: string[]) => ({
    id,
    title,
    query: {
      scope: COMMITMENTS,
      classes: [],
      search: '',
      sort: 'updated' as const,
      layout: 'list' as const,
      pinnedTo,
    },
  })
  test('shows All and only the views pinned to the class', async () => {
    const picked: string[] = []
    const mounted = await render(
      <ClassTabs
        classId={FIXTURE_TYPE.commitment}
        views={[
          pinnedView('a', 'Open ones', [FIXTURE_TYPE.commitment]),
          pinnedView('b', 'Elsewhere', ['other']),
        ]}
        active={undefined}
        onAll={() => picked.push('all')}
        onView={(v) => picked.push(v.id)}
      />,
    )
    const tabs = [...mounted.container.querySelectorAll('[role="tab"]')]
    expect(tabs.map((t) => t.textContent)).toEqual(['All', 'Open ones'])
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true')
    await click(tabs[1]!)
    expect(picked).toEqual(['a'])
  })
  test('the library opens on tabs, and a tab applies the view', async () => {
    savedViews = [
      {
        id: 'v1',
        fields: {
          view_id: 'v1',
          title: 'Done ones',
          query: {
            'theorem.notes.library': {
              scope: COMMITMENTS,
              classes: [],
              search: '',
              sort: 'updated',
              layout: 'list',
              pinnedTo: [FIXTURE_TYPE.commitment],
              filter: {
                kind: 'group',
                op: 'and',
                items: [
                  {
                    kind: 'condition',
                    field: 'status',
                    op: 'is',
                    value: 'done',
                  },
                ],
              },
            },
          },
        },
      },
    ]
    const view = await mountAt('/', () => <ObjectLibrary scope={COMMITMENTS} />)
    await ready(view)
    const tabs = await waitFor(() =>
      view.container.querySelector('[role="tablist"]'),
    )
    expect(
      [...tabs.querySelectorAll('[role="tab"]')].map((t) => t.textContent),
    ).toEqual(['All', 'Done ones'])
    await click(await waitFor(() => named('Done ones')))
    await waitFor(() => !text(view).includes('Call Noor back'))
    expect(text(view)).toContain('Book the glaze order')
    await click(named('All')!)
    await waitFor(() => text(view).includes('Call Noor back'))
  })
})

describe('NP-PROP-04: hide when empty', () => {
  test('pageProperties hides empty and hidden properties, and brings the empty ones back', () => {
    const type = fixtureTypes().find(
      (t) => t.object_type_id === FIXTURE_TYPE.person,
    )!
    const withExt = {
      ...type,
      extensions: {
        'theorem.notes': { hideEmpty: true, hiddenFields: ['aliases'] },
      },
    }
    const fields = type.fields.filter((f) => f.field_type.kind !== 'long_text')
    const values = { name: 'Noor', phone: '555-0100' }
    const shown = (expanded: boolean) =>
      pageProperties(withExt, fields, values, expanded)
    expect(shown(false).shown.map((f) => f.key)).toEqual(['name', 'phone'])
    expect(shown(false).held).toBeGreaterThan(0)
    expect(shown(true).shown.map((f) => f.key)).not.toContain('aliases')
    expect(shown(true).shown.map((f) => f.key)).toContain('email')
    expect(pageProperties(type, fields, values, false).shown).toHaveLength(
      fields.length,
    )
  })

  test('the class editor saves the setting and a page folds its properties', async () => {
    const editor = await mountAt('/', () => (
      <ClassEditor classKey={FIXTURE_TYPE.person} />
    ))
    await waitFor(() => text(editor).includes('Empty properties'))
    await click(await waitFor(() => named('Hide when empty')))
    await click(await waitFor(() => named(/^Save/)))
    await waitFor(() => server.state.declares.length === 1)
    const input = server.state.declares[0] as {
      extensions?: Record<string, { hideEmpty?: boolean }>
    }
    expect(input.extensions?.['theorem.notes']?.hideEmpty).toBe(true)
    await cleanup()

    const person = server.state.types.find(
      (t: { object_type_id: string }) =>
        t.object_type_id === FIXTURE_TYPE.person,
    )!
    person.extensions = { 'theorem.notes': { hideEmpty: true } }
    const record = await mountAt('/', () => (
      <ObjectPage objectRef="record:Person/person:noor" />
    ))
    await waitFor(() => text(record).includes('Noor'))
    const toggle = await waitFor(() => control('Hide properties'))
    const section = () => toggle.closest('section')!.textContent
    expect(section()).not.toContain('Also called')
    await click(await waitFor(() => named(/empty$/)))
    await waitFor(() => section().includes('Also called'))
    await click(toggle)
    await waitFor(() => !section().includes('Also called'))
    expect(control('Show properties')).toBeTruthy()
  })
})

describe('NP-QUERY-09: the calendar', () => {
  const entry = (title: string, day: string) =>
    ({
      ref: `record:Task/${title}`,
      title,
      cls: { label: 'Task' },
      record: { id: title, values: { due: day } },
    }) as unknown as ObjectEntry

  test('shows an object on the day its date names, and the day under a point is the drop target', async () => {
    const moves: [string, string][] = []
    const view = await render(
      <ViewCalendar
        entries={[entry('Glaze', '2026-11-20'), entry('Kiln', '2026-11-12')]}
        field="due"
        editable
        onMove={(e, day) => moves.push([e.title, day])}
        onOpen={() => {}}
      />,
    )
    const cell = await waitFor(() =>
      view.container.querySelector('td[data-date="2026-11-20"]'),
    )
    expect(cell.textContent).toContain('Glaze')
    expect(
      view.container.querySelector('td[data-date="2026-11-12"]')!.textContent,
    ).toContain('Kiln')

    // elementsFromPoint is the one thing happy-dom cannot lay out.
    const real = document.elementsFromPoint
    document.elementsFromPoint = () => [cell]
    try {
      expect(dayAtPoint(10, 10)).toBe('2026-11-20')
    } finally {
      document.elementsFromPoint = real
    }
    document.elementsFromPoint = () => []
    expect(dayAtPoint(10, 10)).toBeUndefined()
    document.elementsFromPoint = real
    expect(moves).toEqual([])
  })
})
