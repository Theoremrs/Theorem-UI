// SOURCING: none — bun:test over ./port with a stand-in for the host's `tables.*` operations, the environment's stub host and its fake live stream
import { describe, expect, test } from 'bun:test'
import {
  FakeLive,
  HttpError,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import type { HostMessage, ResourceRef } from '../wire'
import { createTablesPort } from './port'

const ALL = [
  'open',
  'page',
  'list',
  'forget',
  'import.preview',
  'import',
  'view.list',
  'view.open',
  'view.save',
  'view.load',
  'view.export',
  'view.forget',
].map((name) => op(`tables.${name}`))

const resourceOf = (table: string): ResourceRef => ({
  type: 'table',
  workspace: 'w1',
  table,
})
const EVERY_ROW = { filter: '', parameters: {}, sort: [], pins: [] }
const CLOSEST = { id: 'v1', name: 'Closest', filter: 'peri_au < $limit' }

/** A host that reads tables the way the real owner answers, as far as this port can tell. */
function hostOfTables() {
  /** The revision of each file that is there. */
  const files = new Map([['orbits.csv', 'r1']])
  const brought = new Set<string>()
  const calls: { operation: string; body: unknown; key?: string }[] = []
  const state = { away: false, open: true, lateBy: 0 }
  const listed = () => ({
    tables: [...brought].map((table) => ({ table, title: table })),
    unreadable: [],
  })
  const call = async (
    path: string,
    body: unknown,
    headers: Record<string, string>,
  ) => {
    const operation = path.split('/').at(-1)!
    calls.push({ operation, body, key: headers['Idempotency-Key'] })
    if (state.lateBy) await new Promise((r) => setTimeout(r, state.lateBy))
    if (state.away) throw new HttpError()
    if (!state.open) throw new HttpError(404, { code: 'workspace_not_open' })
    const { table = '' } = body as { table?: string }
    const revision = brought.has(table) ? 'd1' : files.get(table)
    switch (operation) {
      case 'tables.open':
        if (!revision) throw new HttpError(404, { code: 'table_missing' })
        return { table, title: table, revision, columns: [], rows: 5 }
      case 'tables.page':
        return {
          table,
          revision,
          total: 5,
          matched: 2,
          offset: 0,
          rows: [{ row: 3, key: 'O-04', cells: ['O-04'] }],
          receipts: [],
          memory: { bytes: 1, limit: 2 },
        }
      case 'tables.import':
        brought.add('derived:t-1')
        return { table: { table: 'derived:t-1', title: 'Closest' } }
      case 'tables.import.preview':
        return { preview: { table: '', title: 'Closest' } }
      case 'tables.forget':
        brought.delete(table)
        return listed()
      case 'tables.list':
        return listed()
      case 'tables.view.list':
        return { views: [CLOSEST], unreadable: ['torn'] }
      case 'tables.view.open':
        return { view: CLOSEST, query: EVERY_ROW }
      case 'tables.view.load':
        return { view: CLOSEST, migrated: true, kept: false }
      case 'tables.view.export':
        return { file: 'closest.json' }
      default:
        return { view: CLOSEST }
    }
  }
  return { files, brought, calls, state, call }
}

async function setup(operations = ALL) {
  const stub = stubHost(operations)
  const live = new FakeLive()
  const { environment } = testEnvironment(stub, live)
  await environment.settled()
  const host = hostOfTables()
  const port = createTablesPort(environment, {
    call: host.call,
    checkMs: 40,
    lookMs: 10,
  })
  const changed: ResourceRef[] = []
  const stop = port.subscribe!((message: HostMessage) => {
    if (message.type === 'tableChanged') changed.push(message.resource)
  })
  let id = 0
  const perform = (kind: string, payload?: unknown, table = 'orbits.csv') =>
    port.perform(
      { id: ++id, resource: resourceOf(table), kind, payload } as never,
      `r${id}`,
    )
  const open = (table = 'orbits.csv') => perform('tableOpen', { table }, table)
  const opens = () =>
    host.calls.filter(({ operation }) => operation === 'tables.open').length
  return { stub, live, host, changed, stop, perform, open, opens }
}

const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

describe('what a table is asked for', () => {
  test('goes to the host as it is, and comes back under its own name', async () => {
    const t = await setup()
    expect(await t.open()).toMatchObject({
      outcome: 'accepted',
      value: { type: 'table', table: 'orbits.csv', revision: 'r1', rows: 5 },
    })
    const ask = {
      table: 'orbits.csv',
      query: { ...EVERY_ROW, filter: 'peri_au < 0.5' },
      offset: 0,
      limit: 200,
      selected: { key: 'O-04' },
      reveal: true,
    }
    expect(await t.perform('tablePage', ask)).toMatchObject({
      value: { type: 'tablePage', matched: 2, rows: [{ key: 'O-04' }] },
    })
    expect(t.host.calls.at(-1)!.body).toEqual(ask)
    t.stop()
  })

  test('a saved view says whether it was kept, and is only ever the owner’s data', async () => {
    const t = await setup()
    const kept = async (kind: string) => {
      const answer = await t.perform(kind, {})
      const value = answer.outcome === 'accepted' ? answer.value : undefined
      return value?.type === 'tableView'
        ? [value.kept, value.migrated, value.query !== undefined]
        : value
    }
    expect(await kept('tableViewOpen')).toEqual([false, false, true])
    expect(await kept('tableViewSave')).toEqual([true, false, false])
    expect(await kept('tableViewLoad')).toEqual([false, true, false])
    expect(await t.perform('tableViewExport', {})).toEqual({
      outcome: 'accepted',
    })
    expect(await t.perform('tableViewList', {})).toMatchObject({
      value: { type: 'tableViews', unreadable: ['torn'] },
    })
    t.stop()
  })

  test('a result that is brought back is shown by the pane that lists them', async () => {
    const t = await setup()
    expect(await t.perform('tableImportPreview', {})).toMatchObject({
      value: { type: 'tableDerived', title: 'Closest' },
    })
    expect(t.changed).toEqual([])
    expect(await t.perform('tableImport', {})).toMatchObject({
      value: { type: 'tableDerived', table: 'derived:t-1' },
    })
    expect(t.changed).toEqual([resourceOf('')])
    expect(await t.perform('tableList', undefined, '')).toMatchObject({
      value: { type: 'tableList', tables: [{ table: 'derived:t-1' }] },
    })

    // Forgotten in the list, it is gone from the pane that shows it.
    await t.open('derived:t-1')
    t.changed.length = 0
    await t.perform('tableForget', { table: 'derived:t-1' }, '')
    await pause(2)
    expect(t.changed).toEqual([resourceOf('derived:t-1')])
    t.stop()
  })
})

describe('the file of a table that a pane shows', () => {
  test('is looked at when the stream names it, and its pane is told once', async () => {
    const t = await setup()
    await t.open()
    t.live.state('open')
    await pause(2)
    const before = t.opens()
    t.live.emit('file.changed', { path: 'other.csv' })
    await pause(2)
    expect(t.opens()).toBe(before)

    // Written again with the same bytes: nothing to tell.
    t.live.emit('file.changed', { path: 'orbits.csv' })
    await pause(2)
    expect(t.opens()).toBe(before + 1)
    expect(t.changed).toEqual([])

    t.host.files.set('orbits.csv', 'r2')
    t.live.emit('file.changed', { path: 'orbits.csv' })
    t.live.emit('file.changed', { path: '.' })
    await pause(2)
    expect(t.changed).toEqual([resourceOf('orbits.csv')])
    t.stop()
  })

  test('is looked at now and then, because not every folder is watched', async () => {
    const t = await setup()
    await t.open()
    t.live.state('open')
    await pause(2)
    t.host.files.set('orbits.csv', 'r2')
    await pause(70)
    expect(t.changed).toEqual([resourceOf('orbits.csv')])
    t.stop()
  })

  test('may go and come back', async () => {
    const t = await setup()
    await t.open()
    t.host.files.delete('orbits.csv')
    await pause(30)
    expect(t.changed).toHaveLength(1)
    t.host.files.set('orbits.csv', 'r1')
    await pause(30)
    expect(t.changed).toHaveLength(2)
    t.stop()
  })

  test('is left alone once its pane left, also while it was being opened', async () => {
    const t = await setup()
    t.host.state.lateBy = 10
    const opening = t.open()
    await t.perform('tableLeave', { table: 'orbits.csv' })
    expect(await opening).toMatchObject({ outcome: 'accepted' })
    const before = t.opens()
    await pause(40)
    expect(t.opens()).toBe(before)
    expect(t.changed).toEqual([])
    t.stop()
  })
})

describe('what can go wrong', () => {
  test('a host that is away says nothing of the file; a table it could not open is opened when it is back', async () => {
    const t = await setup()
    await t.open()
    t.host.state.away = true
    await pause(30)
    expect(t.changed).toEqual([])
    expect(await t.open()).toMatchObject({ outcome: 'failed' })
    await pause(30)
    expect(t.changed).toEqual([])
    t.host.state.away = false
    await pause(30)
    expect(t.changed).toEqual([resourceOf('orbits.csv')])
    t.stop()
  })

  test('a workspace the host had let go of is opened and asked once more, under the same key', async () => {
    const t = await setup()
    t.host.state.open = false
    t.stub.on('open', () => {
      t.host.state.open = true
      return { workspace_id: 'w1', active: true, durable: true }
    })
    expect(await t.perform('tableImport', {})).toMatchObject({
      outcome: 'accepted',
    })
    const asked = t.host.calls.filter(
      ({ operation }) => operation === 'tables.import',
    )
    expect(asked).toHaveLength(2)
    expect(asked[0]!.key).toBe(asked[1]!.key)
    t.stop()
  })

  test('an import whose answer was lost is uncertain and is not sent again; a read has simply failed', async () => {
    const t = await setup()
    t.host.state.away = true
    expect(await t.perform('tableImport', {})).toMatchObject({
      outcome: 'uncertain',
    })
    expect(t.host.calls).toHaveLength(1)
    expect(await t.perform('tablePage', {})).toMatchObject({
      outcome: 'failed',
    })
    t.stop()
  })

  test('a host that reads no tables is asked nothing', async () => {
    const t = await setup([op('run.start')])
    expect(await t.open()).toMatchObject({
      outcome: 'refused',
      code: 'missing_capability',
    })
    await pause(30)
    expect(t.host.calls).toEqual([])
    t.stop()
  })
})
