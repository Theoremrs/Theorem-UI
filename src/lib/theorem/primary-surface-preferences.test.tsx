// SOURCING: bun:test over authenticated /api/chat/v1/bootstrap + /api/chat/v1/preferences
// syncing primarySurfaces via PreferencesSync (models.ts) and usePrimarySurfacePreferences.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  spyOn,
  test,
} from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { bootstrap } from './client'
import { useGenerationDefaults } from './generation'
import { PreferencesSync, usePickedModels } from './models'
import {
  PRIMARY_SURFACES_PREFERENCE_FIELD,
  primarySurfaceOwnerKey,
  primarySurfaceScopeKey,
  readPrimarySurfacePreferences,
  selectPrimarySurfacePreference,
  usePrimarySurfacePreferences,
} from './primary-surface-preferences'
import type { PrimarySurfaceOwner } from '@/lib/blocks/primary-surface-host'

const USER_A: PrimarySurfaceOwner = {
  tenantId: 'tenant-alpha',
  principalId: 'principal-1',
}
const USER_B: PrimarySurfaceOwner = {
  tenantId: 'tenant-beta',
  principalId: 'principal-2',
}

type StoredPrefs = Record<string, unknown> & { revision: number }
type PutRecord = {
  ownerKey: string
  ifMatch: string | null
  body: Record<string, unknown>
}

let activeUser: PrimarySurfaceOwner = USER_A
let storeByOwner = new Map<string, StoredPrefs>()
let readsByOwner = new Map<string, number>()
let puts: PutRecord[] = []
let failNextPutWith412 = false
let fetchSpy: ReturnType<typeof spyOn>

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

function prefsFor(owner: PrimarySurfaceOwner): StoredPrefs {
  const key = primarySurfaceOwnerKey(owner)
  let record = storeByOwner.get(key)
  if (!record) {
    record = { starredModels: [], defaultModel: null, revision: 0 }
    storeByOwner.set(key, record)
  }
  return record
}

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input,
    init,
  ) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path.endsWith('/bootstrap')) {
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        tenantId: activeUser.tenantId,
        principalId: activeUser.principalId,
        csrfToken: `csrf-${activeUser.tenantId}-${activeUser.principalId}`,
        projects: { items: [] },
        uploadLimits: { maxCount: 10, maxTotalBytes: 1024 },
      })
    }
    if (!path.endsWith('/preferences')) {
      return Response.json({}, { status: 404 })
    }
    const ownerKey = primarySurfaceOwnerKey(activeUser)
    const current = prefsFor(activeUser)
    if (request.method === 'GET') {
      readsByOwner.set(ownerKey, (readsByOwner.get(ownerKey) ?? 0) + 1)
      return Response.json(structuredClone(current))
    }
    const body = (await request.json()) as Record<string, unknown>
    const ifMatch = request.headers.get('If-Match')
    puts.push({ ownerKey, ifMatch, body })
    if (failNextPutWith412) {
      failNextPutWith412 = false
      const bumped: StoredPrefs = {
        ...current,
        decisionModel: 'openrouter/server/updated',
        revision: current.revision + 1,
      }
      storeByOwner.set(ownerKey, bumped)
      return Response.json(
        { code: 'chat_preferences_changed', title: 'Preferences changed' },
        { status: 412 },
      )
    }
    if (ifMatch !== String(current.revision)) {
      return Response.json(
        { code: 'chat_preferences_changed', title: 'Preferences changed' },
        { status: 412 },
      )
    }
    const next: StoredPrefs = { ...body, revision: current.revision + 1 }
    storeByOwner.set(ownerKey, next)
    return Response.json(structuredClone(next))
  }) as typeof fetch)
})

afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})

beforeEach(async () => {
  activeUser = USER_A
  storeByOwner = new Map()
  readsByOwner = new Map()
  puts = []
  failNextPutWith412 = false
  usePrimarySurfacePreferences.getState().reset()
  useGenerationDefaults.setState({
    defaults: {},
    onServer: undefined,
    saved: undefined,
  })
  usePickedModels.setState({ selected: undefined, starred: [] })
  await bootstrap(true)
})

afterEach(async () => {
  await cleanup()
  usePrimarySurfacePreferences.getState().reset()
})

async function mountSync() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  await render(
    <QueryClientProvider client={queryClient}>
      <PreferencesSync />
    </QueryClientProvider>,
  )
  const ownerKey = primarySurfaceOwnerKey(activeUser)
  await waitFor(
    () =>
      usePrimarySurfacePreferences.getState().loadedOwnerKey === ownerKey &&
      (readsByOwner.get(ownerKey) ?? 0) > 0,
  )
  return queryClient
}

test('persists exact scoped primarySurfaces selection to /api/chat/v1/preferences and preserves unknown keys', async () => {
  storeByOwner.set(primarySurfaceOwnerKey(USER_A), {
    starredModels: ['openrouter/a/b'],
    defaultModel: 'openrouter/a/b',
    decisionModel: 'openrouter/x/y',
    revision: 2,
  })
  await mountSync()

  const scope = { ...USER_A, projectId: 'project-1', role: 'shell' as const }
  await act(async () => {
    usePrimarySurfacePreferences.getState().setSelection(scope, {
      packageId: 'generated.project-board',
      version: 3,
      documentId: 'doc-board-1',
    })
  })

  await waitFor(() => puts.length === 1)
  const expectedKey = primarySurfaceScopeKey(scope)
  expect(puts[0]!.ifMatch).toBe('2')
  expect(puts[0]!.body).toMatchObject({
    starredModels: ['openrouter/a/b'],
    defaultModel: 'openrouter/a/b',
    decisionModel: 'openrouter/x/y',
    [PRIMARY_SURFACES_PREFERENCE_FIELD]: {
      [expectedKey]: {
        tenantId: USER_A.tenantId,
        principalId: USER_A.principalId,
        projectId: 'project-1',
        role: 'shell',
        packageId: 'generated.project-board',
        version: 3,
        documentId: 'doc-board-1',
      },
    },
  })
  await waitFor(
    () => usePrimarySurfacePreferences.getState().syncStatus === 'saved',
  )
})

test('switching authenticated (tenantId, principalId) clears in-memory entries and never leaks across principals', async () => {
  const scopeA = { ...USER_A, projectId: 'project-1', role: 'shell' as const }
  const keyA = primarySurfaceScopeKey(scopeA)
  storeByOwner.set(primarySurfaceOwnerKey(USER_A), {
    starredModels: [],
    defaultModel: null,
    [PRIMARY_SURFACES_PREFERENCE_FIELD]: {
      [keyA]: {
        ...scopeA,
        packageId: 'generated.alpha-shell',
        version: 1,
        documentId: 'doc-alpha',
        updatedAtMs: 100,
      },
    },
    revision: 1,
  })
  // Even if server for USER_B erroneously contains a tampered USER_A entry, sanitizer rejects it.
  storeByOwner.set(primarySurfaceOwnerKey(USER_B), {
    starredModels: [],
    defaultModel: null,
    [PRIMARY_SURFACES_PREFERENCE_FIELD]: {
      [keyA]: {
        ...scopeA,
        packageId: 'generated.leaked',
        version: 1,
        updatedAtMs: 200,
      },
    },
    revision: 1,
  })

  await mountSync()
  expect(
    selectPrimarySurfacePreference(
      usePrimarySurfacePreferences.getState(),
      scopeA,
    )?.packageId,
  ).toBe('generated.alpha-shell')

  // Switch active authenticated account to USER_B.
  activeUser = USER_B
  await act(async () => {
    await bootstrap(true)
  })
  await waitFor(
    () =>
      usePrimarySurfacePreferences.getState().loadedOwnerKey ===
      primarySurfaceOwnerKey(USER_B),
  )

  expect(usePrimarySurfacePreferences.getState().entries).toEqual({})
  expect(
    selectPrimarySurfacePreference(usePrimarySurfacePreferences.getState(), {
      ...USER_B,
      projectId: 'project-1',
      role: 'shell',
    }),
  ).toBeUndefined()
  // Cross-owner write is refused locally as well.
  expect(
    usePrimarySurfacePreferences
      .getState()
      .setSelection(scopeA, { packageId: 'generated.wrong', version: 1 }),
  ).toBeUndefined()
})

test('retries a 412 revision conflict by re-reading and merging pending primary-surface changes', async () => {
  storeByOwner.set(primarySurfaceOwnerKey(USER_A), {
    starredModels: [],
    defaultModel: null,
    revision: 1,
  })
  await mountSync()
  failNextPutWith412 = true

  const scope = { ...USER_A, projectId: 'project-1', role: 'shell' as const }
  await act(async () => {
    usePrimarySurfacePreferences.getState().setSelection(scope, {
      packageId: 'generated.retry-board',
      version: 2,
    })
  })

  await waitFor(() => puts.length === 2)
  expect(puts[0]!.ifMatch).toBe('1')
  expect(puts[1]!.ifMatch).toBe('2')
  expect(puts[1]!.body).toMatchObject({
    decisionModel: 'openrouter/server/updated',
  })
  await waitFor(
    () => usePrimarySurfacePreferences.getState().syncStatus === 'saved',
  )
  const saved = prefsFor(USER_A)[PRIMARY_SURFACES_PREFERENCE_FIELD]
  expect(
    readPrimarySurfacePreferences(saved, USER_A)[primarySurfaceScopeKey(scope)]
      ?.packageId,
  ).toBe('generated.retry-board')
})

test('BFCache pageshow re-verifies session identity and reloads preferences for the live principal', async () => {
  await mountSync()
  const scopeB = { ...USER_B, projectId: 'project-1', role: 'shell' as const }
  const keyB = primarySurfaceScopeKey(scopeB)
  storeByOwner.set(primarySurfaceOwnerKey(USER_B), {
    starredModels: [],
    defaultModel: null,
    [PRIMARY_SURFACES_PREFERENCE_FIELD]: {
      [keyB]: {
        ...scopeB,
        packageId: 'generated.bfcache-surface',
        version: 1,
        updatedAtMs: 500,
      },
    },
    revision: 4,
  })
  activeUser = USER_B

  await act(async () => {
    const event = new Event('pageshow') as PageTransitionEvent
    Object.defineProperty(event, 'persisted', { value: true })
    window.dispatchEvent(event)
  })

  await waitFor(
    () =>
      usePrimarySurfacePreferences.getState().loadedOwnerKey ===
      primarySurfaceOwnerKey(USER_B),
  )
  expect(
    selectPrimarySurfacePreference(
      usePrimarySurfacePreferences.getState(),
      scopeB,
    )?.packageId,
  ).toBe('generated.bfcache-surface')
})

test('stale PUT failure from a previous principal never pollutes the newly signed-in principal', async () => {
  await mountSync()
  let rejectStalePut!: (response: Response) => void
  const originalImpl = fetchSpy.getMockImplementation()!
  fetchSpy.mockImplementation((async (input, init) => {
    const request = new Request(input, init)
    if (
      new URL(request.url).pathname.endsWith('/preferences') &&
      request.method === 'PUT'
    ) {
      return new Promise<Response>((resolve) => {
        rejectStalePut = resolve
      })
    }
    return originalImpl(input, init)
  }) as typeof fetch)

  try {
    const scopeA = { ...USER_A, projectId: 'project-1', role: 'shell' as const }
    await act(async () => {
      usePrimarySurfacePreferences.getState().setSelection(scopeA, {
        packageId: 'generated.inflight',
        version: 1,
      })
    })
    await waitFor(() => typeof rejectStalePut === 'function')

    // Switch to USER_B before USER_A's PUT settles, then fail USER_A's stale PUT with 503.
    activeUser = USER_B
    await act(async () => {
      await bootstrap(true)
    })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_B),
    )
    await act(async () => {
      rejectStalePut(
        Response.json({ detail: 'Transient error' }, { status: 503 }),
      )
      await new Promise((resolve) => setTimeout(resolve, 30))
    })

    expect(usePrimarySurfacePreferences.getState().syncError).toBeUndefined()
    expect(usePrimarySurfacePreferences.getState().syncStatus).toBe('saved')
  } finally {
    fetchSpy.mockImplementation(originalImpl)
  }
})
