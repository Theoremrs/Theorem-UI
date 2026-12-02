// SOURCING: bun:test over the real bridge (serveBridge on a MessageChannel),
// the real documentAppHost and pinnedAppHost, and the App document fixture
// store (test/blocks/app-documents.ts), so a surface is accepted or refused
// against the host a page actually builds. FixtureShippingWorkspace and
// FixtureGeneratedWorkspace are named stand-ins for two origins of one
// contract; the real shipping shell is registered as itself.
import { afterEach, describe, expect, test } from 'bun:test'
import { act, createElement } from 'react'
import type { ComponentType } from 'react'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import { cleanup, render } from '../../../test/workspace'
import { useShell } from '../../components/shell/shell-state'
import { AppDocument } from '../theorem/apps'
import { serveBridge } from './bridge'
import type { AppDatabases, BridgeHost } from './bridge'
import { noCapabilities } from './declarations'
import {
  documentAppHost,
  documentAppState,
  pinnedAppHost,
  pinnedAppState,
} from './document-app'
import {
  DOCUMENT_APP_OFFER,
  DOCUMENT_READ,
  DOCUMENT_REVISE,
  HOST_SERVICES,
  PAGE_HOST_PROFILE,
  PINNED_APP_OFFER,
  PRIMARY_HOST_CONTRACT,
  PrimarySurface,
  PrimarySurfaces,
  SHIPPING_SHELL,
  SurfaceNotRegistered,
  SurfaceRegistrationConflict,
  SurfaceRegistrationInvalid,
  bridgeHostProfile,
  bridgeServices,
  describeFinding,
  hostProfile,
  operationKey,
  parseRegistration,
  primaryBridgeHost,
  registrationFindings,
  registrationToWire,
  resolveRegistration,
  restorePlan,
  viewStateViolation,
} from './primary-surface-host'
import type {
  CompatibilityFinding,
  HostProfile,
  PrimarySurfaceProps,
  SurfaceRegistrationCode,
  SurfaceRegistrationWire,
} from './primary-surface-host'
import {
  clearSurfaceViewState,
  restoreSurfaceViewState,
  saveSurfaceViewState,
  viewStateStorageKey,
} from './primary-surface-view-state'
import type { SurfaceViewStateStorage } from './primary-surface-view-state'
import { call, rpcOver } from './sandbox/protocol'
import type { PageMethods } from './sandbox/protocol'

const {
  files: FILES,
  state: STATE,
  databases: DATABASES,
  runs: RUNS,
} = HOST_SERVICES
const CAMERA = 'theorem.camera'

const closers: Array<() => void> = []
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close()
  cleanup()
})

// ── Hosts built the way the page builds them ─────────────────────────────────

/** A databases stand-in that records what it was asked. */
class FakeDatabases implements AppDatabases {
  readonly calls: Array<{ name: string; method: string }> = []
  call(name: string, method: string) {
    this.calls.push({ name, method })
    return Promise.resolve({ rows: 1 })
  }
  subscribe() {
    return () => {}
  }
}

async function documentBridge(db?: AppDatabases) {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const snapshot = await app.load()
  const replica = documentAppState(app)
  await replica.ready
  closers.push(() => replica.dispose())
  const base = documentAppHost(app, snapshot, replica.state, db)
  return { store, base, profile: bridgeHostProfile(base, DOCUMENT_APP_OFFER) }
}

async function pinnedBridge() {
  const pinned = pinnedAppState(null)
  await pinned.ready
  closers.push(() => pinned.dispose())
  const base = pinnedAppHost('<p>Pinned</p>', 'app-document', pinned.state)
  return { base, profile: bridgeHostProfile(base, PINNED_APP_OFFER) }
}

function frameOver(host: BridgeHost) {
  const channel = new MessageChannel()
  const stop = serveBridge(rpcOver(channel.port1), host)
  closers.push(() => {
    stop()
    channel.port1.close()
    channel.port2.close()
  })
  return rpcOver(channel.port2)
}

const refusal = (attempt: Promise<unknown>) =>
  attempt.then(
    () => undefined,
    (error: Error) => error.message,
  )

function accepted<TSurface>(
  result:
    | { ok: true; surface: TSurface }
    | { ok: false; findings: Array<CompatibilityFinding> }
    | undefined,
): TSurface {
  if (!result?.ok)
    throw new Error(
      `expected an accepted surface, got ${JSON.stringify(result)}`,
    )
  return result.surface
}

const codes = (findings: Array<CompatibilityFinding>) =>
  findings.map(({ code }) => code)

// ── Surfaces ─────────────────────────────────────────────────────────────────

const pack = (id: string, version = 1) => ({ id, version })

/** A primary workspace that needs the document's files and state and takes databases where offered. */
function surface(
  id: string,
  over: Partial<SurfaceRegistrationWire> = {},
): SurfaceRegistrationWire {
  return {
    package: pack(id),
    role: 'primary_workspace',
    resourceTypes: ['project'],
    entrypoint: 'mount',
    host: { contract: PRIMARY_HOST_CONTRACT, minVersion: 1, maxVersion: 1 },
    requiredServices: [FILES, STATE],
    optionalServices: [DATABASES],
    operations: [DOCUMENT_READ, DOCUMENT_REVISE],
    viewState: {
      version: 2,
      schema: {
        type: 'object',
        properties: { focus: { type: 'string' } },
        additionalProperties: false,
      },
      migrations: [{ from: 1, entrypoint: 'migrateFromV1' }],
      recovery: 'recover',
    },
    ...over,
  }
}

const FIXTURE_SHIPPING_WORKSPACE = surface('fixture.shipping-workspace', {
  entrypoint: 'ShippingWorkspace',
})
const FIXTURE_GENERATED_WORKSPACE = surface('fixture.generated-workspace', {
  entrypoint: 'generatedMount',
})
const FIXTURE_GENERATED_SHELL = surface('fixture.generated-shell', {
  role: 'shell',
  requiredServices: [],
  optionalServices: [],
  operations: [],
})

// ── AT-APP-026-01 ────────────────────────────────────────────────────────────

describe('AT-APP-026-01: one contract for the shipping surface and a generated one', () => {
  test('both are accepted over the document bridge and resolve the same services, which then behave the same', async () => {
    const { store, base, profile } = await documentBridge()
    const registry = new PrimarySurfaces<string>()
    registry.register(FIXTURE_SHIPPING_WORKSPACE, 'shipping', {
      fallback: true,
    })
    registry.register(FIXTURE_GENERATED_WORKSPACE, 'generated')

    const shipping = accepted(
      registry.resolve(pack('fixture.shipping-workspace'), 'project', profile),
    )
    const generated = accepted(
      registry.resolve(pack('fixture.generated-workspace'), 'project', profile),
    )
    // Optional databases are offered by no document host without one.
    expect(shipping.services).toEqual([FILES, STATE])
    expect(generated.services).toEqual(shipping.services)
    expect(generated.operations).toEqual(shipping.operations)
    expect(generated.role).toBe(shipping.role)
    expect([shipping.mount, generated.mount]).toEqual(['shipping', 'generated'])

    for (const [placed, key] of [
      [shipping, 'a'],
      [generated, 'b'],
    ] as const) {
      const frame = frameOver(primaryBridgeHost(base, placed))
      expect(
        await call<PageMethods, 'files.read'>(frame, 'files.read', {
          path: 'index.html',
          as: 'text',
        }),
      ).toBe('<p>Original</p>')
      await call<PageMethods, 'state.set'>(frame, 'state.set', {
        name: 'rows',
        key,
        value: { from: placed.mount },
      })
    }
    expect(base.state.snapshot('rows')).toEqual({
      a: { from: 'shipping' },
      b: { from: 'generated' },
    })
    expect(store.saved().summary.revision.position).toBe(3)
  })

  test('the real shipping shell and a generated shell are placed by one registry, the selected one first', () => {
    const registry = new PrimarySurfaces<string>()
    registry.register(SHIPPING_SHELL, 'ChatShell', { fallback: true })
    registry.register(FIXTURE_GENERATED_SHELL, 'generated')

    const shipped = accepted(
      registry.defaultFor('shell', 'project', PAGE_HOST_PROFILE),
    )
    expect(shipped.mount).toBe('ChatShell')
    expect(shipped.services).toEqual([])

    const generated = accepted(
      registry.select(
        pack('fixture.generated-shell'),
        'project',
        PAGE_HOST_PROFILE,
      ),
    )
    expect(generated.services).toEqual(shipped.services)
    expect(
      accepted(registry.defaultFor('shell', 'project', PAGE_HOST_PROFILE))
        .mount,
    ).toBe('generated')
  })

  test('a surface that needs a service the host lacks is refused with the reason, and the compatible pair is accepted', async () => {
    const { profile } = await documentBridge()
    const camera = surface('fixture.needs-camera', {
      requiredServices: [FILES, STATE, CAMERA],
    })
    const registry = new PrimarySurfaces<string>()
    registry.register(FIXTURE_SHIPPING_WORKSPACE, 'shipping')
    registry.register(FIXTURE_GENERATED_WORKSPACE, 'generated')
    registry.register(camera, 'camera')

    const refused = registry.resolve(
      pack('fixture.needs-camera'),
      'project',
      profile,
    )
    expect(refused).toEqual({
      ok: false,
      findings: [{ code: 'required_service_missing', service: CAMERA }],
    })
    expect(
      refused.ok ? '' : refused.findings.map(describeFinding).join('; '),
    ).toBe(`required host service ${CAMERA} is not available`)
    // The pair the refusal is measured against: same host, same call.
    for (const id of [
      'fixture.shipping-workspace',
      'fixture.generated-workspace',
    ])
      expect(registry.resolve(pack(id), 'project', profile).ok).toBe(true)
    // Once the host offers the service the very same surface is accepted.
    const withCamera = hostProfile({
      roles: profile.roles,
      services: [...profile.services, CAMERA],
      operations: [DOCUMENT_READ, DOCUMENT_REVISE],
    })
    expect(
      registry.resolve(pack('fixture.needs-camera'), 'project', withCamera).ok,
    ).toBe(true)
  })
})

// ── Refusals, each against its positive control ──────────────────────────────

describe('a surface the host cannot honour is refused, naming why', () => {
  const base = parseRegistration(surface('fixture.base'))
  const profile = hostProfile({
    roles: ['primary_workspace', 'shell'],
    services: [FILES, STATE],
    operations: [DOCUMENT_READ, DOCUMENT_REVISE],
  })

  test('control: the base surface is accepted by the base host', () => {
    expect(resolveRegistration(base, profile, 'project').ok).toBe(true)
  })

  const refusals: Array<
    [
      string,
      (r: SurfaceRegistrationWire) => SurfaceRegistrationWire,
      HostProfile,
      string,
      CompatibilityFinding,
    ]
  > = [
    [
      'a missing required service',
      (r) => ({ ...r, requiredServices: [FILES, STATE, CAMERA] }),
      profile,
      'project',
      { code: 'required_service_missing', service: CAMERA },
    ],
    [
      'an unsupported resource type',
      (r) => r,
      profile,
      'dataset',
      { code: 'resource_type_unsupported', resourceType: 'dataset' },
    ],
    [
      'a role the host does not place',
      (r) => r,
      { ...profile, roles: new Set(['shell'] as const) },
      'project',
      { code: 'host_role_unsupported', role: 'primary_workspace' },
    ],
    [
      'a host version outside the range',
      (r) => r,
      { ...profile, version: 3 },
      'project',
      {
        code: 'host_version_unsupported',
        hostVersion: 3,
        minVersion: 1,
        maxVersion: 1,
      },
    ],
    [
      'a different host contract',
      (r) => r,
      { ...profile, contract: 'other' },
      'project',
      {
        code: 'host_contract_mismatch',
        wanted: PRIMARY_HOST_CONTRACT,
        host: 'other',
      },
    ],
    [
      'an operation the host does not offer',
      (r) => r,
      { ...profile, operations: new Set([operationKey(DOCUMENT_READ)]) },
      'project',
      {
        code: 'operation_unavailable',
        authority: 'documents',
        operation: 'revise',
      },
    ],
  ]

  test.each(refusals)('%s', (_name, change, against, resourceType, finding) => {
    const refused = resolveRegistration(
      parseRegistration(change(surface('fixture.base'))),
      against,
      resourceType,
    )
    expect(refused).toEqual({ ok: false, findings: [finding] })
  })

  test('every reason is reported at once, not only the first', () => {
    const findings = registrationFindings(
      parseRegistration(
        surface('fixture.base', { requiredServices: [CAMERA, FILES] }),
      ),
      { ...profile, contract: 'other', roles: new Set(['shell'] as const) },
      'dataset',
    )
    expect(codes(findings)).toEqual([
      'host_contract_mismatch',
      'host_role_unsupported',
      'resource_type_unsupported',
      'required_service_missing',
    ])
  })

  test('databases are missing on a host built without them and present once it has them', async () => {
    const needs = parseRegistration(
      surface('fixture.needs-databases', {
        requiredServices: [FILES, STATE, DATABASES],
        optionalServices: [],
      }),
    )
    const without = await documentBridge()
    expect(resolveRegistration(needs, without.profile, 'project')).toEqual({
      ok: false,
      findings: [{ code: 'required_service_missing', service: DATABASES }],
    })
    const withDb = await documentBridge(new FakeDatabases())
    expect(resolveRegistration(needs, withDb.profile, 'project').ok).toBe(true)
  })

  test('agent runs are withheld by the page, not merely absent, and that is what refuses a surface that needs them', async () => {
    const { base: host, profile: pageProfile } = await documentBridge()
    const needsRuns = parseRegistration(
      surface('fixture.needs-runs', { requiredServices: [FILES, STATE, RUNS] }),
    )
    // The host has a `run` member, so without the page's say-so it would look offered.
    expect(bridgeServices(host)).toContain(RUNS)
    expect(bridgeServices(host, [RUNS])).not.toContain(RUNS)
    expect(resolveRegistration(needsRuns, pageProfile, 'project')).toEqual({
      ok: false,
      findings: [{ code: 'required_service_missing', service: RUNS }],
    })
    expect(
      resolveRegistration(
        needsRuns,
        bridgeHostProfile(host, { operations: DOCUMENT_APP_OFFER.operations }),
        'project',
      ).ok,
    ).toBe(true)
  })

  test('a pinned revision offers read and not revise, so a surface that revises is refused only there', async () => {
    const revises = parseRegistration(surface('fixture.revises'))
    const reads = parseRegistration(
      surface('fixture.reads', { operations: [DOCUMENT_READ] }),
    )
    const pinned = await pinnedBridge()
    const live = await documentBridge()
    expect(resolveRegistration(revises, live.profile, 'project').ok).toBe(true)
    expect(resolveRegistration(revises, pinned.profile, 'project')).toEqual({
      ok: false,
      findings: [
        {
          code: 'operation_unavailable',
          authority: 'documents',
          operation: 'revise',
        },
      ],
    })
    const placed = accepted(
      resolveRegistration(reads, pinned.profile, 'project'),
    )
    const frame = frameOver(primaryBridgeHost(pinned.base, placed))
    expect(
      await call<PageMethods, 'files.read'>(frame, 'files.read', {
        path: 'index.html',
        as: 'text',
      }),
    ).toBe('<p>Pinned</p>')
  })
})

// ── What a resolved surface may reach ────────────────────────────────────────

describe('a surface is handed the services and operations it declared, and no others', () => {
  test('control: a surface that declares documents:revise writes the document', async () => {
    const { store, base, profile } = await documentBridge()
    const placed = accepted(
      resolveRegistration(
        parseRegistration(surface('fixture.writer')),
        profile,
        'project',
      ),
    )
    const frame = frameOver(primaryBridgeHost(base, placed))
    await call<PageMethods, 'files.write'>(frame, 'files.write', {
      path: 'index.html',
      text: '<p>Edited</p>',
    })
    expect(store.writes).toHaveLength(1)
    expect(store.saved().markdownProjection).toBe('<p>Edited</p>')
  })

  test('a surface that did not declare documents:revise is denied the write, in words, and the document is untouched', async () => {
    const { store, base, profile } = await documentBridge()
    const placed = accepted(
      resolveRegistration(
        parseRegistration(
          surface('fixture.reader', { operations: [DOCUMENT_READ] }),
        ),
        profile,
        'project',
      ),
    )
    const frame = frameOver(primaryBridgeHost(base, placed))
    const message = await refusal(
      call<PageMethods, 'files.write'>(frame, 'files.write', {
        path: 'index.html',
        text: '<p>Edited</p>',
      }),
    )
    expect(message).toContain(
      'fixture.reader did not declare the documents:revise operation',
    )
    expect(store.writes).toHaveLength(0)
    expect(store.saved().markdownProjection).toBe('<p>Original</p>')
    // Reading is what it declared.
    expect(
      await call<PageMethods, 'files.read'>(frame, 'files.read', {
        path: 'index.html',
        as: 'text',
      }),
    ).toBe('<p>Original</p>')
  })

  test('a surface that did not declare state cannot set it, and one that did can', async () => {
    const { store, base, profile } = await documentBridge()
    const without = accepted(
      resolveRegistration(
        parseRegistration(
          surface('fixture.no-state', { requiredServices: [FILES] }),
        ),
        profile,
        'project',
      ),
    )
    const denied = await refusal(
      call<PageMethods, 'state.set'>(
        frameOver(primaryBridgeHost(base, without)),
        'state.set',
        { name: 'rows', key: 'a', value: 1 },
      ),
    )
    expect(denied).toContain(`did not declare the ${STATE} service`)
    expect(store.saved().summary.revision.position).toBe(1)

    const withState = accepted(
      resolveRegistration(
        parseRegistration(surface('fixture.state')),
        profile,
        'project',
      ),
    )
    await call<PageMethods, 'state.set'>(
      frameOver(primaryBridgeHost(base, withState)),
      'state.set',
      { name: 'rows', key: 'a', value: 1 },
    )
    expect(base.state.snapshot('rows')).toEqual({ a: 1 })
  })

  test('an optional service is handed over only to the surface that declared it', async () => {
    const databases = new FakeDatabases()
    const { base, profile } = await documentBridge(databases)
    const wants = accepted(
      resolveRegistration(
        parseRegistration(surface('fixture.wants-db')),
        profile,
        'project',
      ),
    )
    const ignores = accepted(
      resolveRegistration(
        parseRegistration(surface('fixture.no-db', { optionalServices: [] })),
        profile,
        'project',
      ),
    )
    expect(wants.services).toContain(DATABASES)
    expect(ignores.services).not.toContain(DATABASES)

    const outcome = await call<PageMethods, 'db.call'>(
      frameOver(primaryBridgeHost(base, wants)),
      'db.call',
      { name: 'notes', method: 'mutate', args: { cypher: 'RETURN 1' } },
    )
    expect(outcome).toEqual({ ok: true, value: { rows: 1 } })
    expect(databases.calls).toEqual([{ name: 'notes', method: 'mutate' }])

    const denied = await refusal(
      call<PageMethods, 'db.call'>(
        frameOver(primaryBridgeHost(base, ignores)),
        'db.call',
        { name: 'notes', method: 'mutate', args: { cypher: 'RETURN 1' } },
      ),
    )
    expect(denied).toContain('Databases are not available')
    expect(databases.calls).toHaveLength(1)
  })

  test('the limit a person set on a sandboxed module still applies on top of the declaration', async () => {
    const { base, profile } = await documentBridge()
    const placed = accepted(
      resolveRegistration(
        parseRegistration(surface('fixture.limited')),
        profile,
        'project',
      ),
    )
    const limited = primaryBridgeHost(
      {
        ...base,
        capabilities: { ...noCapabilities(), state: ['rows'] },
      },
      placed,
    )
    const frame = frameOver(limited)
    const message = await refusal(
      call<PageMethods, 'files.read'>(frame, 'files.read', {
        path: 'index.html',
        as: 'text',
      }),
    )
    expect(message).toContain('not among the files this module was allowed')
  })
})

// ── The registry ─────────────────────────────────────────────────────────────

describe('the registry of primary surfaces', () => {
  const wide = hostProfile({
    roles: ['primary_workspace', 'shell'],
    services: [FILES, STATE],
    operations: [DOCUMENT_READ, DOCUMENT_REVISE],
  })

  test('registering the same content again replaces only what mounts it; different content under the same version is refused', () => {
    const registry = new PrimarySurfaces<string>()
    registry.register(FIXTURE_GENERATED_WORKSPACE, 'first')
    registry.register(
      { ...FIXTURE_GENERATED_WORKSPACE, resourceTypes: ['project'] },
      'second',
    )
    expect(registry.registrations()).toHaveLength(1)
    expect(
      accepted(
        registry.resolve(pack('fixture.generated-workspace'), 'project', wide),
      ).mount,
    ).toBe('second')

    expect(() =>
      registry.register(
        { ...FIXTURE_GENERATED_WORKSPACE, entrypoint: 'changed' },
        'third',
      ),
    ).toThrow(SurfaceRegistrationConflict)
    // Control: the change is accepted as the next version.
    registry.register(
      {
        ...FIXTURE_GENERATED_WORKSPACE,
        package: pack('fixture.generated-workspace', 2),
        entrypoint: 'changed',
      },
      'third',
    )
    expect(registry.registrations()).toHaveLength(2)
  })

  test('a role has one shipped fallback', () => {
    const registry = new PrimarySurfaces<string>()
    registry.register(SHIPPING_SHELL, 'ChatShell', { fallback: true })
    registry.register(SHIPPING_SHELL, 'ChatShell again', { fallback: true })
    expect(() =>
      registry.register(FIXTURE_GENERATED_SHELL, 'generated', {
        fallback: true,
      }),
    ).toThrow(SurfaceRegistrationConflict)
    registry.register(FIXTURE_GENERATED_SHELL, 'generated')
    expect(
      accepted(registry.defaultFor('shell', 'project', PAGE_HOST_PROFILE))
        .mount,
    ).toBe('ChatShell again')
  })

  test('a selection that the host refuses changes nothing: the previous default stands', () => {
    const registry = new PrimarySurfaces<string>()
    registry.register(FIXTURE_SHIPPING_WORKSPACE, 'shipping', {
      fallback: true,
    })
    registry.register(FIXTURE_GENERATED_WORKSPACE, 'generated')
    registry.register(
      surface('fixture.needs-camera', { requiredServices: [FILES, CAMERA] }),
      'camera',
    )
    expect(
      registry.select(pack('fixture.generated-workspace'), 'project', wide).ok,
    ).toBe(true)
    const refused = registry.select(
      pack('fixture.needs-camera'),
      'project',
      wide,
    )
    expect(refused).toEqual({
      ok: false,
      findings: [{ code: 'required_service_missing', service: CAMERA }],
    })
    expect(registry.selection()).toEqual([
      {
        role: 'primary_workspace',
        package: pack('fixture.generated-workspace'),
      },
    ])
    expect(
      accepted(registry.defaultFor('primary_workspace', 'project', wide)).mount,
    ).toBe('generated')
  })

  test('a selected default the host later refuses falls back to the shipped surface and says why', () => {
    const registry = new PrimarySurfaces<string>()
    registry.register(FIXTURE_SHIPPING_WORKSPACE, 'shipping', {
      fallback: true,
    })
    registry.register(
      surface('fixture.generated-workspace', {
        requiredServices: [FILES, STATE, CAMERA],
      }),
      'generated',
    )
    const withCamera = hostProfile({
      roles: wide.roles,
      services: [FILES, STATE, CAMERA],
      operations: [DOCUMENT_READ, DOCUMENT_REVISE],
    })
    registry.select(pack('fixture.generated-workspace'), 'project', withCamera)
    expect(
      accepted(registry.defaultFor('primary_workspace', 'project', withCamera))
        .mount,
    ).toBe('generated')

    const fell = registry.defaultFor('primary_workspace', 'project', wide)
    expect(fell?.ok && fell.surface.mount).toBe('shipping')
    expect(fell?.ok && fell.skipped).toEqual({
      package: pack('fixture.generated-workspace'),
      findings: [{ code: 'required_service_missing', service: CAMERA }],
    })
  })

  test('without a selection or a fallback nothing is placed, and an unregistered surface is an error', () => {
    const registry = new PrimarySurfaces<string>()
    expect(
      registry.defaultFor('shell', 'project', PAGE_HOST_PROFILE),
    ).toBeUndefined()
    registry.register(FIXTURE_GENERATED_SHELL, 'generated')
    expect(
      registry.defaultFor('shell', 'project', PAGE_HOST_PROFILE),
    ).toBeUndefined()
    expect(() =>
      registry.resolve(pack('fixture.nowhere'), 'project', PAGE_HOST_PROFILE),
    ).toThrow(SurfaceNotRegistered)
  })

  test('a selection is saved as data and restored into a fresh registry, dropping what is no longer registered', () => {
    const first = new PrimarySurfaces<string>()
    first.register(FIXTURE_GENERATED_SHELL, 'generated')
    first.select(pack('fixture.generated-shell'), 'project', PAGE_HOST_PROFILE)
    const saved = JSON.parse(JSON.stringify(first.selection())) as ReturnType<
      typeof first.selection
    >

    const second = new PrimarySurfaces<string>()
    second.register(SHIPPING_SHELL, 'ChatShell', { fallback: true })
    second.register(FIXTURE_GENERATED_SHELL, 'generated')
    expect(second.restoreSelection(saved)).toEqual([])
    expect(
      accepted(second.defaultFor('shell', 'project', PAGE_HOST_PROFILE)).mount,
    ).toBe('generated')

    const third = new PrimarySurfaces<string>()
    third.register(SHIPPING_SHELL, 'ChatShell', { fallback: true })
    expect(third.restoreSelection(saved)).toEqual(saved)
    expect(
      accepted(third.defaultFor('shell', 'project', PAGE_HOST_PROFILE)).mount,
    ).toBe('ChatShell')
  })

  test('listeners hear registrations and selections, and stop hearing once they unsubscribe', () => {
    const registry = new PrimarySurfaces<string>()
    let heard = 0
    const stop = registry.subscribe(() => {
      heard += 1
    })
    const before = registry.revision()
    registry.register(FIXTURE_GENERATED_SHELL, 'generated')
    registry.select(
      pack('fixture.generated-shell'),
      'project',
      PAGE_HOST_PROFILE,
    )
    expect(heard).toBe(2)
    expect(registry.revision()).toBe(before + 2)
    stop()
    registry.clearSelection('shell')
    expect(heard).toBe(2)
  })

  test('an invalid registration is refused before it is stored', () => {
    const registry = new PrimarySurfaces<string>()
    expect(() =>
      registry.register({ ...FIXTURE_GENERATED_SHELL, entrypoint: '' }, 'x'),
    ).toThrow(SurfaceRegistrationInvalid)
    expect(registry.registrations()).toEqual([])
  })
})

// ── The shared wire format ───────────────────────────────────────────────────

/** The same text the Rust contract's test (tests/it/implementation_app_026_01.rs) holds. */
const WIRE_REGISTRATION =
  '{"package":{"id":"theorem.workspace","version":1},"role":"primary_workspace","resourceTypes":["project"],"entrypoint":"mount","host":{"contract":"theorem.primary-host","minVersion":1,"maxVersion":1},"requiredServices":["theorem.files","theorem.state"],"optionalServices":["theorem.databases"],"operations":[{"authority":"documents","operation":"revise"}],"viewState":{"version":2,"schema":{"type":"object","properties":{"focus":{"type":"string"}},"additionalProperties":false},"migrations":[{"from":1,"entrypoint":"migrateFromV1"}],"recovery":"recover"}}'

describe('the wire format is the one the Rust contract holds', () => {
  const wire = JSON.parse(WIRE_REGISTRATION) as SurfaceRegistrationWire

  test('the shared registration parses and writes back to the same bytes', () => {
    const registration = parseRegistration(wire)
    expect(registration.package.id).toBe('theorem.workspace')
    expect(registration.role).toBe('primary_workspace')
    expect(registrationToWire(registration)).toEqual(wire)
    expect(JSON.stringify(registrationToWire(registration))).toBe(
      WIRE_REGISTRATION,
    )
  })

  test('a field the contract does not define is refused, so no origin marker rides along', () => {
    expect(() => parseRegistration({ ...wire, origin: 'generated' })).toThrow(
      SurfaceRegistrationInvalid,
    )
    expect(() =>
      parseRegistration({ ...wire, host: { ...wire.host, extra: 1 } }),
    ).toThrow(SurfaceRegistrationInvalid)
  })

  test('sets are normalised: duplicates and order do not change the registration', () => {
    const shuffled = parseRegistration({
      ...wire,
      requiredServices: [STATE, FILES, STATE],
      resourceTypes: ['project', 'project'],
    })
    expect(shuffled).toEqual(parseRegistration(wire))
  })

  const profile = hostProfile({
    roles: ['primary_workspace'],
    services: [FILES, STATE],
  })
  const vectors: Array<[CompatibilityFinding, string]> = [
    [
      { code: 'required_service_missing', service: 'theorem.files' },
      '{"code":"required_service_missing","service":"theorem.files"}',
    ],
    [
      {
        code: 'host_version_unsupported',
        hostVersion: 3,
        minVersion: 1,
        maxVersion: 2,
      },
      '{"code":"host_version_unsupported","hostVersion":3,"minVersion":1,"maxVersion":2}',
    ],
    [
      { code: 'host_role_unsupported', role: 'shell' },
      '{"code":"host_role_unsupported","role":"shell"}',
    ],
    [
      { code: 'resource_type_unsupported', resourceType: 'dataset' },
      '{"code":"resource_type_unsupported","resourceType":"dataset"}',
    ],
    [
      {
        code: 'operation_unavailable',
        authority: 'documents',
        operation: 'revise',
      },
      '{"code":"operation_unavailable","authority":"documents","operation":"revise"}',
    ],
    [
      {
        code: 'host_contract_mismatch',
        wanted: 'theorem.primary-host',
        host: 'other',
      },
      '{"code":"host_contract_mismatch","wanted":"theorem.primary-host","host":"other"}',
    ],
  ]

  test('each finding is the object the Rust contract writes, and the function produces it', () => {
    const registration = parseRegistration(wire)
    const produced = [
      registrationFindings(
        registration,
        { ...profile, services: new Set([STATE]) },
        'project',
      ).find((finding) => finding.code === 'required_service_missing'),
      registrationFindings(
        parseRegistration({ ...wire, host: { ...wire.host, maxVersion: 2 } }),
        { ...profile, version: 3 },
        'project',
      ).find((finding) => finding.code === 'host_version_unsupported'),
      registrationFindings(
        parseRegistration({ ...wire, role: 'shell' }),
        profile,
        'project',
      ).find((finding) => finding.code === 'host_role_unsupported'),
      registrationFindings(registration, profile, 'dataset').find(
        (finding) => finding.code === 'resource_type_unsupported',
      ),
      registrationFindings(registration, profile, 'project').find(
        (finding) => finding.code === 'operation_unavailable',
      ),
      registrationFindings(
        registration,
        { ...profile, contract: 'other' },
        'project',
      ).find((finding) => finding.code === 'host_contract_mismatch'),
    ]
    expect(produced).toEqual(vectors.map(([finding]) => finding))
    for (const [finding, text] of vectors)
      expect(JSON.parse(text)).toEqual(finding)
  })

  test('each finding reads in the words the Rust contract uses', () => {
    expect(vectors.map(([finding]) => describeFinding(finding))).toEqual([
      'required host service theorem.files is not available',
      'host contract version 3 is outside the 1 to 2 the surface supports',
      'this host does not place a surface in the shell role',
      'the surface does not open resource type dataset',
      'operation revise of authority documents is not available',
      'the surface is written for host contract theorem.primary-host; this host is other',
    ])
  })

  test('view-state restores are the objects the Rust contract writes', () => {
    const { viewState } = parseRegistration(wire)
    expect(restorePlan(viewState)).toEqual({ kind: 'fresh' })
    expect(
      restorePlan(viewState, { version: 2, state: { focus: 'a' } }),
    ).toEqual({
      kind: 'current',
    })
    expect(restorePlan(viewState, { version: 1, state: {} })).toEqual({
      kind: 'migrate',
      from: 1,
      entrypoint: 'migrateFromV1',
    })
    expect(restorePlan(viewState, { version: 9, state: {} })).toEqual({
      kind: 'recover',
      entrypoint: 'recover',
      reason: { kind: 'unknown_version', saved: 9 },
    })
  })
})

// ── Validation ───────────────────────────────────────────────────────────────

describe('a registration is validated the way the Rust contract validates it', () => {
  test('control: the base registration is valid', () => {
    expect(() => parseRegistration(surface('fixture.base'))).not.toThrow()
  })

  const base = surface('fixture.base')
  const change = (
    over: (copy: SurfaceRegistrationWire) => void,
  ): SurfaceRegistrationWire => {
    const copy = structuredClone(base)
    over(copy)
    return copy
  }
  const cases: Array<
    [string, SurfaceRegistrationWire, SurfaceRegistrationCode]
  > = [
    [
      'an empty package id',
      change((r) => {
        r.package.id = ''
      }),
      'surface_registration_package',
    ],
    [
      'a package version of zero',
      change((r) => {
        r.package.version = 0
      }),
      'surface_registration_package',
    ],
    [
      'no resource types',
      change((r) => {
        r.resourceTypes = []
      }),
      'surface_registration_resource_types',
    ],
    [
      'a resource type with a space',
      change((r) => {
        r.resourceTypes = ['a b']
      }),
      'surface_registration_resource_types',
    ],
    [
      'an empty entry point',
      change((r) => {
        r.entrypoint = ''
      }),
      'surface_registration_entrypoint',
    ],
    [
      'a host range starting at zero',
      change((r) => {
        r.host.minVersion = 0
      }),
      'surface_registration_host',
    ],
    [
      'a host range that runs backwards',
      change((r) => {
        r.host.minVersion = 2
      }),
      'surface_registration_host',
    ],
    [
      'a service both required and optional',
      change((r) => {
        r.optionalServices = [FILES]
      }),
      'surface_registration_services',
    ],
    [
      'a service named with whitespace',
      change((r) => {
        r.requiredServices = ['theorem files']
      }),
      'surface_registration_services',
    ],
    [
      'an authority containing a colon',
      change((r) => {
        r.operations = [{ authority: 'a:b', operation: 'c' }]
      }),
      'surface_registration_operations',
    ],
    [
      'an empty operation',
      change((r) => {
        r.operations = [{ authority: 'documents', operation: '' }]
      }),
      'surface_registration_operations',
    ],
    [
      'a view state version of zero',
      change((r) => {
        r.viewState.version = 0
      }),
      'surface_view_state_version',
    ],
    [
      'a view state schema this host cannot evaluate',
      change((r) => {
        r.viewState.schema = { type: 'nonsense' }
      }),
      'surface_view_state_schema',
    ],
    [
      'a migration from the current version',
      change((r) => {
        r.viewState.migrations = [{ from: 2, entrypoint: 'm' }]
      }),
      'surface_view_state_migration',
    ],
    [
      'a migration from version zero',
      change((r) => {
        r.viewState.migrations = [{ from: 0, entrypoint: 'm' }]
      }),
      'surface_view_state_migration',
    ],
    [
      'two migrations from one version',
      change((r) => {
        r.viewState.migrations = [
          { from: 1, entrypoint: 'a' },
          { from: 1, entrypoint: 'b' },
        ]
      }),
      'surface_view_state_migration',
    ],
    [
      'no recovery entry point',
      change((r) => {
        r.viewState.recovery = ''
      }),
      'surface_view_state_recovery',
    ],
    [
      'a shape the wire does not define',
      { ...base, role: 'sidebar' } as unknown as SurfaceRegistrationWire,
      'surface_registration_decode',
    ],
  ]

  test.each(cases)('%s is refused', (_name, input, code) => {
    let thrown: unknown
    try {
      parseRegistration(input)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(SurfaceRegistrationInvalid)
    expect((thrown as SurfaceRegistrationInvalid).code).toBe(code)
  })
})

// ── View state: independent of project data ──────────────────────────────────

describe('view state is restored, migrated or recovered from the saved state alone', () => {
  const { viewState } = parseRegistration(surface('fixture.base'))

  test('control: saved state of the current version that fits its schema is current', () => {
    expect(
      restorePlan(viewState, { version: 2, state: { focus: 'a' } }),
    ).toEqual({
      kind: 'current',
    })
  })

  test('saved state that breaks the schema is recovered with the violation named', () => {
    for (const state of [{ focus: 3 }, { other: 1 }]) {
      const plan = restorePlan(viewState, { version: 2, state })
      expect(plan.kind).toBe('recover')
      if (plan.kind === 'recover') {
        expect(plan.entrypoint).toBe('recover')
        expect(plan.reason.kind).toBe('schema_violation')
      }
      expect(viewStateViolation(viewState, state)).not.toBeUndefined()
    }
    expect(viewStateViolation(viewState, { focus: 'a' })).toBeUndefined()
  })

  test('saved state of an older version is migrated by the declared entry point, and of an undeclared version is recovered', () => {
    expect(restorePlan(viewState, { version: 1, state: 'anything' })).toEqual({
      kind: 'migrate',
      from: 1,
      entrypoint: 'migrateFromV1',
    })
    expect(restorePlan(viewState, { version: 0, state: {} })).toEqual({
      kind: 'recover',
      entrypoint: 'recover',
      reason: { kind: 'unknown_version', saved: 0 },
    })
    expect(restorePlan(viewState, { version: 3, state: {} }).kind).toBe(
      'recover',
    )
  })
})

describe('the shipping shell publishes the contract of its real view state', () => {
  const shell = parseRegistration(SHIPPING_SHELL)
  const key = 'theorem-ui:shell'
  afterEach(() => localStorage.removeItem(key))

  test("its version, migration and recovery are the shell store's own", () => {
    const options = useShell.persist.getOptions()
    expect(options.name).toBe(key)
    expect(options.version).toBe(shell.viewState.version)
    expect(typeof options.migrate).toBe('function')
    expect(typeof useShell.persist.clearStorage).toBe('function')
    expect(shell.viewState.recovery).toBe('clearStorage')
    expect(
      shell.viewState.migrations.map(({ entrypoint }) => entrypoint),
    ).toEqual(Array.from({ length: 9 }, () => 'migrate'))
  })

  test('what the store persists satisfies the published schema, and a wrong shape does not', () => {
    const options = useShell.persist.getOptions()
    const persisted = JSON.parse(
      JSON.stringify(options.partialize?.(useShell.getState())),
    ) as unknown
    expect(viewStateViolation(shell.viewState, persisted)).toBeUndefined()
    expect(
      viewStateViolation(shell.viewState, { projectId: 5 }),
    ).not.toBeUndefined()
  })

  test('a layout saved under version 4 is planned as a migration and the store carries it forward', async () => {
    const state = { panelWidth: 200, explorerOpen: true }
    localStorage.setItem(key, JSON.stringify({ state, version: 4 }))
    expect(restorePlan(shell.viewState, { version: 4, state })).toEqual({
      kind: 'migrate',
      from: 4,
      entrypoint: 'migrate',
    })
    await useShell.persist.rehydrate()
    expect(useShell.getState().explorerOpen).toBe(false)
    expect(useShell.getState().panelWidth).not.toBe(200)
  })

  test('saved state of a version the shell never wrote is recovered by clearing its storage', async () => {
    localStorage.setItem(key, JSON.stringify({ state: {}, version: 11 }))
    expect(restorePlan(shell.viewState, { version: 11, state: {} })).toEqual({
      kind: 'recover',
      entrypoint: 'clearStorage',
      reason: { kind: 'unknown_version', saved: 11 },
    })
    useShell.persist.clearStorage()
    expect(localStorage.getItem(key)).toBeNull()
  })
})

// ── The component at the mount site ──────────────────────────────────────────

describe('PrimarySurface places the default surface for its role', () => {
  const Shipping: ComponentType<PrimarySurfaceProps> = ({ projectId }) =>
    createElement('p', { 'data-surface': 'shipping' }, projectId)
  const Generated: ComponentType<PrimarySurfaceProps> = ({ projectId }) =>
    createElement('p', { 'data-surface': 'generated' }, projectId)
  const placed = (container: HTMLElement) =>
    container.querySelector('[data-surface]')?.getAttribute('data-surface')

  test('it shows the shipped surface, then the selected one, then the shipped one again', async () => {
    const registry = new PrimarySurfaces<ComponentType<PrimarySurfaceProps>>()
    registry.register(SHIPPING_SHELL, Shipping, { fallback: true })
    registry.register(FIXTURE_GENERATED_SHELL, Generated)
    const { container } = await render(
      createElement(PrimarySurface, {
        role: 'shell',
        projectId: 'project-1',
        threadId: undefined,
        registry,
      }),
    )
    expect(placed(container)).toBe('shipping')
    expect(container.textContent).toBe('project-1')

    act(() => {
      registry.select(
        pack('fixture.generated-shell'),
        'project',
        PAGE_HOST_PROFILE,
      )
    })
    expect(placed(container)).toBe('generated')

    act(() => registry.clearSelection('shell'))
    expect(placed(container)).toBe('shipping')
  })

  test('a host that refuses the only surface is an error carrying the reason, not a different surface', async () => {
    const registry = new PrimarySurfaces<ComponentType<PrimarySurfaceProps>>()
    registry.register(SHIPPING_SHELL, Shipping, { fallback: true })
    const silence = console.error
    console.error = () => {}
    try {
      await expect(
        render(
          createElement(PrimarySurface, {
            role: 'shell',
            projectId: 'project-1',
            threadId: undefined,
            registry,
            profile: hostProfile({ roles: ['primary_workspace'] }),
          }),
        ),
      ).rejects.toThrow('does not place a surface in the shell role')
    } finally {
      console.error = silence
    }
  })

  test('PrimarySurface visibly discloses skipped-placement reasons when falling back to shipping', async () => {
    const registry = new PrimarySurfaces<ComponentType<PrimarySurfaceProps>>()
    registry.register(SHIPPING_SHELL, Shipping, { fallback: true })
    registry.register(
      surface('fixture.needs-camera-shell', {
        role: 'shell',
        requiredServices: [FILES, CAMERA],
        optionalServices: [],
        operations: [],
      }),
      Generated,
    )
    const withCamera = hostProfile({
      roles: ['shell'],
      services: [FILES, CAMERA],
    })
    const withoutCamera = hostProfile({ roles: ['shell'], services: [FILES] })
    registry.select(pack('fixture.needs-camera-shell'), 'project', withCamera)

    const { container } = await render(
      createElement(PrimarySurface, {
        role: 'shell',
        projectId: 'project-1',
        threadId: undefined,
        registry,
        profile: withoutCamera,
      }),
    )
    expect(placed(container)).toBe('shipping')
    const notice = container.querySelector('[role="alert"]')
    expect(notice?.textContent).toContain('fixture.needs-camera-shell@1')
    expect(notice?.textContent).toContain(
      `required host service ${CAMERA} is not available`,
    )
  })

  test('unregistering a selected package clears the selection and falls back cleanly without throwing', () => {
    const registry = new PrimarySurfaces<string>()
    registry.register(SHIPPING_SHELL, 'ChatShell', { fallback: true })
    registry.register(FIXTURE_GENERATED_SHELL, 'generated')
    expect(
      registry.select(
        pack('fixture.generated-shell'),
        'project',
        PAGE_HOST_PROFILE,
      ).ok,
    ).toBe(true)
    expect(registry.has(pack('fixture.generated-shell'))).toBe(true)

    const result = registry.unregister(pack('fixture.generated-shell'))
    expect(result).toEqual({ removed: true, wasSelected: true, role: 'shell' })
    expect(registry.has(pack('fixture.generated-shell'))).toBe(false)
    expect(registry.selectedFor('shell')).toBeUndefined()
    expect(
      accepted(registry.defaultFor('shell', 'project', PAGE_HOST_PROFILE)).mount,
    ).toBe('ChatShell')
  })
})

describe('primary-surface-view-state: scoped persistence, admitted migration, and corruption recovery', () => {
  const { viewState } = parseRegistration(surface('fixture.vs'))

  function memoryStorage(): SurfaceViewStateStorage & {
    map: Map<string, string>
  } {
    const map = new Map<string, string>()
    return {
      map,
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v)
      },
      removeItem: (k) => {
        map.delete(k)
      },
    }
  }

  test('view-state keys isolate tenant, principal, project, and package without collision', () => {
    const a = viewStateStorageKey({
      tenantId: 't:1',
      principalId: 'p1',
      projectId: 'proj-1',
      packageId: 'pkg',
    })
    const b = viewStateStorageKey({
      tenantId: 't',
      principalId: '1:p1',
      projectId: 'proj-1',
      packageId: 'pkg',
    })
    const otherProject = viewStateStorageKey({
      tenantId: 't:1',
      principalId: 'p1',
      projectId: 'proj-2',
      packageId: 'pkg',
    })
    expect(a).not.toBe(b)
    expect(a).not.toBe(otherProject)
  })

  test('admitted migration upgrades v1 saved state to v2, validates schema, and persists upgraded state', () => {
    const storage = memoryStorage()
    const key = viewStateStorageKey({
      tenantId: 't1',
      principalId: 'p1',
      projectId: 'proj-1',
      packageId: 'fixture.vs',
    })
    storage.setItem(
      key,
      JSON.stringify({ version: 1, state: { legacyFocus: 'doc-42' } }),
    )
    const outcome = restoreSurfaceViewState(
      viewState,
      key,
      {
        migrations: {
          migrateFromV1: (saved) => ({
            focus: String((saved as { legacyFocus?: string }).legacyFocus ?? ''),
          }),
        },
        recovery: { recover: () => ({ focus: 'default' }) },
      },
      storage,
    )
    expect(outcome).toEqual({
      kind: 'migrated',
      from: 1,
      to: 2,
      entrypoint: 'migrateFromV1',
      state: { focus: 'doc-42' },
    })
    expect(JSON.parse(storage.getItem(key)!)).toEqual({
      version: 2,
      state: { focus: 'doc-42' },
    })
    // Subsequent restore sees current v2 state with no further migration.
    expect(restoreSurfaceViewState(viewState, key, undefined, storage)).toEqual({
      kind: 'current',
      version: 2,
      state: { focus: 'doc-42' },
    })
  })

  test('corrupted JSON, schema violations, and broken migrations recover cleanly via recovery entrypoint', () => {
    const storage = memoryStorage()
    const key = 'k-corrupt'

    storage.setItem(key, '{not-valid-json')
    const corrupt = restoreSurfaceViewState(
      viewState,
      key,
      { recovery: { recover: () => ({ focus: 'clean' }) } },
      storage,
    )
    expect(corrupt.kind).toBe('recovered')
    expect(corrupt.state).toEqual({ focus: 'clean' })
    expect(JSON.parse(storage.getItem(key)!)).toEqual({
      version: 2,
      state: { focus: 'clean' },
    })

    // Schema violation on current version
    storage.setItem(key, JSON.stringify({ version: 2, state: { focus: 999 } }))
    const schemaBad = restoreSurfaceViewState(
      viewState,
      key,
      { recovery: { recover: () => ({ focus: 'recovered-schema' }) } },
      storage,
    )
    expect(schemaBad.kind).toBe('recovered')
    expect(schemaBad.state).toEqual({ focus: 'recovered-schema' })

    // Invalid migration output falls back to recovery rather than persisting bad state
    storage.setItem(key, JSON.stringify({ version: 1, state: { old: true } }))
    const badMigration = restoreSurfaceViewState(
      viewState,
      key,
      {
        migrations: { migrateFromV1: () => ({ wrongField: 123 }) },
        recovery: { recover: () => ({ focus: 'post-bad-migration' }) },
      },
      storage,
    )
    expect(badMigration.kind).toBe('recovered')
    expect(badMigration.state).toEqual({ focus: 'post-bad-migration' })

    // saveSurfaceViewState refuses schema-invalid writes and clearSurfaceViewState removes only view state
    expect(saveSurfaceViewState(viewState, key, { focus: 7 }, storage).ok).toBe(
      false,
    )
    expect(
      saveSurfaceViewState(viewState, key, { focus: 'valid' }, storage).ok,
    ).toBe(true)
    clearSurfaceViewState(key, storage)
    expect(storage.getItem(key)).toBeNull()
  })
})
