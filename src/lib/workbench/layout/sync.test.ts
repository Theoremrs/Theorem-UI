// SOURCING: `@theoremharness/sdk`'s workbench request and answer types, as `theorem_workbench.rs` checks
// them (If-Match = the exact revision, `stale_workbench_revision` as a 409), and docs/plans/
// document-engine-v2/STAGE-3-SYNC.md "Domain adapter seam (TR-S10)": the `revisioned` half of the
// second consumer, exercised on its own - encoding, fold, push and what a 409 means - before the owner
// tests in ./layout-sync.test.ts drive it through the real layout.
import { describe, expect, test } from 'bun:test'
import { HttpError } from '../environment/test-host'
import type { LayoutDocument } from './layout'
import { createRevisionedLayout, WORKBENCH_SCHEMA } from './sync'
import type { LayoutRoutes } from './sync'
import type { SyncRefusalClass } from '@/lib/sync'

const DOC: LayoutDocument = {
  current: { dock: { pane: 'left' } },
  namedLayouts: { Research: { dock: 1 } },
}
const OTHER: LayoutDocument = {
  current: { dock: { pane: 'right' } },
  namedLayouts: {},
}

interface Held {
  revision: number
  document: LayoutDocument | undefined
}

/** The server: one record, written only against the revision it holds. */
function server(initial?: Held) {
  let held = initial
  const requests: Record<string, unknown>[] = []
  const options: (Record<string, unknown> | undefined)[] = []
  const workbench = {
    get: async (): Promise<unknown> => {
      if (!held || held.document === undefined)
        throw new HttpError(404, { code: 'workbench_not_found' })
      return {
        workspaceId: 'w1',
        revision: held.revision,
        schema: WORKBENCH_SCHEMA,
        current: held.document.current,
        namedLayouts: held.document.namedLayouts,
      }
    },
    save: async (
      request: Record<string, unknown>,
      requestOptions?: Record<string, unknown>,
    ): Promise<unknown> => {
      requests.push(request)
      options.push(requestOptions)
      const expected = Number(request['If-Match'])
      if ((held?.revision ?? 0) !== expected)
        throw new HttpError(409, {
          code: 'stale_workbench_revision',
          detail: 'The workspace layout changed; reload before saving',
        })
      const body = request.body as {
        current: unknown
        namedLayouts: Record<string, unknown>
      }
      held = {
        revision: expected + 1,
        document: { current: body.current, namedLayouts: body.namedLayouts },
      }
      return {
        workspaceId: 'w1',
        revision: held.revision,
        schema: WORKBENCH_SCHEMA,
        ...held.document,
      }
    },
  }
  return {
    routes: workbench,
    requests,
    options,
    held: () => held,
    set: (next: Held | undefined) => {
      held = next
    },
  }
}

/** The adapter over a double whose `get`/`save` a case may still replace. */
function adapter(routes: unknown) {
  return createRevisionedLayout({
    scope: { account: 't1:p1', tenant: 't1', workspaceId: 'w1' },
    recordId: 'w1',
    workspaceId: 'w1',
    routes: routes as LayoutRoutes,
    headers: () => ({
      workspaceId: 'w1',
      'X-CSRF-Token': 'token',
      'Idempotency-Key': 'unused',
    }),
  })
}

describe('the payload is the intent', () => {
  test('a frozen intent encodes to the same bytes every time, and answers back as the same intent', async () => {
    const layout = adapter(server().routes)
    const payload = layout.hold({ baseRevision: 4, document: DOC })
    expect(layout.hold({ baseRevision: 4, document: DOC })).toBe(payload)
    await layout.restore(payload)
    expect(layout.held()).toEqual({ baseRevision: 4, document: DOC })
    expect(await layout.pending(undefined)).toEqual({ payload })
  })

  test('a copy of the account holds no intent, so nothing is pushed from it', async () => {
    const layout = adapter(server().routes)
    const pull = await layout.pull({})
    await layout.restore(pull.payload!)
    expect(layout.held()).toBeUndefined()
  })

  test('there is nothing to send before an intent is held', async () => {
    const layout = adapter(server().routes)
    expect(layout.pending(undefined)).rejects.toThrow(
      'holds no layout save to send',
    )
  })

  test('documents fold last-one-wins, verbatim: a replacement, never a merge', async () => {
    const layout = adapter(server().routes)
    const first = layout.hold({ baseRevision: 1, document: DOC })
    const second = layout.hold({ baseRevision: 2, document: OTHER })
    expect(await layout.fold(first, [first, second])).toBe(second)
    expect(await layout.fold(second, [])).toBe(second)
  })

  test('what was folded is what a save may claim: the accepted bytes are the last ones folded', async () => {
    const layout = adapter(server().routes)
    const mine = layout.hold({ baseRevision: 3, document: DOC })
    const theirs = layout.hold({ baseRevision: 3, document: OTHER })
    expect(layout.accepted()).toBeUndefined()
    await layout.fold(undefined, [mine])
    expect(layout.accepted()).toBe(mine)
    // A later cycle that folded another intent's bytes is not this save's revision.
    await layout.fold(mine, [theirs])
    expect(layout.accepted()).toBe(theirs)
    expect(layout.accepted()).not.toBe(mine)
    // Folding nothing keeps the last answer, rather than forgetting it.
    await layout.fold(theirs, [])
    expect(layout.accepted()).toBe(theirs)
    // The bytes a push would carry are the held intent's, exactly.
    expect(layout.frozen()).toBe(theirs)
  })

  test('a copy of the account is not an answer for this device’s work', async () => {
    const layout = adapter(server().routes)
    const mine = layout.hold({ baseRevision: 3, document: DOC })
    await layout.fold(undefined, [mine])
    expect(layout.accepted()).toBe(mine)
    // Restoring what the account holds says nothing was accepted here.
    await layout.restore((await layout.pull({})).payload!)
    expect(layout.accepted()).toBeUndefined()
  })
})

describe('push', () => {
  test('names the intent’s own base revision and its frozen key, and never retries inside the SDK', async () => {
    const stub = server({ revision: 3, document: DOC })
    const layout = adapter(stub.routes)
    const payload = layout.hold({ baseRevision: 3, document: OTHER })
    const answer = await layout.push({ key: 'k-1', payload })
    expect(answer.revision?.position).toBe(4)
    expect(answer.cursor).toBe('4')
    expect(stub.requests[0]).toMatchObject({
      'X-CSRF-Token': 'token',
      'Idempotency-Key': 'k-1',
      'If-Match': '3',
      workspaceIdPath: 'w1',
      body: {
        workspaceId: 'w1',
        revision: 3,
        schema: WORKBENCH_SCHEMA,
        ...OTHER,
      },
    })
    expect(stub.options[0]).toEqual({ maxRetries: 0 })
  })

  test('a head that already holds the frozen bytes is an accepted replay: a lost answer is not written twice', async () => {
    // The save landed and the answer was lost: the retry is refused by the CAS, and the record says why.
    const stub = server({ revision: 4, document: OTHER })
    const layout = adapter(stub.routes)
    const payload = layout.hold({ baseRevision: 3, document: OTHER })
    const answer = await layout.push({ key: 'k-1', payload })
    expect(answer.revision?.position).toBe(4)
    expect(stub.held()).toEqual({ revision: 4, document: OTHER })
  })

  test('a head another client won is refused as a divergence, and is never a retryable conflict', async () => {
    const stub = server({ revision: 5, document: DOC })
    const layout = adapter(stub.routes)
    const payload = layout.hold({ baseRevision: 3, document: OTHER })
    let refusal: unknown
    try {
      await layout.push({ key: 'k-1', payload })
    } catch (error) {
      refusal = error
    }
    expect(layout.classify(refusal)).toEqual({
      class: 'refused',
      code: 'layout_conflict',
      reason: 'The workspace layout changed; reload before saving',
    })
    expect(stub.held()).toEqual({ revision: 5, document: DOC })
  })

  test('a head that could not be read leaves the frozen bytes where they are', async () => {
    const stub = server({ revision: 4, document: OTHER })
    const layout = adapter(stub.routes)
    const payload = layout.hold({ baseRevision: 3, document: OTHER })
    stub.routes.get = async () => {
      throw new Error('socket closed')
    }
    let refusal: unknown
    try {
      await layout.push({ key: 'k-1', payload })
    } catch (error) {
      refusal = error
    }
    expect(layout.classify(refusal)).toMatchObject({
      class: 'uncertain',
      code: 'layout_unconfirmed',
    })
  })
})

describe('classify', () => {
  const layout = adapter(server().routes)
  const cases: Array<[string, unknown, SyncRefusalClass, string | undefined]> =
    [
      [
        'signed out',
        new HttpError(401, { code: 'session_expired' }),
        'refused',
        'signed_out',
      ],
      [
        'forbidden',
        new HttpError(403, { code: 'denied' }),
        'refused',
        'forbidden',
      ],
      [
        'too large',
        new HttpError(413, { code: 'workbench_payload_too_large' }),
        'refused',
        'workbench_payload_too_large',
      ],
      ['rate limited', new HttpError(429), 'retry', undefined],
      ['server error', new HttpError(503), 'uncertain', undefined],
      ['never reached', new Error('socket closed'), 'uncertain', undefined],
    ]
  for (const [name, error, expected, code] of cases) {
    test(`${name} is ${expected}`, () => {
      const refusal = layout.classify(error)
      expect(refusal.class).toBe(expected)
      if (code !== undefined) expect(refusal.code).toBe(code)
    })
  }

  test('a bare 409 is kept, not retried: a whole document has nothing to fold a divergence into', () => {
    const refusal = layout.classify(
      new HttpError(409, { code: 'stale_workbench_revision' }),
    )
    expect(refusal).toMatchObject({ class: 'refused', code: 'conflict' })
  })
})

describe('pull', () => {
  test('answers the record as a whole, with the revision it is at', async () => {
    const layout = adapter(server({ revision: 7, document: DOC }).routes)
    const pulled = await layout.pull({})
    expect(pulled.cursor).toBe('7')
    expect(pulled.revision?.position).toBe(7)
    expect(pulled.remote).toBeUndefined()
    await layout.restore(pulled.payload!)
    expect(layout.held()).toBeUndefined()
  })

  test('a record nobody has written is revision 0, not a failure', async () => {
    const pulled = await adapter(server().routes).pull({})
    expect(pulled.cursor).toBe('0')
    expect(pulled.revision?.position).toBe(0)
  })

  test('a saved layout is applied by its owner, and the core says so instead of pretending', async () => {
    const layout = adapter(server().routes)
    expect(
      layout.applyRemote({ revision: 1, document: DOC, source: 'account' }),
    ).rejects.toThrow('restored by the workbench load')
  })
})
