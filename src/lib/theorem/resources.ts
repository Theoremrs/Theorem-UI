// SOURCING: typed native client for `/api/resources/v1` (matching Rust
// `theorem-surface-contracts/src/resource_api.rs` and
// `theorem-resource-references/src/facade.rs`), wired over `theorem().fetch`
// with no MCP detours. Enforces IMP-COR-036 / RC-12 scoped reopen, 5-axis
// authority invalidation, and pre/post-async hydration via `@theorem/runtime`.
import {
  RESOLUTION_OPERATIONS,
  REFERENCE_REVISION_KINDS,
  SCOPE_AXES,
  hydrateSource,
  isDigest,
  locationResult,
  locationSource,
  readReferenceLocation,
  readResolvedUnder,
  recheckScope,
} from '../blocks/artifact-runtime'
import type {
  ArtifactSourceRef,
  ReferenceLocation,
  ReferenceRevisionKind,
  ResolutionOperation,
  ResolutionScope,
  ResolvedUnder,
  ResultPointer,
  ResultRef,
  ScopeAuthority,
  ScopeAxis,
  ScopeInForce,
  ScopedProtectedCache,
} from '../blocks/artifact-runtime'
import { fromBase64 } from '../blocks/state'
import { readPublication } from './apps'
import type { AppDocuments, AppSnapshot } from './apps'
import type { ArtifactStore, OpenedResult } from './artifact-store'
import { hasStatus, theorem } from './client'
import {
  contentDigest,
  isEditableNote,
  noteAttribute,
  noteMarkdown,
} from './note-canonical'

/** The native route prefix for connected-workspace resource operations. */
export const RESOURCES_ROUTE = '/api/resources/v1'

/** Contract version matching `theorem_surface_contracts::resource_api::RESOURCE_REFERENCE_CONTRACT`. */
export const RESOURCE_REFERENCE_CONTRACT = 'theorem.resource-ref/1'

export const RESOURCE_STATES = [
  'available',
  'deleted',
  'not_found',
  'unsupported',
  'unavailable',
] as const
export type ResourceState = (typeof RESOURCE_STATES)[number]

export const OPEN_INTENTS = ['default', 'preview', 'edit', 'embed'] as const
export type OpenIntent = (typeof OPEN_INTENTS)[number]

/** Display hints carried on a resolved resource. Never evidence of current access. */
export interface ResourceDisplay {
  label?: string
  icon?: string
  typeLabel?: string
}

export interface NavigationTarget {
  handler: string
  location: ReferenceLocation
  intent: OpenIntent
}

/**
 * One resolved reference, matching `resource_api::ResolvedResource`.
 * `resolvedUnder` is preserved whenever the server stamps it; absent on legacy
 * unscoped handles, which reopen and hydration refuse as unproven.
 */
export interface ResolvedResource {
  reference: ReferenceLocation
  state: ResourceState
  provider?: string
  display?: ResourceDisplay
  currentRevision?: number | string
  selectedRevision?: number | string
  revisionKind?: ReferenceRevisionKind
  operations: Array<ResolutionOperation>
  navigation?: NavigationTarget
  resolvedUnder?: ResolvedUnder
}

/** How a pinned or alias-naming location was answered (`resource_api::PinOutcome`). */
export type PinOutcome =
  | { status: 'held' }
  | { status: 'stale'; current: number | string }

/** One item of a resolve or reopen answer (`resource_api::ResolveResult`). */
export interface ResolveResult {
  index: number
  resolved?: ResolvedResource
  state: ResourceState
  pin?: PinOutcome
}

/**
 * Narrower caller context axes (`theorem_resource_references::CallerContext`).
 * `tenant` and `principal` are NEVER placed in the request body; the server
 * derives them exclusively from authenticated native request credentials.
 */
export interface ResourceCallerContext {
  project?: string
  agent?: string
  connection?: string
}

/** `POST /api/resources/v1/resolve` request body. */
export interface ResolveResourcesRequest {
  references: Array<ReferenceLocation>
  context?: ResourceCallerContext
}

/** `POST /api/resources/v1/resolve` response body. */
export interface ResolveResourcesResponse {
  contract: typeof RESOURCE_REFERENCE_CONTRACT
  results: Array<ResolveResult>
}

/** `POST /api/resources/v1/reopen` request body. */
export interface ReopenResourceRequest {
  resource: ResolvedResource
  context?: ResourceCallerContext
}

/**
 * `POST /api/resources/v1/reopen` response body, matching `Facade::reopen` ->
 * `Reopened::{Answered, ScopeChanged, ScopeUnproven}` in camelCase JSON.
 */
export type ReopenResourceResponse =
  | {
      contract: typeof RESOURCE_REFERENCE_CONTRACT
      status: 'answered'
      result: ResolveResult
    }
  | {
      contract: typeof RESOURCE_REFERENCE_CONTRACT
      status: 'scope_changed'
      axes: Array<ScopeAxis>
      principalChanged: boolean
    }
  | {
      contract: typeof RESOURCE_REFERENCE_CONTRACT
      status: 'scope_unproven'
    }

export interface ResourcePreviewRequest {
  location: ReferenceLocation
  context?: ResourceCallerContext
}

export interface ResourcePreviewField {
  label: string
  value: string
}

export interface ResourcePreview {
  resource: ResolvedResource
  summary?: string
  fields: Array<ResourcePreviewField>
}

export interface OpenResourceRequest {
  location: ReferenceLocation
  intent?: OpenIntent
  context?: ResourceCallerContext
}

export interface OpenResourceAnswer {
  state: ResourceState
  navigation?: NavigationTarget
}

export interface ResourceProviderDescriptor {
  provider: string
  kinds: Array<string>
  operations: Array<ResolutionOperation>
  revisions: 'live' | 'pinned' | 'live_and_pinned'
  changeNotifications: boolean
  limitations?: Array<string>
}

export interface ResourceProviderCatalog {
  contract: typeof RESOURCE_REFERENCE_CONTRACT
  providers: Array<ResourceProviderDescriptor>
}

/** Typed failure returned by `/api/resources/v1` native operations. */
export class ResourceApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body?: unknown,
  ) {
    super(message)
    this.name = 'ResourceApiError'
  }
}

/**
 * Extracts only the narrower caller context axes (`project`, `agent`,
 * `connection`) from a `ResolutionScope`. Never includes `tenant` or
 * `principal`, which are authenticated server-side.
 */
export function callerContextFromScope(
  scope: ResolutionScope,
): ResourceCallerContext | undefined {
  const context: ResourceCallerContext = {}
  if (scope.project !== undefined) context.project = scope.project
  if (scope.agent !== undefined) context.agent = scope.agent
  if (scope.connection !== undefined) context.connection = scope.connection
  return Object.keys(context).length > 0 ? context : undefined
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const isRevision = (value: unknown): value is number | string =>
  isCount(value) || (typeof value === 'string' && value.length > 0)

const isResourceState = (value: unknown): value is ResourceState =>
  (RESOURCE_STATES as ReadonlyArray<unknown>).includes(value)

const isOperation = (value: unknown): value is ResolutionOperation =>
  (RESOLUTION_OPERATIONS as ReadonlyArray<unknown>).includes(value)

const isScopeAxis = (value: unknown): value is ScopeAxis =>
  (SCOPE_AXES as ReadonlyArray<unknown>).includes(value)

const isOpenIntent = (value: unknown): value is OpenIntent =>
  (OPEN_INTENTS as ReadonlyArray<unknown>).includes(value)

const isRevisionKind = (value: unknown): value is ReferenceRevisionKind =>
  (REFERENCE_REVISION_KINDS as ReadonlyArray<unknown>).includes(value)

const readDisplay = (value: unknown): ResourceDisplay | undefined => {
  const ref = isRecord(value) ? value : undefined
  if (!ref) return undefined
  for (const key of ['label', 'icon', 'typeLabel'] as const) {
    if (ref[key] !== undefined && typeof ref[key] !== 'string') return undefined
  }
  const allowed = new Set(['label', 'icon', 'typeLabel'])
  if (Object.keys(ref).some((key) => !allowed.has(key))) return undefined
  return {
    ...(typeof ref.label === 'string' ? { label: ref.label } : {}),
    ...(typeof ref.icon === 'string' ? { icon: ref.icon } : {}),
    ...(typeof ref.typeLabel === 'string' ? { typeLabel: ref.typeLabel } : {}),
  }
}

const readNavigation = (value: unknown): NavigationTarget | undefined => {
  const ref = isRecord(value) ? value : undefined
  if (!ref) return undefined
  const allowed = new Set(['handler', 'location', 'intent'])
  if (Object.keys(ref).some((key) => !allowed.has(key))) return undefined
  const location = readReferenceLocation(ref.location)
  if (
    typeof ref.handler !== 'string' ||
    !ref.handler ||
    !location ||
    !isOpenIntent(ref.intent)
  )
    return undefined
  return { handler: ref.handler, location, intent: ref.intent }
}

const readPinOutcome = (value: unknown): PinOutcome | undefined => {
  const ref = isRecord(value) ? value : undefined
  if (!ref) return undefined
  if (ref.status === 'held' && Object.keys(ref).length === 1) {
    return { status: 'held' }
  }
  if (
    ref.status === 'stale' &&
    Object.keys(ref).length === 2 &&
    isRevision(ref.current)
  ) {
    return { status: 'stale', current: ref.current }
  }
  return undefined
}

/**
 * Strictly reads a `ResolvedResource` from wire JSON, preserving `resolvedUnder`
 * when present and refusing malformed or unknown scope axes.
 */
export function readResolvedResource(
  value: unknown,
): ResolvedResource | undefined {
  const ref = isRecord(value) ? value : undefined
  if (!ref) return undefined
  const reference = readReferenceLocation(ref.reference)
  if (!reference || !isResourceState(ref.state)) return undefined
  const operations = ref.operations === undefined ? [] : ref.operations
  if (!Array.isArray(operations) || !operations.every(isOperation))
    return undefined
  if (ref.provider !== undefined && typeof ref.provider !== 'string')
    return undefined
  const display =
    ref.display === undefined ? undefined : readDisplay(ref.display)
  if (ref.display !== undefined && !display) return undefined
  if (
    ref.currentRevision !== undefined &&
    !isRevision(ref.currentRevision)
  )
    return undefined
  if (
    ref.selectedRevision !== undefined &&
    !isRevision(ref.selectedRevision)
  )
    return undefined
  if (ref.revisionKind !== undefined && !isRevisionKind(ref.revisionKind))
    return undefined
  const navigation =
    ref.navigation === undefined ? undefined : readNavigation(ref.navigation)
  if (ref.navigation !== undefined && !navigation) return undefined
  const resolvedUnder =
    ref.resolvedUnder === undefined
      ? undefined
      : readResolvedUnder(ref.resolvedUnder)
  // An unparseable `resolvedUnder` (e.g. an unknown scope axis) is refused
  // rather than silently stripped into an unscoped handle.
  if (ref.resolvedUnder !== undefined && !resolvedUnder) return undefined
  return {
    reference,
    state: ref.state,
    ...(ref.provider !== undefined ? { provider: ref.provider } : {}),
    ...(display !== undefined ? { display } : {}),
    ...(ref.currentRevision !== undefined
      ? { currentRevision: ref.currentRevision }
      : {}),
    ...(ref.selectedRevision !== undefined
      ? { selectedRevision: ref.selectedRevision }
      : {}),
    ...(ref.revisionKind !== undefined
      ? { revisionKind: ref.revisionKind }
      : {}),
    operations: [...operations],
    ...(navigation !== undefined ? { navigation } : {}),
    ...(resolvedUnder !== undefined ? { resolvedUnder } : {}),
  }
}

export function readResolveResult(value: unknown): ResolveResult | undefined {
  const ref = isRecord(value) ? value : undefined
  if (!ref || !isCount(ref.index) || !isResourceState(ref.state))
    return undefined
  const allowed = new Set(['index', 'resolved', 'state', 'pin'])
  if (Object.keys(ref).some((key) => !allowed.has(key))) return undefined
  const resolved =
    ref.resolved === undefined ? undefined : readResolvedResource(ref.resolved)
  if (ref.resolved !== undefined && !resolved) return undefined
  const pin = ref.pin === undefined ? undefined : readPinOutcome(ref.pin)
  if (ref.pin !== undefined && !pin) return undefined
  return {
    index: ref.index,
    state: ref.state,
    ...(resolved !== undefined ? { resolved } : {}),
    ...(pin !== undefined ? { pin } : {}),
  }
}

export function readResolveResourcesResponse(
  value: unknown,
): ResolveResourcesResponse | undefined {
  const ref = isRecord(value) ? value : undefined
  if (
    !ref ||
    ref.contract !== RESOURCE_REFERENCE_CONTRACT ||
    !Array.isArray(ref.results)
  )
    return undefined
  const allowed = new Set(['contract', 'results'])
  if (Object.keys(ref).some((key) => !allowed.has(key))) return undefined
  const results = ref.results.map(readResolveResult)
  if (!results.every((entry) => entry !== undefined)) return undefined
  return {
    contract: RESOURCE_REFERENCE_CONTRACT,
    results: results as Array<ResolveResult>,
  }
}

export function readReopenResourceResponse(
  value: unknown,
): ReopenResourceResponse | undefined {
  const ref = isRecord(value) ? value : undefined
  if (!ref || ref.contract !== RESOURCE_REFERENCE_CONTRACT) return undefined
  const keys = Object.keys(ref)
  if (ref.status === 'answered') {
    if (keys.length !== 3 || !('result' in ref)) return undefined
    const result = readResolveResult(ref.result)
    return result
      ? { contract: RESOURCE_REFERENCE_CONTRACT, status: 'answered', result }
      : undefined
  }
  if (ref.status === 'scope_changed') {
    if (
      keys.length !== 4 ||
      !Array.isArray(ref.axes) ||
      typeof ref.principalChanged !== 'boolean'
    )
      return undefined
    if (!ref.axes.every(isScopeAxis)) return undefined
    return {
      contract: RESOURCE_REFERENCE_CONTRACT,
      status: 'scope_changed',
      axes: [...ref.axes],
      principalChanged: ref.principalChanged,
    }
  }
  if (ref.status === 'scope_unproven') {
    if (keys.length !== 2) return undefined
    return { contract: RESOURCE_REFERENCE_CONTRACT, status: 'scope_unproven' }
  }
  return undefined
}

type ResourceRequest = (input: string, init: RequestInit) => Promise<Response>

export interface ResourceClientOptions {
  /** Custom transport; defaults to authenticated native `theorem().fetch`. */
  request?: ResourceRequest
  /** Optional extra authenticated native headers forwarded on each call. */
  headers?: Record<string, string> | (() => Record<string, string>)
  /**
   * Active host `ScopeAuthority`. Supplies narrower `context` axes
   * (`project`, `agent`, `connection`), observes HTTP 403 and non-disclosing
   * `not_found` revocations without changing scope strings, and guards against
   * mid-flight scope/authority transitions.
   */
  authority?: ScopeAuthority
}

const defaultNativeRequest: ResourceRequest = (input, init) => {
  const url =
    typeof window !== 'undefined' && window.location?.origin
      ? new URL(input, window.location.origin).toString()
      : input
  return theorem().fetch(url, init)
}

/**
 * Typed native client for `/api/resources/v1`, including `/reopen`.
 *
 * Matching scope strings NEVER skip owner authorization: `reopen()` always
 * asks the backend `/api/resources/v1/reopen` route. Mid-flight scope switches
 * and revocations discard late answers before returning to callers.
 */
export function resourceClient(options: ResourceClientOptions = {}) {
  const request: ResourceRequest = options.request ?? defaultNativeRequest
  const authority = options.authority

  const extraHeaders = (): Record<string, string> =>
    typeof options.headers === 'function'
      ? options.headers()
      : (options.headers ?? {})

  const activeContext = (
    explicit?: ResourceCallerContext,
  ): ResourceCallerContext | undefined => {
    if (explicit !== undefined) {
      const cleaned: ResourceCallerContext = {}
      if (explicit.project !== undefined) cleaned.project = explicit.project
      if (explicit.agent !== undefined) cleaned.agent = explicit.agent
      if (explicit.connection !== undefined)
        cleaned.connection = explicit.connection
      return Object.keys(cleaned).length > 0 ? cleaned : undefined
    }
    return authority ? callerContextFromScope(authority.current().scope) : undefined
  }

  async function sendJson(
    path: string,
    method: 'GET' | 'POST',
    body?: unknown,
  ): Promise<unknown> {
    const response = await request(`${RESOURCES_ROUTE}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders(),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const text = await response.text()
    let parsed: unknown
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = undefined
      }
    }
    if (!response.ok) {
      const problem = isRecord(parsed) ? parsed : undefined
      const code =
        typeof problem?.code === 'string' && problem.code
          ? problem.code
          : typeof problem?.error === 'string' && problem.error
            ? problem.error
            : `http_${response.status}`
      const detail =
        typeof problem?.detail === 'string'
          ? problem.detail
          : typeof problem?.message === 'string'
            ? problem.message
            : code
      if (response.status === 403) {
        authority?.observeRevocation(code)
      }
      throw new ResourceApiError(response.status, code, detail, parsed)
    }
    return parsed
  }

  return {
    authority,

    async providers(): Promise<ResourceProviderCatalog> {
      const raw = await sendJson('/providers', 'GET')
      const ref = isRecord(raw) ? raw : undefined
      if (
        !ref ||
        ref.contract !== RESOURCE_REFERENCE_CONTRACT ||
        !Array.isArray(ref.providers)
      ) {
        throw new ResourceApiError(
          502,
          'resource_response_invalid',
          'The providers response did not match theorem.resource-ref/1.',
          raw,
        )
      }
      return raw as ResourceProviderCatalog
    },

    async resolve(
      references: Array<ReferenceLocation>,
      callOptions?: { context?: ResourceCallerContext },
    ): Promise<ResolveResourcesResponse> {
      const start = authority?.current()
      const context = activeContext(callOptions?.context)
      const body: ResolveResourcesRequest = {
        references,
        ...(context !== undefined ? { context } : {}),
      }
      const raw = await sendJson('/resolve', 'POST', body)
      const parsed = readResolveResourcesResponse(raw)
      if (!parsed) {
        throw new ResourceApiError(
          502,
          'resource_response_invalid',
          'The resolve response did not match theorem.resource-ref/1.',
          raw,
        )
      }
      const end = authority?.current()
      if (start && end && start.authorityGeneration !== end.authorityGeneration) {
        throw new ResourceApiError(
          409,
          'resource_scope_changed_in_flight',
          'The active scope or authority changed while resolving resources.',
        )
      }
      return parsed
    },

    /**
     * Reopens a retained `ResolvedResource` handle via `POST /api/resources/v1/reopen`.
     * Preserves `resolvedUnder`, handles `answered` / `scope_changed` /
     * `scope_unproven`, never discloses stale answers across mid-flight scope
     * switches or revocations, and observes revocation when a previously
     * available handle reopens as `not_found`.
     */
    async reopen(
      resource: ResolvedResource,
      callOptions?: { context?: ResourceCallerContext },
    ): Promise<ReopenResourceResponse> {
      const start = authority?.current()
      const context = activeContext(callOptions?.context)
      const body: ReopenResourceRequest = {
        resource,
        ...(context !== undefined ? { context } : {}),
      }
      const raw = await sendJson('/reopen', 'POST', body)
      const parsed = readReopenResourceResponse(raw)
      if (!parsed) {
        throw new ResourceApiError(
          502,
          'resource_response_invalid',
          'The reopen response did not match theorem.resource-ref/1.',
          raw,
        )
      }
      const end = authority?.current()
      if (start && end) {
        const axes = SCOPE_AXES.filter(
          (axis) => start.scope[axis] !== end.scope[axis],
        )
        const principalChanged = start.principal !== end.principal
        if (axes.length > 0 || principalChanged) {
          return {
            contract: RESOURCE_REFERENCE_CONTRACT,
            status: 'scope_changed',
            axes,
            principalChanged,
          }
        }
        if (start.authorityGeneration !== end.authorityGeneration) {
          throw new ResourceApiError(
            403,
            'authority_revoked',
            'Authority was revoked while reopening this resource.',
          )
        }
      }
      if (
        parsed.status === 'answered' &&
        resource.state === 'available' &&
        parsed.result.state === 'not_found'
      ) {
        // Owner stopped granting a previously available handle under the same
        // scope strings: immediately bump generation and clear protected caches.
        authority?.observeRevocation('resource_access_revoked')
      }
      return parsed
    },

    async preview(
      location: ReferenceLocation,
      callOptions?: { context?: ResourceCallerContext },
    ): Promise<ResourcePreview> {
      const context = activeContext(callOptions?.context)
      const body: ResourcePreviewRequest = {
        location,
        ...(context !== undefined ? { context } : {}),
      }
      const raw = await sendJson('/preview', 'POST', body)
      const ref = isRecord(raw) ? raw : undefined
      const resource = readResolvedResource(ref?.resource)
      if (!ref || !resource || !Array.isArray(ref.fields)) {
        throw new ResourceApiError(
          502,
          'resource_response_invalid',
          'The preview response did not match theorem.resource-ref/1.',
          raw,
        )
      }
      return {
        resource,
        ...(typeof ref.summary === 'string' ? { summary: ref.summary } : {}),
        fields: ref.fields as Array<ResourcePreviewField>,
      }
    },

    async open(
      location: ReferenceLocation,
      intent?: OpenIntent,
      callOptions?: { context?: ResourceCallerContext },
    ): Promise<OpenResourceAnswer> {
      const context = activeContext(callOptions?.context)
      const body: OpenResourceRequest = {
        location,
        ...(intent !== undefined ? { intent } : {}),
        ...(context !== undefined ? { context } : {}),
      }
      const raw = await sendJson('/open', 'POST', body)
      const ref = isRecord(raw) ? raw : undefined
      if (!ref || !isResourceState(ref.state)) {
        throw new ResourceApiError(
          502,
          'resource_response_invalid',
          'The open response did not match theorem.resource-ref/1.',
          raw,
        )
      }
      const navigation =
        ref.navigation === undefined ? undefined : readNavigation(ref.navigation)
      if (ref.navigation !== undefined && !navigation) {
        throw new ResourceApiError(
          502,
          'resource_response_invalid',
          'The open navigation target did not match theorem.resource-ref/1.',
          raw,
        )
      }
      return {
        state: ref.state,
        ...(navigation !== undefined ? { navigation } : {}),
      }
    },
  }
}

export type ResourceClient = ReturnType<typeof resourceClient>

export type ReopenedHydratedResult =
  | {
      status: 'hydrated'
      resolved: ResolvedResource
      result: ResultRef
      bytes: Uint8Array
    }
  | {
      status: 'scope_changed'
      axes: Array<ScopeAxis>
      principalChanged: boolean
    }
  | { status: 'scope_unproven' }
  | { status: 'revoked' }
  | { status: 'stale_pin'; current: number | string }
  | { status: 'unavailable'; state: ResourceState }

export interface ReopenHydrateResultOptions {
  authority?: ScopeAuthority
  inForce?: () => ScopeInForce
  context?: ResourceCallerContext
  cache?: ScopedProtectedCache<string, OpenedResult>
}

/**
 * Joins `POST /api/resources/v1/reopen` with immutable artifact hydration:
 * 1. Always reauthorizes the retained handle via `/api/resources/v1/reopen`
 *    (matching scope strings never bypass the owner).
 * 2. Refuses `scope_changed`, `scope_unproven`, `stale_pin`, and non-available
 *    answers without falling back to cached or latest bytes.
 * 3. Hydrates exact verified bytes & provenance through `store.hydrateResult`
 *    (which performs pre- and post-async `hydrateResult` checks against scope
 *    and monotonic `authorityGeneration`).
 */
export async function reopenAndHydrateResult(
  client: ResourceClient,
  store: ArtifactStore,
  retained: ResolvedResource,
  options?: ReopenHydrateResultOptions,
): Promise<ReopenedHydratedResult> {
  const authority = options?.authority ?? client.authority
  const inForce = options?.inForce ?? authority?.read
  const startGeneration = inForce?.().authorityGeneration ?? authority?.generation
  const cacheKey =
    retained.reference.resource.kind === 'artifact'
      ? retained.reference.resource.artifactId
      : undefined

  let reopened: ReopenResourceResponse
  try {
    reopened = await client.reopen(retained, { context: options?.context })
  } catch (error) {
    if (error instanceof ResourceApiError && error.code === 'authority_revoked') {
      if (cacheKey) options?.cache?.delete(cacheKey)
      return { status: 'revoked' }
    }
    throw error
  }
  if (reopened.status === 'scope_changed') {
    if (cacheKey) options?.cache?.delete(cacheKey)
    return {
      status: 'scope_changed',
      axes: reopened.axes,
      principalChanged: reopened.principalChanged,
    }
  }
  if (reopened.status === 'scope_unproven') {
    if (cacheKey) options?.cache?.delete(cacheKey)
    return { status: 'scope_unproven' }
  }
  if (reopened.result.pin?.status === 'stale') {
    if (cacheKey) options?.cache?.delete(cacheKey)
    return { status: 'stale_pin', current: reopened.result.pin.current }
  }
  if (reopened.result.state !== 'available' || !reopened.result.resolved) {
    if (cacheKey) options?.cache?.delete(cacheKey)
    return { status: 'unavailable', state: reopened.result.state }
  }

  const resolved = reopened.result.resolved
  const bridged = locationResult(resolved.reference)
  if (bridged.status !== 'ok') {
    throw new ResourceApiError(
      502,
      'resource_not_artifact_result',
      `Reopened resource cannot be hydrated as an artifact result: ${bridged.reason}`,
    )
  }
  const pointer: ResultPointer = {
    id: bridged.value.id,
    ...(bridged.value.content !== undefined
      ? { content: bridged.value.content }
      : typeof resolved.selectedRevision === 'string' &&
          isDigest(resolved.selectedRevision)
        ? { content: resolved.selectedRevision }
        : {}),
  }

  // Verify the newly stamped `resolvedUnder` still agrees with the host's
  // active scope and monotonic generation before and after hydrating bytes.
  const effectiveInForce = inForce
  if (!effectiveInForce) {
    if (!resolved.resolvedUnder) return { status: 'scope_unproven' }
    const opened = await store.openResult(pointer.id, pointer.content)
    return {
      status: 'hydrated',
      resolved,
      result: opened.result,
      bytes: opened.bytes,
    }
  }
  const precheck = recheckScope(resolved.resolvedUnder, effectiveInForce())
  if (precheck.status === 'unproven') return { status: 'scope_unproven' }
  if (precheck.status === 'changed') {
    return {
      status: 'scope_changed',
      axes: precheck.axes,
      principalChanged: precheck.principalChanged,
    }
  }

  const hydrated = await store.hydrateResult(pointer, resolved.resolvedUnder, {
    authority,
    inForce: effectiveInForce,
    admittedGeneration: startGeneration,
    cache: options?.cache,
  })
  if (hydrated.status === 'refused') {
    if (hydrated.recheck.status === 'changed') {
      return {
        status: 'scope_changed',
        axes: hydrated.recheck.axes,
        principalChanged: hydrated.recheck.principalChanged,
      }
    }
    if (hydrated.recheck.status === 'revoked') return { status: 'revoked' }
    return { status: 'scope_unproven' }
  }
  return {
    status: 'hydrated',
    resolved,
    result: hydrated.value.result,
    bytes: hydrated.value.bytes,
  }
}

export type ReopenedHydratedDocumentSource =
  | {
      status: 'hydrated'
      resolved: ResolvedResource
      source: Extract<ArtifactSourceRef, { kind: 'document' }>
      snapshot: AppSnapshot
    }
  | {
      status: 'scope_changed'
      axes: Array<ScopeAxis>
      principalChanged: boolean
    }
  | { status: 'scope_unproven' }
  | { status: 'revoked' }
  | { status: 'stale_pin'; current: number | string }
  | { status: 'unavailable'; state: ResourceState }

export interface ReopenHydrateSourceOptions {
  authority?: ScopeAuthority
  inForce?: () => ScopeInForce
  context?: ResourceCallerContext
  cache?: ScopedProtectedCache<string, AppSnapshot>
}

const FORM_ATTR = 'artifactForm'

/**
 * Joins `POST /api/resources/v1/reopen` with real pinned document-source
 * hydration via `hydrateSource` over `AppDocuments`: verifies the exact pinned
 * revision position and content digest with zero silent substitution of latest.
 */
export async function reopenAndHydrateDocumentSource(
  client: ResourceClient,
  documents: Pick<AppDocuments, 'snapshot'>,
  retained: ResolvedResource,
  options?: ReopenHydrateSourceOptions,
): Promise<ReopenedHydratedDocumentSource> {
  const authority = options?.authority ?? client.authority
  const inForce = options?.inForce ?? authority?.read
  const startGeneration = inForce?.().authorityGeneration ?? authority?.generation
  let reopened: ReopenResourceResponse
  try {
    reopened = await client.reopen(retained, { context: options?.context })
  } catch (error) {
    if (error instanceof ResourceApiError && error.code === 'authority_revoked') {
      return { status: 'revoked' }
    }
    throw error
  }
  if (reopened.status === 'scope_changed') {
    return {
      status: 'scope_changed',
      axes: reopened.axes,
      principalChanged: reopened.principalChanged,
    }
  }
  if (reopened.status === 'scope_unproven') {
    return { status: 'scope_unproven' }
  }
  if (reopened.result.pin?.status === 'stale') {
    return { status: 'stale_pin', current: reopened.result.pin.current }
  }
  if (reopened.result.state !== 'available' || !reopened.result.resolved) {
    return { status: 'unavailable', state: reopened.result.state }
  }

  const resolved = reopened.result.resolved
  const bridged = locationSource(resolved.reference)
  if (bridged.status !== 'ok' || bridged.value.kind !== 'document') {
    throw new ResourceApiError(
      502,
      'resource_not_document_source',
      bridged.status === 'ok'
        ? 'Reopened resource is a commit source, not a document source.'
        : `Reopened resource cannot be hydrated as a document source: ${bridged.reason}`,
    )
  }
  const source = bridged.value

  const loadSnapshot = async (
    target: ArtifactSourceRef,
  ): Promise<AppSnapshot> => {
    if (target.kind !== 'document') {
      throw new ResourceApiError(
        400,
        'resource_not_document_source',
        'Expected a document source reference.',
      )
    }
    let raw
    try {
      raw = await documents.snapshot({
        documentId: target.documentId,
        schema: 'theorem-document/2',
        expectedPosition: Number(target.position),
        expectedDigest: target.contentDigest,
      })
    } catch (error) {
      if (hasStatus(error, 403)) {
        authority?.observeRevocation('document_access_revoked')
      }
      throw error
    }
    if (raw.canonical.placement !== 'inline') {
      throw new ResourceApiError(
        502,
        'document_source_unavailable',
        'The pinned document source bytes could not be loaded inline.',
      )
    }
    const canonical = fromBase64(raw.canonical.bytesBase64)
    const computedDigest = await contentDigest(canonical)
    if (
      computedDigest !== raw.summary.revision.contentDigest ||
      String(raw.summary.revision.position) !== target.position ||
      raw.summary.revision.contentDigest !== target.contentDigest
    ) {
      throw new ResourceApiError(
        502,
        'document_revision_mismatch',
        `Document ${target.documentId} did not match pinned revision ${target.position} (${target.contentDigest}).`,
      )
    }
    if (!isEditableNote(canonical)) {
      throw new ResourceApiError(
        502,
        'document_layout_unsupported',
        'The pinned document uses an unsupported canonical layout.',
      )
    }
    const html = noteMarkdown(canonical)!
    const form = noteAttribute(canonical, FORM_ATTR) ?? 'html-app'
    const read = readPublication(form, html, raw.summary.title)
    return {
      documentId: target.documentId,
      title: raw.summary.title,
      canonical,
      html,
      form,
      ...('publication' in read
        ? { publication: read.publication }
        : { unreadable: read.unreadable }),
      markdownProjection: raw.markdownProjection,
      revision: raw.summary.revision,
    }
  }

  if (!inForce) {
    if (!resolved.resolvedUnder) return { status: 'scope_unproven' }
    const snapshot = await loadSnapshot(source)
    return { status: 'hydrated', resolved, source, snapshot }
  }

  const cacheKey = `document:${source.documentId}@${source.position}:${source.contentDigest}`
  const hydrated = await hydrateSource(
    source,
    resolved.resolvedUnder,
    inForce,
    loadSnapshot,
    {
      authority,
      admittedGeneration: startGeneration,
      cache: options?.cache,
      cacheKey,
    },
  )
  if (hydrated.status === 'refused') {
    if (hydrated.recheck.status === 'changed') {
      return {
        status: 'scope_changed',
        axes: hydrated.recheck.axes,
        principalChanged: hydrated.recheck.principalChanged,
      }
    }
    if (hydrated.recheck.status === 'revoked') return { status: 'revoked' }
    return { status: 'scope_unproven' }
  }
  return { status: 'hydrated', resolved, source, snapshot: hydrated.value }
}
