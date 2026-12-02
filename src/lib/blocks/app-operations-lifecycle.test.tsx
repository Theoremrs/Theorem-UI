import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import type { ThreadMessage } from '@assistant-ui/react'
import {
  QueryClient,
  QueryClientProvider,
  onlineManager,
} from '@tanstack/react-query'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Shelf } from '@/lib/face/book'
import { bootstrap } from '@/lib/theorem/client'
import type { AppInspection } from './app-inspect'
import {
  AppOperationScope,
  BROWSER_PAGE_HOST,
  CLIENT_OUTCOME_UNKNOWN,
  ExecutorAvailability,
  deliveriesKeyFor,
  deliveryIdOf,
  pageScope,
  useAppRequests,
  useSpecialistAppRequests,
} from './app-operations'
import type {
  AppOperationHost,
  AppOperationOwner,
  AppReceipt,
  AppRequest,
  ReceiptDeliveryContext,
  ReceiptPost,
} from './app-operations'
import { rpcOver, serve } from './sandbox/protocol'
import type { SandboxMethods } from './sandbox/protocol'

const USER_A: AppOperationOwner = { tenantId: 'tenant-alpha', principalId: 'principal-1' }
const USER_B: AppOperationOwner = { tenantId: 'tenant-alpha', principalId: 'principal-2' }
const USER_OTHER_TENANT: AppOperationOwner = {
  tenantId: 'tenant-beta',
  principalId: 'principal-1',
}

const CLEAN: AppInspection = {
  built: true,
  started: true,
  files: ['main.tsx'],
  problems: [],
  omitted: 0,
  typesChecked: true,
  ranMs: 1200,
  rendered: { text: 'Ok', elements: 2 },
}

function fixtureShelf(): Shelf & { items: Map<string, string> } {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value)
    },
  }
}

function controlRequest(
  requestRef: string,
  name: string,
  overrides: Partial<AppRequest> = {},
): AppRequest {
  return {
    runId: 'run-rc10',
    requestRef,
    operation: 'app.control',
    args: { action: 'invoke', name, documentId: 'doc-1' },
    expectedRevision: 1,
    ...overrides,
  }
}

function checkRequest(
  requestRef: string,
  overrides: Partial<AppRequest> = {},
): AppRequest {
  return {
    runId: 'run-rc10',
    requestRef,
    operation: 'app.check',
    args: { html: '<p>Check</p>' },
    expectedRevision: 3,
    ...overrides,
  }
}

function controlHost(
  onAct: (name: string) => Promise<void> | void,
): { host: AppOperationHost; executed: Array<string> } {
  const executed: Array<string> = []
  const channel = new MessageChannel()
  const app = rpcOver(channel.port2)
  serve<SandboxMethods, 'controls.act'>(app, 'controls.act', async (actArgs) => {
    executed.push(actArgs.name)
    await onAct(actArgs.name)
    return {
      name: actArgs.name,
      label: actArgs.name,
      kind: 'action' as const,
    }
  })
  const rpc = rpcOver(channel.port1)
  const host: AppOperationHost = {
    running: {
      app: (id) => (id === 'doc-1' ? rpc : undefined),
      list: () => [{ documentId: 'doc-1', title: 'Controlled App' }],
    },
    inspect: async () => CLEAN,
    load: async () => {
      throw new Error('load not expected')
    },
    notebookPage: async () => '',
    visible: async () => undefined,
  }
  return { host, executed }
}

function checkHost(
  onInspect?: (html: string) => Promise<AppInspection | void> | AppInspection | void,
) {
  const inspected: Array<string> = []
  const host: AppOperationHost = {
    running: { app: () => undefined, list: () => [] },
    inspect: async (html) => {
      inspected.push(html)
      const result = await onInspect?.(html)
      return result ?? CLEAN
    },
    load: async () => {
      throw new Error('load not expected')
    },
    notebookPage: async () => '',
    visible: async () => undefined,
  }
  return { host, inspected }
}

function fakeOwner() {
  const received: Array<{
    requestRef: string
    runId: string
    receipt: AppReceipt
    deliveryId: string
    context: ReceiptDeliveryContext | undefined
  }> = []
  const post: ReceiptPost = async (request, receipt, deliveryId, context) => {
    received.push({
      requestRef: request.requestRef,
      runId: request.runId,
      receipt,
      deliveryId,
      context,
    })
  }
  return { received, post }
}

function opPart(requestRef: string, operation: string, args: Record<string, unknown>) {
  return {
    type: 'data' as const,
    name: 'theorem-client_operation',
    data: {
      requestRef,
      operation,
      args,
      state: 'pending',
      expectedRevision: 1,
    },
  }
}

function assistantMessage(
  runId: string,
  parts: Array<ReturnType<typeof opPart>>,
  running = true,
): ThreadMessage {
  return {
    role: 'assistant',
    content: parts,
    metadata: { custom: { theoremRunId: runId } },
    status: running ? { type: 'running' } : { type: 'complete', reason: 'stop' },
  } as unknown as ThreadMessage
}

async function until(condition: () => boolean, what: string) {
  for (let waited = 0; !condition(); waited += 1) {
    if (waited > 2_000) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(1)
  }
}

const happyPage = (
  window as unknown as { happyDOM?: { setURL: (url: string) => void } }
).happyDOM
const previousActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true
  happyPage?.setURL('http://localhost:3000/')
})

afterAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    previousActEnv
  happyPage?.setURL('about:blank')
})

afterEach(() => {
  onlineManager.setOnline(true)
  pageScope.setOwner(undefined)
  pageScope.mount()
  localStorage.clear()
})

describe('RC-10 pre-start and pre-delivery lifecycle gates', () => {
  test('C1: closing scope while queued app.control A is held prevents B from executing or leaving a started record', async () => {
    const shelf = fixtureShelf()
    const holdA = Promise.withResolvers<void>()
    const { host, executed } = controlHost(async (name) => {
      if (name === 'control-a') await holdA.promise
    })
    const owner = fakeOwner()

    const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
    const reqA = controlRequest('c1-req-a', 'control-a')
    const reqB = controlRequest('c1-req-b', 'control-b')

    const served = scope.serve([reqA, reqB], {
      host,
      post: owner.post,
      retryDelay: () => 0,
    })
    await until(() => executed.includes('control-a'), 'control-a to start')

    scope.close()
    holdA.resolve()
    await served
    await Bun.sleep(20)

    // B must never execute and must leave no false `started` ledger record.
    expect(executed).toEqual(['control-a'])
    expect(scope.ledger.get('c1-req-b')).toBeUndefined()
    // Obsolete life must never deliver receipts.
    expect(owner.received).toEqual([])
    // A stays `started` (never clobbered by obsolete generation), while preserving truthful late outcome.
    const recordA = scope.ledger.get('c1-req-a')
    expect(recordA?.phase).toBe('started')
    expect(recordA?.lateReceipt?.outcome).toBe('applied')
  })

  test('closing before the first microtask executes prevents BOTH A and B from starting', async () => {
    const shelf = fixtureShelf()
    const { host, executed } = controlHost(() => {})
    const owner = fakeOwner()
    const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })

    const served = scope.serve(
      [
        controlRequest('pre-microtask-a', 'a'),
        controlRequest('pre-microtask-b', 'b'),
      ],
      { host, post: owner.post, retryDelay: () => 0 },
    )
    // Close synchronously before any chained `.then()` microtask runs.
    scope.close()
    await served
    await Bun.sleep(10)

    expect(executed).toEqual([])
    expect(scope.ledger.get('pre-microtask-a')).toBeUndefined()
    expect(scope.ledger.get('pre-microtask-b')).toBeUndefined()
    expect(owner.received).toEqual([])
  })

  test('external executor unmount without close prevents queued B from starting and gates delivery until remount', async () => {
    const shelf = fixtureShelf()
    const availability = new ExecutorAvailability()
    let unmount = availability.mount(BROWSER_PAGE_HOST)
    const holdA = Promise.withResolvers<void>()
    const { host, executed } = controlHost(async (name) => {
      if (name === 'a') await holdA.promise
    })
    const owner = fakeOwner()
    const scope = new AppOperationScope({
      shelf,
      mounted: false,
      availability,
      owner: USER_A,
    })

    const reqA = controlRequest('unmount-a', 'a')
    const reqB = controlRequest('unmount-b', 'b')
    const served = scope.serve([reqA, reqB], { host, post: owner.post })
    await until(() => executed.includes('a'), 'a to start')

    // Executor becomes unavailable without calling scope.close().
    unmount()
    holdA.resolve()
    await served

    // A settled locally, did NOT start delivery while unavailable; B never started.
    expect(executed).toEqual(['a'])
    expect(scope.ledger.get('unmount-a')?.phase).toBe('settled')
    expect(scope.ledger.get('unmount-b')).toBeUndefined()
    expect(owner.received).toEqual([])

    // Remounting restores delivery of A (without re-executing A) and runs B once.
    unmount = availability.mount(BROWSER_PAGE_HOST)
    try {
      await scope.serve([reqA, reqB], { host, post: owner.post })
      expect(executed).toEqual(['a', 'b'])
      expect(owner.received.map((entry) => entry.requestRef)).toEqual([
        'unmount-a',
        'unmount-b',
      ])
    } finally {
      unmount()
    }
  })
})

describe('RC-10 offline delivery and recovery', () => {
  test('pausing delivery offline before first send, closing scope, then coming online prevents obsolete transport and preserves receipt for eligible recovery', async () => {
    const shelf = fixtureShelf()
    const { host, inspected } = checkHost()
    const obsoleteOwner = fakeOwner()
    const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
    const req = checkRequest('offline-before-first')

    onlineManager.setOnline(false)
    const served = scope.serve([req], {
      host,
      post: obsoleteOwner.post,
      retryDelay: () => 0,
    })
    await until(() => scope.ledger.get(req.requestRef)?.phase === 'settled', 'settled while offline')
    expect(obsoleteOwner.received).toEqual([])

    // Close scope while delivery is paused offline.
    scope.close()
    await served

    // Coming back online must NOT start the obsolete transport.
    onlineManager.setOnline(true)
    await Bun.sleep(25)
    expect(obsoleteOwner.received).toEqual([])
    expect(inspected).toHaveLength(1)

    // Preserved receipt remains recoverable for an eligible owner/scope without redoing work.
    expect(scope.ledger.owed().map((r) => r.requestRef)).toEqual([req.requestRef])
    const recoveredScope = new AppOperationScope({
      shelf,
      mounted: true,
      owner: USER_A,
    })
    const recoveredOwner = fakeOwner()
    await recoveredScope.serve([req], {
      host,
      post: recoveredOwner.post,
      retryDelay: () => 0,
    })
    expect(inspected).toHaveLength(1)
    expect(recoveredOwner.received).toHaveLength(1)
    expect(recoveredOwner.received[0]!.deliveryId).toBe(deliveryIdOf(req.requestRef))
    expect(recoveredOwner.received[0]!.receipt).toEqual({
      outcome: 'applied',
      result: CLEAN,
      revision: 3,
    })
  })

  test('pausing delivery offline mid-retry, closing scope, then coming online prevents obsolete retry transport and preserves receipt', async () => {
    const shelf = fixtureShelf()
    const { host, inspected } = checkHost()
    let transportCalls = 0
    const flakyPost: ReceiptPost = async () => {
      transportCalls += 1
      if (transportCalls === 1) {
        onlineManager.setOnline(false)
        throw new Error('offline during send')
      }
    }
    const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
    const req = checkRequest('offline-mid-retry')

    const served = scope.serve([req], {
      host,
      post: flakyPost,
      retryDelay: () => 0,
    })
    await until(() => transportCalls === 1, 'first attempt to fail offline')
    await Bun.sleep(15)

    // Close while paused waiting for connectivity.
    scope.close()
    await served

    // Come back online: obsolete retry must NOT fire.
    onlineManager.setOnline(true)
    await Bun.sleep(25)
    expect(transportCalls).toBe(1)
    expect(inspected).toHaveLength(1)
    expect(scope.ledger.get(req.requestRef)?.phase).toBe('settled')

    // Remounting the same eligible scope delivers the preserved receipt without re-executing.
    scope.mount()
    const recoveredOwner = fakeOwner()
    await scope.serve([req], {
      host,
      post: recoveredOwner.post,
      retryDelay: () => 0,
    })
    expect(inspected).toHaveLength(1)
    expect(recoveredOwner.received).toHaveLength(1)
    expect(recoveredOwner.received[0]!.deliveryId).toBe(deliveryIdOf(req.requestRef))
    expect(scope.ledger.get(req.requestRef)?.phase).toBe('delivered')
  })
})

describe('RC-10 BFCache restore and late in-flight completion', () => {
  test('BFCache restore does not replay a started mutation, does not clobber newer settlement, and allows fresh eligible requests', async () => {
    const shelf = fixtureShelf()
    const holdA = Promise.withResolvers<void>()
    const { host, executed } = controlHost(async (name) => {
      if (name === 'mutate-a') await holdA.promise
    })
    const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
    const reqA = controlRequest('bfcache-req-a', 'mutate-a')
    const reqFresh = controlRequest('bfcache-req-fresh', 'fresh-c')

    const firstOwner = fakeOwner()
    void scope.serve([reqA], { host, post: firstOwner.post, retryDelay: () => 0 })
    await until(() => executed.includes('mutate-a'), 'mutate-a to begin')

    // Simulate pagehide -> BFCache pageshow(persisted: true).
    scope.close()
    scope.mount()

    // Recovered generation serves reqA: must NOT replay mutate-a; reports unknown.
    const recoveredOwner = fakeOwner()
    await scope.serve([reqA], {
      host,
      post: recoveredOwner.post,
      retryDelay: () => 0,
    })
    expect(executed).toEqual(['mutate-a'])
    expect(recoveredOwner.received).toHaveLength(1)
    expect(recoveredOwner.received[0]!.receipt).toMatchObject({
      outcome: 'interrupted',
      reason: CLIENT_OUTCOME_UNKNOWN,
      result: {
        unknown: true,
        operation: 'app.control',
        repeat: 'read_state_first',
      },
    })

    // Old in-flight promise finishes late AFTER newer generation delivered unknown.
    holdA.resolve()
    await Bun.sleep(20)

    // Newer generation's delivered outcome is NOT overwritten; obsolete transport did NOT run;
    // truthful late outcome is preserved separately in `lateReceipt`.
    expect(firstOwner.received).toEqual([])
    expect(recoveredOwner.received).toHaveLength(1)
    expect(scope.ledger.get('bfcache-req-a')?.phase).toBe('delivered')
    expect(scope.ledger.get('bfcache-req-a')?.receipt).toEqual({
      outcome: 'interrupted',
      reason: CLIENT_OUTCOME_UNKNOWN,
      revision: 1,
    })
    expect(scope.ledger.get('bfcache-req-a')?.lateReceipt).toMatchObject({
      outcome: 'applied',
      revision: 1,
    })

    // Positive control: a fresh eligible request after BFCache restore executes and settles cleanly.
    await scope.serve([reqFresh], {
      host,
      post: recoveredOwner.post,
      retryDelay: () => 0,
    })
    expect(executed).toEqual(['mutate-a', 'fresh-c'])
    expect(recoveredOwner.received).toHaveLength(2)
    expect(recoveredOwner.received[1]!.requestRef).toBe('bfcache-req-fresh')
    expect(recoveredOwner.received[1]!.receipt.outcome).toBe('applied')
  })

  test('late completion from obsolete generation never overwrites a newer owner authoritative settlement', async () => {
    const shelf = fixtureShelf()
    const holdA = Promise.withResolvers<void>()
    const { host, executed } = controlHost(async (name) => {
      if (name === 'mutate-a') await holdA.promise
    })
    const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
    const reqA = controlRequest('late-no-clobber', 'mutate-a')

    void scope.serve([reqA], { host, post: fakeOwner().post, retryDelay: () => 0 })
    await until(() => executed.includes('mutate-a'), 'mutate-a to begin')

    scope.close()
    scope.mount()

    // Newer generation records authoritative rejection before old promise finishes.
    const newerOwner = fakeOwner()
    await scope.reconcile(
      reqA,
      { outcome: 'rejected', reason: 'superseded_by_newer_owner', revision: 1 },
      { post: newerOwner.post, retryDelay: () => 0 },
    )
    expect(newerOwner.received).toHaveLength(1)
    expect(newerOwner.received[0]!.receipt).toEqual({
      outcome: 'rejected',
      reason: 'superseded_by_newer_owner',
      revision: 1,
    })

    // Old in-flight completion resolves late with `applied`.
    holdA.resolve()
    await Bun.sleep(20)

    const record = scope.ledger.get(reqA.requestRef)
    expect(record?.phase).toBe('delivered')
    expect(record?.receipt).toEqual({
      outcome: 'rejected',
      reason: 'superseded_by_newer_owner',
      revision: 1,
    })
    expect(record?.lateReceipt).toBeUndefined()
  })
})

describe('RC-10 principal/tenant binding and same-tab account switch', () => {
  test('same-tab principal or tenant switch while work is queued invalidates old queued effects and isolates historical evidence', async () => {
    const shelf = fixtureShelf()
    const holdA = Promise.withResolvers<void>()
    const { host, executed } = controlHost(async (name) => {
      if (name === 'user-a-first') await holdA.promise
    })
    const owner = fakeOwner()
    const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })

    const reqA1 = controlRequest('switch-queued-1', 'user-a-first')
    const reqA2 = controlRequest('switch-queued-2', 'user-a-second')
    const served = scope.serve([reqA1, reqA2], {
      host,
      post: owner.post,
      retryDelay: () => 0,
    })
    await until(() => executed.includes('user-a-first'), 'user-a-first to start')

    // Switch principal in the same tab while reqA2 is queued.
    scope.setOwner(USER_B)
    holdA.resolve()
    await served
    await Bun.sleep(20)

    // reqA2 never executed under USER_B and left no record in either partition.
    expect(executed).toEqual(['user-a-first'])
    expect(owner.received).toEqual([])
    expect(scope.ledger.get('switch-queued-1')).toBeUndefined()
    expect(scope.ledger.get('switch-queued-2')).toBeUndefined()
    expect(scope.ledger.get('switch-queued-2', USER_A)).toBeUndefined()

    // Historical evidence for reqA1 stayed strictly bound to USER_A's partition.
    const historicA1 = scope.ledger.get('switch-queued-1', USER_A)
    expect(historicA1?.owner).toEqual(USER_A)
    expect(historicA1?.phase).toBe('started')
    expect(historicA1?.lateReceipt?.outcome).toBe('applied')
    expect(shelf.items.has(deliveriesKeyFor(USER_A))).toBe(true)
    expect(shelf.items.has(deliveriesKeyFor(USER_B))).toBe(false)

    // Switch tenant while USER_B queues work: same protection holds across tenants.
    const holdB = Promise.withResolvers<void>()
    const hostB = controlHost(async (name) => {
      if (name === 'user-b-first') await holdB.promise
    })
    const reqB1 = controlRequest('tenant-switch-1', 'user-b-first')
    const reqB2 = controlRequest('tenant-switch-2', 'user-b-second')
    const servedB = scope.serve([reqB1, reqB2], {
      host: hostB.host,
      post: owner.post,
      retryDelay: () => 0,
    })
    await until(() => hostB.executed.includes('user-b-first'), 'user-b-first to start')
    scope.setOwner(USER_OTHER_TENANT)
    holdB.resolve()
    await servedB
    await Bun.sleep(15)

    expect(hostB.executed).toEqual(['user-b-first'])
    expect(scope.ledger.get('tenant-switch-2')).toBeUndefined()
    expect(scope.ledger.get('tenant-switch-2', USER_B)).toBeUndefined()
    expect(scope.ledger.get('tenant-switch-1', USER_B)?.owner).toEqual(USER_B)
  })

  test('same-tab principal/tenant switch during offline delivery never sends old receipt with new user CSRF/session and keeps receipt recoverable for original owner', async () => {
    const shelf = fixtureShelf()
    const { host, inspected } = checkHost()

    let currentSession = {
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: USER_A.tenantId,
      principalId: USER_A.principalId,
      csrfToken: 'csrf-user-a',
      projects: { items: [] },
      uploadLimits: { maxBytes: 1024, maxFiles: 1 },
    }
    const wireCommands: Array<{
      csrf: string | null
      idempotencyKey: string | null
      expectedTenant: string | null
      expectedPrincipal: string | null
      body: Record<string, unknown>
    }> = []

    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        const url = new URL(request.url)
        if (url.pathname.endsWith('/api/chat/v1/bootstrap')) {
          return Response.json(currentSession)
        }
        if (url.pathname.includes('/commands') && request.method === 'POST') {
          const body = (await request.json()) as Record<string, unknown>
          wireCommands.push({
            csrf: request.headers.get('x-csrf-token'),
            idempotencyKey: request.headers.get('idempotency-key'),
            expectedTenant: request.headers.get('x-theorem-expected-tenant'),
            expectedPrincipal: request.headers.get('x-theorem-expected-principal'),
            body,
          })
          return Response.json({ ok: true })
        }
        return Response.json({ error: 'unexpected route' }, { status: 404 })
      }) as typeof fetch,
    )

    try {
      // Prime cached bootstrap with USER_A so we also prove offline resume forces fresh verification.
      await bootstrap(true)

      const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
      const req = checkRequest('offline-switch-wire')

      // Pause delivery offline after USER_A settles work.
      onlineManager.setOnline(false)
      const served = scope.serve([req], { host, retryDelay: () => 0 })
      await until(
        () => scope.ledger.get(req.requestRef)?.phase === 'settled',
        'USER_A receipt settled offline',
      )
      expect(inspected).toHaveLength(1)
      expect(wireCommands).toEqual([])

      // Server session switches to USER_B while offline (even WITHOUT calling scope.setOwner first!).
      currentSession = {
        ...currentSession,
        tenantId: USER_B.tenantId,
        principalId: USER_B.principalId,
        csrfToken: 'csrf-user-b',
      }

      // Browser comes back online: resumed delivery MUST verify fresh session and REFUSE before sending.
      onlineManager.setOnline(true)
      await served
      await Bun.sleep(25)

      // Zero commands sent with USER_B's CSRF or session!
      expect(wireCommands).toEqual([])
      // Scope automatically switched to USER_B and hid USER_A's owed receipt from USER_B.
      expect(scope.owner).toEqual(USER_B)
      expect(scope.ledger.owed()).toEqual([])
      // USER_A's receipt remains safely preserved in USER_A's partition.
      expect(scope.ledger.owed(USER_A).map((r) => r.requestRef)).toEqual([
        req.requestRef,
      ])
      expect(scope.ledger.get(req.requestRef, USER_A)?.owner).toEqual(USER_A)

      // When USER_A signs back in, the preserved receipt recovers and posts with USER_A's CSRF and identity assertions.
      currentSession = {
        ...currentSession,
        tenantId: USER_A.tenantId,
        principalId: USER_A.principalId,
        csrfToken: 'csrf-user-a-fresh',
      }
      scope.setOwner(USER_A)
      await scope.serve([req], { host, retryDelay: () => 0 })

      expect(inspected).toHaveLength(1)
      expect(wireCommands).toHaveLength(1)
      expect(wireCommands[0]).toEqual({
        csrf: 'csrf-user-a-fresh',
        idempotencyKey: deliveryIdOf(req.requestRef),
        expectedTenant: USER_A.tenantId,
        expectedPrincipal: USER_A.principalId,
        body: {
          command: 'client-operation-receipt',
          requestRef: req.requestRef,
          receipt: {
            outcome: 'applied',
            result: CLEAN,
            revision: 3,
          },
        },
      })
      expect(scope.ledger.get(req.requestRef, USER_A)?.phase).toBe('delivered')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  test('403 CSRF refresh during online receipt delivery refuses to adopt a newly signed-in user CSRF token', async () => {
    const shelf = fixtureShelf()
    const { host } = checkHost()
    let session = {
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: USER_A.tenantId,
      principalId: USER_A.principalId,
      csrfToken: 'csrf-a-stale',
      projects: { items: [] },
      uploadLimits: { maxBytes: 1024, maxFiles: 1 },
    }
    const postedCsrfs: Array<string | null> = []

    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        const url = new URL(request.url)
        if (url.pathname.endsWith('/api/chat/v1/bootstrap')) {
          return Response.json(session)
        }
        if (url.pathname.includes('/commands') && request.method === 'POST') {
          postedCsrfs.push(request.headers.get('x-csrf-token'))
          // Simulate server refusing stale USER_A CSRF because cookie switched to USER_B.
          session = {
            ...session,
            tenantId: USER_OTHER_TENANT.tenantId,
            principalId: USER_OTHER_TENANT.principalId,
            csrfToken: 'csrf-other-tenant',
          }
          return Response.json({ code: 'csrf_invalid' }, { status: 403 })
        }
        return Response.json({ error: 'unexpected route' }, { status: 404 })
      }) as typeof fetch,
    )

    try {
      await bootstrap(true)
      const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
      const req = checkRequest('csrf-403-owner-switch')
      await scope.serve([req], { host, retryDelay: () => 0 })

      // Attempt 1 sent stale USER_A CSRF (rejected 403); 403 re-bootstrap saw USER_OTHER_TENANT and REFUSED retry.
      expect(postedCsrfs).toEqual(['csrf-a-stale'])
      expect(postedCsrfs).not.toContain('csrf-other-tenant')
      expect(scope.owner).toEqual(USER_OTHER_TENANT)
      expect(scope.ledger.get(req.requestRef, USER_A)?.phase).toBe('settled')
    } finally {
      fetchSpy.mockRestore()
    }
  })
})

describe('RC-10 unknown-to-known observation delivery', () => {
  test('unknown observation delivered first, then authoritative applied evidence for same effect ID uses distinct delivery idempotency key and leaves old payload unmutated', async () => {
    const shelf = fixtureShelf()
    const hold = Promise.withResolvers<void>()
    const { host, executed } = controlHost(async () => {
      await hold.promise
    })

    // Life 1 starts app.control and closes before recording outcome.
    const first = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
    const req = controlRequest('unknown-to-known-req', 'toggle')
    void first.serve([req], { host, post: fakeOwner().post, retryDelay: () => 0 })
    await until(() => executed.length === 1, 'toggle to begin')
    first.close()

    // Life 2 recovers and delivers the `unknown` observation first.
    const recovered = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
    const owner = fakeOwner()
    await recovered.serve([req], {
      host,
      post: owner.post,
      retryDelay: () => 0,
    })
    expect(owner.received).toHaveLength(1)
    const unknownDelivery = owner.received[0]!
    const unknownPayloadSnapshot = structuredClone(unknownDelivery.receipt)
    expect(unknownDelivery.requestRef).toBe(req.requestRef)
    expect(unknownDelivery.deliveryId).toBe(deliveryIdOf(req.requestRef))
    expect(unknownDelivery.receipt).toMatchObject({
      outcome: 'interrupted',
      reason: CLIENT_OUTCOME_UNKNOWN,
      revision: 1,
    })

    // Later authoritative applied evidence becomes available for the SAME effect/request ID.
    // Simulate one transient network failure on the reconciled delivery to verify stable retry key.
    let reconcileAttempts = 0
    const authoritativeDeliveries: Array<{
      requestRef: string
      deliveryId: string
      receipt: AppReceipt
    }> = []
    const flakyAuthoritativePost: ReceiptPost = async (
      request,
      receipt,
      deliveryId,
    ) => {
      reconcileAttempts += 1
      authoritativeDeliveries.push({
        requestRef: request.requestRef,
        deliveryId,
        receipt,
      })
      if (reconcileAttempts === 1) throw new Error('transient 503')
    }

    const appliedReceipt: AppReceipt = {
      outcome: 'applied',
      result: {
        documentId: 'doc-1',
        control: { name: 'toggle', label: 'Toggle', kind: 'action' },
      },
      revision: 1,
    }
    await recovered.reconcile(req, appliedReceipt, {
      host,
      post: flakyAuthoritativePost,
      retryDelay: () => 0,
    })

    // Original effect never re-executed.
    expect(executed).toEqual(['toggle'])
    // Retried under ONE stable reconciled key distinct from the initial unknown key.
    expect(authoritativeDeliveries).toHaveLength(2)
    const reconciledKey = deliveryIdOf(req.requestRef, 'reconciled')
    expect(reconciledKey).toBe(`client-operation-receipt:${req.requestRef}:reconciled`)
    expect(reconciledKey).not.toBe(unknownDelivery.deliveryId)
    expect(new Set(authoritativeDeliveries.map((d) => d.deliveryId))).toEqual(
      new Set([reconciledKey]),
    )
    // Original requestRef / effect identity preserved intact.
    expect(authoritativeDeliveries[0]!.requestRef).toBe(req.requestRef)
    expect(authoritativeDeliveries[0]!.receipt).toEqual(appliedReceipt)
    // Old unknown delivery payload was NEVER mutated.
    expect(unknownDelivery.receipt).toEqual(unknownPayloadSnapshot)
    // Ledger preserves immutable prior observation alongside the acknowledged authoritative outcome.
    const record = recovered.ledger.get(req.requestRef)
    expect(record?.phase).toBe('delivered')
    expect(record?.deliveryId).toBe(reconciledKey)
    expect(record?.receipt).toEqual({ outcome: 'applied', revision: 1 })
    expect(record?.priorDeliveries).toEqual([
      {
        deliveryId: deliveryIdOf(req.requestRef),
        phase: 'delivered',
        receipt: {
          outcome: 'interrupted',
          reason: CLIENT_OUTCOME_UNKNOWN,
          revision: 1,
        },
      },
    ])
    expect(recovered.status(req)).toEqual({
      executor: 'live',
      effect: { state: 'settled', outcome: 'applied' },
      delivery: 'acknowledged',
    })

    // Subsequent reconcile attempt cannot overwrite an already-settled authoritative outcome.
    await recovered.reconcile(
      req,
      { outcome: 'rejected', reason: 'too-late', revision: 1 },
      { post: flakyAuthoritativePost, retryDelay: () => 0 },
    )
    expect(authoritativeDeliveries).toHaveLength(2)
    expect(recovered.ledger.get(req.requestRef)?.receipt).toEqual({
      outcome: 'applied',
      revision: 1,
    })

    hold.resolve()
  })

  test('BFCache late completion preserved after unknown delivery can be reconciled over the real wire with distinct Idempotency-Key and owner headers', async () => {
    const shelf = fixtureShelf()
    const hold = Promise.withResolvers<void>()
    const { host, executed } = controlHost(async () => {
      await hold.promise
    })

    const session = {
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: USER_A.tenantId,
      principalId: USER_A.principalId,
      csrfToken: 'csrf-wire-reconcile',
      projects: { items: [] },
      uploadLimits: { maxBytes: 1024, maxFiles: 1 },
    }
    const wireCommands: Array<{
      idempotencyKey: string | null
      csrf: string | null
      expectedTenant: string | null
      expectedPrincipal: string | null
      body: Record<string, unknown>
    }> = []

    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        const url = new URL(request.url)
        if (url.pathname.endsWith('/api/chat/v1/bootstrap')) {
          return Response.json(session)
        }
        if (url.pathname.includes('/commands') && request.method === 'POST') {
          wireCommands.push({
            idempotencyKey: request.headers.get('idempotency-key'),
            csrf: request.headers.get('x-csrf-token'),
            expectedTenant: request.headers.get('x-theorem-expected-tenant'),
            expectedPrincipal: request.headers.get('x-theorem-expected-principal'),
            body: (await request.json()) as Record<string, unknown>,
          })
          return Response.json({ ok: true })
        }
        return Response.json({ error: 'unexpected route' }, { status: 404 })
      }) as typeof fetch,
    )

    try {
      await bootstrap(true)
      const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
      const req = controlRequest('bfcache-wire-reconcile', 'save')

      void scope.serve([req], { host, retryDelay: () => 0 })
      await until(() => executed.includes('save'), 'save to start')

      // BFCache hide + restore before `save` completes.
      scope.close()
      scope.mount()

      // Recovered page delivers unknown observation first.
      await scope.serve([req], { host, retryDelay: () => 0 })
      expect(wireCommands).toHaveLength(1)
      expect(wireCommands[0]!.idempotencyKey).toBe(deliveryIdOf(req.requestRef))
      expect(wireCommands[0]!.body).toMatchObject({
        command: 'client-operation-receipt',
        requestRef: req.requestRef,
        receipt: { outcome: 'interrupted', reason: CLIENT_OUTCOME_UNKNOWN },
      })

      // Old in-flight promise resolves late -> preserved in `lateReceipt` without clobbering.
      hold.resolve()
      await until(() => scope.ledger.get(req.requestRef)?.lateReceipt !== undefined, 'lateReceipt preserved')
      const late = scope.ledger.get(req.requestRef)!.lateReceipt!
      expect(late.outcome).toBe('applied')

      // Promoting the preserved late receipt sends under distinct `:reconciled` key, same requestRef.
      await scope.reconcile(req, late, { host, retryDelay: () => 0 })
      expect(executed).toEqual(['save'])
      expect(wireCommands).toHaveLength(2)
      expect(wireCommands[1]!.idempotencyKey).toBe(
        deliveryIdOf(req.requestRef, 'reconciled'),
      )
      expect(wireCommands[1]!.idempotencyKey).not.toBe(
        wireCommands[0]!.idempotencyKey,
      )
      expect(wireCommands[1]!.expectedTenant).toBe(USER_A.tenantId)
      expect(wireCommands[1]!.expectedPrincipal).toBe(USER_A.principalId)
      expect(wireCommands[1]!.csrf).toBe('csrf-wire-reconcile')
      expect(wireCommands[1]!.body).toMatchObject({
        command: 'client-operation-receipt',
        requestRef: req.requestRef,
        receipt: { outcome: 'applied', revision: 1 },
      })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  test('explicit setOwner switch and sign-out (null) during paused offline delivery cancel obsolete delivery and clear advertised operations when signed out', async () => {
    const shelf = fixtureShelf()
    const { host } = checkHost()
    const owner = fakeOwner()
    const scope = new AppOperationScope({ shelf, mounted: true, owner: USER_A })
    const req = checkRequest('offline-explicit-set-owner')

    onlineManager.setOnline(false)
    const served = scope.serve([req], {
      host,
      post: owner.post,
      retryDelay: () => 0,
    })
    await until(
      () => scope.ledger.get(req.requestRef)?.phase === 'settled',
      'settled offline',
    )

    // Explicit same-tab switch to USER_B while paused offline.
    scope.setOwner(USER_B)
    await served
    onlineManager.setOnline(true)
    await Bun.sleep(25)

    expect(owner.received).toEqual([])
    expect(scope.ledger.owed()).toEqual([])
    expect(scope.ledger.owed(USER_A).map((r) => r.requestRef)).toEqual([
      req.requestRef,
    ])

    // Explicit sign-out advertises no operations and refuses to start new work.
    scope.setOwner(null)
    expect(scope.advertised([{ name: 'app.check' }])).toEqual([])
    await scope.serve([checkRequest('while-signed-out')], {
      host,
      post: owner.post,
    })
    expect(owner.received).toEqual([])
    expect(scope.ledger.get('while-signed-out')).toBeUndefined()
  })
})

describe('RC-10 mounted React hooks driving real pagehide/pageshow events', () => {
  test('mounted useAppRequests handles real pagehide/pageshow BFCache lifecycle and bootstrap cache principal switches', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(['theorem', 'bootstrap'], {
      tenantId: USER_A.tenantId,
      principalId: USER_A.principalId,
      csrfToken: 'csrf-a',
    })

    const holdA = Promise.withResolvers<void>()
    const { host, executed } = controlHost(async (name) => {
      if (name === 'hook-a') await holdA.promise
    })
    const owner = fakeOwner()

    let state = {
      messages: [
        assistantMessage('run-hook', [
          opPart('hook-req-a', 'app.control', {
            action: 'invoke',
            name: 'hook-a',
            documentId: 'doc-1',
          }),
          opPart('hook-req-b', 'app.control', {
            action: 'invoke',
            name: 'hook-b',
            documentId: 'doc-1',
          }),
        ]),
      ],
      isRunning: true,
    }
    const listeners = new Set<() => void>()
    const runtime = {
      thread: {
        getState: () => state,
        subscribe: (callback: () => void) => {
          listeners.add(callback)
          return () => {
            listeners.delete(callback)
          }
        },
      },
    }
    const emitThread = (next: typeof state) => {
      state = next
      for (const listener of [...listeners]) listener()
    }

    function ConversationHarness() {
      useAppRequests(runtime, {
        host,
        post: owner.post,
        retryDelay: () => 0,
      })
      return null
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      await act(async () => {
        root.render(
          createElement(
            QueryClientProvider,
            { client: queryClient },
            createElement(ConversationHarness),
          ),
        )
      })

      await until(() => executed.includes('hook-a'), 'hook-a to begin')
      expect(pageScope.owner).toEqual(USER_A)

      // Real browser pagehide event closes pageScope while hook-a is in flight and hook-b is queued.
      await act(async () => {
        window.dispatchEvent(new Event('pagehide'))
      })
      holdA.resolve()
      await Bun.sleep(20)

      // hook-b MUST NOT have started or written a `started` ledger record; hook-a did not deliver while closed.
      expect(executed).toEqual(['hook-a'])
      expect(pageScope.ledger.get('hook-req-b')).toBeUndefined()
      expect(owner.received).toEqual([])

      // Replace thread messages to keep hook-req-a (still pending on server) + add a fresh request hook-req-c.
      state = {
        messages: [
          assistantMessage('run-hook', [
            opPart('hook-req-a', 'app.control', {
              action: 'invoke',
              name: 'hook-a',
              documentId: 'doc-1',
            }),
            opPart('hook-req-c', 'app.control', {
              action: 'invoke',
              name: 'hook-c',
              documentId: 'doc-1',
            }),
          ]),
        ],
        isRunning: true,
      }

      // Real browser pageshow with persisted=false must NOT remount the host.
      await act(async () => {
        window.dispatchEvent(
          Object.assign(new Event('pageshow'), { persisted: false }),
        )
      })
      await Bun.sleep(15)
      expect(executed).toEqual(['hook-a'])
      expect(owner.received).toEqual([])

      // Real browser BFCache pageshow(persisted: true) remounts pageScope and wakes useAppRequests.
      await act(async () => {
        window.dispatchEvent(
          Object.assign(new Event('pageshow'), { persisted: true }),
        )
      })
      await until(() => owner.received.length === 2, 'unknown + fresh receipts delivered')

      // hook-a was NOT re-executed (delivered as unknown); fresh hook-c ran once and succeeded.
      expect(executed).toEqual(['hook-a', 'hook-c'])
      expect(owner.received[0]!.requestRef).toBe('hook-req-a')
      expect(owner.received[0]!.receipt).toMatchObject({
        outcome: 'interrupted',
        reason: CLIENT_OUTCOME_UNKNOWN,
      })
      expect(owner.received[1]!.requestRef).toBe('hook-req-c')
      expect(owner.received[1]!.receipt.outcome).toBe('applied')

      // Same-tab principal switch through the real `['theorem', 'bootstrap']` query cache
      // invalidates the mounted hook's stale thread view so old requests never run as USER_B.
      await act(async () => {
        queryClient.setQueryData(['theorem', 'bootstrap'], {
          tenantId: USER_B.tenantId,
          principalId: USER_B.principalId,
          csrfToken: 'csrf-b',
        })
      })
      expect(pageScope.owner).toEqual(USER_B)
      emitThread({
        messages: [
          assistantMessage('run-hook', [
            opPart('hook-req-stale-after-switch', 'app.control', {
              action: 'invoke',
              name: 'should-not-run',
              documentId: 'doc-1',
            }),
          ]),
        ],
        isRunning: true,
      })
      await Bun.sleep(20)
      expect(executed).toEqual(['hook-a', 'hook-c'])
      expect(pageScope.ledger.get('hook-req-stale-after-switch')).toBeUndefined()
    } finally {
      await act(async () => {
        root.unmount()
      })
      container.remove()
    }
  })

  test('mounted useSpecialistAppRequests stops queued work on real pagehide and resumes fresh work on BFCache pageshow', async () => {
    const holdA = Promise.withResolvers<void>()
    const { host, inspected } = checkHost(async (html) => {
      if (html === '<p>specialist-a</p>') await holdA.promise
      return CLEAN
    })
    const owner = fakeOwner()

    function SpecialistHarness({ message }: { message: ThreadMessage }) {
      useSpecialistAppRequests('specialist-run-1', message, {
        owner: USER_A,
        host,
        post: owner.post,
        retryDelay: () => 0,
      })
      return null
    }

    const firstMessage = assistantMessage('specialist-run-1', [
      opPart('spec-a', 'app.check', { html: '<p>specialist-a</p>' }),
      opPart('spec-b', 'app.check', { html: '<p>specialist-b</p>' }),
    ])

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      await act(async () => {
        root.render(createElement(SpecialistHarness, { message: firstMessage }))
      })
      await until(() => inspected.includes('<p>specialist-a</p>'), 'specialist-a to start')

      // Real pagehide closes pageScope before specialist-b can begin.
      await act(async () => {
        window.dispatchEvent(new Event('pagehide'))
      })
      holdA.resolve()
      await Bun.sleep(20)

      expect(inspected).toEqual(['<p>specialist-a</p>'])
      expect(pageScope.ledger.get('spec-b')).toBeUndefined()
      expect(owner.received).toEqual([])

      // Real BFCache pageshow(persisted: true) resumes: spec-a reports unknown (not re-run), spec-b runs once.
      await act(async () => {
        window.dispatchEvent(
          Object.assign(new Event('pageshow'), { persisted: true }),
        )
      })
      await until(() => owner.received.length === 2, 'specialist receipts after BFCache restore')

      expect(inspected).toEqual(['<p>specialist-a</p>', '<p>specialist-b</p>'])
      expect(owner.received[0]!.requestRef).toBe('spec-a')
      expect(owner.received[0]!.receipt).toMatchObject({
        outcome: 'interrupted',
        reason: CLIENT_OUTCOME_UNKNOWN,
      })
      expect(owner.received[1]!.requestRef).toBe('spec-b')
      expect(owner.received[1]!.receipt.outcome).toBe('applied')
    } finally {
      await act(async () => {
        root.unmount()
      })
      container.remove()
    }
  })
})
