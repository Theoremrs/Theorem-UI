// IMP-APP-031 (UI-10, APP-05, APP-09): where an App operation can run, and
// whether the run was told what came of it, are kept apart from the work.
// A closed page advertises nothing and starts nothing; a receipt that was not
// acknowledged is sent again as it was, under one delivery identity, without
// the work being done again; and work whose outcome the page could not recover
// is reported to the owner as unknown, never as applied. Every refusal below
// has a positive control: the same flow, with the fault removed, goes through.
//
// The page's executor, its owner and its shelf are stand-ins (`FixtureHost`,
// `FakeOwner`, `FixtureShelf`): this is unit evidence for the page's side. The
// owner's replay of the same receipt, and its refusal of a different one, are
// the Rust owner's own tests (client_operations.rs).
import { describe, expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import type { Shelf } from '@/lib/face/book'
import type { AppInspection } from './app-inspect'
import {
  APP_EXECUTORS,
  APP_OPERATIONS,
  AppOperationScope,
  BROWSER_PAGE_HOST,
  CLIENT_OUTCOME_UNKNOWN,
  DELIVERIES_KEPT,
  DeliveryLedger,
  ExecutorAvailability,
  NO_LIVE_HOST,
  appTurnOptions,
  deliveryIdOf,
  pageScope,
  repeatOf,
  serveAppRequests,
} from './app-operations'
import type {
  AppOperationHost,
  AppReceipt,
  AppRequest,
  ReceiptPost,
} from './app-operations'

const CLEAN: AppInspection = {
  built: true,
  started: true,
  files: ['main.tsx'],
  problems: [],
  omitted: 0,
  typesChecked: true,
  ranMs: 1500,
  rendered: { text: 'Alder Birch', elements: 6 },
}

/** The page's executor, counting what it runs. `gate` holds a run open; `fail` makes it throw. */
function fixtureHost(options: { gate?: Promise<void>; fail?: string } = {}) {
  const counter = { executions: 0 }
  const host: AppOperationHost = {
    running: { app: () => undefined, list: () => [] },
    inspect: async () => {
      counter.executions += 1
      await options.gate
      if (options.fail) throw new Error(options.fail)
      return CLEAN
    },
    load: async () => {
      throw new Error('no saved App is read here')
    },
    notebookPage: async () => '',
    visible: async () => undefined,
  }
  return { host, counter }
}

/** The run's side of a receipt: what it was given, and under which delivery identity. */
function fakeOwner() {
  const received: Array<{
    requestRef: string
    receipt: AppReceipt
    deliveryId: string
  }> = []
  const post: ReceiptPost = async (request, receipt, deliveryId) => {
    received.push({ requestRef: request.requestRef, receipt, deliveryId })
  }
  return { received, post }
}

/** A post that never answers: the page is gone before the run acknowledges. */
const hungPost = () => {
  const entered: Array<string> = []
  const post: ReceiptPost = (request) => {
    entered.push(request.requestRef)
    return new Promise<never>(() => {})
  }
  return { entered, post }
}

/** What the page keeps between lives. `refuse` makes every write fail, as a full or blocked store does. */
function fixtureShelf(refuse = false): Shelf & { items: Map<string, string> } {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      if (refuse) throw new Error('QuotaExceededError')
      items.set(key, value)
    },
  }
}

const request = (
  ref: string,
  overrides: Partial<AppRequest> = {},
): AppRequest => ({
  runId: 'run-031',
  requestRef: ref,
  operation: 'app.check',
  args: { html: '<p>Draft</p>' },
  expectedRevision: 3,
  ...overrides,
})

async function until(condition: () => boolean, what: string) {
  for (let waited = 0; !condition(); waited += 1) {
    if (waited > 2_000) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(1)
  }
}

const noDelay = () => 0
const declared = APP_OPERATIONS.map(({ name }) => name)
const advertisedBy = (scope: AppOperationScope) =>
  appTurnOptions(scope).clientOperations.map(({ name }) => name)

describe('AT-APP-031-01: the host closes after the work and before the receipt is acknowledged', () => {
  test('the work is not redone, the receipt is delivered on resume under its delivery identity, and nothing is advertised while the host is closed', async () => {
    const shelf = fixtureShelf()
    const page = new AppOperationScope({ shelf })
    const { host, counter } = fixtureHost()
    const unanswered = hungPost()
    const ref = 'at-031-01'

    // Positive control: with the host mounted, both operations are advertised.
    expect(advertisedBy(page)).toEqual(declared)

    // The page does the work once and starts sending the receipt, which is
    // never acknowledged: the page is gone first.
    void page.serve([request(ref)], {
      host,
      post: unanswered.post,
      retryDelay: noDelay,
    })
    await until(() => unanswered.entered.length === 1, 'the receipt to be sent')
    expect(counter.executions).toBe(1)
    expect(page.status(request(ref))).toEqual({
      executor: 'live',
      effect: { state: 'settled', outcome: 'applied' },
      delivery: 'pending',
    })

    page.close()

    // While the host is closed nothing is advertised, and a request is not
    // started: the work is not done by anyone else, and is not claimed done.
    expect(advertisedBy(page)).toEqual([])
    expect(appTurnOptions(page)).toEqual({ clientOperations: [] })
    expect(page.status(request(ref)).executor).toBe('closed')
    const idle = fakeOwner()
    await page.serve([request('at-031-01-while-closed')], {
      host,
      post: idle.post,
    })
    expect(counter.executions).toBe(1)
    expect(idle.received).toEqual([])
    expect(page.ledger.get('at-031-01-while-closed')).toBeUndefined()

    // Resume: the host is back. The receipt that was made is delivered; the
    // work is not made again.
    page.mount()
    expect(advertisedBy(page)).toEqual(declared)
    const owner = fakeOwner()
    await page.serve([request(ref)], {
      host,
      post: owner.post,
      retryDelay: noDelay,
    })
    expect(counter.executions).toBe(1)
    expect(owner.received).toHaveLength(1)
    expect(owner.received[0]).toEqual({
      requestRef: ref,
      deliveryId: deliveryIdOf(ref),
      receipt: { outcome: 'applied', result: CLEAN, revision: 3 },
    })
    expect(deliveryIdOf(ref)).toBe(`client-operation-receipt:${ref}`)
    expect(page.status(request(ref))).toEqual({
      executor: 'live',
      effect: { state: 'settled', outcome: 'applied' },
      delivery: 'acknowledged',
    })
  })

  test('a new page over the same shelf finds the receipt and delivers it, without redoing the work', async () => {
    const shelf = fixtureShelf()
    const { host, counter } = fixtureHost()
    const first = new AppOperationScope({ shelf })
    const unanswered = hungPost()
    void first.serve([request('at-031-reload')], {
      host,
      post: unanswered.post,
      retryDelay: noDelay,
    })
    await until(() => unanswered.entered.length === 1, 'the receipt to be sent')
    first.close()

    // The page is reloaded: a new life, with nothing in memory but the shelf.
    const reloaded = new AppOperationScope({ shelf })
    expect(reloaded.ledger.owed().map(({ requestRef }) => requestRef)).toEqual([
      'at-031-reload',
    ])
    const owner = fakeOwner()
    await reloaded.serve([request('at-031-reload')], {
      host,
      post: owner.post,
      retryDelay: noDelay,
    })
    expect(counter.executions).toBe(1)
    expect(owner.received.map((sent) => sent.deliveryId)).toEqual([
      'client-operation-receipt:at-031-reload',
    ])
    expect(owner.received[0]!.receipt.outcome).toBe('applied')
    expect(reloaded.ledger.owed()).toEqual([])
  })

  test('work whose outcome cannot be recovered is reported as unknown, never as applied, and is not redone', async () => {
    const shelf = fixtureShelf()
    const hold = Promise.withResolvers<void>()
    const { host, counter } = fixtureHost({ gate: hold.promise })
    const first = new AppOperationScope({ shelf })
    const never = fakeOwner()
    const ref = 'at-031-unknown'

    // The page begins the work and closes before it records what came of it.
    void first.serve([request(ref)], {
      host,
      post: never.post,
      retryDelay: noDelay,
    })
    await until(() => counter.executions === 1, 'the work to begin')
    expect(first.status(request(ref)).effect).toEqual({ state: 'started' })
    first.close()
    expect(first.status(request(ref)).effect).toEqual({
      state: 'unknown',
      repeat: 'safe',
    })

    // What the dead life's work does after the page closed changes nothing.
    hold.resolve()
    await Bun.sleep(10)
    expect(first.ledger.get(ref)?.phase).toBe('started')
    expect(never.received).toEqual([])

    // The next life reports what it knows: that the work began, and nothing more.
    const next = new AppOperationScope({ shelf })
    const owner = fakeOwner()
    await next.serve([request(ref)], {
      host,
      post: owner.post,
      retryDelay: noDelay,
    })
    expect(counter.executions).toBe(1)
    expect(owner.received).toHaveLength(1)
    const [sent] = owner.received
    expect(sent!.deliveryId).toBe(deliveryIdOf(ref))
    expect(sent!.receipt).toMatchObject({
      outcome: 'interrupted',
      reason: CLIENT_OUTCOME_UNKNOWN,
      revision: 3,
      result: { unknown: true, operation: 'app.check', repeat: 'safe' },
    })
    expect(
      owner.received.some(({ receipt }) => receipt.outcome === 'applied'),
    ).toBe(false)
    expect(next.status(request(ref))).toEqual({
      executor: 'live',
      effect: { state: 'unknown', repeat: 'safe' },
      delivery: 'acknowledged',
    })
  })

  test('positive control: an acknowledged receipt resumes with no reconciliation and no second sending', async () => {
    const shelf = fixtureShelf()
    const { host, counter } = fixtureHost()
    const first = new AppOperationScope({ shelf })
    const owner = fakeOwner()
    await first.serve([request('at-031-acked')], {
      host,
      post: owner.post,
      retryDelay: noDelay,
    })
    expect(owner.received).toHaveLength(1)
    expect(counter.executions).toBe(1)

    // A later life is told the request is still pending, as a stale view can.
    const resumed = new AppOperationScope({ shelf })
    await resumed.serve([request('at-031-acked')], {
      host,
      post: owner.post,
      retryDelay: noDelay,
    })
    expect(owner.received).toHaveLength(1)
    expect(counter.executions).toBe(1)
    expect(resumed.status(request('at-031-acked'))).toEqual({
      executor: 'live',
      effect: { state: 'settled', outcome: 'applied' },
      delivery: 'acknowledged',
    })
    // Nothing of the receipt's result is kept once the run has it.
    expect(resumed.ledger.get('at-031-acked')?.receipt).toEqual({
      outcome: 'applied',
      revision: 3,
    })
  })

  test('a control whose outcome was lost reads the page before it is asked again', async () => {
    const shelf = fixtureShelf()
    // The earlier life began an app.control request and left no outcome.
    const earlier = new AppOperationScope({ shelf, mounted: false })
    earlier.ledger.begin(
      request('at-031-control', {
        operation: 'app.control',
        args: { action: 'invoke', name: 'play' },
      }),
    )
    const { host, counter } = fixtureHost()
    const next = new AppOperationScope({ shelf })
    const owner = fakeOwner()
    await next.serve(
      [
        request('at-031-control', {
          operation: 'app.control',
          args: { action: 'invoke', name: 'play' },
        }),
      ],
      { host, post: owner.post, retryDelay: noDelay },
    )
    expect(counter.executions).toBe(0)
    expect(owner.received).toHaveLength(1)
    expect(owner.received[0]!.receipt).toMatchObject({
      outcome: 'interrupted',
      reason: CLIENT_OUTCOME_UNKNOWN,
      result: {
        unknown: true,
        operation: 'app.control',
        repeat: 'read_state_first',
      },
    })
    // The same loss for the read says asking again is safe.
    expect(repeatOf('app.check')).toBe('safe')
    expect(repeatOf('app.control')).toBe('read_state_first')
  })
})

describe('what is advertised follows the host that is mounted', () => {
  test('nothing is declared until a host is mounted, and nothing after it closes', () => {
    const availability = new ExecutorAvailability()
    const page = new AppOperationScope({ mounted: false, availability })
    expect(advertisedBy(page)).toEqual([])
    expect(availability.execution('app.check')).toEqual({
      state: 'unavailable',
      code: NO_LIVE_HOST,
      requires: BROWSER_PAGE_HOST,
      detail: expect.stringContaining('nothing ran'),
    })
    page.mount()
    expect(advertisedBy(page)).toEqual(declared)
    expect(availability.execution('app.check')).toEqual({
      state: 'host',
      host: BROWSER_PAGE_HOST,
    })
    page.close()
    expect(advertisedBy(page)).toEqual([])
  })

  test('a host mounted twice stays live until both are unmounted', () => {
    const availability = new ExecutorAvailability()
    const first = availability.mount(BROWSER_PAGE_HOST)
    const second = availability.mount(BROWSER_PAGE_HOST)
    first()
    first()
    expect(availability.isLive(BROWSER_PAGE_HOST)).toBe(true)
    second()
    expect(availability.isLive(BROWSER_PAGE_HOST)).toBe(false)
  })

  test('an operation with no declared requirement is not reported available, and the others are', () => {
    const page = new AppOperationScope()
    expect(page.availability.execution('kit.open')).toBeUndefined()
    expect(
      page.advertised([{ name: 'kit.open' }, { name: 'app.check' }]),
    ).toEqual([{ name: 'app.check' }])
  })

  test("the page's own scope follows the page: pagehide closes it, and only a restored page opens it again", () => {
    try {
      // Positive control: the page is open, and the turn is told what it can ask.
      expect(appTurnOptions().clientOperations.map(({ name }) => name)).toEqual(
        declared,
      )
      window.dispatchEvent(new Event('pagehide'))
      expect(appTurnOptions().clientOperations).toEqual([])
      // A page shown again that was not restored from the cache is not a host.
      window.dispatchEvent(
        Object.assign(new Event('pageshow'), { persisted: false }),
      )
      expect(appTurnOptions().clientOperations).toEqual([])
      window.dispatchEvent(
        Object.assign(new Event('pageshow'), { persisted: true }),
      )
      expect(appTurnOptions().clientOperations.map(({ name }) => name)).toEqual(
        declared,
      )
    } finally {
      pageScope.mount()
    }
  })

  test('every declared App operation has an executor requirement, and no requirement is for one that is not declared', () => {
    expect(Object.keys(APP_EXECUTORS).toSorted()).toEqual(declared.toSorted())
    for (const requirement of Object.values(APP_EXECUTORS))
      expect(requirement).toEqual({ liveHost: BROWSER_PAGE_HOST })
  })
})

describe('serving with a closed host and an unacknowledged receipt', () => {
  test('a request left while the host was closed is run once when it comes back', async () => {
    const page = new AppOperationScope({ mounted: false })
    const { host, counter } = fixtureHost()
    const owner = fakeOwner()
    await page.serve([request('at-031-closed')], { host, post: owner.post })
    expect(counter.executions).toBe(0)
    expect(page.ledger.get('at-031-closed')).toBeUndefined()
    page.mount()
    await page.serve([request('at-031-closed')], { host, post: owner.post })
    await page.serve([request('at-031-closed')], { host, post: owner.post })
    expect(counter.executions).toBe(1)
    expect(owner.received).toHaveLength(1)
  })

  test('a receipt the run did not acknowledge is sent again the next time it is reported, as it was', async () => {
    const page = new AppOperationScope({ shelf: fixtureShelf() })
    const { host, counter } = fixtureHost()
    const ids: Array<string> = []
    const down: ReceiptPost = async (_request, _receipt, deliveryId) => {
      ids.push(deliveryId)
      throw new Error('network down')
    }
    await page.serve([request('at-031-resend')], {
      host,
      post: down,
      retryDelay: noDelay,
    })
    // Seven sendings, the first and six retries, every one under the same identity.
    expect(ids).toHaveLength(7)
    expect(new Set(ids)).toEqual(new Set([deliveryIdOf('at-031-resend')]))
    expect(page.status(request('at-031-resend')).delivery).toBe('pending')

    const owner = fakeOwner()
    await page.serve([request('at-031-resend')], { host, post: owner.post })
    expect(counter.executions).toBe(1)
    expect(owner.received).toHaveLength(1)
    expect(owner.received[0]!.receipt).toEqual({
      outcome: 'applied',
      result: CLEAN,
      revision: 3,
    })
    expect(page.status(request('at-031-resend')).delivery).toBe('acknowledged')
  })

  test('a receipt the run refuses for good is not sent again, and the request is not run again', async () => {
    const page = new AppOperationScope({ shelf: fixtureShelf() })
    const { host, counter } = fixtureHost()
    let sent = 0
    const refused: ReceiptPost = async () => {
      sent += 1
      throw new TheoremError({
        statusCode: 409,
        body: { code: 'client_operation_not_pending' },
      })
    }
    await page.serve([request('at-031-refused')], {
      host,
      post: refused,
      retryDelay: noDelay,
    })
    await page.serve([request('at-031-refused')], {
      host,
      post: refused,
      retryDelay: noDelay,
    })
    expect(sent).toBe(1)
    expect(counter.executions).toBe(1)
    expect(page.status(request('at-031-refused')).delivery).toBe('pending')
  })

  test('a check that throws settles as failed and does not stop the next request', async () => {
    const page = new AppOperationScope()
    const broken = fixtureHost({ fail: 'the compiler fell over' })
    const owner = fakeOwner()
    await page.serve([request('at-031-throws')], {
      host: broken.host,
      post: owner.post,
    })
    expect(owner.received[0]!.receipt).toMatchObject({
      outcome: 'failed',
      reason: 'the compiler fell over',
    })
    // Positive control: the next request, on a host that works, is answered.
    const working = fixtureHost()
    await page.serve([request('at-031-after')], {
      host: working.host,
      post: owner.post,
    })
    expect(owner.received.map(({ receipt }) => receipt.outcome)).toEqual([
      'failed',
      'applied',
    ])
  })

  test('the default serving answers under the delivery identity the owner knows the request by', async () => {
    const ids: Array<string> = []
    const { host } = fixtureHost()
    await serveAppRequests(
      [request('at-031-default')],
      async (_request, _receipt, deliveryId) => {
        ids.push(deliveryId)
      },
      host,
    )
    expect(ids).toEqual(['client-operation-receipt:at-031-default'])
  })
})

describe('the ledger', () => {
  test('a shelf that refuses a write leaves the ledger for this page life, and says so', () => {
    const refusing = new DeliveryLedger(fixtureShelf(true))
    refusing.begin(request('at-031-refuse-write'))
    expect(refusing.durable).toBe(false)
    expect(refusing.get('at-031-refuse-write')?.phase).toBe('started')
    // Positive control: a shelf that takes the write is durable, and a new ledger reads it back.
    const shelf = fixtureShelf()
    const keeping = new DeliveryLedger(shelf)
    keeping.begin(request('at-031-keeps'))
    expect(keeping.durable).toBe(true)
    expect(new DeliveryLedger(shelf).get('at-031-keeps')?.phase).toBe('started')
  })

  test('a damaged shelf is read as empty, and a record that is not one is not a request begun', () => {
    const shelf = fixtureShelf()
    const key = 'theorem-ui:app-operations:deliveries'
    shelf.items.set(key, '{not json')
    expect(new DeliveryLedger(shelf).get('anything')).toBeUndefined()
    shelf.items.set(
      key,
      JSON.stringify({
        good: {
          deliveryId: 'client-operation-receipt:good',
          runId: 'run-031',
          requestRef: 'good',
          operation: 'app.check',
          phase: 'started',
        },
        // A settled record with no receipt owes nothing it can send.
        hollow: {
          deliveryId: 'client-operation-receipt:hollow',
          runId: 'run-031',
          requestRef: 'hollow',
          operation: 'app.check',
          phase: 'settled',
        },
        stranger: { phase: 'started' },
      }),
    )
    const read = new DeliveryLedger(shelf)
    expect(read.get('good')?.phase).toBe('started')
    expect(read.get('hollow')).toBeUndefined()
    expect(read.get('stranger')).toBeUndefined()
  })

  test('acknowledged records are pruned to a limit, and one still owed or begun never is', () => {
    const ledger = new DeliveryLedger(undefined)
    const receipt: AppReceipt = { outcome: 'applied', revision: 3 }
    ledger.begin(request('begun'))
    ledger.begin(request('owed'))
    ledger.settle('owed', receipt)
    for (let index = 0; index < DELIVERIES_KEPT + 5; index += 1) {
      const ref = `acked-${index}`
      ledger.begin(request(ref))
      ledger.settle(ref, receipt)
      ledger.deliver(ref)
    }
    expect(ledger.get('acked-0')).toBeUndefined()
    expect(ledger.get(`acked-${DELIVERIES_KEPT + 4}`)?.phase).toBe('delivered')
    expect(ledger.get('begun')?.phase).toBe('started')
    expect(ledger.owed().map(({ requestRef }) => requestRef)).toEqual(['owed'])
  })
})
