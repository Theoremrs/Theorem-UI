// SOURCING: none - bun:test over the whole S2 path: the core (../core), the Loro domain adapter
// (./adapter), the SDK-shaped transport (./transport) and ./test-documents' server, which answers the SDK's
// own request and answer types over a real Loro document. The device's records are the account store from
// ../../workbench/layout/checkpoint over the fake database, as S1's crash matrix uses it.
import { beforeEach, describe, expect, test } from 'bun:test'
import type { Node } from '@rustyreddb/browser'
import { Theorem } from '@theoremharness/sdk'
import { LoroDoc } from 'loro-crdt/base64'
import { createLocalStore } from '../../workbench/layout/checkpoint'
import { memoryDatabase } from '../../workbench/layout/test-storage'
import type { SyncScope } from '../adapter'
import { createSync } from '../core'
import type { Sync, SyncBackoff } from '../core'
import { createLoroAdapter } from './adapter'
import { fromBase64, toBase64 } from './session'
import type { LoroSyncSession } from './session'
import { documentsServer, edit, SCHEMA, testSession } from './test-documents'
import type { DocumentsServer } from './test-documents'
import { createDocumentTransport } from './transport'
import type { DocumentTransport } from './transport'

const DOC = 'doc-1'
const SCOPE: SyncScope = {
  account: 't1:p1',
  tenant: 't1',
  workspaceId: 'w1',
}

let clock = 1000
const tick = () => (clock += 1)
const advance = (ms: number) => {
  clock += ms
}
let keys = 0

/** The device: the account's database (which survives a reload) and the server it talks to. */
interface World {
  nodes: Map<string, Node>
  database: ReturnType<typeof memoryDatabase>
  server: DocumentsServer
}

const world = (options: { position?: bigint } = {}): World => {
  const nodes = new Map<string, Node>()
  const server = documentsServer({ documentId: DOC })
  if (options.position !== undefined) {
    server.position = options.position
    server.digest = `d${options.position}`
  }
  return { nodes, database: memoryDatabase(nodes), server }
}

/** A session: one open store, one live document, one transport over the world's server. */
interface Device {
  sync: Sync
  doc: LoroDoc
  session: LoroSyncSession
  transport: DocumentTransport
}

function device(
  here: World,
  backoff?: SyncBackoff,
  /** The live document, when this device opened one: a reload starts empty. */
  open?: LoroDoc,
): Device {
  const doc = open ?? new LoroDoc()
  const session = testSession(doc)
  const transport = createDocumentTransport({
    documentId: DOC,
    schema: SCHEMA,
    routes: here.server,
    csrf: async () => here.server.csrf,
  })
  const adapter = createLoroAdapter(
    { scope: SCOPE, recordId: DOC, session },
    transport,
  )
  const store = createLocalStore({
    directory: 'acct',
    account: SCOPE.account,
    open: async () => here.database,
  })
  const sync = createSync({
    store,
    adapter,
    now: tick,
    newKey: () => `key-${++keys}`,
    ...(backoff !== undefined ? { backoff } : {}),
  })
  return { sync, doc, session, transport }
}

/** A committed local batch, as a host reports it: the live document has the edit, the outbox says so. */
const save = (held: Device, text: string) =>
  held.sync.append({ payload: edit(held.doc, text) })

const body = (doc: LoroDoc) => doc.getText('body').toString()
const cursorOf = (doc: LoroDoc) => toBase64(doc.version().encode())
const transactions = (server: DocumentsServer) =>
  server.calls.flatMap((call) =>
    call.method === 'transact' ? [call.request] : [],
  )
const pulls = (server: DocumentsServer) =>
  server.calls.flatMap((call) =>
    call.method === 'updates' ? [call.request] : [],
  )
const snapshots = (server: DocumentsServer) =>
  server.calls.filter((call) => call.method === 'snapshot').length

beforeEach(() => {
  clock = 1000
  keys = 0
})

describe('a pull to the head closes with the revision it named', () => {
  test('the first push bootstraps, then names the head the bootstrap answered', async () => {
    const here = world()
    const one = device(here)
    expect(await save(one, 'a')).toMatchObject({ outcome: 'accepted' })
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    // No cursor and no revision to build on: the head is read whole, and the retry names it.
    expect(here.server.calls.map((call) => call.method)).toEqual([
      'snapshot',
      'transact',
    ])
    const [pushed] = transactions(here.server)
    expect(pushed?.expectedRevision).toEqual({
      position: 0n,
      contentDigest: 'd0',
    })
    expect(one.sync.state()).toMatchObject({
      status: 'idle',
      revision: { position: '1', digest: 'd1' },
      acceptedCursor: cursorOf(here.server.doc),
    })
    expect(body(here.server.doc)).toBe('a')
  })

  test('a document the server already holds is named by the pull, not by the live version vector', async () => {
    const here = world()
    // Another writer's head is there before this device reads anything.
    here.server.write('B')
    const one = device(here)
    await save(one, 'a')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    const [pushed] = transactions(here.server)
    // The bootstrap's own revision is the precondition, and the receipt's is what the device records next.
    expect(pushed?.expectedRevision).toEqual({
      position: 1n,
      contentDigest: 'd1',
    })
    expect(one.sync.state()).toMatchObject({
      status: 'idle',
      revision: { position: '2', digest: 'd2' },
    })
    // Both sides hold both writes.
    expect(body(here.server.doc)).toContain('B')
    expect(body(one.doc)).toContain('B')
  })

  test('a second cycle with nothing held sends nothing', async () => {
    const here = world()
    const one = device(here)
    await save(one, 'a')
    await one.sync.flush()
    const before = here.server.calls.length
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(here.server.calls).toHaveLength(before)
  })
})

describe('a head conflict is pulled, folded and retried under a new key', () => {
  test('the pull sends the stored cursor, and the retry names the head it pulled', async () => {
    const here = world()
    const one = device(here)
    await save(one, 'a')
    await one.sync.flush()
    const stored = one.sync.state().acceptedCursor
    expect(stored).toBe(cursorOf(one.doc))

    // Another writer commits while this device is idle, and this device edits on top of what it had.
    here.server.write('B')
    await save(one, 'b')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    // The pull's `since` is the cursor the device stored - not the live version vector, which names the
    // local ops the server does not hold.
    expect(pulls(here.server)).toEqual([
      { documentId: DOC, schema: SCHEMA, since: stored as string },
    ])
    const pushed = transactions(here.server)
    // The first delivery, the one the head conflict refused, and the retry: a conflict never reuses a key.
    expect(pushed).toHaveLength(3)
    expect(pushed[0]?.idempotencyKey).not.toBe(pushed[1]?.idempotencyKey)
    expect(pushed[1]?.idempotencyKey).not.toBe(pushed[2]?.idempotencyKey)
    // The retry was folded on the other writer's head.
    expect(pushed[2]?.expectedRevision).toEqual({
      position: 2n,
      contentDigest: 'd2',
    })
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
    expect(body(here.server.doc)).toContain('B')
    expect(body(here.server.doc)).toContain('b')
  })
})

describe('an answer that never arrived is one delivery, not two', () => {
  test('the same key and bytes go out after the wait, and land once', async () => {
    const here = world()
    const one = device(here, { baseMs: 500, maxMs: 4000 })
    await save(one, 'a')
    await one.sync.flush()
    await save(one, 'b')

    // The server applied the bytes and the answer was lost on the way back.
    here.server.loseAnswer = true
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state()).toMatchObject({ status: 'uncertain' })
    const sent = transactions(here.server).length

    // Nothing is sent while the lost answer is recent: the frozen key and bytes stay.
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(transactions(here.server)).toHaveLength(sent)

    advance(1000)
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state()).toMatchObject({ status: 'idle' })

    const pushed = transactions(here.server)
    expect(pushed.at(-1)?.idempotencyKey).toBe(pushed.at(-2)?.idempotencyKey)
    // Two deliveries were accepted for two batches: the third transaction was the same delivery again.
    expect(here.server.applied).toHaveLength(2)
    expect(here.server.keys.size).toBe(2)
  })

  test('a delivery frozen before a reload still says what the cursor becomes when it lands', async () => {
    const here = world()
    const first = device(here)
    await save(first, 'a')
    await first.sync.flush()
    await save(first, 'b')

    here.server.loseAnswer = true
    await first.sync.flush()
    expect(first.sync.state()).toMatchObject({ status: 'uncertain' })

    // The device reloads with the push still frozen: the live document is empty and nothing is pulled, so the
    // cursor the answer records can only be the one frozen beside the bytes.
    const second = device(here)
    await second.sync.open()
    expect(await second.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(second.sync.state()).toMatchObject({ status: 'idle' })
    expect(second.sync.state().acceptedCursor).toBe(cursorOf(here.server.doc))
    expect(here.server.applied).toHaveLength(2)
  })
})

describe('a cursor the server can no longer place bootstraps', () => {
  test('the whole head is read again, and the device push names the rebuilt revision', async () => {
    const here = world()
    const one = device(here)
    await save(one, 'a')
    await one.sync.flush()

    // The authority was rebuilt without the ops the device's cursor names.
    here.server.replace()
    await save(one, 'b')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    // The first bootstrap and this one; the cursor it answered is the one the device kept.
    expect(snapshots(here.server)).toBe(2)
    expect(one.sync.state()).toMatchObject({
      status: 'idle',
      acceptedCursor: cursorOf(here.server.doc),
      revision: {
        position: here.server.position.toString(),
        digest: here.server.digest,
      },
    })
    // Nothing local was dropped and nothing was resurrected that the server refused.
    expect(body(here.server.doc)).toBe('ab')
  })
})

describe('projection mismatch', () => {
  test('on a read, bootstrap the head without sending a transaction', async () => {
    const here = world()
    const one = device(here)
    await save(one, 'a')
    await one.sync.flush()
    const bootstraps = snapshots(here.server)
    const sent = transactions(here.server).length

    here.server.updates = async () => {
      throw new Theorem.documents.UnprocessableEntityError({
        schema: SCHEMA,
        correlationId: 'read-correlation',
        code: 'projection_mismatch',
        status: 422,
        title: 'The read cursor does not match the projection',
      })
    }
    expect(await one.sync.poll()).toMatchObject({ outcome: 'accepted' })

    expect(snapshots(here.server)).toBe(bootstraps + 1)
    expect(transactions(here.server)).toHaveLength(sent)
    expect(one.sync.state()).toMatchObject({
      status: 'idle',
      acceptedCursor: cursorOf(here.server.doc),
    })
  })

  test('on a write, retain the rejected material and do not retry it', async () => {
    const here = world()
    const one = device(here)
    await save(one, 'a')
    await one.sync.flush()
    const before = here.server.calls.length

    await save(one, 'b')
    here.server.mismatch = true
    expect(await one.sync.flush()).toMatchObject({
      outcome: 'accepted',
      value: {
        status: 'refused',
        segments: { count: 1 },
        refused: { code: 'projection_mismatch' },
      },
    })
    await one.sync.poll()
    await one.sync.flush()
    expect(here.server.calls.slice(before).map((call) => call.method)).toEqual([
      'transact',
    ])
    expect(body(here.server.doc)).toBe('a')
    expect(body(one.doc)).toBe('ab')
  })
})

describe('a device that only opens and restores sends nothing', () => {
  test('the kept copy is put back into the live document, and the outbox waits for a flush', async () => {
    const here = world()
    const first = device(here)
    await save(first, 'a')
    const sent = here.server.calls.length

    // A reload: the device's records survive, the live document does not.
    const second = device(here)
    expect(await second.sync.open()).toMatchObject({ outcome: 'accepted' })
    expect(await second.sync.restore()).toMatchObject({ outcome: 'accepted' })
    expect(body(second.doc)).toBe('a')
    expect(second.sync.state()).toMatchObject({
      status: 'pending',
      recovered: true,
    })
    expect(here.server.calls).toHaveLength(sent)
  })

  test('after an accepted push the copy holds the server state and the local edits, and a reload proves it', async () => {
    const here = world()
    const one = device(here)
    await save(one, 'a')
    await one.sync.flush()

    const second = device(here)
    await second.sync.open()
    await second.sync.restore()
    expect(body(second.doc)).toBe('a')

    await save(second, 'b')
    await second.sync.flush()
    expect(second.sync.state()).toMatchObject({ status: 'idle' })

    const third = device(here)
    await third.sync.open()
    await third.sync.restore()
    expect(body(third.doc)).toBe('ab')
  })
})

describe('a revision position is carried exactly', () => {
  test('a u64 past 2^53 is a decimal string on the device and a BigInt in the transaction', async () => {
    const here = world({ position: 9007199254740993n })
    const one = device(here)
    await save(one, 'a')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    const [pushed] = transactions(here.server)
    expect(pushed?.expectedRevision.position).toBe(9007199254740993n)
    expect(pushed?.['If-Match']).toBe('9007199254740993')
    expect(one.sync.state().revision).toEqual({
      position: '9007199254740994',
      digest: 'd9007199254740994',
    })

    // And it survives the reload as the same digits.
    const second = device(here)
    await second.sync.open()
    expect(second.sync.state().revision?.position).toBe('9007199254740994')
  })
})

describe('a pull whose history the document lacks is completed', () => {
  test('a delta that cannot be applied on its own is followed by the whole head', async () => {
    const here = world()
    here.server.write('a')
    const between = here.server.doc.version()
    here.server.write('b')
    // Only the second write: its dependency is not in the bytes.
    const part = here.server.doc.export({ mode: 'update', from: between })

    const target = new LoroDoc()
    const adapter = createLoroAdapter(
      { scope: SCOPE, recordId: DOC, session: testSession(target) },
      createDocumentTransport({
        documentId: DOC,
        schema: SCHEMA,
        routes: here.server,
        csrf: async () => here.server.csrf,
      }),
    )
    await adapter.applyRemote(fromBase64(toBase64(part)))

    expect(snapshots(here.server)).toBe(1)
    expect(body(target)).toBe('ab')
  })

  test('a kept copy that is only part of the history is refused, not half-applied', async () => {
    const here = world()
    const held = new LoroDoc()
    edit(held, 'a')
    const second = edit(held, 'b')

    const target = new LoroDoc()
    const adapter = createLoroAdapter(
      { scope: SCOPE, recordId: DOC, session: testSession(target) },
      createDocumentTransport({
        documentId: DOC,
        schema: SCHEMA,
        routes: here.server,
        csrf: async () => here.server.csrf,
      }),
    )
    await expect(adapter.restore(second)).rejects.toThrow()
    expect(body(target)).toBe('')
    expect(here.server.calls).toHaveLength(0)
  })
})

describe('a device whose only batches are its own can still restore them', () => {
  test('the head it read at open is the base, and a reload rebuilds the edit from it', async () => {
    const here = world()
    // Another writer's head is there before this device reads anything.
    here.server.write('B')
    // The host has just opened the document, so the live state IS the head.
    const first = device(
      here,
      undefined,
      LoroDoc.fromSnapshot(here.server.doc.export({ mode: 'snapshot' })),
    )
    // It says so before anything is appended. Without this, the first batch is a
    // delta from history the device never wrote down.
    expect(
      await first.sync.adopt({
        position: here.server.position,
        digest: here.server.digest,
      }),
    ).toMatchObject({ outcome: 'accepted' })
    expect(here.server.calls).toHaveLength(0)
    await save(first, 'a')

    // The reload: a fresh document, the same records, nothing sent.
    const second = device(here)
    await second.sync.open()
    expect(await second.sync.restore()).toMatchObject({ outcome: 'accepted' })
    expect(body(second.doc)).toBe('Ba')

    // And the push that follows names the head the base was read at.
    expect(await second.sync.flush()).toMatchObject({ outcome: 'accepted' })
    const [pushed] = transactions(here.server)
    expect(pushed?.expectedRevision).toMatchObject({ position: 1n })
    expect(body(here.server.doc)).toBe('Ba')
  })
})

describe('reading the head without sending anything', () => {
  test('another client’s write arrives, and nothing is pushed for it', async () => {
    const here = world()
    const one = device(here)
    await save(one, 'a')
    await one.sync.flush()
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
    const sent = here.server.calls.length

    // Another client commits while this device is idle.
    here.server.write('B')
    const pulled = await one.sync.poll()

    expect(pulled).toMatchObject({ outcome: 'accepted' })
    // Inbound bytes are in the live document and in the copy; nothing was sent.
    expect(body(one.doc)).toContain('B')
    expect(here.server.calls.slice(sent).map((call) => call.method)).toEqual([
      'updates',
    ])
    expect(one.sync.state()).toMatchObject({
      status: 'idle',
      acceptedCursor: cursorOf(here.server.doc),
    })
    // The next cycle still has nothing to say, and says it.
    const before = here.server.calls.length
    await one.sync.flush()
    expect(here.server.calls).toHaveLength(before)
  })

  test('a pull that could not be answered does not go on to push', async () => {
    const here = world()
    const one = device(here)
    await save(one, 'a')
    await one.sync.flush()

    // The head moved, and the read of it is what fails.
    here.server.write('B')
    await save(one, 'b')
    here.server.offline = true
    expect(await one.sync.poll()).toMatchObject({ outcome: 'accepted' })
    here.server.offline = false
    // No transaction was attempted: the head the push would name is the one the
    // pull just failed to read.
    expect(transactions(here.server)).toHaveLength(1)
    expect(one.sync.state().status).toBe('uncertain')

    // A lost answer is waited out, and then the same bytes go out once.
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(transactions(here.server)).toHaveLength(1)
    advance(1000)
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
    expect(body(here.server.doc)).toContain('b')
  })
})

describe('material the authority refused', () => {
  test('is not re-sent by the next keystroke, and only a batch that supersedes it is', async () => {
    const here = world()
    const one = device(here)
    await save(one, 'a')
    await one.sync.flush()
    await save(one, 'b')
    // The authority refuses the batch whole, with its own reason.
    here.server.refuse = {
      code: 'schema_unsupported',
      status: 422,
      title: 'This build cannot hold that block',
    }
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state().status).toBe('refused')
    const refused = transactions(here.server).length

    // A later batch depends on the refused operations: it is kept, and the head
    // still says what happened rather than turning back to `pending`.
    await save(one, 'c')
    expect(one.sync.state().status).toBe('refused')
    expect(one.sync.state().segments.count).toBeGreaterThan(0)
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(transactions(here.server)).toHaveLength(refused)
    expect(body(here.server.doc)).toBe('a')

    // A domain whose batch replaces the whole value can supersede the refusal:
    // that is the one way the head is allowed to become pushable again.
    here.server.refuse = undefined
    await one.sync.append({ payload: edit(one.doc, 'd'), supersedes: true })
    expect(one.sync.state().status).toBe('pending')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
  })
})

describe('a coalesced copy still delivers what it folded', () => {
  test('a coalesce with no push frozen, then a push, reaches the authority', async () => {
    const here = world()
    const one = device(here)
    // The head the device read is its copy's base: one cursor the server named.
    expect(
      await one.sync.adopt({
        position: here.server.position,
        digest: here.server.digest,
      }),
    ).toMatchObject({ outcome: 'accepted' })
    await save(one, 'a')
    // Coalesce folds the unaccepted batch into the base and retires its segment,
    // so a freeze that exported from the base's own vector would have nothing to
    // say. The delivery is measured from the cursor the server last named.
    expect(await one.sync.coalesce()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state()).toMatchObject({
      status: 'pending',
      segments: { count: 0 },
    })

    // An idle readback still leaves work folded into the base pending.
    expect(await one.sync.poll()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state().status).toBe('pending')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(body(here.server.doc)).toBe('a')
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
  })
})

test('a second live tab catches up to its own device checkpoint without sending an echo', async () => {
  const here = world()
  const one = device(here)
  const two = device(here)
  await one.sync.adopt({
    position: here.server.position,
    digest: here.server.digest,
  })
  await two.sync.open()

  await save(one, 'shared')
  expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
  expect(body(two.doc)).toBe('')
  expect(await two.sync.poll()).toMatchObject({ outcome: 'accepted' })
  expect(pulls(here.server).at(-1)?.since).toBe(cursorOf(here.server.doc))
  expect(body(two.doc)).toBe('shared')
  expect(two.sync.state().status).toBe('idle')
  expect(transactions(here.server)).toHaveLength(1)
})
