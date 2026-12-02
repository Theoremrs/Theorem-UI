// SOURCING: none - bun:test over ./records: the record family's shape, and the two values that must not
// be narrowed on the way in or out (a u64 revision position carried as a string, a base64 payload).
import { describe, expect, test } from 'bun:test'
import { createLocalStore } from '../workbench/layout/checkpoint'
import { memoryDatabase } from '../workbench/layout/test-storage'
import { createSync } from './core'
import {
  base64Bytes,
  decodeHead,
  encodeHead,
  headId,
  positionOf,
  segmentId,
} from './records'
import type { SyncHead, SyncKey } from './records'
import { memoryAdapter, memoryDomain, memoryTransport } from './test-transport'

describe('a revision position is carried, never converted', () => {
  test('a u64 past 2^53 survives as a decimal string', () => {
    expect(positionOf(9007199254740993n)).toBe('9007199254740993')
    expect(positionOf('9007199254740993')).toBe('9007199254740993')
    expect(positionOf(7)).toBe('7')
  })

  test('a number that cannot be exact is refused rather than rounded', () => {
    expect(() => positionOf(Number.MAX_SAFE_INTEGER + 1)).toThrow()
    expect(() => positionOf(1.5)).toThrow()
    expect(() => positionOf(-1)).toThrow()
    expect(() => positionOf('twelve')).toThrow()
    expect(() => positionOf(undefined)).toThrow()
  })
})

describe('a payload is measured without decoding it', () => {
  test('the base64 length is the byte count', () => {
    expect(base64Bytes('')).toBe(0)
    expect(base64Bytes('AAAA')).toBe(3)
    expect(base64Bytes('AAA=')).toBe(2)
    expect(base64Bytes('AA==')).toBe(1)
  })

  test('not base64: refused', () => {
    expect(() => base64Bytes('AAA')).toThrow()
    expect(() => base64Bytes('not base 64!')).toThrow()
  })
})

const KEY: SyncKey = { tenant: 't1', kind: 'crdt', recordId: 'doc' }

describe('a head is one record and reads back as it was written', () => {
  test('a round trip keeps the string position and leaves absent values absent', () => {
    const head: SyncHead = {
      status: 'pending',
      baseB64: 'AAAA',
      segments: [{ id: 's1', bytes: 3 }],
      segmentCount: 1,
      segmentBytes: 3,
      acceptedCursor: 'vv:4',
      revisionPosition: '9007199254740993',
      revisionDigest: 'd1',
      savedAtMs: 12,
    }
    expect(decodeHead(encodeHead(head))).toEqual(head)
    expect(headId(KEY)).toBe('theorem-sync:head:t1:crdt:doc')
    expect(segmentId(KEY, 's1')).toBe('theorem-sync:seg:t1:crdt:doc:s1')
  })

  test('a frozen push keeps the cursor its bytes leave the server at', () => {
    const head: SyncHead = {
      status: 'inflight',
      segments: [],
      segmentCount: 0,
      segmentBytes: 0,
      acceptedCursor: 'vv:4',
      revisionPosition: '9007199254740993',
      revisionDigest: 'd1',
      inflight: {
        key: 'key-1',
        payload: 'AAAA',
        cursorAfter: 'vv:5',
        expectedPosition: '9007199254740993',
        expectedDigest: 'd1',
        startedAtMs: 12,
      },
      savedAtMs: 13,
    }
    const read = decodeHead(encodeHead(head))
    expect(read).toEqual(head)
    expect(read.inflight?.cursorAfter).toBe('vv:5')
  })

  test('counts that disagree with the list are refused, not patched', () => {
    const written = encodeHead({
      status: 'pending',
      segments: [{ id: 's1', bytes: 3 }],
      segmentCount: 1,
      segmentBytes: 3,
      savedAtMs: 1,
    })
    expect(() => decodeHead({ ...written, segmentCount: 2 })).toThrow()
    expect(() => decodeHead({ ...written, segmentBytes: 9 })).toThrow()
    expect(() => decodeHead({ ...written, segments: 'not json' })).toThrow()
    expect(() => decodeHead({ ...written, status: 'syncing' })).toThrow()
  })
})

describe('a record this version cannot read is refused at the boundary', () => {
  test('a corrupt head is a stated refusal, not a clean start', async () => {
    const database = memoryDatabase()
    database.nodes.set(headId(KEY), {
      id: headId(KEY),
      labels: ['TheoremSyncHead'],
      properties: {
        accountId: 't1:p1',
        status: 'pending',
        segments: '{"broken"',
        segmentCount: 1,
      },
    })
    const store = createLocalStore({
      directory: 'd',
      account: 't1:p1',
      open: async () => database,
    })
    const sync = createSync({
      store,
      adapter: memoryAdapter(memoryDomain(), memoryTransport()),
    })
    expect(await sync.open()).toMatchObject({
      outcome: 'refused',
      code: 'checkpoint_corrupt',
    })
  })
})
