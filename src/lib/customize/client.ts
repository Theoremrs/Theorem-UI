// SOURCING: native typed HTTP client for /api/customize/v1/* (v1-wire-contract.md).
// Never routes through /mcp; calls the Theorem native proxy directly and works
// completely offline from any LLM/model service.
import { bootstrap } from '@/lib/theorem/client'
import {
  CustomizeRefusalError,
  customizeArtifactBundleSchema,
  resolutionResultSchema,
  syncCursorSchema,
} from './contracts'
import type {
  ActivationAttempt,
  BindingChoice,
  BindingDelta,
  BindingExplainResponse,
  BindingSelector,
  CaseOutcome,
  CustomizeArtifactBundle,
  CustomizeRefusalPayload,
  CustomizationDraft,
  EvaluationReport,
  HostActivationReceipt,
  ImplementationRef,
  MutationReceipt,
  ObserveActivationRequest,
  PreviewMode,
  ReconcileActivationsRequest,
  ResolutionContext,
  ResolutionResult,
  RestoreKind,
  RoleAssignment,
  RoleInstanceRef,
  ScopeKey,
  SourceAvailability,
  SyncCursor,
  TargetDescribeResponse,
  TargetProfile,
  TargetRuntime,
  TargetsListResponse,
  VariantRevision,
  VariantRevisionRef,
  WithdrawTargetArtifactRequest,
} from './contracts'

export interface CustomizeClientOptions {
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
  readonly getHeaders?: () =>
    Promise<Record<string, string>> | Record<string, string>
}

export interface EnsureInstanceRequest {
  readonly instance: string
  readonly role: string
  readonly settingsRef?: string
}

export interface EnsureInstanceResponse {
  readonly assignment: RoleAssignment
  readonly root: SyncCursor
}

export interface ObserveActivationResponse {
  readonly attempt: ActivationAttempt
  readonly hostReceipt?: HostActivationReceipt | null
  readonly hostReceipts?: readonly HostActivationReceipt[]
  readonly lastWorkingPromoted: boolean
  readonly replayed?: boolean
  readonly renderer?: string
  readonly root: SyncCursor
}

export interface WithdrawTargetArtifactResponse {
  readonly withdrawn: boolean
  readonly revisionId: string
  readonly runtime: TargetRuntime
  readonly artifactDigest?: string
  readonly replayed?: boolean
  readonly root: SyncCursor
}

export interface ReconcileActivationsResponse {
  readonly reconciled: readonly ActivationAttempt[]
  readonly root: SyncCursor
}

export interface SettingsResponse {
  readonly settingsRef: string
  readonly values: Record<string, unknown>
  readonly root: SyncCursor
}

export interface PutSettingsRequest {
  readonly requestId: string
  readonly expectedRoot?: SyncCursor
  readonly values: Record<string, unknown>
}

export interface CustomizeClient {
  dispatch: <TResponse = Record<string, unknown>>(
    operation: string,
    args: Record<string, unknown>,
  ) => Promise<TResponse>

  targetsList: (input: {
    context: ResolutionContext
    target: TargetProfile
    instances: readonly RoleInstanceRef[]
  }) => Promise<TargetsListResponse>

  targetDescribe: (input: {
    role: string
    instance: string
    context: ResolutionContext
    target: TargetProfile
    attempt?: string
    resources?: Record<string, unknown>
  }) => Promise<TargetDescribeResponse>

  variantFork: (input: {
    requestId: string
    expectedRoot: SyncCursor
    variantId: string
    name: string
    role: string
    base: ImplementationRef
    baseSourceDigest: string
    lineageParent?: VariantRevisionRef | null
    visibility: 'private' | 'workspace' | 'shared'
    source: SourceAvailability
  }) => Promise<{
    operation: 'customize.variant.fork'
    root: SyncCursor
    variant: Record<string, unknown>
    lineage: readonly VariantRevisionRef[]
    receipt: MutationReceipt
    activated: boolean
  }>

  draftUpdate: (input: {
    requestId: string
    expectedRoot: SyncCursor
    draftId: string
    expectedDraftRevision: number
    draft: CustomizationDraft
  }) => Promise<{
    operation: 'customize.draft.update'
    root: SyncCursor
    receipt: MutationReceipt
    draftRevision: number
    evaluationInvalidated: boolean
  }>

  previewStart: (input: {
    draftId: string
    draftRevision: number
    mode: PreviewMode
    inputRefs?: readonly string[]
    sessionId: string
    surfaceId: string
  }) => Promise<{
    operation: 'customize.preview.start'
    root: SyncCursor
    session: {
      sessionId: string
      surfaceId: string
      draftId: string
      draftRevision: number
      mode: PreviewMode
      diagnosticsTopic: string
      performsRealEffects: boolean
    }
  }>

  previewStop: (input: {
    sessionId: string
    released?: readonly string[]
  }) => Promise<{
    operation: 'customize.preview.stop'
    root: SyncCursor
    sessionId: string
    released: readonly string[]
  }>

  evaluate: (input: {
    revision: VariantRevision
    fixtureResults?: Readonly<Record<string, CaseOutcome>>
    requestChecks?: Readonly<Record<string, CaseOutcome>>
  }) => Promise<{
    operation: 'customize.evaluate'
    root: SyncCursor
    report: EvaluationReport
    installable?: boolean
  }>

  variantInstall: (input: {
    requestId: string
    expectedRoot: SyncCursor
    revision: VariantRevision
    evaluation: EvaluationReport
    fromDraft?: { draftId: string; draftRevision: number } | null
    grants?: readonly string[]
  }) => Promise<{
    operation?: 'customize.variant.install'
    root: SyncCursor
    receipt: MutationReceipt
    selected?: boolean
    activated?: boolean
  }>

  bindingSet: (input: {
    requestId: string
    expectedRoot: SyncCursor
    scope: ScopeKey
    selector: BindingSelector
    choice: BindingChoice
    targets: readonly string[]
    attemptId: string
  }) => Promise<{
    operation?: 'customize.binding.set'
    root: SyncCursor
    receipt: MutationReceipt
    sequence?: number
    attempt?: ActivationAttempt
    reverse?: BindingDelta
    delta?: BindingDelta
  }>

  bindingInherit: (input: {
    requestId: string
    expectedRoot: SyncCursor
    scope: ScopeKey
    selector: BindingSelector
    role: string
    instance: string
    context: ResolutionContext
    target: TargetProfile
  }) => Promise<{
    operation: 'customize.binding.inherit'
    root: SyncCursor
    receipt: MutationReceipt
    resolution: ResolutionResult
  }>

  bindingExplain: (input: {
    role: string
    instance: string
    context: ResolutionContext
    target: TargetProfile
  }) => Promise<BindingExplainResponse>

  restore: (input: {
    requestId: string
    expectedRoot: SyncCursor
    kind: RestoreKind
    scope: ScopeKey
    selector: BindingSelector
    role: string
    instance: string
    context: ResolutionContext
    target: TargetProfile
  }) => Promise<{
    operation: 'customize.restore'
    root: SyncCursor
    receipt?: MutationReceipt
    resolution?: ResolutionResult
  }>

  eventsSubscribe: (input: {
    cursor: SyncCursor
    scopes?: readonly ScopeKey[]
    attempts?: readonly string[]
  }) => Promise<{
    operation?: 'customize.events.subscribe'
    root: SyncCursor
    changes?: readonly unknown[]
    events?: readonly unknown[]
    resyncRequired?: boolean
  }>

  ensureInstance: (
    input: EnsureInstanceRequest,
  ) => Promise<EnsureInstanceResponse>
  putBundle: (
    bundle: CustomizeArtifactBundle,
  ) => Promise<CustomizeArtifactBundle>
  getBundle: (artifactDigest: string) => Promise<CustomizeArtifactBundle>
  observeActivation: (
    input: ObserveActivationRequest,
  ) => Promise<ObserveActivationResponse>
  reconcileActivations: (
    input: ReconcileActivationsRequest,
  ) => Promise<ReconcileActivationsResponse>
  withdrawTargetArtifact: (
    input: WithdrawTargetArtifactRequest,
  ) => Promise<WithdrawTargetArtifactResponse>
  getSettings: (settingsRef: string) => Promise<SettingsResponse>
  putSettings: (
    settingsRef: string,
    input: PutSettingsRequest,
  ) => Promise<SettingsResponse>
}

async function defaultHeaders(method: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  }
  if (method !== 'GET' && method !== 'HEAD' && typeof window !== 'undefined') {
    try {
      const session = await bootstrap()
      if (session.csrfToken) {
        headers['X-CSRF-Token'] = session.csrfToken
      }
    } catch {
      // Unauthenticated or standalone test environment: let the server enforce auth.
    }
  }
  return headers
}

async function parseResponse<T>(response: Response): Promise<T> {
  const text = await response.text()
  let parsed: unknown = null
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown
    } catch {
      parsed = { error: 'invalid_json', message: text }
    }
  }
  if (!response.ok) {
    const payload =
      parsed && typeof parsed === 'object'
        ? (parsed as CustomizeRefusalPayload)
        : {
            error: `http_${response.status}`,
            message: response.statusText || `HTTP ${response.status}`,
          }
    throw new CustomizeRefusalError(response.status, payload)
  }
  return parsed as T
}

export function createCustomizeClient(
  options: CustomizeClientOptions = {},
): CustomizeClient {
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  const fetchFn =
    options.fetchImpl ??
    ((input: RequestInfo | URL, init?: RequestInit) =>
      globalThis.fetch(input, init))

  const request = async <T>(
    path: string,
    method: 'GET' | 'POST' | 'PUT',
    body?: unknown,
  ): Promise<T> => {
    const headers = options.getHeaders
      ? {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(await options.getHeaders()),
        }
      : await defaultHeaders(method)
    const response = await fetchFn(`${base}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    return parseResponse<T>(response)
  }

  const dispatch = <TResponse = Record<string, unknown>>(
    operation: string,
    args: Record<string, unknown>,
  ) =>
    request<TResponse>('/api/customize/v1/dispatch', 'POST', {
      operation,
      arguments: args,
    })

  return {
    dispatch,

    targetsList: (input) =>
      dispatch<TargetsListResponse>('customize.targets.list', {
        context: input.context,
        target: input.target,
        instances: input.instances.map((inst, index) => ({
          role: inst.role,
          instance: inst.instance,
          placementRank: inst.placementRank ?? index,
        })),
      }),

    targetDescribe: async (input) => {
      const result = await dispatch<TargetDescribeResponse>(
        'customize.target.describe',
        {
          role: input.role,
          instance: input.instance,
          context: input.context,
          target: input.target,
          ...(input.attempt !== undefined ? { attempt: input.attempt } : {}),
          ...(input.resources !== undefined
            ? { resources: input.resources }
            : {}),
        },
      )
      resolutionResultSchema.parse(result.resolution)
      syncCursorSchema.parse(result.root)
      return result
    },

    variantFork: (input) =>
      dispatch('customize.variant.fork', {
        requestId: input.requestId,
        expectedRoot: input.expectedRoot,
        variantId: input.variantId,
        name: input.name,
        role: input.role,
        base: input.base,
        baseSourceDigest: input.baseSourceDigest,
        lineageParent: input.lineageParent ?? null,
        visibility: input.visibility,
        source: input.source,
      }),

    draftUpdate: (input) =>
      dispatch('customize.draft.update', {
        requestId: input.requestId,
        expectedRoot: input.expectedRoot,
        draftId: input.draftId,
        expectedDraftRevision: input.expectedDraftRevision,
        draft: input.draft,
      }),

    previewStart: (input) =>
      dispatch('customize.preview.start', {
        draftId: input.draftId,
        draftRevision: input.draftRevision,
        mode: input.mode,
        inputRefs: input.inputRefs ?? [],
        sessionId: input.sessionId,
        surfaceId: input.surfaceId,
      }),

    previewStop: (input) =>
      dispatch('customize.preview.stop', {
        sessionId: input.sessionId,
        released: input.released ?? [],
      }),

    evaluate: (input) =>
      dispatch('customize.evaluate', {
        revision: input.revision,
        fixtureResults: input.fixtureResults ?? {},
        requestChecks: input.requestChecks ?? {},
      }),

    variantInstall: (input) =>
      dispatch('customize.variant.install', {
        requestId: input.requestId,
        expectedRoot: input.expectedRoot,
        revision: input.revision,
        evaluation: input.evaluation,
        fromDraft: input.fromDraft ?? null,
        grants: input.grants ?? [],
      }),

    bindingSet: (input) =>
      dispatch('customize.binding.set', {
        requestId: input.requestId,
        expectedRoot: input.expectedRoot,
        scope: input.scope,
        selector: input.selector,
        choice: input.choice,
        targets: input.targets,
        attemptId: input.attemptId,
      }),

    bindingInherit: async (input) => {
      const result = await dispatch<{
        operation: 'customize.binding.inherit'
        root: SyncCursor
        receipt: MutationReceipt
        resolution: ResolutionResult
      }>('customize.binding.inherit', {
        requestId: input.requestId,
        expectedRoot: input.expectedRoot,
        scope: input.scope,
        selector: input.selector,
        role: input.role,
        instance: input.instance,
        context: input.context,
        target: input.target,
      })
      resolutionResultSchema.parse(result.resolution)
      return result
    },

    bindingExplain: async (input) => {
      const result = await dispatch<BindingExplainResponse>(
        'customize.binding.explain',
        {
          role: input.role,
          instance: input.instance,
          context: input.context,
          target: input.target,
        },
      )
      resolutionResultSchema.parse(result.resolution)
      return result
    },

    restore: (input) => {
      const { kind, ...rest } = input
      return dispatch('customize.restore', {
        ...rest,
        ...kind,
      })
    },

    eventsSubscribe: (input) =>
      dispatch('customize.events.subscribe', {
        cursor: input.cursor,
        scopes: input.scopes ?? [],
        attempts: input.attempts ?? [],
      }),

    ensureInstance: (input) =>
      request<EnsureInstanceResponse>(
        '/api/customize/v1/instances/ensure',
        'POST',
        input,
      ),

    putBundle: async (bundle) => {
      const validated = customizeArtifactBundleSchema.parse(bundle)
      const encoded = encodeURIComponent(validated.artifactDigest)
      const saved = await request<CustomizeArtifactBundle>(
        `/api/customize/v1/bundles/${encoded}`,
        'PUT',
        validated,
      )
      return customizeArtifactBundleSchema.parse(saved)
    },

    getBundle: async (artifactDigest) => {
      const encoded = encodeURIComponent(artifactDigest)
      const fetched = await request<CustomizeArtifactBundle>(
        `/api/customize/v1/bundles/${encoded}`,
        'GET',
      )
      return customizeArtifactBundleSchema.parse(fetched)
    },

    observeActivation: (input) =>
      request<ObserveActivationResponse>(
        '/api/customize/v1/activations/observe',
        'POST',
        input,
      ),

    reconcileActivations: (input) =>
      request<ReconcileActivationsResponse>(
        '/api/customize/v1/activations/reconcile',
        'POST',
        input,
      ),

    withdrawTargetArtifact: (input) =>
      request<WithdrawTargetArtifactResponse>(
        '/api/customize/v1/targets/withdraw',
        'POST',
        input,
      ),

    getSettings: (settingsRef) =>
      request<SettingsResponse>(
        `/api/customize/v1/settings/${encodeURIComponent(settingsRef)}`,
        'GET',
      ),

    putSettings: (settingsRef, input) =>
      request<SettingsResponse>(
        `/api/customize/v1/settings/${encodeURIComponent(settingsRef)}`,
        'PUT',
        input,
      ),
  }
}

let customClientOverride: CustomizeClient | undefined
let defaultClient: CustomizeClient | undefined

/** Test/runtime seam to supply an in-process or mocked CustomizeClient. */
export function setCustomizeClientOverride(
  client: CustomizeClient | undefined,
): void {
  customClientOverride = client
}

export function getCustomizeClient(): CustomizeClient {
  if (customClientOverride) return customClientOverride
  defaultClient ??= createCustomizeClient()
  return defaultClient
}
