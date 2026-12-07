// SOURCING: the mounted consumer TR-S10 asks for — `createLayout` (the owner `Workbench` builds, through
// `../adapter`'s layout routes) over the shared sync core, against a device that survives a reload
// (`./test-storage`'s database behind `./checkpoint`'s account store) and a server that holds the record
// the way `theorem_workbench.rs` does (If-Match = the exact revision, `stale_workbench_revision` as a
// 409). Docs: docs/plans/document-engine-v2/STAGE-3-SYNC.md "Domain adapter seam (TR-S10)" and §8 D3.
//
// What these cases are evidence for, at the boundary the product uses rather than inside the mechanism:
// a save's exact bytes are on the device before they are sent; a save whose answer was lost is re-sent
// after a reopen under the same key and lands once; a head another client won is refused, kept, and
// never overwritten; and the records stay inside one account and one workspace.
import { describe, expect, test } from 'bun:test'
import type { Node } from '@rustyreddb/browser'
import { HttpError, stubHost, testEnvironment } from '../environment/test-host'
import { createCheckpoints, createLocalStore } from './checkpoint'
import { createLayout, WORKBENCH_SCHEMA } from './layout'
import type { LayoutDocument } from './layout'
import type { LayoutStatus } from './status'
import { memoryDatabase } from './test-storage'

const DOC: LayoutDocument = {
  current: { dock: { editor: 'center', opaque: [1, 2] } },
  namedLayouts: { Research: { pane: 'left' } },
}
const OTHER: LayoutDocument = {
  current: { dock: { editor: 'right' } },
  namedLayouts: { Minimal: { dock: 2 } },
}

interface Attempt {
  workspaceIdPath: string
  key: string
  ifMatch: string
  body: Record<string, unknown>
}

/**
 * The server: one record per workspace, written only against the revision it holds. `save` is what the
 * next attempt meets: `ok` answers, `lose` applies the write and loses the answer, `down` never reaches
 * the server at all.
 */
function server() {
  const held = new Map<
    string,
    { revision: number; document: LayoutDocument } | undefined
  >()
  const attempts: Attempt[] = []
  const state = {
    save: 'ok' as 'ok' | 'lose' | 'down',
    get: 'ok' as 'ok' | 'down',
  }
  const workbench = {
    get: async (request: { workspaceId: string }) => {
      if (state.get === 'down') throw new Error('socket closed')
      const record = held.get(request.workspaceId)
      if (record === undefined)
        throw new HttpError(404, { code: 'workbench_not_found' })
      return {
        workspaceId: request.workspaceId,
        revision: record.revision,
        schema: WORKBENCH_SCHEMA,
        ...record.document,
      }
    },
    save: async (request: Record<string, unknown>) => {
      const workspace = String(request.workspaceIdPath)
      const body = request.body as {
        workspaceId: string
        revision: number
        current: unknown
        namedLayouts: Record<string, unknown>
      }
      const attempt: Attempt = {
        workspaceIdPath: workspace,
        key: String(request['Idempotency-Key']),
        ifMatch: String(request['If-Match']),
        body: { ...body },
      }
      attempts.push(attempt)
      if (state.save === 'down') throw new Error('socket closed')
      const current = held.get(workspace)
      if ((current?.revision ?? 0) !== Number(attempt.ifMatch)) {
        throw new HttpError(409, {
          code: 'stale_workbench_revision',
          detail: 'The workspace layout changed; reload before saving',
        })
      }
      const written = {
        revision: Number(attempt.ifMatch) + 1,
        document: {
          current: body.current,
          namedLayouts: body.namedLayouts,
        },
      }
      held.set(workspace, written)
      // The write landed; the answer is what never arrives.
      if (state.save === 'lose') throw new Error('socket closed')
      return {
        workspaceId: workspace,
        revision: written.revision,
        schema: WORKBENCH_SCHEMA,
        ...written.document,
      }
    },
  }
  return { workbench, attempts, state, held }
}

/** One device: the account's account-scoped database, which outlives the page that opened it. */
function device() {
  const nodes = new Map<string, Node>()
  return { nodes, database: memoryDatabase(nodes) }
}

type Device = ReturnType<typeof device>

const nodesOf = (where: Device, prefix: string) =>
  [...where.nodes.values()].filter((node) => node.id.startsWith(prefix))

/** The record as it stands on this device: what the next page would read. */
const headOf = (where: Device) =>
  nodesOf(where, 'theorem-sync:head:t1:revisioned:w1')[0]!

/** One mounted owner: a page loading the workbench for one workspace over one device. */
async function mounted(
  srv: ReturnType<typeof server>,
  where: Device,
  workspaceId = 'w1',
  /** How the session answers: the default is a signed-in one that opened the workspace. */
  overrides: Partial<Parameters<typeof testEnvironment>[2]> = {},
) {
  const host = stubHost([])
  ;(host.client as unknown as { workbench: unknown }).workbench = srv.workbench
  const { environment } = testEnvironment(host, undefined, {
    workspaceId,
    ...overrides,
  })
  await environment.settled()
  // One store per account: the device copy and the outbox are in the same database.
  const store = createLocalStore({
    directory: 'theorem-workbench.test',
    account: 't1:p1',
    open: async () => where.database,
  })
  const checkpoints = createCheckpoints({
    directory: 'theorem-workbench.test',
    account: 't1:p1',
    store,
  })
  const statuses: LayoutStatus[] = []
  const layout = createLayout({
    environment: environment as never,
    checkpoints,
    store,
    scope: { account: 't1:p1', tenant: 't1' },
    onStatus: (status) => statuses.push(status),
  })
  return { layout, statuses, store }
}

describe('a save is on the device before it is sent (TR-S10)', () => {
  test('an answered save leaves the exact bytes behind, folded, and the account holding them', async () => {
    const srv = server()
    const where = device()
    const { layout } = await mounted(srv, where)
    const done = await layout.save(DOC, { baseRevision: 0, requestId: 'r1' })
    expect(done).toMatchObject({
      outcome: 'accepted',
      value: { revision: 1, document: DOC, source: 'account' },
    })
    // The request carried the intent whole, once, with the base revision it names.
    expect(srv.attempts).toHaveLength(1)
    expect(srv.attempts[0]).toMatchObject({
      workspaceIdPath: 'w1',
      ifMatch: '0',
      body: { workspaceId: 'w1', revision: 0, ...DOC },
    })
    // The device keeps what it wrote, and nothing of it is left waiting to go out.
    const [head] = nodesOf(where, 'theorem-sync:head:t1:revisioned:w1')
    expect(head?.properties.status).toBe('idle')
    expect(head?.properties.revisionPosition).toBe('1')
    expect(nodesOf(where, 'theorem-sync:seg:')).toHaveLength(0)
    expect(nodesOf(where, 'theorem-sync:refused:')).toHaveLength(0)
  })

  test('a save the server never received is kept, and says it is not confirmed', async () => {
    const srv = server()
    srv.state.save = 'down'
    const where = device()
    const { layout, statuses } = await mounted(srv, where)
    const done = await layout.save(DOC, { baseRevision: 0 })
    expect(done.outcome).toBe('uncertain')
    expect(statuses.at(-1)).toMatchObject({
      kind: 'failed',
      operation: 'save',
      recovery: 'check',
    })
    // The exact bytes are in the outbox, before any answer could have been trusted: the intent the
    // request carried, under the revision it names.
    const [segment] = nodesOf(where, 'theorem-sync:seg')
    expect(segment).toBeDefined()
    expect(JSON.parse(atob(String(segment!.properties.payload)))).toEqual({
      baseRevision: 0,
      document: DOC,
    })
  })
})

describe('offline reopen and reconnect (TR-S01 through the layout owner)', () => {
  test('a save that never reached the account goes out once after a reopen, as frozen', async () => {
    const srv = server()
    const where = device()
    const before = await mounted(srv, where)
    srv.state.save = 'down'
    expect((await before.layout.save(DOC, { baseRevision: 0 })).outcome).toBe(
      'uncertain',
    )
    const frozen = srv.attempts[0]!

    // The page is gone; the database and the account are not. The next page loads the workbench.
    srv.state.save = 'ok'
    const after = await mounted(srv, where)
    const loaded = await after.layout.load()
    expect(loaded).toMatchObject({
      outcome: 'accepted',
      value: { revision: 1, document: DOC, source: 'account' },
    })
    expect(srv.attempts).toHaveLength(2)
    // The same delivery: the key and the body are the ones frozen before the first attempt.
    expect(srv.attempts[1]!.key).toBe(frozen.key)
    expect(srv.attempts[1]!.body).toEqual(frozen.body)
    expect(srv.attempts[1]!.ifMatch).toBe('0')
    expect(srv.held.get('w1')).toEqual({ revision: 1, document: DOC })
    const [head] = nodesOf(where, 'theorem-sync:head:t1:revisioned:w1')
    expect(head?.properties.status).toBe('idle')
  })

  test('a save whose answer was lost lands once: the replay after the reopen is not a second write', async () => {
    const srv = server()
    const where = device()
    const before = await mounted(srv, where)
    srv.state.save = 'lose'
    expect((await before.layout.save(DOC, { baseRevision: 0 })).outcome).toBe(
      'uncertain',
    )
    // It landed, although the page never learned that.
    expect(srv.held.get('w1')).toEqual({ revision: 1, document: DOC })

    srv.state.save = 'ok'
    const after = await mounted(srv, where)
    const loaded = await after.layout.load()
    expect(loaded).toMatchObject({
      outcome: 'accepted',
      value: { revision: 1, document: DOC },
    })
    // Two attempts, one write: the retry named the same key and bytes and was refused as its own replay.
    expect(srv.attempts).toHaveLength(2)
    expect(srv.attempts[1]!.key).toBe(srv.attempts[0]!.key)
    expect(srv.attempts[1]!.body).toEqual(srv.attempts[0]!.body)
    expect(srv.held.get('w1')).toEqual({ revision: 1, document: DOC })
    const [head] = nodesOf(where, 'theorem-sync:head:t1:revisioned:w1')
    expect(head?.properties.status).toBe('idle')
    expect(head?.properties.revisionPosition).toBe('1')
  })
})

describe('a divergence is refused, kept and never overwritten', () => {
  test('the loser of a head race is told, the account keeps the winner, and the next save is made against it', async () => {
    const srv = server()
    const mine = device()
    const theirs = device()
    const one = await mounted(srv, mine)
    expect((await one.layout.save(DOC, { baseRevision: 0 })).outcome).toBe(
      'accepted',
    )

    // Another person's page, which loaded the layout this one wrote, saves their own over it.
    const two = await mounted(srv, theirs)
    const loaded = await two.layout.load()
    expect(loaded).toMatchObject({ value: { revision: 1, document: DOC } })
    expect((await two.layout.save(OTHER, { baseRevision: 1 })).outcome).toBe(
      'accepted',
    )
    expect(srv.held.get('w1')).toEqual({ revision: 2, document: OTHER })

    // This page still believes the record is at 1: its save is a divergence, not a write.
    const stale = await one.layout.save(
      { current: { dock: 'mine' }, namedLayouts: {} },
      { baseRevision: 1 },
    )
    expect(stale).toMatchObject({
      outcome: 'refused',
      code: 'conflict',
      reason: 'The workspace layout changed; reload before saving',
    })
    expect(srv.held.get('w1')).toEqual({ revision: 2, document: OTHER })
    // The bytes that were not written are kept on this device for their owner to decide about, and the
    // refusal stands: nothing local is re-sent from it.
    const [refused] = nodesOf(mine, 'theorem-sync:refused:')
    expect(refused).toBeDefined()
    expect(refused!.properties.code).toBe('layout_conflict')
    expect(headOf(mine).properties.status).toBe('refused')

    // Recovery: the account's layout is read, and the next save is made against it. The read resumes
    // nothing (there is no push to make against a standing refusal) and the refusal keeps standing.
    const reloaded = await one.layout.load()
    expect(reloaded).toMatchObject({
      value: { revision: 2, document: OTHER, source: 'account' },
    })
    expect(headOf(mine).properties.status).toBe('refused')
    expect(nodesOf(mine, 'theorem-sync:refused:')).toHaveLength(1)

    // A new save is a whole document with its own authorized base, so it stands in place of the
    // refusal and is judged on its own bytes.
    const saved = await one.layout.save(DOC, { baseRevision: 2 })
    expect(saved).toMatchObject({ outcome: 'accepted', value: { revision: 3 } })
    expect(srv.held.get('w1')).toEqual({ revision: 3, document: DOC })
    expect(headOf(mine).properties.status).toBe('idle')
    expect(headOf(mine).properties.refused).toBeUndefined()
    // Retention is the owner's to clear: the material that was refused is still there to read.
    expect(nodesOf(mine, 'theorem-sync:refused:')).toHaveLength(1)
  })
})

describe('the records stay in their account and their workspace', () => {
  test('two workspaces on one device keep their own intents, and neither sends the other’s', async () => {
    const srv = server()
    const where = device()
    const one = await mounted(srv, where, 'w1')
    const two = await mounted(srv, where, 'w2')
    srv.state.save = 'down'
    expect((await one.layout.save(DOC, { baseRevision: 0 })).outcome).toBe(
      'uncertain',
    )
    expect((await two.layout.save(OTHER, { baseRevision: 0 })).outcome).toBe(
      'uncertain',
    )
    const heads = nodesOf(where, 'theorem-sync:head:t1:revisioned:')
    expect(heads.map((node) => node.id).sort()).toEqual([
      'theorem-sync:head:t1:revisioned:w1',
      'theorem-sync:head:t1:revisioned:w2',
    ])
    expect(srv.attempts.map((attempt) => attempt.workspaceIdPath)).toEqual([
      'w1',
      'w2',
    ])
    expect(srv.attempts.map((attempt) => attempt.body.current)).toEqual([
      DOC.current,
      OTHER.current,
    ])

    // A page does not re-send a save whose answer was just lost while the wait it set is up.
    srv.state.save = 'ok'
    srv.attempts.length = 0
    await one.layout.load()
    expect(srv.attempts).toHaveLength(0)

    // A reopened page for w1 sends its own bytes once, and w2's stay where they are.
    const reopened = await mounted(srv, where, 'w1')
    expect(await reopened.layout.load()).toMatchObject({
      value: { revision: 1, document: DOC },
    })
    expect(srv.attempts).toHaveLength(1)
    expect(srv.attempts[0]!.workspaceIdPath).toBe('w1')
    expect(srv.held.get('w1')).toEqual({ revision: 1, document: DOC })
    expect(srv.held.get('w2')).toBeUndefined()
  })
})

describe('a device with nothing held sends nothing', () => {
  test('a load of an untouched layout is one read', async () => {
    const srv = server()
    const { layout } = await mounted(srv, device())
    expect(await layout.load()).toMatchObject({
      outcome: 'accepted',
      value: { revision: 0, document: undefined },
    })
    expect(srv.attempts).toHaveLength(0)
  })
})

describe('a session that cannot answer yet does not cost the person the edit', () => {
  test('a save made before any session answered keeps its bytes, and a later session sends them', async () => {
    const srv = server()
    const where = device()
    // The page loaded while the host was unreachable: no CSRF token was ever obtained.
    const offline = await mounted(srv, where, 'w1', {
      bootstrap: async () => {
        throw new Error('offline')
      },
    })
    const kept = await offline.layout.save(DOC, { baseRevision: 0 })
    expect(kept.outcome).toBe('uncertain')
    // Nothing left the device (there was no session to carry it) and nothing was lost either.
    expect(srv.attempts).toHaveLength(0)
    const [segment] = nodesOf(where, 'theorem-sync:seg')
    expect(JSON.parse(atob(String(segment!.properties.payload)))).toEqual({
      baseRevision: 0,
      document: DOC,
    })

    // The session answers again, and the next page sends exactly what was frozen.
    srv.state.save = 'ok'
    const signedIn = await mounted(srv, where)
    const loaded = await signedIn.layout.load()
    expect(loaded).toMatchObject({
      outcome: 'accepted',
      value: { revision: 1, document: DOC },
    })
    expect(srv.attempts).toHaveLength(1)
    expect(srv.attempts[0]!.body).toMatchObject({ revision: 0, ...DOC })
    expect(srv.held.get('w1')).toEqual({ revision: 1, document: DOC })
  })

  test('a signed-out session refuses the save and keeps nothing', async () => {
    const srv = server()
    const where = device()
    const signedOut = await mounted(srv, where, 'w1', {
      bootstrap: async () => {
        throw new HttpError(401, { code: 'session_expired' })
      },
    })
    const done = await signedOut.layout.save(DOC, { baseRevision: 0 })
    expect(done).toMatchObject({
      outcome: 'refused',
      code: 'environment_unavailable',
    })
    expect(srv.attempts).toHaveLength(0)
    expect(nodesOf(where, 'theorem-sync:seg')).toHaveLength(0)
    expect(nodesOf(where, 'theorem-sync:head:')).toHaveLength(0)
  })
})
