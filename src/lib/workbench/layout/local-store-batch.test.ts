// SOURCING: none - bun:test over ./checkpoint's `writeBatch`: several records in one commit, the account
// stamped into every one of them, and the same Outcome the single-record calls state. The test double is
// ./test-storage, which records the batches it committed so a caller can say what was one commit.
import { describe, expect, test } from 'bun:test'
import { createLocalStore } from './checkpoint'
import type { StoredRecord } from './checkpoint'
import { domError, memoryDatabase } from './test-storage'

function storeOver(
  database: ReturnType<typeof memoryDatabase>,
  account?: string,
) {
  return createLocalStore({
    directory: 'd',
    ...(account !== undefined ? { account } : {}),
    open: async () => database,
  })
}

const record = (id: string, properties: StoredRecord = {}) => ({
  label: 'L',
  id,
  properties,
})

describe('several records, one commit', () => {
  test('all of them are written, in one batch', async () => {
    const database = memoryDatabase()
    const store = storeOver(database)
    const done = await store.writeBatch({
      upsert: [record('a', { n: 1 }), record('b', { n: 2 })],
    })
    expect(done).toEqual({ outcome: 'accepted', value: undefined })
    expect(database.batches).toHaveLength(1)
    expect([...database.nodes.keys()].sort()).toEqual(['a', 'b'])
  })

  test('a batch retires a record and replaces it in the same commit', async () => {
    const database = memoryDatabase()
    const store = storeOver(database)
    await store.writeBatch({ upsert: [record('old', { n: 1 })] })
    await store.writeBatch({
      delete: ['old'],
      upsert: [record('new', { n: 2 })],
    })
    expect(database.batches).toHaveLength(2)
    expect(database.nodes.has('old')).toBe(false)
    expect(await store.read('new')).toEqual({
      outcome: 'accepted',
      value: { n: 2 },
    })
  })

  test('every record of a batch carries the account the store belongs to', async () => {
    const database = memoryDatabase()
    const mine = storeOver(database, 't1:p1')
    await mine.writeBatch({
      upsert: [record('a'), record('b')],
    })
    expect(database.nodes.get('a')?.properties).toMatchObject({
      accountId: 't1:p1',
    })
    expect(database.nodes.get('b')?.properties).toMatchObject({
      accountId: 't1:p1',
    })
    const other = storeOver(database, 't2:p2')
    expect(await other.read('a')).toMatchObject({
      outcome: 'refused',
      code: 'wrong_account',
    })
  })

  test('an empty batch is accepted without a commit', async () => {
    const database = memoryDatabase()
    const store = storeOver(database)
    expect(await store.writeBatch({})).toEqual({
      outcome: 'accepted',
      value: undefined,
    })
    expect(database.batches).toHaveLength(0)
  })
})

describe('a batch states what happened, as a single write does', () => {
  const batchOf = (fail: unknown) => {
    const database = memoryDatabase()
    database.failWrite = fail
    return {
      database,
      done: storeOver(database).writeBatch({ upsert: [record('a')] }),
    }
  }

  test('quota: refused, and the device is as it was', async () => {
    const { database, done } = batchOf(domError('QuotaExceededError'))
    expect(await done).toMatchObject({
      outcome: 'refused',
      code: 'storage_quota_exceeded',
    })
    expect(database.nodes.size).toBe(0)
  })

  test('a commit whose state is unknown: uncertain', async () => {
    const { done } = batchOf(
      Object.assign(new Error('x'), {
        code: 'chunk_store_browser_commit_state_unknown',
      }),
    )
    expect((await done).outcome).toBe('uncertain')
  })

  test('anything else: failed with the reason', async () => {
    const { done } = batchOf(new Error('transaction aborted'))
    expect(await done).toEqual({
      outcome: 'failed',
      reason: 'transaction aborted',
    })
  })

  test('a retired store refuses the batch as account_changed', async () => {
    const database = memoryDatabase()
    const store = storeOver(database, 't1:p1')
    await store.retire('Another account is signed in')
    expect(await store.writeBatch({ upsert: [record('a')] })).toMatchObject({
      outcome: 'refused',
      code: 'account_changed',
    })
    expect(database.nodes.size).toBe(0)
  })
})

describe('the single-record calls are the batch path', () => {
  test('write is one upsert and clear is one delete', async () => {
    const database = memoryDatabase()
    const store = storeOver(database)
    await store.write('L', 'id', { a: 1 })
    await store.clear('id')
    expect(database.batches[0]?.upsertNodes).toHaveLength(1)
    expect(database.batches[0]?.deleteNodes ?? []).toEqual([])
    expect(database.batches[1]?.deleteNodes).toEqual(['id'])
    expect(database.nodes.has('id')).toBe(false)
  })
})

describe('the fake store answers a prefix scan as the package does', () => {
  test('by label, by prefix, in byte order of the value, and with a limit', async () => {
    const database = memoryDatabase()
    const store = storeOver(database)
    await store.writeBatch({
      upsert: [
        {
          label: 'TheoremSyncSegment',
          id: 'seg:2',
          properties: { at: 'b' },
        },
        {
          label: 'TheoremSyncSegment',
          id: 'seg:1',
          properties: { at: 'a' },
        },
        { label: 'Other', id: 'seg:3', properties: { at: 'c' } },
      ],
    })
    const all = await database.queryNodes({ label: 'TheoremSyncSegment' })
    expect(all.map((node) => node.id)).toEqual(['seg:2', 'seg:1'])
    const scanned = await database.queryNodes({
      label: 'TheoremSyncSegment',
      prefix: { property: 'at', value: 'a' },
    })
    expect(scanned.map((node) => node.properties.at)).toEqual(['a'])
    const limited = await database.queryNodes({
      label: 'TheoremSyncSegment',
      limit: 1,
    })
    expect(limited).toHaveLength(1)
  })

  test('a batch the store committed twice still leaves one record', async () => {
    const database = memoryDatabase()
    const store = storeOver(database)
    database.applyTwice = true
    await store.writeBatch({ upsert: [record('a', { n: 1 })] })
    expect(database.nodes.size).toBe(1)
  })
})
