// SOURCING: bun:test (spyOn on the api module, restored after each test so
// nothing leaks to other files) with the workspace render harness
// (test/workspace) and its fresh QueryClient. Design amendment 1.2 §4 (W04,
// W05): a record moved on a board is one record, so every view of its class
// shows the move at once and loses it together if Theorem refuses it.
import { afterEach, expect, spyOn, test } from 'bun:test'
import type { QueryClient } from '@tanstack/react-query'
import { act, useState } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import * as api from './api'
import type { DataModel, ObjectType, RecordRow } from './contract'
import { DataModelView } from './data-model'
import { newObjectType } from './schema-edit'
import {
  recordKeys,
  useCreateRecord,
  useDataModel,
  useDeclareObjectType,
  useObservedDataModel,
  useUpdateRecord,
} from './queries'

const restores: Array<() => void> = []
afterEach(() => {
  for (const restore of restores.splice(0)) restore()
  cleanup()
})

const benchmark = {
  object_type_id: 'schema:object-type:t:benchmark',
  node_label: 'Benchmark',
  label_identifier_field: 'name',
  fields: [],
} as unknown as ObjectType

const row = {
  id: 'r1',
  values: { name: 'Run 1', status: 'Planned' },
} as unknown as RecordRow

const prefix = recordKeys.rows('Benchmark')
/** The register's own pages, a library's paged read, and the every-object union's read. */
const keys = {
  register: prefix,
  library: [...prefix, 'find', '', 'updated'],
  union: [...prefix, 'find', '', 'updated', 'depth', 1],
}

type Paged = { pages: Array<{ rows: RecordRow[] }> }
type Flat = { rows: RecordRow[] }

function seed(client: QueryClient) {
  client.setQueryData(keys.register, {
    pages: [{ rows: [row] }],
    pageParams: [undefined],
  })
  client.setQueryData(keys.library, {
    pages: [{ rows: [row], offset: 0, count: 1 }],
    pageParams: [0],
  })
  client.setQueryData(keys.union, { rows: [row], offset: 0, count: 1 })
}

const statusIn = (client: QueryClient, key: readonly unknown[]) => {
  const data = client.getQueryData<Paged | Flat>(key)
  const rows = data && 'pages' in data ? data.pages[0]?.rows : data?.rows
  return rows?.[0]?.values.status
}

test('a board move shows in every cached view of the class, and a refused one leaves them all as they were', async () => {
  let refuse: (error: Error) => void = () => {}
  const spy = spyOn(api, 'updateRecord').mockImplementation(
    () =>
      new Promise((_, reject) => {
        refuse = reject
      }),
  )
  restores.push(() => spy.mockRestore())
  let move: ReturnType<typeof useUpdateRecord>['mutate'] = () => {}
  function Board() {
    move = useUpdateRecord(benchmark).mutate
    return null
  }
  const view = await render(<Board />)
  const client = view.queryClient
  seed(client)

  act(() => move({ id: 'r1', patch: { status: 'Running' } }))
  await waitFor(() => statusIn(client, keys.library) === 'Running')
  expect(statusIn(client, keys.union)).toBe('Running')
  expect(statusIn(client, keys.register)).toBe('Running')

  await act(async () => refuse(new Error('refused')))
  await waitFor(() => statusIn(client, keys.library) === 'Planned')
  expect(statusIn(client, keys.union)).toBe('Planned')
  expect(statusIn(client, keys.register)).toBe('Planned')
})

test('a record made in a board column marks the library and boards to read it, and keeps the register page where Add New put it', async () => {
  const made = {
    id: 'r2',
    values: { name: 'Untitled benchmark', status: 'Running' },
  } as unknown as RecordRow
  const spy = spyOn(api, 'createRecord').mockResolvedValue(made)
  restores.push(() => spy.mockRestore())
  let make: ReturnType<typeof useCreateRecord>['mutate'] = () => {}
  function Column() {
    make = useCreateRecord(benchmark).mutate
    return null
  }
  const view = await render(<Column />)
  const client = view.queryClient
  seed(client)

  act(() => make({ name: 'Untitled benchmark', status: 'Running' }))
  await waitFor(() => client.getQueryState(keys.library)?.isInvalidated)
  expect(client.getQueryState(keys.union)?.isInvalidated).toBe(true)
  expect(client.getQueryState(keys.register)?.isInvalidated).toBe(false)
  const register = client.getQueryData<Paged>(keys.register)
  expect(register?.pages[0]?.rows.map((r) => r.id)).toEqual(['r1', 'r2'])
})

const declared: ObjectType = {
  ...newObjectType({ labelSingular: 'Benchmark', labelPlural: 'Benchmarks' }),
  object_type_id: benchmark.object_type_id,
  tenant_id: 't',
  content_anchor: 'sha256:benchmark',
  retired: false,
  record_count: 0,
}
const light: DataModel = {
  objectTypes: [declared],
  observedShapes: [],
  divergences: [],
  relations: [],
}
const observed: DataModel = {
  ...light,
  observedShapes: [
    {
      node_label: 'Gadget',
      node_count: 7,
      properties: [],
      outbound: [],
      graph_version: 1,
    },
  ],
  divergences: [
    {
      objectTypeId: benchmark.object_type_id,
      nodeLabel: 'Benchmark',
      field: 'status',
      kind: 'unknown_key',
      count: 3,
    },
  ],
}
/** The data model as Theorem answers it: observed shapes only when asked for. */
const answerModel = () =>
  spyOn(api, 'readDataModel').mockImplementation(async (includeObserved) =>
    includeObserved ? observed : light,
  )

test('the ordinary surfaces read the data model without what is only observed', async () => {
  const read = answerModel()
  restores.push(() => read.mockRestore())
  let seen: DataModel | undefined
  function Surface() {
    seen = useDataModel().data
    return null
  }
  await render(<Surface />)
  await waitFor(() => seen)
  expect(read.mock.calls).toEqual([[false]])
  expect(seen?.observedShapes).toEqual([])
})

test('the Data Model page reads what is observed and lists it, though the light answer is already cached', async () => {
  const read = answerModel()
  restores.push(() => read.mockRestore())
  let openPage = () => {}
  // A surface read the model first, as opening a note does; the page opens after.
  function Shell() {
    const [page, setPage] = useState(false)
    openPage = () => setPage(true)
    useDataModel()
    return page ? <DataModelView onFocus={() => {}} /> : null
  }
  const view = await render(<Shell />)
  await waitFor(() => view.queryClient.getQueryData(recordKeys.model))
  expect(document.body.textContent).not.toContain('Gadget')

  act(() => openPage())
  await waitFor(() => document.body.textContent.includes('Gadget'))
  expect(document.body.textContent).toContain(
    '3 values drift from their declarations',
  )
  expect(read.mock.calls).toEqual([[false], [true]])
  // The light answer stays what it was: no surface beside the page sees the observed one.
  expect(view.queryClient.getQueryData<DataModel>(recordKeys.model)).toBe(light)
})

test('declaring a class refreshes the light answer and the observed one together', async () => {
  const read = answerModel()
  restores.push(() => read.mockRestore())
  const write = spyOn(api, 'declareObjectType').mockResolvedValue({
    status: 'declared',
    idempotent_replay: false,
    object_type: declared,
    graph_version_after: 2,
  })
  restores.push(() => write.mockRestore())
  let declare: ReturnType<typeof useDeclareObjectType>['mutate'] = () => {}
  function Surfaces() {
    useDataModel()
    useObservedDataModel()
    declare = useDeclareObjectType().mutate
    return null
  }
  await render(<Surfaces />)
  await waitFor(() => read.mock.calls.length === 2)
  expect(read.mock.calls.map(([asked]) => asked).sort()).toEqual([false, true])

  act(() => declare({ input: {} as never }))
  await waitFor(() => read.mock.calls.length === 4)
  expect(read.mock.calls.map(([asked]) => asked).sort()).toEqual([
    false,
    false,
    true,
    true,
  ])
})
