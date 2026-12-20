// SOURCING: ./sync's own host glue, over the account store it opens
// (`@/lib/workbench/layout/checkpoint` + `test-storage`) and the save status the
// Notes surface shows (`@/lib/theorem/notes`). What these cases hold: the record
// states map onto one truthful chip, the retry wait is bounded, a note's core
// never closes the account's store, and the reachable events a held push waits
// for are the platform's own.
import { describe, expect, test } from 'bun:test'
import type { SyncState } from '@/lib/sync'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import {
  RETRY_MAX_MS,
  RETRY_MIN_MS,
  borrowed,
  retryDelay,
  saveStatusOf,
  syncDirectory,
  whenReachable,
} from './sync'

const state = (status: SyncState['status']): SyncState => ({
  key: { tenant: 't1', kind: 'crdt', recordId: 'doc-1' },
  status,
  recovered: false,
  segments: { count: 0, bytes: 0 },
})

describe('the status a note shows', () => {
  test('is the record’s own, and `saved` only when the authority has everything', () => {
    expect(saveStatusOf(state('idle'))).toBe('saved')
    // Nothing was ever held for a note this device never edited.
    expect(saveStatusOf(state('empty'))).toBe('saved')
    // A push being made.
    expect(saveStatusOf(state('inflight'))).toBe('saving')
    // Held, or waiting to be asked again: the work is on this device and not
    // on the authority, which is what the chip says.
    expect(saveStatusOf(state('pending'))).toBe('pending')
    expect(saveStatusOf(state('conflicted'))).toBe('pending')
    expect(saveStatusOf(state('uncertain'))).toBe('pending')
    // The authority would not take it: not saved.
    expect(saveStatusOf(state('refused'))).toBe('error')
    // Nothing has been read from the device yet: nothing truthful to say.
    expect(saveStatusOf(state('unknown'))).toBeUndefined()
  })
})

describe('the wait before a held push is asked about again', () => {
  test('starts at the floor, doubles, and stops at the ceiling', () => {
    expect(retryDelay(0)).toBe(RETRY_MIN_MS)
    expect(retryDelay(RETRY_MIN_MS)).toBe(RETRY_MIN_MS * 2)
    expect(retryDelay(RETRY_MAX_MS)).toBe(RETRY_MAX_MS)
    expect(retryDelay(RETRY_MAX_MS * 4)).toBe(RETRY_MAX_MS)
    // A wait is never shorter than the floor, however small the last one was.
    expect(retryDelay(1)).toBe(RETRY_MIN_MS)
  })
})

describe('the account store a note’s core is given', () => {
  test('keeps the account’s page records in their own directory, apart from Loro', () => {
    expect(syncDirectory('t1:p1')).toBe('theorem-sync-automerge.t1_p1')
    // Two accounts never share a directory, whatever the key holds.
    expect(syncDirectory('t1:p1')).not.toBe(syncDirectory('t2:p1'))
    // A retired Loro record for the same account and document id is a
    // different store: it is neither read nor overwritten.
    expect(syncDirectory('t1:p1')).not.toBe('theorem-sync.t1_p1')
  })

  test('reads and writes the same records, and its own dispose closes nothing', async () => {
    const database = memoryDatabase()
    const store = createLocalStore({
      directory: 'theorem-sync.t1_p1',
      account: 't1:p1',
      open: async () => database,
    })
    const core = borrowed(store)
    expect(
      await core.write('TheoremSyncHead', 'theorem-sync:head:t1:crdt:d', {
        status: 'idle',
      }),
    ).toMatchObject({ outcome: 'accepted' })
    expect(await core.read('theorem-sync:head:t1:crdt:d')).toMatchObject({
      outcome: 'accepted',
      value: { status: 'idle' },
    })

    // A note closing lets go of its core; the file every other note writes to
    // stays open.
    await core.dispose()
    expect(database.closed).toBe(0)
    expect(await store.read('theorem-sync:head:t1:crdt:d')).toMatchObject({
      outcome: 'accepted',
    })
    await store.dispose()
    expect(database.closed).toBe(1)
  })
})

describe('when a held push is asked about again', () => {
  test('is when the browser is back online, or the tab is shown again', () => {
    let fired = 0
    const stop = whenReachable(() => {
      fired += 1
    })
    window.dispatchEvent(new Event('online'))
    expect(fired).toBe(1)

    const visibility = Object.getOwnPropertyDescriptor(
      document,
      'visibilityState',
    )
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(fired).toBe(1)
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(fired).toBe(2)

    if (visibility !== undefined)
      Object.defineProperty(document, 'visibilityState', visibility)
    stop()
    window.dispatchEvent(new Event('online'))
    expect(fired).toBe(2)
  })
})
