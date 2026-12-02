// SOURCING: none - bun:test over ./core through the API a host uses: the boundaries a crash can fall on
// (before a push, after a push was frozen, after the server was answered, after the answer was recorded, at
// a coalesce), a device file that survives a reload while the live document does not, and a server in
// memory that keeps one answer per idempotency key. The store is ./../workbench/layout/test-storage's fake,
// extended with the prefix scan the package answers, so a test can say what a commit actually did.
import { beforeEach, describe, expect, test } from 'bun:test'
import type { Node } from '@rustyreddb/browser'
import { createLocalStore } from '../workbench/layout/checkpoint'
import { domError, memoryDatabase } from '../workbench/layout/test-storage'
import { createSync } from './core'
import type { Sync, SyncOptions } from './core'
import { segmentPrefix } from './records'
import type { SyncKey } from './records'
import {
  codedError,
  decodeTokens,
  encodeTokens,
  memoryAdapter,
  memoryDomain,
  memoryServer,
  memoryTransport,
} from './test-transport'
import type {
  MemoryDomain,
  MemoryServer,
  MemoryTransport,
} from './test-transport'

const KEY: SyncKey = { tenant: 't1', kind: 'crdt', recordId: 'doc' }
const ACCOUNT = 't1:p1'

/** The device: the account's database, which survives a reload, and the switches on its next commit. */
interface Device {
  nodes: Map<string, Node>
  database: ReturnType<typeof memoryDatabase>
}

const device = (): Device => {
  const nodes = new Map<string, Node>()
  return { nodes, database: memoryDatabase(nodes) }
}

/** A session: one open store, one live document, one transport. A reload makes a fresh one over the same device. */
interface Session {
  sync: Sync
  domain: MemoryDomain
  transport: MemoryTransport<string[]>
  store: ReturnType<typeof createLocalStore>
}

let clock = 1000
const tick = () => (clock += 1)
let keys = 0

function session(
  world: { device: Device; server: MemoryServer },
  options: Pick<SyncOptions<string[]>, 'coalesce' | 'attempts'> = {},
): Session {
  const domain = memoryDomain()
  const transport = memoryTransport<string[]>(world.server)
  const store = createLocalStore({
    directory: 'acct',
    account: ACCOUNT,
    open: async () => world.device.database,
  })
  const sync = createSync({
    store,
    adapter: memoryAdapter(domain, transport, { recordId: KEY.recordId }),
    now: tick,
    newKey: () => `key-${++keys}`,
    ...options,
  })
  return { sync, domain, transport, store }
}

const world = () => ({ device: device(), server: memoryServer() })

/**
 * A committed local batch, as a host reports it: the live document has the batch, and the outbox records
 * that it does. `pending()` is the live document, so the two must agree - that is what the core freezes.
 */
function commit(held: Session, tokens: string[], id?: string) {
  for (const token of tokens) {
    if (!held.domain.tokens.includes(token)) held.domain.tokens.push(token)
  }
  return held.sync.append({
    payload: encodeTokens(tokens),
    ...(id !== undefined ? { id } : {}),
  })
}

/** What the device has under one prefix, by id: the segment records beside the head. */
const listing = async (held: Device, prefix: string) =>
  (await held.database.queryNodes()).filter((node) =>
    node.id.startsWith(prefix),
  )

beforeEach(() => {
  clock = 1000
  keys = 0
})

describe('the boundaries a crash can fall on', () => {
  test('after the batch is committed and before any push: it is held, and nothing was sent', async () => {
    const here = world()
    const first = session(here)
    expect(await commit(first, ['a'])).toMatchObject({ outcome: 'accepted' })
    expect(first.sync.state()).toMatchObject({ status: 'pending' })
    expect(first.transport.calls).toHaveLength(0)

    // A reload: the device is the same file, the live document is gone.
    const second = session(here)
    expect(await second.sync.open()).toMatchObject({ outcome: 'accepted' })
    expect(second.sync.state()).toMatchObject({
      status: 'pending',
      recovered: true,
      segments: { count: 1 },
    })
    // Restored, and still nothing sent: only an explicit flush pushes.
    expect(await second.sync.restore()).toMatchObject({ outcome: 'accepted' })
    expect(second.domain.tokens).toEqual(['a'])
    expect(second.transport.calls).toHaveLength(0)
  })

  test('after the push was frozen: the same key and the same bytes go out again, and land once', async () => {
    const here = world()
    const first = session(here)
    await commit(first, ['a'])
    // The server applied the bytes and the answer was lost on the way back.
    here.server.applyThenFail = codedError('connection_lost')
    expect(await first.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(first.sync.state()).toMatchObject({ status: 'uncertain' })

    const second = session(here)
    await second.sync.open()
    // A push recorded before this session began is one whose answer was lost: uncertain, never retried on open.
    expect(second.sync.state()).toMatchObject({
      status: 'uncertain',
      inflight: { key: 'key-1' },
    })
    expect(second.transport.calls).toHaveLength(0)

    expect(await second.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(second.sync.state()).toMatchObject({ status: 'idle' })

    const pushes = second.transport.calls
      .filter((call) => call.method === 'push')
      .map((call) => call.input as { key: string; payload: string })
    expect(pushes.map((push) => push.key)).toEqual(['key-1'])
    // The duplicate delivery was the same bytes under the same key: applied once, and its answer was reused.
    expect(here.server.tokens).toEqual(['a'])
    expect(here.server.keys.size).toBe(1)
  })

  test('after the answer was recorded: the device knows the server cursor and has nothing to push', async () => {
    const here = world()
    const first = session(here)
    await commit(first, ['a'])
    await first.sync.flush()
    expect(first.sync.state()).toMatchObject({
      status: 'idle',
      acceptedCursor: 'vv:1',
      segments: { count: 0 },
    })

    const second = session(here)
    await second.sync.open()
    expect(second.sync.state()).toMatchObject({
      status: 'idle',
      acceptedCursor: 'vv:1',
      segments: { count: 0 },
      revision: { position: '1' },
    })
    await second.sync.restore()
    expect(second.domain.tokens).toEqual(['a'])
    expect(await second.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(second.transport.calls).toHaveLength(0)
  })

  test('refused material is retained whole and never sent again', async () => {
    const here = world()
    const first = session(here)
    await commit(first, ['a'])
    here.server.failPush = codedError('sync_refused', 'The document is locked')
    const done = await first.sync.flush()
    expect(done).toMatchObject({ outcome: 'accepted' })
    expect(first.sync.state()).toMatchObject({
      status: 'refused',
      refused: { code: 'sync_refused', reason: 'The document is locked' },
      segments: { count: 1 },
    })
    const retained = await listing(here.device, 'theorem-sync:refused:')
    expect(retained).toHaveLength(1)
    expect(retained[0]?.properties).toMatchObject({ code: 'sync_refused' })
    // The material itself is in the record, so its owner can decide what becomes of it (D8).
    expect(String(retained[0]?.properties.inflight)).toContain('"key":"key-1"')

    const second = session(here)
    await second.sync.open()
    expect(second.sync.state()).toMatchObject({
      status: 'refused',
      refused: { code: 'sync_refused' },
    })
    expect(await second.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(second.transport.calls).toHaveLength(0)
  })

  test('a head that lists a segment the device does not have is refused, not read', async () => {
    const here = world()
    const first = session(here)
    await commit(first, ['a'])
    await commit(first, ['b'])
    const [oldest] = await listing(here.device, segmentPrefix(KEY))
    here.device.database.nodes.delete(oldest!.id)

    const second = session(here)
    expect(await second.sync.open()).toMatchObject({
      outcome: 'refused',
      code: 'checkpoint_corrupt',
    })
  })
})

describe('coalescing is one commit', () => {
  test('the segments are folded into the base and retired in the same batch, with no gap between them', async () => {
    const here = world()
    const one = session(here, { coalesce: { segments: 2 } })
    await commit(one, ['a'])
    const before = here.device.database.batches.length
    await commit(one, ['b'])

    // One commit: the two segments are deleted and the head that replaces them is written with them gone.
    const committing = here.device.database.batches.slice(before)
    const folding = committing.filter(
      (batch) => (batch.deleteNodes ?? []).length === 2,
    )
    expect(folding).toHaveLength(1)
    expect(folding[0]?.upsertNodes).toHaveLength(1)
    expect(folding[0]?.upsertNodes?.[0]?.properties).toMatchObject({
      segmentCount: 0,
      segmentBytes: 0,
    })
    expect(
      decodeTokens(String(folding[0]?.upsertNodes?.[0]?.properties.baseB64)),
    ).toEqual(['a', 'b'])
    // Nothing is left behind, and nothing the head lists is missing.
    expect(await listing(here.device, segmentPrefix(KEY))).toEqual([])
    expect(one.sync.state()).toMatchObject({ segments: { count: 0 } })
  })

  test('a coalesce the device refuses leaves the segments and the head in agreement', async () => {
    const here = world()
    const one = session(here)
    await commit(one, ['a'])
    await commit(one, ['b'])
    here.device.database.failWrite = domError('QuotaExceededError')

    expect(await one.sync.coalesce()).toMatchObject({
      outcome: 'refused',
      code: 'storage_quota_exceeded',
    })
    expect(one.sync.state()).toMatchObject({
      status: 'pending',
      segments: { count: 2 },
    })
    expect(await listing(here.device, segmentPrefix(KEY))).toHaveLength(2)

    // Still reconstructable: a reload reads both segments and folds them.
    here.device.database.failWrite = undefined
    const second = session(here)
    expect(await second.sync.open()).toMatchObject({ outcome: 'accepted' })
    await second.sync.restore()
    expect(second.domain.tokens).toEqual(['a', 'b'])
  })
})

describe('a coalesce never overtakes a frozen push', () => {
  test('a batch committed while a push is out stays a segment, and is in the next push', async () => {
    const here = world()
    // One segment is already over the threshold: only the frozen push keeps the coalesce from running.
    const one = session(here, { coalesce: { segments: 2 } })
    await commit(one, ['a'])
    let release = () => {}
    let started = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const out = new Promise<void>((resolve) => {
      started = resolve
    })
    const push = one.transport.push
    one.transport.push = async (input) => {
      started()
      await gate
      return push(input)
    }
    const flushing = one.sync.flush()
    await out
    // Typing continues while the push is out: the second batch is durable and must not be folded away.
    await commit(one, ['b'])
    // Both batches are held: the frozen one the push covers, and the one committed after it.
    expect(one.sync.state()).toMatchObject({
      status: 'inflight',
      segments: { count: 2 },
    })
    release()
    expect(await flushing).toMatchObject({ outcome: 'accepted' })
    // The accepted payload held `a` only, so `b` is still held and the head is not idle.
    expect(one.sync.state()).toMatchObject({
      status: 'pending',
      segments: { count: 1 },
    })
    expect(here.server.tokens).toEqual(['a'])
    one.transport.push = push
    await one.sync.flush()
    expect(here.server.tokens).toEqual(['a', 'b'])
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
  })
})

describe('two tabs on one device', () => {
  test("another tab's batch written while this tab pushes is kept", async () => {
    const here = world()
    const a = session(here)
    await commit(a, ['a'])
    // The second tab opens on the same device and takes up what is held there before it edits.
    const b = session(here)
    await b.sync.open()
    await b.sync.restore()
    let release = () => {}
    let started = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const out = new Promise<void>((resolve) => {
      started = resolve
    })
    const push = a.transport.push
    a.transport.push = async (input) => {
      started()
      await gate
      return push(input)
    }
    const flushing = a.sync.flush()
    await out
    // The other tab commits while the first tab's push is out: the answer must not drop its batch.
    await commit(b, ['b'])
    release()
    expect(await flushing).toMatchObject({ outcome: 'accepted' })
    expect(a.sync.state()).toMatchObject({
      status: 'pending',
      segments: { count: 1 },
    })
    // The device still holds the other tab's batch, and it is the next thing pushed.
    const held = await listing(here.device, segmentPrefix(KEY))
    expect(held).toHaveLength(1)
    await b.sync.flush()
    expect(here.server.tokens).toEqual(['a', 'b'])
  })
})

describe('a local batch and the record it makes durable are one commit', () => {
  const checkpoint = {
    label: 'WorkbenchCheckpoint',
    id: 'theorem-workbench:checkpoint:w1',
    properties: { workspaceId: 'w1', baseRevision: 4, savedAtMs: 3 },
  }

  test('both are written, in one batch', async () => {
    const here = world()
    const one = session(here)
    one.domain.tokens.push('a')
    await one.sync.append({
      payload: encodeTokens(['a']),
      together: [checkpoint],
    })
    expect(here.device.database.batches).toHaveLength(1)
    expect(here.device.nodes.has(checkpoint.id)).toBe(true)
    expect(here.device.nodes.size).toBe(3)
  })

  test('or neither is: a refused commit leaves no half decision', async () => {
    const here = world()
    const one = session(here)
    here.device.database.failWrite = domError('QuotaExceededError')
    expect(
      await one.sync.append({
        payload: encodeTokens(['a']),
        together: [checkpoint],
      }),
    ).toMatchObject({ outcome: 'refused', code: 'storage_quota_exceeded' })
    expect(here.device.nodes.size).toBe(0)
    // Nothing is recorded, so the device holds nothing: the live document still has the batch to report.
    expect(one.sync.state()).toMatchObject({
      status: 'empty',
      segments: { count: 0 },
    })
  })
})

describe('one answer per key, one record per batch', () => {
  test('the same batch committed twice (a shared database answering again) leaves one segment', async () => {
    const here = world()
    const one = session(here)
    here.device.database.applyTwice = true
    await commit(one, ['a'], 'batch-1')
    expect(await listing(here.device, segmentPrefix(KEY))).toHaveLength(1)
    expect(one.sync.state()).toMatchObject({
      segments: { count: 1, bytes: 5 },
    })
  })

  test('the same batch reported twice is one segment, not two', async () => {
    const here = world()
    const one = session(here)
    await commit(one, ['a'], 'batch-1')
    // The host cannot tell whether its first report landed, so it reports the same batch again.
    await commit(one, ['a'], 'batch-1')
    expect(await listing(here.device, segmentPrefix(KEY))).toHaveLength(1)
    expect(one.sync.state()).toMatchObject({ segments: { count: 1 } })
    // And the fold it feeds has the batch once.
    await one.sync.coalesce()
    const head = here.device.nodes.get(`theorem-sync:head:t1:crdt:doc`)
    expect(decodeTokens(String(head?.properties.baseB64))).toEqual(['a'])
  })

  test('an append whose commit state was lost is decided by reading the device back', async () => {
    const here = world()
    const one = session(here)
    here.device.database.failWrite = codedError(
      'chunk_store_browser_commit_state_unknown',
    )
    // The fake refused before applying anything, so the read-back finds nothing and says so.
    expect(await commit(one, ['a'])).toMatchObject({ outcome: 'uncertain' })
    here.device.database.failWrite = undefined
    // Retrying the same batch under the same id is the safe retry.
    expect(await commit(one, ['a'])).toMatchObject({ outcome: 'accepted' })
    expect(await listing(here.device, segmentPrefix(KEY))).toHaveLength(1)
  })
})

describe("the cursor is the server's, and the revision is a string", () => {
  test('a conflict pulls from the stored server cursor, never the live version vector, and retries with a new key', async () => {
    const here = world()
    const one = session(here)
    await commit(one, ['a'])
    await one.sync.flush()
    expect(one.sync.state().acceptedCursor).toBe('vv:1')

    await commit(one, ['b'])
    here.server.conflict = true
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state()).toMatchObject({ status: 'idle' })

    const pulls = one.transport.calls
      .filter((call) => call.method === 'pull')
      .map((call) => call.input as { since?: string })
    expect(pulls).toEqual([{ since: 'vv:1' }])
    const pushed = one.transport.calls
      .filter((call) => call.method === 'push')
      .map((call) => (call.input as { key: string }).key)
    expect(pushed).toEqual(['key-1', 'key-2', 'key-3'])
    expect(here.server.tokens).toEqual(['a', 'b'])
  })

  test('a pull whose cursor the server no longer holds bootstraps, and the new cursor replaces it', async () => {
    const here = world()
    const one = session(here)
    await commit(one, ['a'])
    await one.sync.flush()
    // The server was rebuilt without the ops that cursor named.
    here.server.cursor = 'vv:9'
    here.server.revision = { position: 9n, digest: 'd9' }
    await commit(one, ['b'])
    here.server.conflict = true

    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    const pulls = one.transport.calls
      .filter((call) => call.method === 'pull')
      .map((call) => call.input as { since?: string })
    expect(pulls).toEqual([{ since: 'vv:1' }, {}])
    expect(one.sync.state().acceptedCursor).toBe('vv:10')
  })

  test('a revision position past 2^53 is kept as a decimal string, on the device and in the state', async () => {
    const here = world()
    here.server.revision = { position: 9007199254740993n, digest: 'huge' }
    const one = session(here)
    await commit(one, ['a'])
    await one.sync.flush()
    const position = here.server.revision.position.toString()
    expect(position).toBe('9007199254740994')
    expect(one.sync.state().revision).toEqual({
      position,
      digest: `d${position}`,
    })

    const second = session(here)
    await second.sync.open()
    expect(second.sync.state().revision).toEqual({
      position,
      digest: `d${position}`,
    })
  })
})

describe('an answer this device cannot record', () => {
  test('is uncertain, and the frozen key stays for the same delivery again', async () => {
    const here = world()
    const one = session(here)
    await commit(one, ['a'])
    let release = () => {}
    let started = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const out = new Promise<void>((resolve) => {
      started = resolve
    })
    const push = one.transport.push
    one.transport.push = async (input) => {
      started()
      await gate
      return push(input)
    }
    const flushing = one.sync.flush()
    await out
    // The server answers, and the device cannot commit the answer.
    here.device.database.failWrite = domError('QuotaExceededError')
    release()
    expect(await flushing).toMatchObject({
      outcome: 'uncertain',
      reason: expect.stringContaining('could not record it'),
    })
    // The server has the bytes and the head still says the push is out: sending it again is the same
    // delivery under the same key, which the server answers from the key it already has.
    expect(here.server.tokens).toEqual(['a'])
    expect(one.sync.state()).toMatchObject({
      status: 'inflight',
      inflight: { key: 'key-1' },
    })
    here.device.database.failWrite = undefined
    await one.sync.flush()
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
    expect(here.server.tokens).toEqual(['a'])
    expect(here.server.keys.size).toBe(1)
  })
})

describe('the account that owned the device is gone', () => {
  test('a push answered while the store was retired is uncertain, and the frozen key is kept', async () => {
    const here = world()
    const one = session(here)
    await commit(one, ['a'])
    let release = () => {}
    let started = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const out = new Promise<void>((resolve) => {
      started = resolve
    })
    const push = one.transport.push
    one.transport.push = async (input) => {
      started()
      await gate
      return push(input)
    }
    const flushing = one.sync.flush()
    await out
    // The account changed while the push was out: the answer arrives and cannot be recorded.
    await one.store.retire('Another account is signed in')
    release()
    expect(await flushing).toMatchObject({ outcome: 'uncertain' })
    expect(one.sync.state()).toMatchObject({
      status: 'inflight',
      inflight: { key: 'key-1' },
    })
    // Every later call is refused, and nothing else is sent on that account's behalf.
    expect(await one.sync.flush()).toMatchObject({
      outcome: 'refused',
      code: 'account_changed',
    })
    expect(
      one.transport.calls.filter((call) => call.method === 'push'),
    ).toHaveLength(1)
  })
})

describe('what a host can ask before anything happened', () => {
  test('state is unknown until the device is read', () => {
    const here = world()
    const one = session(here)
    expect(one.sync.state()).toMatchObject({
      status: 'unknown',
      recovered: false,
    })
  })

  test('discard forgets the head and the segments, and leaves the refused material unread', async () => {
    const here = world()
    const one = session(here)
    await commit(one, ['a'])
    expect(await one.sync.discard()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state()).toMatchObject({ status: 'empty' })
    expect(await listing(here.device, segmentPrefix(KEY))).toEqual([])
    expect(await listing(here.device, 'theorem-sync:head:')).toEqual([])
  })
})
