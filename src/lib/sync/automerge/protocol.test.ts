// SOURCING: none - bun:test over the whole sync path for a page: the core (../core), the page adapter
// (./adapter), the SDK-shaped transport (../document-transport) and ./test-pages' server, which answers the
// SDK's own request and answer types over a real Automerge page. The device's records are the account store
// from ../../workbench/layout/checkpoint over the fake database, as the crash matrix uses it.
//
// This is the protocol's contract: one key per delivery, the cursor the server named and never a live
// version, a conflict pulled and retried under a new key, a lost answer waited out and sent again as the
// same delivery, a refused batch kept whole, history the document lacks completed or refused.
import { beforeEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import type { Node } from '@rustyreddb/browser'
import { Theorem, TheoremError } from '@theoremharness/sdk'
import {
  PageSession,
  blockView,
  encodeHeads,
  loadPage,
} from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { createLocalStore } from '../../workbench/layout/checkpoint'
import { memoryDatabase } from '../../workbench/layout/test-storage'
import type { SyncScope } from '../adapter'
import { toBase64 } from '../base64'
import { createSync } from '../core'
import type { Sync, SyncBackoff } from '../core'
import { createDocumentTransport } from '../document-transport'
import { createPageAdapter, pageCursor } from './adapter'
import { pagesServer, SCHEMA, seedPage } from './test-pages'
import type { PagesServer } from './test-pages'

const DOC = 'doc-1'
const BLOCK = 'p1'
const SCOPE: SyncScope = {
  account: 't1:p1',
  tenant: 't1',
  workspaceId: 'w1',
}
/** One page every device and the server start from: peers of one history, not strangers. */
const BASE = A.save(seedPage(BLOCK, ''))

let clock = 1000
const tick = () => (clock += 1)
const advance = (ms: number) => {
  clock += ms
}
let keys = 0
let actors = 0

/** The device: the account's database (which survives a reload) and the server it talks to. */
interface World {
  nodes: Map<string, Node>
  database: ReturnType<typeof memoryDatabase>
  server: PagesServer
}

const world = (options: { position?: bigint } = {}): World => {
  const nodes = new Map<string, Node>()
  const server = pagesServer({
    documentId: DOC,
    page: loadPage(BASE, 'ffffffff'),
  })
  if (options.position !== undefined) server.position = options.position
  return { nodes, database: memoryDatabase(nodes), server }
}

/** A session: one open store, one live page, one transport over the world's server. */
interface Device {
  sync: Sync
  session: PageSession
}

function device(
  here: World,
  backoff?: SyncBackoff,
  /** The live page, when this device opened one: a reload starts from the common base. */
  open?: PageSession,
): Device {
  actors += 1
  const session =
    open ??
    new PageSession(loadPage(BASE, actors.toString(16).padStart(8, '0')))
  const transport = createDocumentTransport({
    documentId: DOC,
    schema: SCHEMA,
    routes: here.server,
    csrf: async () => here.server.csrf,
    cursorOf: pageCursor,
  })
  const adapter = createPageAdapter(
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
  return { sync, session }
}

const headOf = async (server: PagesServer) => {
  const { summary } = await server.get({ documentId: DOC, schema: SCHEMA })
  return {
    position: summary.revision.position,
    digest: summary.revision.contentDigest,
  }
}

/**
 * A device as a host opens it: the live page IS the head just read, and the device says so before anything
 * is appended. Without this, the first batch would be a delta from history the device never wrote down.
 */
async function fresh(here: World, backoff?: SyncBackoff): Promise<Device> {
  actors += 1
  const held = device(
    here,
    backoff,
    new PageSession(
      loadPage(A.save(here.server.doc), actors.toString(16).padStart(8, '0')),
    ),
  )
  const adopted = await held.sync.adopt(await headOf(here.server))
  if (adopted.outcome !== 'accepted')
    throw new Error('the head was not adopted')
  return held
}

const body = (holder: { readonly doc: PageDocument }) =>
  blockView(holder.doc, BLOCK).text

/** An edit at the end of the block, as the bytes the host reports for it. */
function edit(held: Device, text: string): string {
  const before = held.session.heads()
  held.session.insertText(BLOCK, body(held.session).length, text)
  return toBase64(held.session.exportSince(before))
}

/** A committed local batch, as a host reports it: the live page has the edit, the outbox says so. */
const save = (held: Device, text: string) =>
  held.sync.append({ payload: edit(held, text) })

const cursorOf = (server: PagesServer) =>
  toBase64(encodeHeads(A.getHeads(server.doc)))
const transactions = (server: PagesServer) =>
  server.calls.flatMap((call) =>
    call.method === 'transact' ? [call.request] : [],
  )
const pulls = (server: PagesServer) =>
  server.calls.flatMap((call) =>
    call.method === 'updates' ? [call.request] : [],
  )
const snapshots = (server: PagesServer) =>
  server.calls.filter((call) => call.method === 'snapshot').length

beforeEach(() => {
  clock = 1000
  keys = 0
  actors = 0
})

describe('a pull to the head closes with the revision it named', () => {
  test('the first push names the head the device opened on', async () => {
    const here = world()
    const one = await fresh(here)
    expect(await save(one, 'a')).toMatchObject({ outcome: 'accepted' })
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    // The head was read once, to open; nothing is pulled, and the push names the revision it was opened at.
    expect(here.server.calls.map((call) => call.method)).toEqual([
      'get',
      'transact',
    ])
    const [pushed] = transactions(here.server)
    expect(pushed?.expectedRevision.position).toBe(1n)
    expect(one.sync.state()).toMatchObject({
      status: 'idle',
      revision: { position: '2' },
      acceptedCursor: cursorOf(here.server),
    })
    expect(body(here.server)).toBe('a')
  })

  test('a page the server already holds is the base the device opened on', async () => {
    const here = world()
    // Another writer's head is there before this device reads anything.
    here.server.write(BLOCK, 'B')
    const one = await fresh(here)
    await save(one, 'a')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    const [pushed] = transactions(here.server)
    // The bootstrap's own revision is the precondition, and the receipt's is what the device records next.
    expect(pushed?.expectedRevision.position).toBe(2n)
    expect(one.sync.state()).toMatchObject({
      status: 'idle',
      revision: { position: '3' },
    })
    // Both sides hold both writes.
    expect(body(here.server)).toContain('B')
    expect(body(one.session)).toContain('B')
    expect(body(here.server)).toContain('a')
  })

  test('a second cycle with nothing held sends nothing', async () => {
    const here = world()
    const one = await fresh(here)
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
    const one = await fresh(here)
    await save(one, 'a')
    await one.sync.flush()
    const stored = one.sync.state().acceptedCursor
    expect(stored).toBe(cursorOf(here.server))

    // Another writer commits while this device is idle, and this device edits on top of what it had.
    here.server.write(BLOCK, 'B')
    await save(one, 'b')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    // The pull's `since` is the cursor the device stored, not the live heads, which name the local
    // changes the server does not hold.
    expect(pulls(here.server)).toEqual([
      { documentId: DOC, schema: SCHEMA, since: stored as string },
    ])
    const pushed = transactions(here.server)
    // The first delivery, the one the head conflict refused, and the retry: a conflict never reuses a key.
    expect(pushed).toHaveLength(3)
    expect(pushed[0]?.idempotencyKey).not.toBe(pushed[1]?.idempotencyKey)
    expect(pushed[1]?.idempotencyKey).not.toBe(pushed[2]?.idempotencyKey)
    // The retry was folded on the other writer's head.
    expect(pushed[2]?.expectedRevision.position).toBe(3n)
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
    expect(body(here.server)).toContain('B')
    expect(body(here.server)).toContain('b')
  })
})

describe('an answer that never arrived is one delivery, not two', () => {
  test('the same key and bytes go out after the wait, and land once', async () => {
    const here = world()
    const one = await fresh(here, { baseMs: 500, maxMs: 4000 })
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
    expect(here.server.answered).toBe(2)
    expect(body(here.server)).toBe('ab')
  })

  test('a delivery frozen before a reload still says what the cursor becomes when it lands', async () => {
    const here = world()
    const first = await fresh(here)
    await save(first, 'a')
    await first.sync.flush()
    await save(first, 'b')

    here.server.loseAnswer = true
    await first.sync.flush()
    expect(first.sync.state()).toMatchObject({ status: 'uncertain' })

    // The device reloads with the push still frozen: the live page is the base and nothing is pulled, so the
    // cursor the answer records can only be the one frozen beside the bytes.
    const second = device(here)
    await second.sync.open()
    expect(await second.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(second.sync.state()).toMatchObject({ status: 'idle' })
    expect(second.sync.state().acceptedCursor).toBe(cursorOf(here.server))
    expect(here.server.applied).toHaveLength(2)
  })
})

describe('a cursor the server can no longer place bootstraps', () => {
  test('the whole head is read again, and the device push names the rebuilt revision', async () => {
    const here = world()
    const one = await fresh(here)
    await save(one, 'a')
    await one.sync.flush()
    const before = snapshots(here.server)

    // The authority refuses the stored cursor (it was rebuilt without the changes the cursor names).
    const updates = here.server.updates.bind(here.server)
    here.server.updates = async () => {
      here.server.updates = updates
      throw new TheoremError({
        statusCode: 412,
        body: {
          schema: SCHEMA,
          correlationId: 'stale',
          code: 'stale_update_cursor',
          status: 412,
          title: 'The cursor is not one this page holds',
        } as Theorem.DocumentProblem,
      })
    }
    here.server.write(BLOCK, 'B')
    await save(one, 'b')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    expect(snapshots(here.server)).toBe(before + 1)
    expect(one.sync.state()).toMatchObject({
      status: 'idle',
      acceptedCursor: cursorOf(here.server),
      revision: { position: here.server.position.toString() },
    })
    // Nothing local was dropped and nothing was resurrected that the server refused.
    expect(body(here.server)).toContain('B')
    expect(body(here.server)).toContain('b')
    expect(body(here.server)).toContain('a')
  })
})

describe('projection mismatch', () => {
  test('on a read, bootstrap the head without sending a transaction', async () => {
    const here = world()
    const one = await fresh(here)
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
      acceptedCursor: cursorOf(here.server),
    })
  })

  test('on a write, retain the rejected material and do not retry it', async () => {
    const here = world()
    const one = await fresh(here)
    await save(one, 'a')
    await one.sync.flush()
    const before = here.server.calls.length

    await save(one, 'b')
    here.server.refuse = {
      code: 'projection_mismatch',
      status: 422,
      title: 'The body and its projection disagree',
    }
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
    expect(
      here.server.calls
        .slice(before)
        .map((call) => call.method)
        .filter((method) => method !== 'get'),
    ).toEqual(['transact'])
    expect(body(here.server)).toBe('a')
    expect(body(one.session)).toBe('ab')
  })
})

describe('a device that only opens and restores sends nothing', () => {
  test('the kept copy is put back into the live page, and the outbox waits for a flush', async () => {
    const here = world()
    const first = await fresh(here)
    await save(first, 'a')
    const sent = here.server.calls.length

    // A reload: the device's records survive, the live page does not.
    const second = device(here)
    expect(await second.sync.open()).toMatchObject({ outcome: 'accepted' })
    expect(await second.sync.restore()).toMatchObject({ outcome: 'accepted' })
    expect(body(second.session)).toBe('a')
    expect(second.sync.state()).toMatchObject({
      status: 'pending',
      recovered: true,
    })
    expect(here.server.calls).toHaveLength(sent)
  })

  test('after an accepted push the copy holds the server state and the local edits, and a reload proves it', async () => {
    const here = world()
    const one = await fresh(here)
    await save(one, 'a')
    await one.sync.flush()

    const second = device(here)
    await second.sync.open()
    await second.sync.restore()
    expect(body(second.session)).toBe('a')

    await save(second, 'b')
    await second.sync.flush()
    expect(second.sync.state()).toMatchObject({ status: 'idle' })

    const third = device(here)
    await third.sync.open()
    await third.sync.restore()
    expect(body(third.session)).toBe('ab')
  })
})

describe('a revision position is carried exactly', () => {
  test('a u64 past 2^53 is a decimal string on the device and a BigInt in the transaction', async () => {
    const here = world({ position: 9007199254740993n })
    const one = await fresh(here)
    await save(one, 'a')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })

    const [pushed] = transactions(here.server)
    expect(pushed?.expectedRevision.position).toBe(9007199254740993n)
    expect(pushed?.['If-Match']).toBe('9007199254740993')
    expect(one.sync.state().revision?.position).toBe('9007199254740994')

    // And it survives the reload as the same digits.
    const second = device(here)
    await second.sync.open()
    expect(second.sync.state().revision?.position).toBe('9007199254740994')
  })
})

describe('a pull whose history the page lacks is completed', () => {
  const adapterFor = (here: World, session: PageSession) =>
    createPageAdapter(
      { scope: SCOPE, recordId: DOC, session },
      createDocumentTransport({
        documentId: DOC,
        schema: SCHEMA,
        routes: here.server,
        csrf: async () => here.server.csrf,
        cursorOf: pageCursor,
      }),
    )

  test('a delta that cannot be applied on its own is followed by the whole head', async () => {
    const here = world()
    here.server.write(BLOCK, 'a')
    const between = A.getHeads(here.server.doc)
    here.server.write(BLOCK, 'b')
    // Only the second write: the change it depends on is not in the bytes.
    const part = A.saveSince(here.server.doc, between)

    const target = new PageSession(loadPage(BASE, '0000beef'))
    await adapterFor(here, target).applyRemote(part)

    expect(snapshots(here.server)).toBe(1)
    expect(body(target)).toBe('ab')
  })

  test('a kept copy that is only part of the history is refused, not half-applied', async () => {
    const here = world()
    const held = device(here)
    edit(held, 'a')
    const afterFirst = held.session.heads()
    edit(held, 'b')
    const second = toBase64(held.session.exportSince(afterFirst))

    const target = new PageSession(loadPage(BASE, '0000beef'))
    await expect(adapterFor(here, target).restore(second)).rejects.toThrow()
    expect(body(target)).toBe('')
    expect(here.server.calls).toHaveLength(0)
  })
})

describe('a device whose only batches are its own can still restore them', () => {
  test('the head it read at open is the base, and a reload rebuilds the edit from it', async () => {
    const here = world()
    // Another writer's head is there before this device reads anything.
    here.server.write(BLOCK, 'B')
    // The host has just opened the page, so the live state IS the head, and it says so before anything
    // is appended.
    const first = await fresh(here)
    const sent = here.server.calls.filter((call) => call.method !== 'get')
    expect(sent).toHaveLength(0)
    await save(first, 'a')

    // The reload: the common base, the same records, nothing sent.
    const second = device(here)
    await second.sync.open()
    expect(await second.sync.restore()).toMatchObject({ outcome: 'accepted' })
    expect(body(second.session)).toBe('Ba')

    // And the push that follows names the head the base was read at.
    expect(await second.sync.flush()).toMatchObject({ outcome: 'accepted' })
    const [pushed] = transactions(here.server)
    expect(pushed?.expectedRevision.position).toBe(2n)
    expect(body(here.server)).toBe('Ba')
  })
})

describe('reading the head without sending anything', () => {
  test('another client’s write arrives, and nothing is pushed for it', async () => {
    const here = world()
    const one = await fresh(here)
    await save(one, 'a')
    await one.sync.flush()
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
    const sent = here.server.calls.length

    // Another client commits while this device is idle.
    here.server.write(BLOCK, 'B')
    const pulled = await one.sync.poll()

    expect(pulled).toMatchObject({ outcome: 'accepted' })
    // Inbound bytes are in the live page and in the copy; nothing was sent.
    expect(body(one.session)).toContain('B')
    expect(here.server.calls.slice(sent).map((call) => call.method)).toEqual([
      'updates',
    ])
    expect(one.sync.state()).toMatchObject({
      status: 'idle',
      acceptedCursor: cursorOf(here.server),
    })
    // The next cycle still has nothing to say, and says it.
    const before = here.server.calls.length
    await one.sync.flush()
    expect(here.server.calls).toHaveLength(before)
  })

  test('a pull that could not be answered does not go on to push', async () => {
    const here = world()
    const one = await fresh(here)
    await save(one, 'a')
    await one.sync.flush()

    // The head moved, and the read of it is what fails.
    here.server.write(BLOCK, 'B')
    await save(one, 'b')
    here.server.down = true
    expect(await one.sync.poll()).toMatchObject({ outcome: 'accepted' })
    here.server.down = false
    // No transaction was attempted: the head the push would name is the one the
    // pull just failed to read.
    expect(transactions(here.server)).toHaveLength(1)
    expect(one.sync.state().status).toBe('uncertain')

    // The wait is served, and then the batch goes out once.
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(transactions(here.server)).toHaveLength(1)
    advance(1000)
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
    expect(body(here.server)).toContain('b')
  })
})

describe('material the authority refused', () => {
  test('is not re-sent by the next keystroke, and only a batch that supersedes it is', async () => {
    const here = world()
    const one = await fresh(here)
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

    // A later batch depends on the refused changes: it is kept, and the head
    // still says what happened rather than turning back to `pending`.
    await save(one, 'c')
    expect(one.sync.state().status).toBe('refused')
    expect(one.sync.state().segments.count).toBeGreaterThan(0)
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(transactions(here.server)).toHaveLength(refused)
    expect(body(here.server)).toBe('a')

    // A domain whose batch replaces the whole value can supersede the refusal:
    // that is the one way the head is allowed to become pushable again.
    await one.sync.append({ payload: edit(one, 'd'), supersedes: true })
    expect(one.sync.state().status).toBe('pending')
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
  })
})

describe('a coalesced copy still delivers what it folded', () => {
  test('a coalesce with no push frozen, then a push, reaches the authority', async () => {
    const here = world()
    const one = await fresh(here)
    // The head the device read is its copy's base: one cursor the server named.
    await save(one, 'a')
    // Coalesce folds the unaccepted batch into the base and retires its segment,
    // so a freeze that exported from the base's own heads would have nothing to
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
    expect(body(here.server)).toBe('a')
    expect(one.sync.state()).toMatchObject({ status: 'idle' })
  })
})

test('a second live tab catches up to its own device checkpoint without sending an echo', async () => {
  const here = world()
  const one = await fresh(here)
  const two = device(here)
  await two.sync.open()

  await save(one, 'shared')
  expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
  expect(body(two.session)).toBe('')
  expect(await two.sync.poll()).toMatchObject({ outcome: 'accepted' })
  expect(pulls(here.server).at(-1)?.since).toBe(cursorOf(here.server))
  expect(body(two.session)).toBe('shared')
  expect(two.sync.state().status).toBe('idle')
  expect(transactions(here.server)).toHaveLength(1)
})
