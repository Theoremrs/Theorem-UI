// SOURCING: zod (`z.strictObject` parses the registration wire format and
// `z.fromJSONSchema` compiles a view-state schema, so no second validator is
// added), the sandbox bridge (a surface's host services are the members of the
// `BridgeHost` the page already builds in document-app.ts, so this adapter
// narrows that host and defines no service layer of its own) and
// artifact-runtime/digest's canonicalJson (registration equality). No library
// models a registry of replaceable primary surfaces. The contract mirrors
// theorem-blocks `surface_registration.rs`, which owns the wire format; the
// shared vectors in primary-surface-host.test.ts pin the two together.
import { Fragment, createElement, useEffect, useSyncExternalStore } from 'react'
import type { ComponentType } from 'react'
import { z } from 'zod'
import { canonicalJson } from './artifact-runtime/digest'
import { BridgeDenied } from './bridge'
import type { BridgeHost, StateCollections } from './bridge'
import type { SurfaceViewStateOutcome } from './primary-surface-view-state'

// ── Vocabulary ───────────────────────────────────────────────────────────────

/** The public host contract a primary surface is written against. */
export const PRIMARY_HOST_CONTRACT = 'theorem.primary-host'

/** The version of that contract this host implements. */
export const PRIMARY_HOST_VERSION = 1

/** Wire form of the roles, as theorem-blocks `SurfaceRole` writes them. */
export const SURFACE_ROLES = [
  'preview',
  'focused',
  'inspector',
  'primary_workspace',
  'shell',
] as const
export type SurfaceRole = (typeof SURFACE_ROLES)[number]

/** Whether the role replaces the workspace or the shell rather than adding a panel to them. */
export const isPrimaryRole = (role: SurfaceRole) =>
  role === 'primary_workspace' || role === 'shell'

/**
 * The services a bridge host offers a surface, one per member of `BridgeHost`.
 * A registration's service names are an open vocabulary; these are the ones
 * this host implements.
 */
export const HOST_SERVICES = {
  files: 'theorem.files',
  state: 'theorem.state',
  databases: 'theorem.databases',
  runs: 'theorem.runs',
  dossier: 'theorem.dossier',
  artifacts: 'theorem.artifacts',
  capabilities: 'theorem.capabilities',
  compute: 'theorem.compute',
  recording: 'theorem.recording',
} as const
export type HostService = (typeof HOST_SERVICES)[keyof typeof HOST_SERVICES]

export interface SurfacePackage {
  id: string
  version: number
}

/** One operation, named with the authority that owns it. Requested, never granted by being declared. */
export interface ScopedOperation {
  authority: string
  operation: string
}

/** The manifest capability name that carries an operation through install-time consent. */
export const operationKey = ({ authority, operation }: ScopedOperation) =>
  `${authority}:${operation}`

export type ViewStateSchema = boolean | Readonly<Record<string, unknown>>

export interface ViewStateMigration {
  from: number
  entrypoint: string
}

/**
 * The presentation state a surface owns. Its schema, migrations and recovery
 * are specified apart from the project the surface opens: nothing here reads
 * project data.
 */
export interface ViewStateContract {
  version: number
  schema: ViewStateSchema
  migrations: ReadonlyArray<ViewStateMigration>
  recovery: string
}

export interface SurfaceRegistration {
  package: SurfacePackage
  role: SurfaceRole
  resourceTypes: ReadonlyArray<string>
  entrypoint: string
  host: { contract: string; minVersion: number; maxVersion: number }
  requiredServices: ReadonlyArray<string>
  optionalServices: ReadonlyArray<string>
  operations: ReadonlyArray<ScopedOperation>
  viewState: ViewStateContract
}

// ── Wire format ──────────────────────────────────────────────────────────────

const u32 = z.number().int().min(0).max(0xffff_ffff)

/** The registration as it travels in a version 2 presentation. Unknown fields are refused. */
export const registrationWire = z.strictObject({
  package: z.strictObject({ id: z.string(), version: u32 }),
  role: z.enum(SURFACE_ROLES),
  resourceTypes: z.array(z.string()),
  entrypoint: z.string(),
  host: z.strictObject({
    contract: z.string(),
    minVersion: u32,
    maxVersion: u32,
  }),
  requiredServices: z.array(z.string()),
  optionalServices: z.array(z.string()).optional(),
  operations: z
    .array(z.strictObject({ authority: z.string(), operation: z.string() }))
    .optional(),
  viewState: z.strictObject({
    version: u32,
    schema: z.union([z.boolean(), z.record(z.string(), z.unknown())]),
    migrations: z
      .array(z.strictObject({ from: u32, entrypoint: z.string() }))
      .optional(),
    recovery: z.string(),
  }),
})
export type SurfaceRegistrationWire = z.input<typeof registrationWire>

/** Codes are those of theorem-blocks `AppError`s, plus the one TypeScript adds for a shape the wire refuses. */
export type SurfaceRegistrationCode =
  | 'surface_registration_decode'
  | 'surface_registration_package'
  | 'surface_registration_resource_types'
  | 'surface_registration_entrypoint'
  | 'surface_registration_host'
  | 'surface_registration_services'
  | 'surface_registration_operations'
  | 'surface_view_state_version'
  | 'surface_view_state_schema'
  | 'surface_view_state_migration'
  | 'surface_view_state_recovery'

export class SurfaceRegistrationInvalid extends Error {
  constructor(
    readonly code: SurfaceRegistrationCode,
    message: string,
  ) {
    super(message)
    this.name = 'SurfaceRegistrationInvalid'
  }
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const sortedUnique = (values: ReadonlyArray<string>) =>
  [...new Set(values)].sort(compare)

/** A name is non-empty, at most 128 bytes, and holds no whitespace or control character. */
export const validName = (value: string) =>
  value.length > 0 &&
  new TextEncoder().encode(value).length <= 128 &&
  !/[\p{White_Space}\p{Cc}]/u.test(value)

function compileSchema(schema: ViewStateSchema) {
  return z.fromJSONSchema(schema)
}

/** Structural validation, independent of any host or project. The same checks, in the same order, as the Rust owner. */
export function validateRegistration(registration: SurfaceRegistration): void {
  const refuse = (code: SurfaceRegistrationCode, message: string): never => {
    throw new SurfaceRegistrationInvalid(code, message)
  }
  const { package: pack, host, viewState } = registration
  if (!validName(pack.id) || pack.version < 1)
    refuse(
      'surface_registration_package',
      'A surface has a stable package identifier and a version of at least one',
    )
  if (
    registration.resourceTypes.length === 0 ||
    !registration.resourceTypes.every(validName)
  )
    refuse(
      'surface_registration_resource_types',
      'A surface names the resource types it opens',
    )
  if (!validName(registration.entrypoint))
    refuse(
      'surface_registration_entrypoint',
      'A surface names the entry point that mounts it',
    )
  if (
    !validName(host.contract) ||
    host.minVersion < 1 ||
    host.minVersion > host.maxVersion
  )
    refuse(
      'surface_registration_host',
      'Host compatibility names a contract and a version range starting at one',
    )
  const optional = new Set(registration.optionalServices)
  if (
    ![...registration.requiredServices, ...optional].every(validName) ||
    registration.requiredServices.some((service) => optional.has(service))
  )
    refuse(
      'surface_registration_services',
      'Services are named once, either required or optional',
    )
  if (
    !registration.operations.every(
      ({ authority, operation }) =>
        validName(authority) &&
        !authority.includes(':') &&
        validName(operation),
    )
  )
    refuse(
      'surface_registration_operations',
      'An operation names its authority, and an authority never contains a colon',
    )
  if (viewState.version < 1)
    refuse('surface_view_state_version', 'View state versions start at one')
  try {
    compileSchema(viewState.schema)
  } catch (error) {
    // z.fromJSONSchema refuses keywords it cannot evaluate; a schema this host
    // cannot check is refused here rather than trusted unchecked.
    refuse(
      'surface_view_state_schema',
      error instanceof Error ? error.message : String(error),
    )
  }
  const from = new Set<number>()
  for (const migration of viewState.migrations)
    if (
      migration.from < 1 ||
      migration.from >= viewState.version ||
      !validName(migration.entrypoint) ||
      from.has(migration.from)
    )
      refuse(
        'surface_view_state_migration',
        'A migration names one earlier version and one entry point',
      )
    else from.add(migration.from)
  if (!validName(viewState.recovery))
    refuse(
      'surface_view_state_recovery',
      'A surface declares a recovery entry point',
    )
}

/** Parses a registration from its wire form, normalises its sets, and validates it. */
export function parseRegistration(input: unknown): SurfaceRegistration {
  const parsed = registrationWire.safeParse(input)
  if (!parsed.success)
    throw new SurfaceRegistrationInvalid(
      'surface_registration_decode',
      parsed.error.issues
        .map(
          (issue) =>
            `${issue.path.join('.') || '(registration)'}: ${issue.message}`,
        )
        .join('; '),
    )
  const wire = parsed.data
  const operations = new Map(
    (wire.operations ?? []).map((operation) => [
      JSON.stringify([operation.authority, operation.operation]),
      operation,
    ]),
  )
  const migrations = new Map(
    (wire.viewState.migrations ?? []).map((migration) => [
      JSON.stringify([migration.from, migration.entrypoint]),
      migration,
    ]),
  )
  const registration: SurfaceRegistration = {
    package: wire.package,
    role: wire.role,
    resourceTypes: sortedUnique(wire.resourceTypes),
    entrypoint: wire.entrypoint,
    host: wire.host,
    requiredServices: sortedUnique(wire.requiredServices),
    optionalServices: sortedUnique(wire.optionalServices ?? []),
    operations: [...operations.values()].sort(
      (a, b) =>
        compare(a.authority, b.authority) || compare(a.operation, b.operation),
    ),
    viewState: {
      version: wire.viewState.version,
      schema: wire.viewState.schema,
      migrations: [...migrations.values()].sort(
        (a, b) => a.from - b.from || compare(a.entrypoint, b.entrypoint),
      ),
      recovery: wire.viewState.recovery,
    },
  }
  validateRegistration(registration)
  return registration
}

/** The wire form of a registration: empty optional sets are left out, as the Rust owner leaves them out. */
export function registrationToWire(
  registration: SurfaceRegistration,
): SurfaceRegistrationWire {
  const { viewState } = registration
  return {
    package: { ...registration.package },
    role: registration.role,
    resourceTypes: [...registration.resourceTypes],
    entrypoint: registration.entrypoint,
    host: { ...registration.host },
    requiredServices: [...registration.requiredServices],
    ...(registration.optionalServices.length > 0 && {
      optionalServices: [...registration.optionalServices],
    }),
    ...(registration.operations.length > 0 && {
      operations: registration.operations.map((operation) => ({
        ...operation,
      })),
    }),
    viewState: {
      version: viewState.version,
      schema: viewState.schema,
      ...(viewState.migrations.length > 0 && {
        migrations: viewState.migrations.map((migration) => ({ ...migration })),
      }),
      recovery: viewState.recovery,
    },
  }
}

// ── View state ───────────────────────────────────────────────────────────────

export interface SavedViewState {
  version: number
  state: unknown
}

export type ViewStateProblem =
  | { kind: 'unknown_version'; saved: number }
  | { kind: 'schema_violation'; detail: string }

/** What the host does with the view state it saved for a surface. */
export type ViewStateRestore =
  | { kind: 'fresh' }
  | { kind: 'current' }
  | { kind: 'migrate'; from: number; entrypoint: string }
  | { kind: 'recover'; entrypoint: string; reason: ViewStateProblem }

/** Why `state` does not conform to the contract's current schema; undefined when it does. */
export function viewStateViolation(
  contract: ViewStateContract,
  state: unknown,
) {
  const result = compileSchema(contract.schema).safeParse(state)
  return result.success
    ? undefined
    : result.error.issues
        .map((issue) => `${issue.path.join('/') || '/'}: ${issue.message}`)
        .join('; ')
}

/**
 * Decides what to do with saved view state. It takes the saved view state and
 * nothing else: no project data is read to decide, migrate or reset.
 */
export function restorePlan(
  contract: ViewStateContract,
  saved?: SavedViewState,
): ViewStateRestore {
  if (saved === undefined) return { kind: 'fresh' }
  const recover = (reason: ViewStateProblem): ViewStateRestore => ({
    kind: 'recover',
    entrypoint: contract.recovery,
    reason,
  })
  if (saved.version === contract.version) {
    const detail = viewStateViolation(contract, saved.state)
    return detail === undefined
      ? { kind: 'current' }
      : recover({ kind: 'schema_violation', detail })
  }
  const migration = contract.migrations.find(
    ({ from }) => from === saved.version,
  )
  return migration
    ? {
        kind: 'migrate',
        from: migration.from,
        entrypoint: migration.entrypoint,
      }
    : recover({ kind: 'unknown_version', saved: saved.version })
}

// ── Compatibility ────────────────────────────────────────────────────────────

/** What a host offers a primary surface. `operations` holds `operationKey`s. */
export interface HostProfile {
  contract: string
  version: number
  roles: ReadonlySet<SurfaceRole>
  services: ReadonlySet<string>
  operations: ReadonlySet<string>
}

export function hostProfile(parts: {
  version?: number
  roles: Iterable<SurfaceRole>
  services?: Iterable<string>
  operations?: Iterable<ScopedOperation>
}): HostProfile {
  return {
    contract: PRIMARY_HOST_CONTRACT,
    version: parts.version ?? PRIMARY_HOST_VERSION,
    roles: new Set(parts.roles),
    services: new Set(parts.services),
    operations: new Set([...(parts.operations ?? [])].map(operationKey)),
  }
}

/** One reason a surface cannot be used by a host for a resource; the wire form is the Rust owner's. */
export type CompatibilityFinding =
  | { code: 'host_contract_mismatch'; wanted: string; host: string }
  | {
      code: 'host_version_unsupported'
      hostVersion: number
      minVersion: number
      maxVersion: number
    }
  | { code: 'host_role_unsupported'; role: SurfaceRole }
  | { code: 'resource_type_unsupported'; resourceType: string }
  | { code: 'required_service_missing'; service: string }
  | { code: 'operation_unavailable'; authority: string; operation: string }

/** The reason in words, as the Rust owner words it. */
export function describeFinding(finding: CompatibilityFinding): string {
  switch (finding.code) {
    case 'host_contract_mismatch':
      return `the surface is written for host contract ${finding.wanted}; this host is ${finding.host}`
    case 'host_version_unsupported':
      return `host contract version ${finding.hostVersion} is outside the ${finding.minVersion} to ${finding.maxVersion} the surface supports`
    case 'host_role_unsupported':
      return `this host does not place a surface in the ${finding.role} role`
    case 'resource_type_unsupported':
      return `the surface does not open resource type ${finding.resourceType}`
    case 'required_service_missing':
      return `required host service ${finding.service} is not available`
    case 'operation_unavailable':
      return `operation ${finding.operation} of authority ${finding.authority} is not available`
  }
}

/** Every reason `host` cannot use `registration` for `resourceType`; empty when it is compatible. */
export function registrationFindings(
  registration: SurfaceRegistration,
  host: HostProfile,
  resourceType: string,
): CompatibilityFinding[] {
  const findings: CompatibilityFinding[] = []
  const wanted = registration.host
  if (wanted.contract !== host.contract)
    findings.push({
      code: 'host_contract_mismatch',
      wanted: wanted.contract,
      host: host.contract,
    })
  else if (host.version < wanted.minVersion || host.version > wanted.maxVersion)
    findings.push({
      code: 'host_version_unsupported',
      hostVersion: host.version,
      minVersion: wanted.minVersion,
      maxVersion: wanted.maxVersion,
    })
  if (!host.roles.has(registration.role))
    findings.push({ code: 'host_role_unsupported', role: registration.role })
  if (!registration.resourceTypes.includes(resourceType))
    findings.push({ code: 'resource_type_unsupported', resourceType })
  for (const service of registration.requiredServices)
    if (!host.services.has(service))
      findings.push({ code: 'required_service_missing', service })
  for (const operation of registration.operations)
    if (!host.operations.has(operationKey(operation)))
      findings.push({ code: 'operation_unavailable', ...operation })
  return findings
}

/** A surface a host accepted for one resource type. Two surfaces with the same requirements resolve the same services, whatever their origin. */
export interface ResolvedSurface {
  package: SurfacePackage
  role: SurfaceRole
  resourceType: string
  /** Every required service, and each optional one the host offers. */
  services: ReadonlyArray<string>
  operations: ReadonlyArray<ScopedOperation>
}

export type Resolution =
  | { ok: true; surface: ResolvedSurface }
  | { ok: false; findings: CompatibilityFinding[] }

/** Accepts the surface for `resourceType`, or returns every finding that refuses it. */
export function resolveRegistration(
  registration: SurfaceRegistration,
  host: HostProfile,
  resourceType: string,
): Resolution {
  const findings = registrationFindings(registration, host, resourceType)
  if (findings.length > 0) return { ok: false, findings }
  return {
    ok: true,
    surface: {
      package: registration.package,
      role: registration.role,
      resourceType,
      services: sortedUnique([
        ...registration.requiredServices,
        ...registration.optionalServices.filter((service) =>
          host.services.has(service),
        ),
      ]),
      operations: registration.operations,
    },
  }
}

// ── The document/app bridge as the default host ──────────────────────────────

const documents = (operation: string): ScopedOperation => ({
  authority: 'documents',
  operation,
})

/** `client.read` and `client.tree`: the document's source. */
export const DOCUMENT_READ = documents('read')
/** `client.write`: a source edit the document's owner decides. */
export const DOCUMENT_REVISE = documents('revise')

/**
 * What a bridge host does that its members do not show. `run` is a required
 * member of `BridgeHost` even where the page withholds it, and `write` is one
 * even over a pinned revision; the page that built the host says which.
 */
export interface BridgeOffer {
  operations: ReadonlyArray<ScopedOperation>
  /** Services whose member is present but refuses every call. */
  withheld?: ReadonlyArray<HostService>
  roles?: ReadonlyArray<SurfaceRole>
}

/** `documentAppHost`: the App's source is read and revised, and agent runs are not offered. */
export const DOCUMENT_APP_OFFER: BridgeOffer = {
  operations: [DOCUMENT_READ, DOCUMENT_REVISE],
  withheld: [HOST_SERVICES.runs],
}

/** `pinnedAppHost`: a saved revision is read and never revised. */
export const PINNED_APP_OFFER: BridgeOffer = {
  operations: [DOCUMENT_READ],
  withheld: [HOST_SERVICES.runs],
}

const MEMBERS: ReadonlyArray<readonly [HostService, keyof BridgeHost]> = [
  [HOST_SERVICES.files, 'client'],
  [HOST_SERVICES.state, 'state'],
  [HOST_SERVICES.databases, 'db'],
  [HOST_SERVICES.runs, 'run'],
  [HOST_SERVICES.dossier, 'dossier'],
  [HOST_SERVICES.artifacts, 'artifacts'],
  [HOST_SERVICES.capabilities, 'capability'],
  [HOST_SERVICES.compute, 'compute'],
  [HOST_SERVICES.recording, 'recording'],
]

/** The services `host` offers: each present member, less what the page withholds. */
export function bridgeServices(
  host: BridgeHost,
  withheld: ReadonlyArray<HostService> = [],
) {
  return MEMBERS.filter(
    ([service, member]) =>
      host[member] !== undefined && !withheld.includes(service),
  ).map(([service]) => service)
}

/** The profile a bridge host the page built presents to primary surfaces. */
export function bridgeHostProfile(
  host: BridgeHost,
  offer: BridgeOffer,
): HostProfile {
  return hostProfile({
    roles: offer.roles ?? ['primary_workspace', 'shell'],
    services: bridgeServices(host, offer.withheld),
    operations: offer.operations,
  })
}

/**
 * The bridge host one resolved surface receives: `base` narrowed to the
 * services and operations the surface declared. A call to anything else is a
 * `BridgeDenied` in words, never a silent no-op; the bridge's own limit on a
 * sandboxed module (`capabilities`) still applies on top.
 */
export function primaryBridgeHost(
  base: BridgeHost,
  surface: ResolvedSurface,
): BridgeHost {
  const services = new Set<string>(surface.services)
  const operations = new Set(surface.operations.map(operationKey))
  const denied = (what: string) =>
    new BridgeDenied(`${surface.package.id} did not declare ${what}.`)
  const need = (service: HostService) => {
    if (!services.has(service)) throw denied(`the ${service} service`)
  }
  const may = (operation: ScopedOperation) => {
    need(HOST_SERVICES.files)
    if (!operations.has(operationKey(operation)))
      throw denied(`the ${operationKey(operation)} operation`)
  }
  const client: BridgeHost['client'] = {
    read: async (path) => {
      may(DOCUMENT_READ)
      return base.client.read(path)
    },
    tree: async () => {
      may(DOCUMENT_READ)
      return base.client.tree()
    },
    write: async (path, data) => {
      may(DOCUMENT_REVISE)
      return base.client.write(path, data)
    },
  }
  const state: StateCollections = services.has(HOST_SERVICES.state)
    ? base.state
    : {
        snapshot: () => {
          throw denied(`the ${HOST_SERVICES.state} service`)
        },
        set: async () => need(HOST_SERVICES.state),
        delete: async () => need(HOST_SERVICES.state),
        subscribe: () => {
          throw denied(`the ${HOST_SERVICES.state} service`)
        },
      }
  const offered = (service: HostService) => services.has(service)
  return {
    client,
    state,
    run: async (target) => {
      need(HOST_SERVICES.runs)
      return base.run(target)
    },
    ...(base.capabilities && { capabilities: base.capabilities }),
    ...(offered(HOST_SERVICES.databases) && base.db && { db: base.db }),
    ...(offered(HOST_SERVICES.dossier) &&
      base.dossier && { dossier: base.dossier }),
    ...(offered(HOST_SERVICES.artifacts) &&
      base.artifacts && { artifacts: base.artifacts }),
    ...(offered(HOST_SERVICES.capabilities) &&
      base.capability && { capability: base.capability }),
    ...(offered(HOST_SERVICES.compute) &&
      base.compute && { compute: base.compute }),
    ...(offered(HOST_SERVICES.recording) &&
      base.recording && { recording: base.recording }),
    // Page callbacks, not services: where the frame is shown and what it reports.
    ...(base.onResize && { onResize: base.onResize }),
    ...(base.onSelection && { onSelection: base.onSelection }),
    ...(base.onError && { onError: base.onError }),
    ...(base.onStatus && { onStatus: base.onStatus }),
    ...(base.onSnapshot && { onSnapshot: base.onSnapshot }),
  }
}

// ── The registry ─────────────────────────────────────────────────────────────

export class SurfaceRegistrationConflict extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SurfaceRegistrationConflict'
  }
}

export class SurfaceNotRegistered extends Error {
  constructor(readonly surface: SurfacePackage) {
    super(`${surface.id}@${surface.version} is not registered`)
    this.name = 'SurfaceNotRegistered'
  }
}

/** The selected default that was refused, when the shipped fallback was placed in its stead. */
export interface SkippedPlacement {
  package: SurfacePackage
  findings: CompatibilityFinding[]
}

/** Authenticated tenant and principal identity scoping primary-surface preferences and view state. */
export interface PrimarySurfaceOwner {
  readonly tenantId: string
  readonly principalId: string
}

/** A resolved surface with what mounts it. */
export interface PlacedSurface<TMount> extends ResolvedSurface {
  mount: TMount
}

export type Placement<TMount> =
  | {
      ok: true
      surface: PlacedSurface<TMount>
      /** The selected default that was refused, when this is the shipped fallback in its place. */
      skipped?: SkippedPlacement
    }
  | { ok: false; findings: CompatibilityFinding[] }

/** The default a person or project chose for a role. The host persists nothing: its owner stores and restores this. */
export interface SurfaceSelection {
  role: SurfaceRole
  package: SurfacePackage
}

export const packageKey = ({ id, version }: SurfacePackage) => `${id}@${version}`
const keyOf = packageKey

/**
 * Every primary surface a page can place, shipping and generated alike, behind
 * one contract. Registering takes a registration and what mounts it; nothing
 * records where either came from. A role has at most one shipped fallback, the
 * surface that is placed when nothing is selected or the selection is refused.
 */
export class PrimarySurfaces<TMount> {
  readonly #entries = new Map<
    string,
    { registration: SurfaceRegistration; mount: TMount }
  >()
  readonly #fallbacks = new Map<SurfaceRole, string>()
  readonly #selected = new Map<SurfaceRole, string>()
  readonly #listeners = new Set<() => void>()
  #revision = 0

  /** For `useSyncExternalStore`: changes whenever a registration, fallback or selection does. */
  readonly revision = () => this.#revision
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #changed() {
    this.#revision += 1
    for (const listener of [...this.#listeners]) listener()
  }

  /**
   * Accepts a registration, or refuses it with `SurfaceRegistrationInvalid`.
   * Registering the same content again replaces only the mount (a reloaded
   * module); different content under the same package and version, or a second
   * fallback for a role, is a `SurfaceRegistrationConflict`.
   */
  register(
    input: unknown,
    mount: TMount,
    options: { fallback?: boolean } = {},
  ): SurfaceRegistration {
    const registration = parseRegistration(input)
    const key = keyOf(registration.package)
    const held = this.#entries.get(key)
    if (
      held &&
      canonicalJson(registrationToWire(held.registration)) !==
        canonicalJson(registrationToWire(registration))
    )
      throw new SurfaceRegistrationConflict(
        `${key} is registered with different content; a changed surface is a new version`,
      )
    if (options.fallback) {
      const current = this.#fallbacks.get(registration.role)
      if (current !== undefined && current !== key)
        throw new SurfaceRegistrationConflict(
          `${current} is already the ${registration.role} fallback`,
        )
      this.#fallbacks.set(registration.role, key)
    }
    this.#entries.set(key, {
      registration: held?.registration ?? registration,
      mount,
    })
    this.#changed()
    return registration
  }

  registrations(): SurfaceRegistration[] {
    return [...this.#entries.values()].map(({ registration }) => registration)
  }

  has(surface: SurfacePackage): boolean {
    return this.#entries.has(keyOf(surface))
  }

  registrationOf(surface: SurfacePackage): SurfaceRegistration | undefined {
    return this.#entries.get(keyOf(surface))?.registration
  }

  fallbackFor(role: SurfaceRole): SurfaceRegistration | undefined {
    const key = this.#fallbacks.get(role)
    return key === undefined ? undefined : this.#entries.get(key)?.registration
  }

  selectedFor(role: SurfaceRole): SurfacePackage | undefined {
    const key = this.#selected.get(role)
    return key === undefined ? undefined : this.#package(key)
  }

  /**
   * Removes or revokes a registered package version. If it was selected for
   * its role, clears that selection so `defaultFor` falls back cleanly to the
   * shipped surface rather than throwing `SurfaceNotRegistered`.
   */
  unregister(surface: SurfacePackage): {
    removed: boolean
    wasSelected: boolean
    role?: SurfaceRole
  } {
    const key = keyOf(surface)
    const entry = this.#entries.get(key)
    if (!entry) return { removed: false, wasSelected: false }
    const role = entry.registration.role
    this.#entries.delete(key)
    const wasSelected = this.#selected.get(role) === key
    if (wasSelected) this.#selected.delete(role)
    if (this.#fallbacks.get(role) === key) this.#fallbacks.delete(role)
    this.#changed()
    return { removed: true, wasSelected, role }
  }

  #place(
    key: string,
    resourceType: string,
    profile: HostProfile,
  ): Placement<TMount> {
    const entry = this.#entries.get(key)
    if (!entry) throw new SurfaceNotRegistered(this.#package(key))
    const resolution = resolveRegistration(
      entry.registration,
      profile,
      resourceType,
    )
    return resolution.ok
      ? { ok: true, surface: { ...resolution.surface, mount: entry.mount } }
      : resolution
  }

  #package(key: string): SurfacePackage {
    const at = key.lastIndexOf('@')
    return { id: key.slice(0, at), version: Number(key.slice(at + 1)) }
  }

  /** Whether the registered surface is accepted for `resourceType` by `profile`, and why not. */
  resolve(
    surface: SurfacePackage,
    resourceType: string,
    profile: HostProfile,
  ): Placement<TMount> {
    return this.#place(keyOf(surface), resourceType, profile)
  }

  /**
   * Makes the surface the default for its role, if `profile` accepts it for
   * `resourceType`. A refusal changes nothing: the previous default stands.
   */
  select(
    surface: SurfacePackage,
    resourceType: string,
    profile: HostProfile,
  ): Placement<TMount> {
    const key = keyOf(surface)
    const placement = this.#place(key, resourceType, profile)
    const entry = this.#entries.get(key)
    if (placement.ok && entry) {
      this.#selected.set(entry.registration.role, key)
      this.#changed()
    }
    return placement
  }

  clearSelection(role: SurfaceRole) {
    if (this.#selected.delete(role)) this.#changed()
  }

  selection(): SurfaceSelection[] {
    return [...this.#selected].map(([role, key]) => ({
      role,
      package: this.#package(key),
    }))
  }

  /** Re-applies a saved selection; returns the entries dropped because their surface is no longer registered for that role. */
  restoreSelection(saved: ReadonlyArray<SurfaceSelection>): SurfaceSelection[] {
    const dropped: SurfaceSelection[] = []
    let mutated = false
    for (const selection of saved) {
      const nextKey = keyOf(selection.package)
      const entry = this.#entries.get(nextKey)
      if (entry?.registration.role === selection.role) {
        if (this.#selected.get(selection.role) !== nextKey) {
          this.#selected.set(selection.role, nextKey)
          mutated = true
        }
      } else {
        dropped.push(selection)
      }
    }
    if (mutated) this.#changed()
    return dropped
  }

  /**
   * What to place for `role`: the selected default while `profile` accepts it,
   * else the role's shipped fallback (carrying why the selection was skipped),
   * else undefined when neither exists.
   */
  defaultFor(
    role: SurfaceRole,
    resourceType: string,
    profile: HostProfile,
  ): Placement<TMount> | undefined {
    const selected = this.#selected.get(role)
    let skipped:
      { package: SurfacePackage; findings: CompatibilityFinding[] } | undefined
    if (selected !== undefined) {
      const placement = this.#place(selected, resourceType, profile)
      if (placement.ok) return placement
      skipped = {
        package: this.#package(selected),
        findings: placement.findings,
      }
    }
    const fallback = this.#fallbacks.get(role)
    if (fallback === undefined)
      return skipped && { ok: false, findings: skipped.findings }
    const placement = this.#place(fallback, resourceType, profile)
    return placement.ok && skipped ? { ...placement, skipped } : placement
  }
}

// ── The page's registry and the shipping shell ───────────────────────────────

export interface PrimarySurfaceProps {
  projectId: string
  threadId: string | undefined
  /** The resolved surface contract handed to this mounted surface. */
  resolvedSurface?: ResolvedSurface
  /** Authenticated tenant and principal identity scoping view state and preferences. */
  identity?: PrimarySurfaceOwner
  /** Resource type this surface is placed over (defaults to `'project'`). */
  resourceType?: string
  /** Reports view-state migration or recovery disclosures without touching project data. */
  onViewStateEvent?: (event: SurfaceViewStateOutcome) => void
  /** Reports a runtime compatibility refusal discovered against the live document bridge. */
  onSkippedPlacement?: (skipped: SkippedPlacement) => void
  /** Reports an unrecoverable runtime load/frame failure inside the generated surface. */
  onSurfaceFailure?: (failure: { package: SurfacePackage; message: string }) => void
}

/** The page's one registry. Surfaces mount as React components over a project. */
export const primarySurfaces = new PrimarySurfaces<
  ComponentType<PrimarySurfaceProps>
>()

/**
 * What the page offers a surface it mounts at the root, before any document is
 * open: the roles it can place and no bridge services. A surface that needs
 * the document bridge is placed with `bridgeHostProfile` of the host built for
 * its document.
 */
export const PAGE_HOST_PROFILE = hostProfile({
  roles: ['primary_workspace', 'shell'],
})

/**
 * The profile offered by a live App document bridge (`documentAppHost` +
 * `DOCUMENT_APP_OFFER`): files, state, artifacts, compute, recording, and
 * document read/revise operations — never `theorem.runs` (which the page
 * withholds). Optional `databases`, `dossier`, `capabilities`, and `readOnly`
 * reflect the exact capabilities wired into that bridge host.
 */
export function documentBridgeHostProfile(
  options: {
    databases?: boolean
    dossier?: boolean
    capabilities?: boolean
    readOnly?: boolean
    roles?: ReadonlyArray<SurfaceRole>
  } = {},
): HostProfile {
  return hostProfile({
    roles: options.roles ?? ['primary_workspace', 'shell'],
    services: [
      HOST_SERVICES.files,
      HOST_SERVICES.state,
      HOST_SERVICES.artifacts,
      HOST_SERVICES.compute,
      HOST_SERVICES.recording,
      ...(options.databases ? [HOST_SERVICES.databases] : []),
      ...(options.dossier ? [HOST_SERVICES.dossier] : []),
      ...(options.capabilities ? [HOST_SERVICES.capabilities] : []),
    ],
    operations: options.readOnly
      ? PINNED_APP_OFFER.operations
      : DOCUMENT_APP_OFFER.operations,
  })
}

/** Default document-backed host profile for primary surfaces hosted in the signed-in shell. */
export const DOCUMENT_HOST_PROFILE = documentBridgeHostProfile()

/**
 * The shipping shell (`ChatShell`: rail, panel, conversation and artifacts) as
 * a registration of the same contract a generated surface publishes. It is
 * native code that is itself the host, so it requires no bridge service. Its
 * view state is the shell store (components/shell/shell-state.ts): persisted
 * at version 10, carried forward from versions 2 to 9 (and reset from version
 * 1) by the store's `migrate`, and cleared by its `clearStorage` when saved
 * state is unreadable.
 */
export const SHIPPING_SHELL = {
  package: { id: 'theorem.shipping-shell', version: 1 },
  role: 'shell',
  resourceTypes: ['project'],
  entrypoint: 'ChatShell',
  host: {
    contract: PRIMARY_HOST_CONTRACT,
    minVersion: 1,
    maxVersion: PRIMARY_HOST_VERSION,
  },
  requiredServices: [],
  viewState: {
    version: 10,
    schema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        layouts: { type: 'object' },
        panelWidth: { type: 'number' },
      },
    },
    migrations: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((from) => ({
      from,
      entrypoint: 'migrate',
    })),
    recovery: 'clearStorage',
  },
} satisfies SurfaceRegistrationWire

/** Formats a skipped placement into a clear human-readable disclosure. */
export function describeSkippedPlacement(skipped: SkippedPlacement): string {
  const name = `${skipped.package.id}@${skipped.package.version}`
  const reasons = skipped.findings.map(describeFinding).join('; ')
  return `Skipped ${name}: ${reasons}. Fell back to the shipping surface; project data was not changed.`
}

/**
 * Places the default surface for `role` over a project: the selected one, or
 * the shipped fallback. A refusal is thrown with its reasons, so a surface
 * that cannot run is never replaced by a silently different one. When a
 * selected surface is skipped in favour of the shipped fallback, its findings
 * are explicitly disclosed rather than silently discarded.
 */
export function PrimarySurface({
  role,
  resourceType = 'project',
  profile = PAGE_HOST_PROFILE,
  registry = primarySurfaces,
  onSkipped,
  suppressSkippedDisclosure = false,
  ...props
}: PrimarySurfaceProps & {
  role: SurfaceRole
  resourceType?: string
  profile?: HostProfile
  registry?: PrimarySurfaces<ComponentType<PrimarySurfaceProps>>
  /** Invoked whenever `placement.skipped` changes (or clears to `undefined`). */
  onSkipped?: (skipped: SkippedPlacement | undefined) => void
  /** Set only when an enclosing host chrome renders the skipped-placement disclosure itself. */
  suppressSkippedDisclosure?: boolean
}) {
  useSyncExternalStore(registry.subscribe, registry.revision)
  const placement = registry.defaultFor(role, resourceType, profile)
  const skipped = placement?.ok ? placement.skipped : undefined
  const skippedKey = skipped
    ? `${packageKey(skipped.package)}:${skipped.findings.map(describeFinding).join('|')}`
    : ''
  useEffect(() => {
    onSkipped?.(skipped)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skippedKey, onSkipped])
  if (!placement?.ok)
    throw new Error(
      placement
        ? `The ${role} surface is refused: ${placement.findings.map(describeFinding).join('; ')}`
        : `No ${role} surface is registered`,
    )
  const mounted = createElement(placement.surface.mount, {
    ...props,
    resourceType,
    resolvedSurface: placement.surface,
  })
  if (skipped && !suppressSkippedDisclosure) {
    return createElement(
      Fragment,
      null,
      createElement(
        'div',
        {
          role: 'alert',
          'data-slot': 'primary-surface-skipped-notice',
          className:
            'border-b border-separator bg-popover px-3 py-1.5 text-xs text-ink',
        },
        describeSkippedPlacement(skipped),
      ),
      mounted,
    )
  }
  return mounted
}
