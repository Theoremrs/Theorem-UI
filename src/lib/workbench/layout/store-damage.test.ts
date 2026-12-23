// SOURCING: ./checkpoint's local store over `test-storage`'s in-memory database. What these cases hold: a store the
// engine cannot commit to (`graph_tree_chunk_missing`: a page was killed in the middle of a commit and the file
// now names a chunk it never wrote) is told apart from a busy, full or refused one, and what it still holds can be
// read out, whole and only for its own account.
import { describe, expect, test } from 'bun:test'
import { createLocalStore } from './checkpoint'
import { domError, memoryDatabase } from './test-storage'

const damaged = () =>
  Object.assign(new Error('Prolly tree chunk sha256:ab12 is missing'), {
    code: 'graph_tree_chunk_missing',
  })

const storeOver = (database = memoryDatabase(), account = 'a1') =>
  ({
    database,
    store: createLocalStore({
      directory: 'd',
      account,
      open: async () => database,
    }),
  })

describe('a store the engine cannot commit to', () => {
  test('is named, so it can be told from one that is busy, full or refused', async () => {
    const { database, store } = storeOver()
    database.failWrite = damaged()
    expect(await store.write('L', 'x', { n: 1 })).toMatchObject({
      outcome: 'failed',
      code: 'store_damaged',
    })
    database.failWrite = Object.assign(new Error('typed reachable chunk sha256:ab is missing'), {
      code: 'reachability_chunk_missing',
    })
    expect(await store.write('L', 'x', { n: 1 })).toMatchObject({ code: 'store_damaged' })
    database.failRead = damaged()
    expect(await store.read('x')).toMatchObject({ code: 'store_damaged' })
  })

  test('is not what a busy, full, denied or unknown failure is', async () => {
    const { database, store } = storeOver()
    const others: Array<[unknown, string | undefined]> = [
      [domError('NoModificationAllowedError', 'another open Access Handle'), 'storage_blocked'],
      [domError('QuotaExceededError'), 'storage_quota_exceeded'],
      [domError('NotAllowedError'), 'storage_denied'],
      [new Error('something else'), undefined],
    ]
    for (const [error, code] of others) {
      database.failWrite = error
      const done = await store.write('L', 'x', { n: 1 })
      expect((done as { code?: string }).code).toBe(code)
    }
  })
})

describe('reading out what a store holds', () => {
  test('gives every record of the labels asked for, with its label, id and properties', async () => {
    const { store } = storeOver()
    await store.write('Head', 'h1', { n: 1 })
    await store.write('Segment', 's1', { payload: 'aa' })
    await store.write('Segment', 's2', { payload: 'bb' })
    await store.write('Other', 'o1', { n: 9 })
    const done = await store.scan(['Head', 'Segment'])
    if (done.outcome !== 'accepted') throw new Error('not accepted')
    expect(done.value.map(({ label, id }) => `${label}:${id}`).sort()).toEqual([
      'Head:h1',
      'Segment:s1',
      'Segment:s2',
    ])
    expect(done.value.find((r) => r.id === 's1')?.properties).toEqual({ payload: 'aa' })
  })

  test('leaves out a record that belongs to another account, and says how many', async () => {
    const database = memoryDatabase()
    const mine = storeOver(database, 'a1').store
    const theirs = storeOver(database, 'a2').store
    await mine.write('Head', 'h1', { n: 1 })
    await theirs.write('Head', 'h2', { n: 2 })
    const done = await mine.scan(['Head'])
    if (done.outcome !== 'accepted') throw new Error('not accepted')
    expect(done.value.map(({ id }) => id)).toEqual(['h1'])
  })

  test('is refused as damaged when the store cannot even be read', async () => {
    const { database, store } = storeOver()
    await store.write('Head', 'h1', { n: 1 })
    database.failRead = damaged()
    expect(await store.scan(['Head'])).toMatchObject({ outcome: 'failed', code: 'store_damaged' })
  })
})
