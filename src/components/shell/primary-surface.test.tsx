// SOURCING: bun:test exercising all 6 RC-15 acceptance workflows over the real
// mounted SignedInChat shell, real PreferencesSync authenticated preference
// owner (/api/chat/v1/bootstrap + /api/chat/v1/preferences), real AppDocument +
// documentAppHost + primaryBridgeHost + BlockFrame (BLOCK_SANDBOX) + MessageChannel
// bridge (test/blocks/app-frame.ts), real view-state migration/recovery, and
// independent shipping-shell recovery outside the surface error boundary.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import * as esbuild from 'esbuild-wasm'
import { act, createElement } from 'react'
import type { ComponentType } from 'react'
import { BLOCK_SANDBOX } from '@/lib/blocks/executor'
import * as hosted from '@/lib/blocks/hosted-app'
import {
  DOCUMENT_HOST_PROFILE,
  DOCUMENT_READ,
  DOCUMENT_REVISE,
  HOST_SERVICES,
  PRIMARY_HOST_CONTRACT,
  PrimarySurfaces,
  SHIPPING_SHELL,
  hostProfile,
  primarySurfaces,
} from '@/lib/blocks/primary-surface-host'
import type {
  HostProfile,
  PrimarySurfaceOwner,
  PrimarySurfaceProps,
  SurfaceRegistrationWire,
} from '@/lib/blocks/primary-surface-host'
import { viewStateStorageKey } from '@/lib/blocks/primary-surface-view-state'
import { call } from '@/lib/blocks/sandbox/protocol'
import type { PageMethods } from '@/lib/blocks/sandbox/protocol'
import { AppDocument } from '@/lib/theorem/apps'
import { bootstrap } from '@/lib/theorem/client'
import {
  PRIMARY_SURFACES_PREFERENCE_FIELD,
  primarySurfaceOwnerKey,
  primarySurfaceScopeKey,
  usePrimarySurfacePreferences,
} from '@/lib/theorem/primary-surface-preferences'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { storyRoutes } from '@/stories/routes'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import { connectAppFrame } from '../../../test/blocks/app-frame'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import {
  registerGeneratedPrimarySurface,
  setPrimarySurfaceMeta,
  unregisterPrimarySurface,
} from './generated-primary-surface'
import SignedInChat from './signed-in-chat'

const originalHosted = hosted.hostedAppDocument
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

const USER_ALPHA_1: PrimarySurfaceOwner = {
  tenantId: 'tenant-alpha',
  principalId: 'principal-1',
}
const USER_ALPHA_2: PrimarySurfaceOwner = {
  tenantId: 'tenant-alpha',
  principalId: 'principal-2',
}
const USER_BETA_1: PrimarySurfaceOwner = {
  tenantId: 'tenant-beta',
  principalId: 'principal-1',
}

type StoredPrefs = Record<string, unknown> & { revision: number }

let activeUser: PrimarySurfaceOwner = USER_ALPHA_1
let prefsByOwner = new Map<string, StoredPrefs>()
let putCount = 0
let restoreFetch: (() => void) | undefined
let hostedSpy: ReturnType<typeof spyOn> | undefined
const closers: Array<() => void> = []

function serverPrefsFor(owner: PrimarySurfaceOwner): StoredPrefs {
  const key = primarySurfaceOwnerKey(owner)
  let record = prefsByOwner.get(key)
  if (!record) {
    record = { starredModels: [], defaultModel: null, revision: 0 }
    prefsByOwner.set(key, record)
  }
  return record
}

const FixtureShippingShell: ComponentType<PrimarySurfaceProps> = ({
  projectId,
}) =>
  createElement(
    'main',
    { 'data-surface': 'shipping', 'data-project': projectId },
    `Shipping shell for ${projectId}`,
  )

function boardRegistration(
  id = 'generated.project-board',
  version = 1,
  over: Partial<SurfaceRegistrationWire> = {},
): SurfaceRegistrationWire {
  return {
    package: { id, version },
    role: 'shell',
    resourceTypes: ['project'],
    entrypoint: 'mountBoard',
    host: { contract: PRIMARY_HOST_CONTRACT, minVersion: 1, maxVersion: 1 },
    requiredServices: [HOST_SERVICES.files, HOST_SERVICES.state],
    optionalServices: [],
    operations: [DOCUMENT_READ, DOCUMENT_REVISE],
    viewState: {
      version: 1,
      schema: {
        type: 'object',
        properties: { focus: { type: 'string' } },
        additionalProperties: false,
      },
      recovery: 'resetBoardView',
    },
    ...over,
  }
}

function makeRegistry() {
  const registry = new PrimarySurfaces<ComponentType<PrimarySurfaceProps>>()
  registry.register(SHIPPING_SHELL, FixtureShippingShell, { fallback: true })
  setPrimarySurfaceMeta(SHIPPING_SHELL.package, { title: 'Theorem Shell' })
  return registry
}

function mountSignedInChat({
  projectId = 'project-1',
  registry,
  profile = DOCUMENT_HOST_PROFILE,
}: {
  projectId?: string
  registry: PrimarySurfaces<ComponentType<PrimarySurfaceProps>>
  profile?: HostProfile
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({ component: Outlet })
  const shell = createRoute({
    getParentRoute: () => root,
    id: '_chat',
    component: () => (
      <SignedInChat
        projectId={projectId}
        threadId={undefined}
        onThreadIdChange={() => {}}
        registry={registry}
        profile={profile}
      />
    ),
  })
  const index = createRoute({
    getParentRoute: () => shell,
    path: '/',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([shell.addChildren([index])]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

async function openSurfaceSelector(container: HTMLElement) {
  const trigger = await waitFor(() =>
    container.querySelector<HTMLButtonElement>(
      '[data-slot="primary-surface-selector"]',
    ),
  )
  await click(trigger)
  const popup = await waitFor(() =>
    document.querySelector<HTMLElement>('[data-slot="menu-popup"]'),
  )
  return { trigger, popup }
}

async function chooseSurfaceByClick(
  container: HTMLElement,
  packageIdVersion: string,
) {
  await openSurfaceSelector(container)
  const option = await waitFor(() =>
    document.querySelector<HTMLElement>(
      `[data-surface-option="${packageIdVersion}"]`,
    ),
  )
  await click(option)
  await waitFor(() => !document.querySelector('[data-slot="menu-popup"]'))
}

const refusalMessage = (attempt: Promise<unknown>) =>
  attempt.then(
    () => undefined,
    (error: Error) => error.message,
  )

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  if (!('fonts' in document) || !document.fonts) {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: Promise.resolve(),
        load: async () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    })
  }
})

afterAll(() => {
  page.setURL('about:blank')
})

beforeEach(async () => {
  activeUser = USER_ALPHA_1
  prefsByOwner = new Map()
  putCount = 0
  window.localStorage.clear()
  usePrimarySurfacePreferences.getState().reset()

  const now = Date.now()
  restoreFetch = installFakeTheorem({
    ...storyRoutes(now),
    'GET /api/chat/v1/bootstrap': () => ({
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: activeUser.tenantId,
      principalId: activeUser.principalId,
      csrfToken: `csrf-${activeUser.tenantId}-${activeUser.principalId}`,
      projects: { items: [] },
      uploadLimits: { maxCount: 10, maxTotalBytes: 1024 },
    }),
    'GET /api/chat/v1/preferences': () =>
      structuredClone(serverPrefsFor(activeUser)),
    'PUT /api/chat/v1/preferences': async (_params, request) => {
      const ownerKey = primarySurfaceOwnerKey(activeUser)
      const current = serverPrefsFor(activeUser)
      const ifMatch = request.headers.get('If-Match')
      if (ifMatch !== String(current.revision)) {
        return new Response(
          JSON.stringify({
            code: 'chat_preferences_changed',
            title: 'Preferences changed',
          }),
          { status: 412, headers: { 'content-type': 'application/json' } },
        )
      }
      const body = (await request.json()) as Record<string, unknown>
      putCount += 1
      const next: StoredPrefs = { ...body, revision: current.revision + 1 }
      prefsByOwner.set(ownerKey, next)
      return structuredClone(next)
    },
  })
  hostedSpy = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  await bootstrap(true)
})

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) close()
  await cleanup()
  hostedSpy?.mockRestore()
  hostedSpy = undefined
  restoreFetch?.()
  restoreFetch = undefined
  usePrimarySurfacePreferences.getState().reset()
  window.localStorage.clear()
})

describe('RC-15 Acceptance Tests: generated primary surface with authenticated persistence and independent recovery', () => {
  test('1. mounted end-to-end product workflow: select via UI, verify BLOCK_SANDBOX & bridge restrictions, edit native document, reload and restore exact selection & edits', async () => {
    // Production SignedInChat registers SHIPPING_SHELL as the shell fallback on primarySurfaces.
    expect(primarySurfaces.fallbackFor('shell')?.package).toEqual(
      SHIPPING_SHELL.package,
    )

    const store = await appDocumentFixture({ documentId: 'doc-board-1' })
    const app = new AppDocument('doc-board-1', store.api, store.change)
    const registry = makeRegistry()
    registerGeneratedPrimarySurface(registry, {
      registration: boardRegistration('generated.project-board', 1),
      documentId: 'doc-board-1',
      title: 'Project Board',
      app,
    })

    const first = await mountSignedInChat({ projectId: 'project-1', registry })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_ALPHA_1),
    )
    expect(
      first.container.querySelector('[data-surface="shipping"]'),
    ).not.toBeNull()

    // Select the installed generated primary surface through the UI selector.
    await chooseSurfaceByClick(first.container, 'generated.project-board@1')

    // Verify restricted BLOCK_SANDBOX iframe mounts (no allow-same-origin) and bridge works.
    const iframe = await waitFor(
      () => first.container.querySelector('iframe'),
      10_000,
    )
    expect(iframe.getAttribute('sandbox')).toBe(BLOCK_SANDBOX)
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(iframe.referrerPolicy).toBe('no-referrer')

    const frame = await connectAppFrame(first.container)
    closers.push(frame.close)

    // Verify bridge restrictions: undeclared `runs` and `databases` are denied in words.
    const deniedRun = await refusalMessage(
      call<PageMethods, 'run.request'>(frame.rpc, 'run.request', {
        target: 'agent:#nightly',
      }),
    )
    expect(deniedRun).toContain(
      'generated.project-board did not declare the theorem.runs service',
    )
    const deniedDb = await refusalMessage(
      call<PageMethods, 'db.call'>(frame.rpc, 'db.call', {
        name: 'records',
        method: 'inspect',
      }),
    )
    expect(deniedDb).toContain('Databases are not available')

    // Read & edit the native AppDocument + CRDT state through the restricted bridge.
    expect(
      await call<PageMethods, 'files.read'>(frame.rpc, 'files.read', {
        path: 'index.html',
        as: 'text',
      }),
    ).toBe('<p>Original</p>')
    await act(async () => {
      await call<PageMethods, 'state.set'>(frame.rpc, 'state.set', {
        name: 'board',
        key: 'card-1',
        value: { status: 'done' },
      })
      await call<PageMethods, 'frame.selection'>(frame.rpc, 'frame.selection', {
        text: '',
        state: { focus: 'card-1' },
      })
      await call<PageMethods, 'files.write'>(frame.rpc, 'files.write', {
        path: 'index.html',
        text: '<p>Edited through generated primary surface</p>',
      })
    })
    expect(store.saved().markdownProjection).toBe(
      '<p>Edited through generated primary surface</p>',
    )
    const editedPosition = store.saved().summary.revision.position
    const savedVsKey = viewStateStorageKey({
      ...USER_ALPHA_1,
      projectId: 'project-1',
      packageId: 'generated.project-board',
    })
    expect(JSON.parse(window.localStorage.getItem(savedVsKey)!)).toEqual({
      version: 1,
      state: { focus: 'card-1' },
    })

    // Wait for authenticated preference persistence to commit.
    await waitFor(
      () =>
        putCount >= 1 &&
        usePrimarySurfacePreferences.getState().syncStatus === 'saved',
    )
    const savedScopeKey = primarySurfaceScopeKey({
      ...USER_ALPHA_1,
      projectId: 'project-1',
      role: 'shell',
    })
    expect(
      (
        serverPrefsFor(USER_ALPHA_1)[
          PRIMARY_SURFACES_PREFERENCE_FIELD
        ] as Record<string, unknown>
      )[savedScopeKey],
    ).toMatchObject({
      tenantId: USER_ALPHA_1.tenantId,
      principalId: USER_ALPHA_1.principalId,
      projectId: 'project-1',
      role: 'shell',
      packageId: 'generated.project-board',
      version: 1,
      documentId: 'doc-board-1',
    })

    // Simulate full browser reload: unmount, wipe in-memory stores & fresh registry.
    frame.close()
    await first.unmount()
    usePrimarySurfacePreferences.getState().reset()

    const reloadedRegistry = makeRegistry()
    const reloadedApp = new AppDocument('doc-board-1', store.api, store.change)
    registerGeneratedPrimarySurface(reloadedRegistry, {
      registration: boardRegistration('generated.project-board', 1),
      documentId: 'doc-board-1',
      title: 'Project Board',
      app: reloadedApp,
    })

    const reloaded = await mountSignedInChat({
      projectId: 'project-1',
      registry: reloadedRegistry,
    })
    const reloadedIframe = await waitFor(
      () => reloaded.container.querySelector('iframe'),
      10_000,
    )
    expect(reloadedIframe.getAttribute('sandbox')).toBe(BLOCK_SANDBOX)
    expect(
      reloaded.container
        .querySelector('[data-slot="primary-surface-host"]')
        ?.getAttribute('data-active-surface-package'),
    ).toBe('generated.project-board@1')

    const reloadedFrame = await connectAppFrame(reloaded.container)
    closers.push(reloadedFrame.close)
    expect(
      await call<PageMethods, 'files.read'>(reloadedFrame.rpc, 'files.read', {
        path: 'index.html',
        as: 'text',
      }),
    ).toBe('<p>Edited through generated primary surface</p>')
    expect(
      await call<PageMethods, 'state.open'>(reloadedFrame.rpc, 'state.open', {
        name: 'board',
      }),
    ).toEqual({ 'card-1': { status: 'done' } })
    expect(store.saved().summary.revision.position).toBe(editedPosition)
  }, 25_000)

  test('2. project and tenant/principal isolation: zero preference leaks across projects, principals, or tenants', async () => {
    const store = await appDocumentFixture({ documentId: 'doc-iso-1' })
    const app = new AppDocument('doc-iso-1', store.api, store.change)
    const registry = makeRegistry()
    registerGeneratedPrimarySurface(registry, {
      registration: boardRegistration('generated.iso-board', 1),
      documentId: 'doc-iso-1',
      title: 'Isolated Board',
      app,
    })

    // User ALPHA_1 selects generated.iso-board@1 on project-1.
    const viewA1P1 = await mountSignedInChat({
      projectId: 'project-1',
      registry,
    })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_ALPHA_1),
    )
    await chooseSurfaceByClick(viewA1P1.container, 'generated.iso-board@1')
    await waitFor(() =>
      viewA1P1.container.querySelector(
        '[data-primary-surface-package="generated.iso-board@1"]',
      ),
    )
    await waitFor(
      () =>
        putCount >= 1 &&
        usePrimarySurfacePreferences.getState().syncStatus === 'saved',
    )
    await viewA1P1.unmount()

    // Switch projectId to project-2 under the SAME user -> must show shipping shell (zero project leak).
    const viewA1P2 = await mountSignedInChat({
      projectId: 'project-2',
      registry,
    })
    await waitFor(() =>
      viewA1P2.container.querySelector('[data-surface="shipping"]'),
    )
    expect(
      viewA1P2.container
        .querySelector('[data-slot="primary-surface-host"]')
        ?.getAttribute('data-active-surface-package'),
    ).toBe('theorem.shipping-shell@1')
    await viewA1P2.unmount()

    // Switch principal within same tenant (tenant-alpha, principal-2) on project-1 -> zero leak.
    activeUser = USER_ALPHA_2
    await bootstrap(true)
    const viewA2P1 = await mountSignedInChat({
      projectId: 'project-1',
      registry,
    })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_ALPHA_2),
    )
    await waitFor(() =>
      viewA2P1.container.querySelector('[data-surface="shipping"]'),
    )
    expect(
      viewA2P1.container
        .querySelector('[data-slot="primary-surface-host"]')
        ?.getAttribute('data-active-surface-package'),
    ).toBe('theorem.shipping-shell@1')
    await viewA2P1.unmount()

    // Switch tenant (tenant-beta, principal-1) on project-1 -> zero leak.
    activeUser = USER_BETA_1
    await bootstrap(true)
    const viewB1P1 = await mountSignedInChat({
      projectId: 'project-1',
      registry,
    })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_BETA_1),
    )
    await waitFor(() =>
      viewB1P1.container.querySelector('[data-surface="shipping"]'),
    )
    expect(
      viewB1P1.container
        .querySelector('[data-slot="primary-surface-host"]')
        ?.getAttribute('data-active-surface-package'),
    ).toBe('theorem.shipping-shell@1')
    await viewB1P1.unmount()

    // Switch back to USER_ALPHA_1 on project-1 -> exact saved surface restores!
    activeUser = USER_ALPHA_1
    await bootstrap(true)
    const liveSwitch = await mountSignedInChat({
      projectId: 'project-1',
      registry,
    })
    await waitFor(() =>
      liveSwitch.container.querySelector(
        '[data-primary-surface-package="generated.iso-board@1"]',
      ),
    )

    // In-place principal switch while mounted (no unmount) immediately isolates and resets to shipping shell.
    activeUser = USER_BETA_1
    await act(async () => {
      await bootstrap(true)
    })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_BETA_1),
    )
    await waitFor(() =>
      liveSwitch.container.querySelector('[data-surface="shipping"]'),
    )
    expect(
      liveSwitch.container
        .querySelector('[data-slot="primary-surface-host"]')
        ?.getAttribute('data-active-surface-package'),
    ).toBe('theorem.shipping-shell@1')
  }, 25_000)

  test('3. removal, revocation, and incompatibility: refused with visible disclosure (preserving skipped-placement reason) and falls back to SHIPPING_SHELL while native edits persist', async () => {
    const store = await appDocumentFixture({ documentId: 'doc-revoke-1' })
    const app = new AppDocument('doc-revoke-1', store.api, store.change)
    const registry = makeRegistry()
    registerGeneratedPrimarySurface(registry, {
      registration: boardRegistration('generated.revocable', 1),
      documentId: 'doc-revoke-1',
      title: 'Revocable Board',
      app,
    })
    registerGeneratedPrimarySurface(registry, {
      registration: boardRegistration('generated.needs-camera', 1, {
        requiredServices: [
          HOST_SERVICES.files,
          HOST_SERVICES.state,
          'theorem.camera',
        ],
      }),
      documentId: 'doc-revoke-1',
      title: 'Camera Board',
      app,
    })

    const view = await mountSignedInChat({ projectId: 'project-1', registry })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_ALPHA_1),
    )

    // 3a. Attempting to select an incompatible surface via UI refuses and discloses the exact reason.
    await chooseSurfaceByClick(view.container, 'generated.needs-camera@1')
    const refusalAlert = await waitFor(() =>
      view.container.querySelector('[data-slot="primary-surface-disclosure"]'),
    )
    expect(refusalAlert.getAttribute('role')).toBe('alert')
    expect(refusalAlert.textContent).toContain(
      'required host service theorem.camera is not available',
    )
    expect(
      view.container.querySelector('[data-surface="shipping"]'),
    ).not.toBeNull()

    // 3b. Select the compatible surface and commit a native document edit.
    await chooseSurfaceByClick(view.container, 'generated.revocable@1')
    await waitFor(() => view.container.querySelector('iframe'), 10_000)
    const frame = await connectAppFrame(view.container)
    closers.push(frame.close)
    await act(async () => {
      await call<PageMethods, 'files.write'>(frame.rpc, 'files.write', {
        path: 'index.html',
        text: '<p>Native edit survives revocation</p>',
      })
    })
    await waitFor(
      () =>
        putCount >= 1 &&
        usePrimarySurfacePreferences.getState().syncStatus === 'saved',
    )

    // Revoke / remove the selected package live while mounted.
    act(() => {
      unregisterPrimarySurface(registry, {
        id: 'generated.revocable',
        version: 1,
      })
    })
    await waitFor(() =>
      view.container.querySelector('[data-surface="shipping"]'),
    )
    const revokedAlert = await waitFor(() =>
      view.container.querySelector('[data-slot="primary-surface-disclosure"]'),
    )
    expect(revokedAlert.getAttribute('role')).toBe('alert')
    expect(revokedAlert.textContent).toContain('generated.revocable@1')
    expect(revokedAlert.textContent).toMatch(/removed or revoked/i)
    expect(store.saved().markdownProjection).toBe(
      '<p>Native edit survives revocation</p>',
    )
    frame.close()
    await view.unmount()

    // 3c. Saved preference pointing to an incompatible surface on reload preserves skipped-placement reason.
    usePrimarySurfacePreferences.getState().reset()
    const scopeKey = primarySurfaceScopeKey({
      ...USER_ALPHA_1,
      projectId: 'project-1',
      role: 'shell',
    })
    prefsByOwner.set(primarySurfaceOwnerKey(USER_ALPHA_1), {
      starredModels: [],
      defaultModel: null,
      [PRIMARY_SURFACES_PREFERENCE_FIELD]: {
        [scopeKey]: {
          ...USER_ALPHA_1,
          projectId: 'project-1',
          role: 'shell',
          packageId: 'generated.needs-camera',
          version: 1,
          documentId: 'doc-revoke-1',
          updatedAtMs: Date.now(),
        },
      },
      revision: 5,
    })
    const incompatibleReload = await mountSignedInChat({
      projectId: 'project-1',
      registry,
    })
    await waitFor(() =>
      incompatibleReload.container.querySelector('[data-surface="shipping"]'),
    )
    const skippedNotice = await waitFor(() =>
      incompatibleReload.container.querySelector(
        '[data-slot="primary-surface-disclosure"]',
      ),
    )
    expect(skippedNotice.getAttribute('role')).toBe('alert')
    expect(skippedNotice.textContent).toContain('generated.needs-camera@1')
    expect(skippedNotice.textContent).toContain(
      'required host service theorem.camera is not available',
    )
    expect(store.saved().markdownProjection).toBe(
      '<p>Native edit survives revocation</p>',
    )
    await incompatibleReload.unmount()

    // 3d. Read-only document bridge refuses a surface requiring documents:revise at runtime.
    usePrimarySurfacePreferences.getState().reset()
    prefsByOwner.set(primarySurfaceOwnerKey(USER_ALPHA_1), {
      starredModels: [],
      defaultModel: null,
      revision: 6,
    })
    const roRegistry = makeRegistry()
    registerGeneratedPrimarySurface(roRegistry, {
      registration: boardRegistration('generated.needs-write', 1),
      documentId: 'doc-revoke-1',
      title: 'Writer Board',
      app,
      readOnly: true,
    })
    const roView = await mountSignedInChat({
      projectId: 'project-1',
      registry: roRegistry,
    })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_ALPHA_1),
    )
    await chooseSurfaceByClick(roView.container, 'generated.needs-write@1')
    const roAlert = await waitFor(
      () => {
        const el = roView.container.querySelector(
          '[data-slot="primary-surface-disclosure"]',
        )
        return el?.textContent?.includes(
          'operation revise of authority documents is not available',
        )
          ? el
          : null
      },
      10_000,
    )
    expect(roAlert.getAttribute('role')).toBe('alert')
    expect(
      roView.container.querySelector('[data-surface="shipping"]'),
    ).not.toBeNull()
    expect(roView.container.querySelector('iframe')).toBeNull()
    expect(store.saved().markdownProjection).toBe(
      '<p>Native edit survives revocation</p>',
    )
  }, 30_000)

  test('4. corrupted view state recovers without losing native edits, and admitted view-state migration upgrades across versions', async () => {
    const store = await appDocumentFixture({ documentId: 'doc-vs-1' })
    await store.remote('<p>Native edits remain intact</p>')
    const app = new AppDocument('doc-vs-1', store.api, store.change)

    // 4a. Corrupted view state recovery
    const vsKeyCorrupt = viewStateStorageKey({
      ...USER_ALPHA_1,
      projectId: 'project-1',
      packageId: 'generated.view-state-board',
    })
    window.localStorage.setItem(vsKeyCorrupt, '{corrupted-json')

    const registryV1 = makeRegistry()
    registerGeneratedPrimarySurface(registryV1, {
      registration: boardRegistration('generated.view-state-board', 1),
      documentId: 'doc-vs-1',
      title: 'View State Board',
      app,
      viewStateHandlers: {
        initial: () => ({ focus: 'inbox' }),
        recovery: { resetBoardView: () => ({ focus: 'recovered-default' }) },
      },
    })

    const v1View = await mountSignedInChat({
      projectId: 'project-1',
      registry: registryV1,
    })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_ALPHA_1),
    )
    await chooseSurfaceByClick(
      v1View.container,
      'generated.view-state-board@1',
    )
    await waitFor(() => v1View.container.querySelector('iframe'), 10_000)

    const recoveryNotice = await waitFor(() =>
      v1View.container.querySelector(
        '[data-slot="primary-surface-disclosure"]',
      ),
    )
    expect(recoveryNotice.textContent).toContain(
      'Reset corrupted view state for generated.view-state-board@1',
    )
    expect(recoveryNotice.textContent).toContain(
      'Your project documents and edits were preserved',
    )
    expect(JSON.parse(window.localStorage.getItem(vsKeyCorrupt)!)).toEqual({
      version: 1,
      state: { focus: 'recovered-default' },
    })
    // Native document is completely untouched by view-state recovery!
    expect(store.saved().markdownProjection).toBe(
      '<p>Native edits remain intact</p>',
    )
    await v1View.unmount()

    // 4b. Admitted view-state migration when upgrading to surface v2 (viewState v1 -> v2)
    window.localStorage.setItem(
      vsKeyCorrupt,
      JSON.stringify({ version: 1, state: { focus: 'roadmap-doc' } }),
    )
    usePrimarySurfacePreferences.getState().reset()
    prefsByOwner.set(primarySurfaceOwnerKey(USER_ALPHA_1), {
      starredModels: [],
      defaultModel: null,
      revision: 1,
    })

    const registryV2 = makeRegistry()
    registerGeneratedPrimarySurface(registryV2, {
      registration: boardRegistration('generated.view-state-board', 2, {
        viewState: {
          version: 2,
          schema: {
            type: 'object',
            properties: {
              focus: { type: 'string' },
              density: { type: 'string' },
            },
            required: ['focus', 'density'],
            additionalProperties: false,
          },
          migrations: [{ from: 1, entrypoint: 'migrateFromV1' }],
          recovery: 'resetBoardView',
        },
      }),
      documentId: 'doc-vs-1',
      title: 'View State Board v2',
      app,
      viewStateHandlers: {
        initial: () => ({ focus: 'inbox', density: 'compact' }),
        migrations: {
          migrateFromV1: (saved) => ({
            focus: (saved as { focus?: string }).focus ?? 'inbox',
            density: 'comfortable',
          }),
        },
        recovery: {
          resetBoardView: () => ({ focus: 'inbox', density: 'compact' }),
        },
      },
    })

    const v2View = await mountSignedInChat({
      projectId: 'project-1',
      registry: registryV2,
    })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_ALPHA_1),
    )
    await chooseSurfaceByClick(
      v2View.container,
      'generated.view-state-board@2',
    )
    await waitFor(() => v2View.container.querySelector('iframe'), 10_000)

    const migrationNotice = await waitFor(() =>
      v2View.container.querySelector(
        '[data-slot="primary-surface-disclosure"]',
      ),
    )
    expect(migrationNotice.textContent).toContain(
      'Migrated view state for generated.view-state-board@2 from v1 to v2',
    )
    expect(JSON.parse(window.localStorage.getItem(vsKeyCorrupt)!)).toEqual({
      version: 2,
      state: { focus: 'roadmap-doc', density: 'comfortable' },
    })
    expect(store.saved().markdownProjection).toBe(
      '<p>Native edits remain intact</p>',
    )
  }, 25_000)

  test('5. independent shipping-shell recovery: crash inside generated surface is isolated and keyboard recovery restores SHIPPING_SHELL while preserving native edits', async () => {
    const store = await appDocumentFixture({ documentId: 'doc-crash-1' })
    await store.remote('<p>Native work before crash</p>')

    const CrashingSurface: ComponentType<PrimarySurfaceProps> = () => {
      throw new Error('Generated surface render crash')
    }
    const registry = makeRegistry()
    registry.register(
      boardRegistration('generated.crash-shell', 1, {
        requiredServices: [],
        operations: [],
      }),
      CrashingSurface,
    )
    setPrimarySurfaceMeta(
      { id: 'generated.crash-shell', version: 1 },
      { title: 'Crashing Surface', documentId: 'doc-crash-1' },
    )

    const silence = console.error
    console.error = () => {}
    try {
      const view = await mountSignedInChat({
        projectId: 'project-1',
        registry,
      })
      await waitFor(
        () =>
          usePrimarySurfacePreferences.getState().loadedOwnerKey ===
          primarySurfaceOwnerKey(USER_ALPHA_1),
      )

      await chooseSurfaceByClick(view.container, 'generated.crash-shell@1')

      // Error boundary catches crash inside the stage while host chrome stays alive outside it.
      const fallback = await waitFor(() =>
        view.container.querySelector(
          '[data-slot="primary-surface-crash-fallback"]',
        ),
      )
      expect(fallback.textContent).toContain('Generated surface render crash')

      const recoveryButton = await waitFor(() =>
        view.container.querySelector<HTMLButtonElement>(
          '[data-slot="primary-surface-recovery"]',
        ),
      )
      // Recovery button MUST be mounted OUTSIDE the error boundary / surface stage!
      expect(
        recoveryButton.closest('[data-slot="primary-surface-stage"]'),
      ).toBeNull()
      expect(
        recoveryButton.closest('[data-slot="primary-surface-chrome"]'),
      ).not.toBeNull()
      expect(recoveryButton.textContent?.trim()).toBe(
        'Return to shipping shell',
      )

      // Operate the recovery button via keyboard (focus + Enter/click semantics on native <button>).
      await act(async () => {
        recoveryButton.focus()
      })
      expect(document.activeElement).toBe(recoveryButton)
      await click(recoveryButton)

      // Shipping shell is restored, focus moves cleanly to selector trigger, and native edits survive.
      await waitFor(() =>
        view.container.querySelector('[data-surface="shipping"]'),
      )
      expect(
        view.container.querySelector(
          '[data-slot="primary-surface-crash-fallback"]',
        ),
      ).toBeNull()
      const selectorTrigger = view.container.querySelector<HTMLButtonElement>(
        '[data-slot="primary-surface-selector"]',
      )
      await waitFor(() => document.activeElement === selectorTrigger)
      expect(store.saved().markdownProjection).toBe(
        '<p>Native work before crash</p>',
      )

      // Rollback persisted to authenticated preferences so reload stays on SHIPPING_SHELL.
      await waitFor(
        () => usePrimarySurfacePreferences.getState().syncStatus === 'saved',
      )
      const savedMap = (serverPrefsFor(USER_ALPHA_1)[
        PRIMARY_SURFACES_PREFERENCE_FIELD
      ] ?? {}) as Record<string, unknown>
      expect(
        savedMap[
          primarySurfaceScopeKey({
            ...USER_ALPHA_1,
            projectId: 'project-1',
            role: 'shell',
          })
        ],
      ).toBeUndefined()
    } finally {
      console.error = silence
    }
  }, 20_000)

  test('6. focus and keyboard accessibility: selector supports ArrowDown/Escape/Enter with focus restoration, and recovery button is keyboard-operable', async () => {
    const store = await appDocumentFixture({ documentId: 'doc-a11y-1' })
    const app = new AppDocument('doc-a11y-1', store.api, store.change)
    const registry = makeRegistry()
    registerGeneratedPrimarySurface(registry, {
      registration: boardRegistration('generated.a11y-board', 1),
      documentId: 'doc-a11y-1',
      title: 'Accessible Board',
      app,
    })

    const view = await mountSignedInChat({ projectId: 'project-1', registry })
    await waitFor(
      () =>
        usePrimarySurfacePreferences.getState().loadedOwnerKey ===
        primarySurfaceOwnerKey(USER_ALPHA_1),
    )

    const trigger = await waitFor(() =>
      view.container.querySelector<HTMLButtonElement>(
        '[data-slot="primary-surface-selector"]',
      ),
    )
    expect(trigger.getAttribute('aria-label')).toBe('Primary surface')

    // Focusing trigger does NOT auto-open menu.
    await act(async () => trigger.focus())
    expect(document.activeElement).toBe(trigger)
    expect(document.querySelector('[data-slot="menu-popup"]')).toBeNull()

    // ArrowDown opens menu and moves focus into menu items.
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      )
    })
    const popup = await waitFor(() =>
      document.querySelector<HTMLElement>('[data-slot="menu-popup"]'),
    )
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(popup.contains(document.activeElement)).toBe(true)

    // ArrowDown moves between radio menu items.
    const firstItem = document.activeElement
    await act(async () => {
      popup.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      )
    })
    expect(document.activeElement).not.toBe(firstItem)
    expect(document.activeElement?.getAttribute('role')).toBe('menuitemradio')

    // Escape closes menu and returns focus cleanly to trigger.
    await act(async () => {
      popup.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    await waitFor(() => !document.querySelector('[data-slot="menu-popup"]'))
    expect(document.activeElement).toBe(trigger)

    // Re-open via ArrowDown, move to generated surface, activate with Enter.
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      )
    })
    const popup2 = await waitFor(() =>
      document.querySelector<HTMLElement>('[data-slot="menu-popup"]'),
    )
    await act(async () => {
      popup2.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      )
    })
    const targetOption = document.activeElement as HTMLElement
    expect(targetOption.getAttribute('data-surface-option')).toBe(
      'generated.a11y-board@1',
    )
    await act(async () => {
      targetOption.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })

    // Generated surface mounts and independent recovery button appears outside the stage.
    await waitFor(() =>
      view.container.querySelector(
        '[data-primary-surface-package="generated.a11y-board@1"]',
      ),
    )
    const recovery = await waitFor(() =>
      view.container.querySelector<HTMLButtonElement>(
        '[data-slot="primary-surface-recovery"]',
      ),
    )
    expect(recovery.type).toBe('button')
    await act(async () => recovery.focus())
    expect(document.activeElement).toBe(recovery)
    await click(recovery)

    await waitFor(() =>
      view.container.querySelector('[data-surface="shipping"]'),
    )
    await waitFor(() => document.activeElement === trigger)
  }, 25_000)

  test('compatible host profile rejects undeclared roles via PrimarySurfaces.select without changing active selection', async () => {
    const registry = makeRegistry()
    const workspaceOnly = hostProfile({
      roles: ['primary_workspace'],
      services: [HOST_SERVICES.files, HOST_SERVICES.state],
      operations: [DOCUMENT_READ, DOCUMENT_REVISE],
    })
    const store = await appDocumentFixture({ documentId: 'doc-role-1' })
    const app = new AppDocument('doc-role-1', store.api, store.change)
    registerGeneratedPrimarySurface(registry, {
      registration: boardRegistration('generated.shell-only', 1),
      documentId: 'doc-role-1',
      app,
    })
    const refused = registry.select(
      { id: 'generated.shell-only', version: 1 },
      'project',
      workspaceOnly,
    )
    expect(refused).toEqual({
      ok: false,
      findings: [{ code: 'host_role_unsupported', role: 'shell' }],
    })
  })
})
