// A push that goes in parts reaches the server whole before the record says idle, and `retryRefused` leaves alone what it must.
// Beside protocol.test.ts, whose harness it repeats: the core, the page adapter, the SDK-shaped transport and test-pages' server.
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
import {
  PageSession,
  blockView,
  loadPage,
  pageCapabilities,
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
import registrationJson from '../../pages/registry/blocks-registration.json'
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

const transactions = (server: PagesServer) =>
  server.calls.flatMap((call) =>
    call.method === 'transact' ? [call.request] : [],
  )

beforeEach(() => {
  clock = 1000
  keys = 0
  actors = 0
})


const capabilities = pageCapabilities(registrationJson)
const headsEqual = (a: A.Heads, b: A.Heads) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())

describe('a push that goes in parts when the held segments were folded into the base', () => {
  test('kind change, its undo and typing, then a coalesce: everything reaches the server before the record says idle', async () => {
    const here = world()
    const one = await fresh(here)
    const step = async (fn: () => void) => {
      const before = one.session.heads()
      fn()
      one.session.closeGroup()
      await one.sync.append({ payload: toBase64(one.session.exportSince(before)) })
    }
    await step(() => one.session.changeKind(BLOCK, 'list', capabilities, { style: 'unordered' }))
    await step(() => one.session.undo())
    await step(() => one.session.insertText(BLOCK, 0, 'hi'))
    expect(await one.sync.coalesce()).toMatchObject({ outcome: 'accepted' })
    expect(one.sync.state().segments.count).toBe(0)
    expect(await one.sync.flush()).toMatchObject({ outcome: 'accepted' })
    expect(transactions(here.server).length).toBeGreaterThanOrEqual(2)
    expect(headsEqual(A.getHeads(here.server.doc), one.session.heads())).toBe(true)
    expect(one.sync.state().status).toBe('idle')
  })
})

describe('retryRefused', () => {
  test('a change refused alone is not asked about again; a head that is not refused is left alone', async () => {
    const here = world()
    const one = await fresh(here)
    await save(one, 'a')
    here.server.refuse = { code: 'projection_mismatch', status: 422, title: 'no' }
    await one.sync.flush()
    expect(one.sync.state()).toMatchObject({ status: 'refused', refused: { alone: true } })
    const sent = transactions(here.server).length
    expect(await one.sync.retryRefused()).toMatchObject({ outcome: 'accepted', value: { status: 'refused' } })
    await one.sync.flush()
    expect(transactions(here.server)).toHaveLength(sent)
    const two = device(here)
    await two.sync.open()
    await two.sync.restore()
    expect(await two.sync.retryRefused()).toMatchObject({ value: { status: 'refused' } })
    await two.sync.flush()
    expect(transactions(here.server)).toHaveLength(sent)
    const three = await fresh(world())
    await save(three, 'x')
    expect(await three.sync.retryRefused()).toMatchObject({ value: { status: 'pending' } })
  })
})
