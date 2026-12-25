// SOURCING: mirrors theorem-surface-contracts::customize & theorem-customize::service
// wire contracts (v1-wire-contract.md) with strict fail-closed Zod validation.
import { z } from 'zod'
import { canonicalJson } from '@/lib/blocks/artifact-runtime'

export const CUSTOMIZE_SCHEMA_VERSION = 'theorem.customize.v1'
export const REVIEW_ROLE_ID = 'theorem.code.review'
export const REVIEW_ROLE_VERSION = '1.0.0'
export const REVIEW_SHIPPED_ARTIFACT_DIGEST =
  'sha256:theorem.code.review.shipped.v1'

export const REVIEW_REQUIRED_OPERATIONS = [
  'showDiff',
  'refresh',
  'selectedFile',
  'editFile',
  'inspectHistorical',
  'attach',
] as const

export type ReviewRequiredOperation =
  (typeof REVIEW_REQUIRED_OPERATIONS)[number]

/**
 * Known renderers. Decodes historical `"gpui"` alongside `"web"` and fails
 * closed on any unknown renderer value (e.g. `"dom"`, `"swing"`, `"unknown"`).
 */
export const rendererTargetSchema = z.enum(['gpui', 'web'])
export type RendererTarget = z.infer<typeof rendererTargetSchema>

export const targetRuntimeSchema = z.enum(['native', 'browser'])
export type TargetRuntime = z.infer<typeof targetRuntimeSchema>

export const targetProfileSchema = z.strictObject({
  runtime: targetRuntimeSchema,
  renderer: rendererTargetSchema,
  services: z.array(z.string()).default([]),
  capabilities: z.array(z.string()).default([]),
})
export type TargetProfile = z.infer<typeof targetProfileSchema>

export const BROWSER_TARGET_PROFILE: TargetProfile = {
  runtime: 'browser',
  renderer: 'web',
  services: ['scm', 'editor', 'composer'],
  capabilities: ['customize.variant.private'],
}

export const WEB_HOST_BUILD = 'theorem-ui@web-1.0'

export const NATIVE_TARGET_PROFILE: TargetProfile = {
  runtime: 'native',
  renderer: 'gpui',
  services: ['scm', 'editor', 'composer'],
  capabilities: ['scm.read', 'editor.open', 'composer.attach'],
}

export const syncCursorSchema = z.object({
  root: z.array(z.number().int().min(0).max(255)).length(32),
  txnId: z.number().int().nonnegative(),
})
export type SyncCursor = z.infer<typeof syncCursorSchema>

export const GENESIS_CURSOR: SyncCursor = {
  root: Array.from({ length: 32 }, () => 0),
  txnId: 0,
}

export const actorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('human') }),
  z.object({ kind: z.literal('head'), head_id: z.string() }),
  z.object({ kind: z.literal('remote'), session_id: z.string() }),
])
export type CustomizeActor = z.infer<typeof actorSchema>

export const implementationRefSchema = z.object({
  moduleId: z.string().min(1),
  version: z.string().min(1),
  artifactDigest: z.string().min(1),
})
export type ImplementationRef = z.infer<typeof implementationRefSchema>

export const variantRevisionRefSchema = z.object({
  variant: z.string().min(1),
  revision: z.string().min(1),
})
export type VariantRevisionRef = z.infer<typeof variantRevisionRefSchema>

export const scopeKeySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('instance'),
    owner: z.string().min(1),
    instance: z.string().min(1),
  }),
  z.object({
    kind: z.literal('arrangement_slot'),
    owner: z.string().min(1),
    arrangement: z.string().min(1),
    slot: z.string().min(1),
  }),
  z.object({
    kind: z.literal('project'),
    owner: z.string().min(1),
    projectId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('workspace'),
    owner: z.string().min(1),
  }),
  z.object({
    kind: z.literal('user_default'),
    owner: z.string().min(1),
  }),
  z.object({
    kind: z.literal('shared_project'),
    projectId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('shared_workspace'),
    workspaceId: z.string().min(1),
  }),
])
export type ScopeKey = z.infer<typeof scopeKeySchema>

export const bindingSelectorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('role'), role: z.string().min(1) }),
  z.object({ kind: z.literal('instance'), instance: z.string().min(1) }),
])
export type BindingSelector = z.infer<typeof bindingSelectorSchema>

export const bindingChoiceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('revision'),
    revision: variantRevisionRefSchema,
  }),
  z.object({ kind: z.literal('builtin') }),
])
export type BindingChoice = z.infer<typeof bindingChoiceSchema>

export const bindingDeltaSchema = z.object({
  scope: scopeKeySchema,
  selector: bindingSelectorSchema,
  previous: bindingChoiceSchema.nullable().optional(),
  next: bindingChoiceSchema.nullable().optional(),
})
export type BindingDelta = z.infer<typeof bindingDeltaSchema>

export const fallbackReasonSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('role_incompatible'),
    wanted: z.string(),
    found: z.string(),
  }),
  z.object({
    kind: z.literal('artifact_missing'),
    revision: z.string(),
  }),
  z.object({
    kind: z.literal('target_unavailable'),
    runtime: targetRuntimeSchema,
  }),
  z.object({
    kind: z.literal('service_unavailable'),
    service: z.string(),
  }),
  z.object({
    kind: z.literal('scope_denied'),
    capability: z.string(),
  }),
  z.object({
    kind: z.literal('runtime_failure'),
    detail: z.string(),
  }),
  z.object({
    kind: z.literal('variant_retired'),
    variant: z.string(),
  }),
])
export type FallbackReason = z.infer<typeof fallbackReasonSchema>

export const winningRuleSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('override'),
    scope: scopeKeySchema,
    revision: variantRevisionRefSchema,
  }),
  z.object({
    kind: z.literal('builtin_mask'),
    scope: scopeKeySchema,
  }),
  z.object({ kind: z.literal('shipped_fallback') }),
  z.object({
    kind: z.literal('last_working_revision'),
    scope: scopeKeySchema,
    revision: variantRevisionRefSchema,
  }),
  z.object({
    kind: z.literal('degraded_to_shipped'),
    desired: variantRevisionRefSchema,
  }),
])
export type WinningRule = z.infer<typeof winningRuleSchema>

export const resolutionContextSchema = z.object({
  workspaceId: z.string().min(1),
  projectId: z.string().nullable().optional(),
  arrangement: z
    .object({ arrangement: z.string(), slot: z.string() })
    .nullable()
    .optional(),
  followsSharedProject: z.boolean().default(false),
  followsSharedWorkspace: z.boolean().default(false),
  bindingRoot: syncCursorSchema,
})
export type ResolutionContext = z.infer<typeof resolutionContextSchema>

export const resolutionResultSchema = z.object({
  role: z.string(),
  instance: z.string(),
  desired: variantRevisionRefSchema.nullable().optional(),
  effective: implementationRefSchema,
  effectiveRevision: variantRevisionRefSchema.nullable().optional(),
  roleVersion: z.string(),
  requestedScope: scopeKeySchema.nullable().optional(),
  effectiveScope: scopeKeySchema.nullable().optional(),
  bindingRoot: syncCursorSchema,
  target: targetProfileSchema,
  winningRule: winningRuleSchema,
  fallbacks: z.array(fallbackReasonSchema).default([]),
})
export type ResolutionResult = z.infer<typeof resolutionResultSchema>

export const customizationModeSchema = z.enum([
  'configure',
  'compose',
  'extend',
  'replace_presentation',
  'capability_feature',
  'arrange',
  'theme',
])
export type CustomizationMode = z.infer<typeof customizationModeSchema>

export const sourceAvailabilitySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('source_available'),
    projectRef: z.string(),
    sourceDigest: z.string(),
    license: z.string().nullable().optional(),
  }),
  z.object({
    kind: z.literal('composition_recipe'),
    recipeId: z.string(),
  }),
  z.object({ kind: z.literal('native_delegate') }),
  z.object({ kind: z.literal('foreign_surface'), backend: z.string() }),
  z.object({ kind: z.literal('unavailable'), reason: z.string() }),
])
export type SourceAvailability = z.infer<typeof sourceAvailabilitySchema>

export const draftStageSchema = z.enum([
  'requested',
  'drafting',
  'building',
  'preview_ready',
  'evaluated',
  'installed',
  'activated',
  'task_verified',
])
export type DraftStage = z.infer<typeof draftStageSchema>

export const previewModeSchema = z.enum(['fixture', 'live_read', 'live_trial'])
export type PreviewMode = z.infer<typeof previewModeSchema>

export const customizeErrorCodeSchema = z.enum([
  'stale_root',
  'draft_changed',
  'role_incompatible',
  'target_unavailable',
  'source_unavailable',
  'service_unavailable',
  'state_migration_failed',
  'activation_failed',
  'scope_denied',
  'missing_binding_parameter',
  'export_contains_private_reference',
  'variant_in_use',
  'unknown_outcome',
  'unknown_operation',
  'definition_unavailable',
])
export type CustomizeErrorCode = z.infer<typeof customizeErrorCodeSchema>

export const customizeDiagnosticSchema = z.object({
  code: customizeErrorCodeSchema,
  message: z.string(),
  affected: z.string().nullable().optional(),
  recovery: z.string().nullable().optional(),
  stage: draftStageSchema.nullable().optional(),
})
export type CustomizeDiagnostic = z.infer<typeof customizeDiagnosticSchema>

export const targetArtifactSchema = z.object({
  renderer: rendererTargetSchema,
  runtime: targetRuntimeSchema,
  artifactDigest: z.string().min(1),
})
export type TargetArtifact = z.infer<typeof targetArtifactSchema>

export const fixtureRefSchema = z.object({
  fixtureId: z.string(),
  label: z.string(),
  synthetic: z.boolean().default(true),
})
export type FixtureRef = z.infer<typeof fixtureRefSchema>

export const variantRevisionSchema = z.object({
  revisionId: z.string().min(1),
  variantId: z.string().min(1),
  schemaVersion: z.string().default(CUSTOMIZE_SCHEMA_VERSION),
  sourceRef: z.string().nullable().optional(),
  sourceDigest: z.string().min(1),
  buildProfile: z.record(z.string(), z.string()).default({}),
  artifacts: z.array(targetArtifactSchema).default([]),
  roleVersion: z.string().min(1),
  settingsSchemaVersion: z.string().default('1.0.0'),
  sourceLicense: z.string().nullable().optional(),
  modes: z.array(customizationModeSchema).default([]),
  operations: z.array(z.string()).default([]),
  fixtures: z.array(fixtureRefSchema).default([]),
  createdBy: actorSchema,
  summary: z.string(),
})
export type VariantRevision = z.infer<typeof variantRevisionSchema>

export const customizationDraftSchema = z.object({
  draftId: z.string().min(1),
  draftRevision: z.number().int().nonnegative(),
  owner: z.string().min(1),
  role: z.string().min(1),
  targetInstance: z.string().min(1),
  baseline: implementationRefSchema,
  variantId: z.string().nullable().optional(),
  request: z.string(),
  sourceBranch: z.string().nullable().optional(),
  scope: scopeKeySchema,
  stage: draftStageSchema,
  preview: previewModeSchema.nullable().optional(),
  inputRefs: z.array(z.string()).default([]),
  candidate: z.string().nullable().optional(),
  diagnostics: z.array(customizeDiagnosticSchema).default([]),
})
export type CustomizationDraft = z.infer<typeof customizationDraftSchema>

export const caseOutcomeSchema = z.enum(['passed', 'failed', 'unexercised'])
export type CaseOutcome = z.infer<typeof caseOutcomeSchema>

export const evaluationReportSchema = z.object({
  revision: z.string(),
  passed: z.array(z.string()).default([]),
  failed: z.array(z.string()).default([]),
  unexercised: z.array(z.string()).default([]),
})
export type EvaluationReport = z.infer<typeof evaluationReportSchema>

export const targetActivationStatusSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pending') }),
  z.object({
    kind: z.literal('applied'),
    epoch: z.number().int().nonnegative(),
  }),
  z.object({ kind: z.literal('fellback'), reason: fallbackReasonSchema }),
  z.object({ kind: z.literal('failed'), message: z.string() }),
  /** A newer attempt for this target exists, so this one is never applied. */
  z.object({ kind: z.literal('superseded') }),
])
export type TargetActivationStatus = z.infer<
  typeof targetActivationStatusSchema
>

export const activationAttemptSchema = z.object({
  attemptId: z.string(),
  requestId: z.string(),
  candidate: bindingChoiceSchema,
  targets: z.array(z.string()).default([]),
  expectedRoot: syncCursorSchema,
  stage: z.enum([
    'resolved',
    'checkpointed',
    'prepared',
    'ready',
    'committed',
    'retired',
    'aborted',
    'failed',
  ]),
  checkpoints: z.array(z.unknown()).default([]),
  perTarget: z.record(z.string(), targetActivationStatusSchema).default({}),
  reverseDelta: bindingDeltaSchema.nullable().optional(),
})
export type ActivationAttempt = z.infer<typeof activationAttemptSchema>

export const restoreKindSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('undo_last_customization'),
    reverse: bindingDeltaSchema,
  }),
  z.object({ kind: z.literal('use_inherited') }),
  z.object({ kind: z.literal('shipped_default_mask') }),
  z.object({ kind: z.literal('reset_settings'), settingsRef: z.string() }),
  z.object({ kind: z.literal('recover_session') }),
])
export type RestoreKind = z.infer<typeof restoreKindSchema>

export const bundleSettingSchema = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(['text', 'textarea', 'number', 'boolean', 'select']),
  default: z.json().optional(),
  options: z
    .array(z.object({ label: z.string(), value: z.string() }))
    .optional(),
  description: z.string().optional(),
})
export type BundleSettingSpec = z.infer<typeof bundleSettingSchema>

/**
 * Immutable authored variant bundle persisted at
 * `PUT/GET /api/customize/v1/bundles/:artifact_digest` (v1-wire-contract §2.5).
 */
export const customizeArtifactBundleSchema = z.object({
  artifactDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  sourceDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  moduleId: z.string().min(1),
  version: z.string().min(1),
  roleId: z.string().min(1),
  roleVersion: z.string().min(1),
  entryPoint: z.string().min(1),
  exportFunction: z.string().min(1).optional(),
  files: z.record(z.string(), z.string()),
  /** Entry path -> CommonJS the author's host compiled. Every host runs this. */
  compiled: z.record(z.string(), z.string()).optional(),
  settingsSchema: z.array(bundleSettingSchema).default([]),
  requestedCapabilities: z.array(z.string()).default([]),
  declaredOperations: z.array(z.string()).default([]),
})
export type CustomizeArtifactBundle = z.infer<
  typeof customizeArtifactBundleSchema
>

export const hostActivationReceiptSchema = z.object({
  owner: z.string().nullable().optional(),
  attemptId: z.string(),
  targetInstance: z.string(),
  qualifiedTarget: z.string(),
  runtime: targetRuntimeSchema,
  renderer: rendererTargetSchema,
  epoch: z.number().int().nonnegative(),
  status: z.enum(['applied', 'fellback', 'failed']),
  fallbackReason: fallbackReasonSchema.nullable().optional(),
  resolvedArtifactDigest: z.string().nullable().optional(),
  hostBuild: z.string().nullable().optional(),
  verifiedOperation: z.boolean(),
  lastWorkingPromoted: z.boolean(),
})
export type HostActivationReceipt = z.infer<typeof hostActivationReceiptSchema>

export const observeActivationRequestSchema = z.object({
  requestId: z.string().min(1),
  attemptId: z.string().min(1),
  targetInstance: z.string().min(1),
  runtime: targetRuntimeSchema,
  renderer: rendererTargetSchema,
  epoch: z.number().int().nonnegative(),
  status: z.enum(['applied', 'fellback', 'failed']),
  fallbackReason: fallbackReasonSchema.nullable().optional(),
  message: z.string().nullable().optional(),
  verifiedOperation: z.boolean(),
  resolvedArtifactDigest: z.string().nullable().optional(),
  hostBuild: z.string().nullable().optional(),
})
export type ObserveActivationRequest = z.infer<
  typeof observeActivationRequestSchema
>

export const withdrawTargetArtifactRequestSchema = z.object({
  requestId: z.string().min(1),
  expectedRoot: syncCursorSchema.nullable().optional(),
  revisionId: z.string().min(1),
  runtime: targetRuntimeSchema,
})
export type WithdrawTargetArtifactRequest = z.infer<
  typeof withdrawTargetArtifactRequestSchema
>

export const reconcileActivationsRequestSchema = z.object({
  targetInstances: z.array(z.string()),
  runtime: targetRuntimeSchema,
  observedEpochs: z.record(z.string(), z.number().int().nonnegative()),
})
export type ReconcileActivationsRequest = z.infer<
  typeof reconcileActivationsRequestSchema
>

export interface RoleInstanceRef {
  readonly role: string
  readonly instance: string
  readonly placementRank?: number
}

export interface TargetSummary {
  readonly role: string
  readonly instance: string
  readonly label: string
  readonly roleVersion: string
  readonly modes: readonly CustomizationMode[]
  readonly source: SourceAvailability
  readonly forkable: boolean
  readonly services: ReadonlyArray<{ service: string; required: boolean }>
  readonly unavailableServices: readonly string[]
  readonly assigned: boolean
}

export interface TargetsListResponse {
  readonly operation: 'customize.targets.list'
  readonly root: SyncCursor
  readonly targets: readonly TargetSummary[]
  readonly unknownRoles: readonly string[]
}

export interface OperationDescriptor {
  readonly actionId: string
  readonly label: string
  readonly paramsSchema?: unknown
  readonly resultSchema?: unknown
}

export interface SettingKeySpec {
  readonly key: string
  readonly class: 'common' | 'private' | 'host_presentation'
  readonly portable: boolean
  readonly exportable: boolean
  readonly sensitive: boolean
  readonly transient: boolean
}

export interface RoleAssignment {
  readonly instance: string
  readonly role: string
  readonly contractVersion: string
  readonly original: ImplementationRef
  readonly settingsRef?: string
}

export interface WhyThisVersion {
  readonly role: string
  readonly instance: string
  readonly desired?: VariantRevisionRef | null
  readonly effective: ImplementationRef
  readonly effectiveRevision?: VariantRevisionRef | null
  readonly winningRule: WinningRule
  readonly fallbacks: readonly FallbackReason[]
  readonly explanation?: string
}

export interface TargetDescribeResponse {
  readonly operation: 'customize.target.describe'
  readonly root: SyncCursor
  readonly contract: {
    readonly roleId: string
    readonly version: string
    readonly label: string
    readonly requiredOperations: readonly OperationDescriptor[]
    readonly optionalOperations?: readonly OperationDescriptor[]
    readonly semanticEvents?: readonly string[]
    readonly settings?: readonly SettingKeySpec[]
    readonly services?: ReadonlyArray<{ service: string; required: boolean }>
    readonly modes?: readonly CustomizationMode[]
    readonly source?: SourceAvailability
    readonly fallback: ImplementationRef
    readonly fixtures?: readonly FixtureRef[]
  }
  readonly resolution: ResolutionResult
  readonly unavailableServices: readonly string[]
  readonly assignment: RoleAssignment | null
  readonly source: SourceAvailability
  readonly settings: readonly SettingKeySpec[]
  readonly withheldSettings: readonly string[]
  readonly fixtures: readonly FixtureRef[]
  readonly requiredOperations: readonly OperationDescriptor[]
  readonly optionalOperations: readonly OperationDescriptor[]
  readonly observability: WhyThisVersion
  readonly hostReceipts?: readonly HostActivationReceipt[]
  /** Where this host's epochs stand, for the calling owner, instance and runtime (§5). */
  readonly hostFence?: {
    readonly runtime: TargetRuntime
    readonly epoch: number
    readonly latestAttemptId: string | null
  }
  /** The attempt that made the binding now resolved; null when there is none. */
  readonly currentAttemptId?: string | null
}

export interface BindingExplainResponse {
  readonly operation?: 'customize.binding.explain'
  readonly root?: SyncCursor
  readonly resolution: ResolutionResult
  readonly decidingScope?: ScopeKey | null
  readonly narrative?: string
  readonly winningRule?: WinningRule
  readonly scopeChain?: readonly unknown[]
  readonly candidates?: readonly unknown[]
  readonly fallbacks?: readonly FallbackReason[]
  readonly unavailableServices?: readonly string[]
  readonly chain?: readonly unknown[]
  readonly explanation?: string
}

export interface MutationReceipt {
  readonly requestId: string
  readonly replayed?: boolean
  readonly root?: SyncCursor
}

export interface CustomizeRefusalPayload {
  readonly error: string
  readonly operation?: string
  readonly code?: CustomizeErrorCode | string
  readonly message?: string
  readonly diagnostic?: CustomizeDiagnostic
}

export class CustomizeRefusalError extends Error {
  readonly status: number
  readonly code: CustomizeErrorCode | string
  readonly operation?: string
  readonly diagnostic?: CustomizeDiagnostic

  constructor(status: number, payload: CustomizeRefusalPayload) {
    super(payload.diagnostic?.message ?? payload.message ?? payload.error)
    this.name = 'CustomizeRefusalError'
    this.status = status
    this.code = payload.diagnostic?.code ?? payload.code ?? payload.error
    this.operation = payload.operation
    this.diagnostic = payload.diagnostic
  }
}

/** Returns true if a module ID collides with reserved built-in `theorem.*` namespace. */
export function isBuiltinModuleId(moduleId: string): boolean {
  return moduleId.trim().startsWith('theorem.')
}

/** Parses major version number from semver string (e.g. `"1.0.0"` -> `1`). */
export function semverMajor(version: string): number | null {
  const match = /^(\d+)\.\d+\.\d+/.exec(version.trim())
  return match ? Number(match[1]) : null
}

/** The instance "Use here" binds: one Review in one project workspace (contract §4). */
export async function reviewInstanceId(
  projectId: string | undefined,
  workspaceId: string | undefined,
): Promise<string> {
  const hex = await sha256Hex(`${projectId ?? ''}\n${workspaceId ?? ''}`)
  return `review.${hex.slice(0, 16)}`
}

/** SHA-256 hex digest over UTF-8 string using Web Crypto (works in browser and Bun). */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * `"sha256:<hex>"` of the canonical JSON of the whole bundle record except
 * `artifactDigest` (customize-contract.md §3). Every receiver recomputes it.
 */
export async function computeBundleArtifactDigest(
  bundle: Omit<CustomizeArtifactBundle, 'artifactDigest'> & {
    readonly artifactDigest?: string
  },
): Promise<`sha256:${string}`> {
  const { artifactDigest: _, ...record } = bundle
  return `sha256:${await sha256Hex(canonicalJson(record))}`
}

/**
 * Validates a candidate bundle against a role contract before install/selection.
 * Enforces built-in ID collision refusal, semver major compatibility, all required
 * operations, valid renderer targets, and content-addressed artifact digest integrity.
 */
export async function validateBundleAgainstRole(
  bundle: CustomizeArtifactBundle,
  options: {
    expectedRoleId?: string
    expectedRoleVersion?: string
    requiredOperations?: readonly string[]
    renderers?: readonly string[]
  } = {},
): Promise<
  { ok: true } | { ok: false; code: CustomizeErrorCode; reason: string }
> {
  const roleId = options.expectedRoleId ?? REVIEW_ROLE_ID
  const roleVersion = options.expectedRoleVersion ?? REVIEW_ROLE_VERSION
  const requiredOps = options.requiredOperations ?? REVIEW_REQUIRED_OPERATIONS

  if (isBuiltinModuleId(bundle.moduleId)) {
    return {
      ok: false,
      code: 'role_incompatible',
      reason: `builtin_id_collision: "${bundle.moduleId}" may not use the reserved theorem.* namespace.`,
    }
  }
  if (bundle.roleId !== roleId) {
    return {
      ok: false,
      code: 'role_incompatible',
      reason: `Bundle targets role "${bundle.roleId}", expected "${roleId}".`,
    }
  }
  const wantedMajor = semverMajor(roleVersion)
  const foundMajor = semverMajor(bundle.roleVersion)
  if (
    wantedMajor === null ||
    foundMajor === null ||
    wantedMajor !== foundMajor
  ) {
    return {
      ok: false,
      code: 'role_incompatible',
      reason: `Role contract major version mismatch: wanted ${roleVersion}, found ${bundle.roleVersion}.`,
    }
  }
  const missingOps = requiredOps.filter(
    (op) => !bundle.declaredOperations.includes(op),
  )
  if (missingOps.length > 0) {
    return {
      ok: false,
      code: 'role_incompatible',
      reason: `Candidate omits required role operations: ${missingOps.join(', ')}.`,
    }
  }
  if (options.renderers) {
    for (const renderer of options.renderers) {
      if (!rendererTargetSchema.safeParse(renderer).success) {
        return {
          ok: false,
          code: 'target_unavailable',
          reason: `Unknown renderer target "${renderer}" refused fail-closed.`,
        }
      }
    }
  }
  const expectedDigest = await computeBundleArtifactDigest(bundle)
  if (bundle.artifactDigest !== expectedDigest) {
    return {
      ok: false,
      code: 'role_incompatible',
      reason: `Bundle artifact digest mismatch: expected ${expectedDigest}, got ${bundle.artifactDigest}.`,
    }
  }
  return { ok: true }
}

/** Human-readable description of a ScopeKey for UI badges & `Why this version`. */
export function describeScopeKey(
  scope: ScopeKey | null | undefined,
  projectName?: string,
): string {
  if (!scope) return 'Shipped default'
  switch (scope.kind) {
    case 'instance':
      return `Use here (instance ${scope.instance})`
    case 'arrangement_slot':
      return `Arrangement slot (${scope.slot})`
    case 'project':
      return projectName
        ? `My project (${projectName})`
        : `My project (${scope.projectId})`
    case 'workspace':
      return 'My workspace'
    case 'user_default':
      return 'My default'
    case 'shared_project':
      return `Shared project (${scope.projectId})`
    case 'shared_workspace':
      return `Shared workspace (${scope.workspaceId})`
  }
}

/** Human-readable explanation of which winning rule produced the mounted surface. */
export function describeWinningRule(
  rule: WinningRule,
  projectName?: string,
): string {
  switch (rule.kind) {
    case 'override':
      return `Override at ${describeScopeKey(rule.scope, projectName)} (${rule.revision.variant}@${rule.revision.revision})`
    case 'builtin_mask':
      return `Original masked at ${describeScopeKey(rule.scope, projectName)}`
    case 'shipped_fallback':
      return 'Shipped default (no active override)'
    case 'last_working_revision':
      return `Recovered to last working revision (${rule.revision.variant}@${rule.revision.revision})`
    case 'degraded_to_shipped':
      return `Fell back to shipped original (desired ${rule.desired.variant}@${rule.desired.revision} unavailable)`
  }
}
