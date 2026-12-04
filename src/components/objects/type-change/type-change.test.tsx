// SOURCING: bun:test mounting the Change type and Merge into dialogs in the CRM's router harness (components/crm/test-harness) over the in-memory register fixture (components/crm/fixture); window.fetch wraps fixtureFetch only to record the one aliased batch mutation, as no Theorem is running. Synthetic records only. NP-TYPE-01, NP-TYPE-02
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { act } from 'react'
import { cleanup, click, waitFor } from '../../../../test/blocks/render'
import {
  createFixtureServer,
  fixtureFetch,
  fixtureTypes,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { objectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { TypeChangeDialogs, useTypeChange } from './type-change'
import { planChangeType, planMerge, suggestMap } from './plan'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

type Body = { query?: string; variables?: Record<string, unknown> }
let server: ReturnType<typeof createFixtureServer>
let batches: Record<string, unknown>[] = []
const realFetch = window.fetch

/** The fixture, with a batch mutation recorded and answered. */
const recording = (inner: typeof fetch): typeof fetch =>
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
    if (body.query?.startsWith('mutation Batch(')) {
      batches.push(body.variables ?? {})
      const data: Record<string, unknown> = {}
      for (let i = 0; body.variables?.[`t${i}`] !== undefined; i++)
        data[`r${i}`] = { record: {} }
      return Response.json({ data })
    }
    return inner(input, init)
  }) as typeof fetch

beforeEach(() => {
  server = createFixtureServer()
  batches = []
  window.fetch = recording(fixtureFetch(server))
  useTypeChange.getState().close()
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  localStorage.clear()
})

const entry = (id: string, title: string): ObjectEntry => {
  const type = fixtureTypes().find(
    (t) => t.object_type_id === FIXTURE_TYPE.person,
  )!
  const answer = server.handle({
    query: 'mutation { invokeRecordVerb }',
    variables: {
      objectTypeId: type.object_type_id,
      verb: 'find_one',
      input: { id },
    },
  }) as {
    data: {
      invokeRecordVerb: {
        record: {
          id: string
          values?: Record<string, unknown>
          properties?: Record<string, unknown>
        }
      }
    }
  }
  const raw = answer.data.invokeRecordVerb.record
  return {
    ref: `record:Person/${id}`,
    cls: objectClass(type),
    title,
    record: {
      id: raw.id,
      relations: {},
      values: raw.values ?? raw.properties ?? {},
    },
    origin: 'unknown',
  }
}

const named = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('button')].find(
    (b) => b.textContent.trim() === name,
  )
const select = (label: string) =>
  document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)

test('NP-TYPE-01: the field map suggests by key and label, and the plan keeps the id with a reversible map', () => {
  const field = (key: string, label: string) =>
    ({ key, label }) as Parameters<typeof suggestMap>[0][number]
  const map = suggestMap(
    [field('name', 'Name'), field('phone', 'Phone'), field('note', 'Notes')],
    [
      field('title', 'Name'),
      field('phone', 'Phone number'),
      field('extra', 'X'),
    ],
  )
  expect(map).toEqual({ name: 'title', phone: 'phone' })
  const from = entry('person:noor', 'Noor')
  const to = objectClass(
    fixtureTypes().find((t) => t.object_type_id === FIXTURE_TYPE.organization)!,
  )
  const plan = planChangeType(from, to, { name: 'name', phone: '' })
  expect(plan.calls[0]).toMatchObject({
    typeId: from.cls.id,
    verb: 'change_class',
    input: { id: 'person:noor', to_class: to.id, field_map: { name: 'name' } },
  })
  expect(plan.inverse?.[0]).toMatchObject({
    typeId: to.id,
    verb: 'change_class',
    input: {
      id: 'person:noor',
      to_class: from.cls.id,
      field_map: { name: 'name' },
    },
  })
})

test('NP-TYPE-01: Change type maps the values in a dialog, sends change_class once, and Undo sends the inverse', async () => {
  const noor = entry('person:noor', 'Noor')
  await mountAt('/', () => <TypeChangeDialogs />)
  await act(async () => useTypeChange.getState().open('type', noor))
  const target = await waitFor(() => select('Type'))
  const organization = [...target.options].find(
    (o) => o.textContent === 'Organization',
  )!
  await act(async () => {
    target.value = organization.value
    target.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await waitFor(() => document.querySelector('[aria-label="Field mapping"]'))
  await click(await waitFor(() => named('Change type')))
  await waitFor(() => batches.length === 1)
  const sent = JSON.stringify(batches[0])
  expect(sent).toContain('change_class')
  expect(sent).toContain('person:noor')
  expect(sent).toContain(organization.value)
  await click(await waitFor(() => named('Undo')))
  await waitFor(() => batches.length === 2)
  expect(JSON.stringify(batches[1])).toContain('change_class')
})

test('NP-TYPE-02: Merge into sends merge_records with the kept and the folded object', async () => {
  const noor = entry('person:noor', 'Noor')
  const avery = entry('person:avery', 'Avery')
  expect(planMerge(avery, noor).calls[0]).toMatchObject({
    verb: 'merge_records',
    input: { keep: 'person:avery', other: 'person:noor' },
  })
  await mountAt('/', () => <TypeChangeDialogs />)
  await act(async () => useTypeChange.getState().open('merge', noor))
  const list = await waitFor(() =>
    document.querySelector('ul[aria-label="Objects"]'),
  )
  const keep = await waitFor(() =>
    [...list.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Avery'),
    ),
  )
  await click(keep)
  await click(await waitFor(() => named('Merge')))
  await waitFor(() => batches.length === 1)
  const sent = JSON.stringify(batches[0])
  expect(sent).toContain('merge_records')
  expect(sent).toContain('person:avery')
  expect(sent).toContain('person:noor')
})
