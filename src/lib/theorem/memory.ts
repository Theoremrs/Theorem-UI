// SOURCING: native wire contract in docs/plans/theorem-memory-and-discovery-1.0/api-contract.md, over lib/theorem/passthrough (theoremJson) and lib/theorem/client (mutate) with idempotent operationId / Idempotency-Key binding
import { mutate } from './client'
import { theoremJson } from './passthrough'

const MEMORY_API = '/api/memory/v1'

/* ----------------------------------------------------------------- helpers */

function withQuery(
  path: string,
  params: Record<string, string | number | undefined>,
): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

/**
 * Sends an owner-authenticated mutating request binding `operationId` in both
 * the JSON body and the `Idempotency-Key` header so retries remain idempotent.
 */
function postIdempotent<TReq extends { operationId?: string }, TRes>(
  path: string,
  request: TReq,
): Promise<TRes> {
  const operationId = request.operationId ?? crypto.randomUUID()
  const body = { ...request, operationId }
  return mutate((headers) =>
    theoremJson<TRes>(path, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': operationId },
      body,
    }),
  )
}

function postJson<TReq, TRes>(path: string): (request: TReq) => Promise<TRes> {
  return (request) =>
    mutate((headers) =>
      theoremJson<TRes>(path, { method: 'POST', headers, body: request }),
    )
}

function postIdempotentRoute<TReq extends { operationId?: string }, TRes>(
  path: string,
): (request: TReq) => Promise<TRes> {
  return (request) => postIdempotent<TReq, TRes>(path, request)
}

function getWithQueryRoute<
  TParams extends object,
  TRes,
>(path: string): (params?: TParams) => Promise<TRes> {
  return (params) =>
    theoremJson<TRes>(
      withQuery(
        path,
        (params ?? {}) as Record<string, string | number | undefined>,
      ),
    )
}

function getByIdRoute<TRes>(
  prefix: string,
  suffix = '',
): (id: string) => Promise<TRes> {
  return (id) =>
    theoremJson<TRes>(`${MEMORY_API}/${prefix}/${encodeURIComponent(id)}${suffix}`)
}

function postByIdIdempotentRoute<TReq extends { operationId?: string }, TRes>(
  prefix: string,
  suffix: string,
): (id: string, request: TReq) => Promise<TRes> {
  return (id, request) =>
    postIdempotent<TReq, TRes>(
      `${MEMORY_API}/${prefix}/${encodeURIComponent(id)}${suffix}`,
      request,
    )
}

/* ----------------------------------------------------------------- sources */

export type StartingPreset = 'coding_history' | 'full_history' | 'start_fresh'
export type ProcessingMode = 'local_only' | 'paired_device' | 'hosted_opt_in'
export type ProcessingLocation = 'local' | 'paired_device' | 'hosted'

export interface SourcePreviewRequest {
  adapter: string
  preset: StartingPreset
  accountRef?: string
  deviceRef?: string
  partitions?: string[]
  since?: string
  until?: string
  processingMode: ProcessingMode
  allowRemoteModel?: boolean
}

export interface MixedContentWarning {
  itemRef: string
  reason: string
  suggestedExclusion: boolean
}

export interface SourceSample {
  nativeId: string
  summary: string
  redacted: boolean
}

export interface SourcePreviewResponse {
  previewId: string
  expiresAt: string
  adapter: string
  preset: string
  capabilities: {
    liveSync: boolean
    fileImportOnly: boolean
    incrementalCursor: boolean
  }
  approxCounts: Record<string, number>
  dateCoverage: { earliest?: string; latest?: string }
  overlaps: string[]
  mixedContentWarnings: MixedContentWarning[]
  sensitiveWarnings: string[]
  storageLocation: string
  processingLocation: ProcessingLocation
  remoteProcessingDisclosed: boolean
  samples: SourceSample[]
  destinations: string[]
}

export interface SourceGrants {
  partitions: string[]
  purposes: string[]
  allowRawStorage: boolean
  allowServerStorage: boolean
  allowCrossDeviceSync: boolean
  allowRemoteModel: boolean
  allowTraining: boolean
}

export interface SourceConnectRequest {
  previewId: string
  operationId?: string
  grants: SourceGrants
  keepUpToDate: boolean
  excludedItems?: string[]
  retention: string
}

export type SourceStatus =
  | 'active'
  | 'paused'
  | 'disconnected'
  | 'stopped'
  | 'erasing'
  | 'error'

export interface SourceStageCounts {
  read: number
  filed: number
  searchable: number
  hypothesesPending: number
  applied: number
  duplicate: number
  excluded: number
  quarantined: number
  failed: number
}

export interface SourceInterval {
  start: string
  end: string
}

export interface SourceGap {
  start: string
  end: string
  reason: string
}

export interface SourceActionableError {
  code: string
  message: string
  retryRef?: string
}

export interface SourceConnectionView {
  id: string
  adapter: string
  preset: string
  accountRef: string
  deviceRef?: string
  status: SourceStatus
  keepUpToDate: boolean
  grantRevision: number
  policyEpoch: number
  lastSuccessAt?: string
  coveredIntervals: SourceInterval[]
  gaps: SourceGap[]
  nextCheckAt?: string
  processingLocation: string
  counts: SourceStageCounts
  actionableErrors: SourceActionableError[]
}

export interface SourceConnectResponse {
  connection: SourceConnectionView
  initialRunId: string
}

export interface SourceListFilter {
  personId?: string
  projectId?: string
  accountRef?: string
}

export interface SourceSyncRequest {
  operationId?: string
  expectedGrantRevision: number
  budget?: {
    maxRecords?: number
    maxBytes?: number
    maxDurationMs?: number
  }
}

export interface SourceSyncResponse {
  runId: string
  status: string
  counts: SourceStageCounts
  receiptId: string
}

export interface SourceRunEvent {
  seq: number
  stage: string
  itemRef?: string
  disposition: string
  detail?: string
  at: string
}

export interface SourceRunEventsResponse {
  runId: string
  nextCursor: number
  completed: boolean
  events: SourceRunEvent[]
}

export type SourceControlCommand =
  | 'pause'
  | 'resume'
  | 'retry'
  | 'narrow_scope'
  | 'disconnect'
  | 'stop_using'
  | 'remove_imported_data'

export interface SourceControlRequest {
  operationId?: string
  command: SourceControlCommand
  retainAllowedHistory?: boolean
  narrowedPartitions?: string[]
  basisRevision?: number
}

export interface SourceReplicaStatus {
  localCleared: boolean
  derivativesCleared: boolean
  pendingBackups: number
}

export interface SourceControlResponse {
  connection: SourceConnectionView
  survivingIndependentRecords?: string[]
  erasureScheduled?: boolean
  replicaStatus?: SourceReplicaStatus
}

export const previewSource = postJson<SourcePreviewRequest, SourcePreviewResponse>(
  `${MEMORY_API}/sources/preview`,
)

export const connectSource = postIdempotentRoute<
  SourceConnectRequest,
  SourceConnectResponse
>(`${MEMORY_API}/sources/connect`)

export const listSources = getWithQueryRoute<
  SourceListFilter,
  { sources: SourceConnectionView[] }
>(`${MEMORY_API}/sources`)

export const syncSource = postByIdIdempotentRoute<
  SourceSyncRequest,
  SourceSyncResponse
>('sources', '/sync')

export function observeSourceRun(
  runId: string,
  after = 0,
): Promise<SourceRunEventsResponse> {
  return theoremJson<SourceRunEventsResponse>(
    withQuery(`${MEMORY_API}/runs/${encodeURIComponent(runId)}/events`, {
      after,
    }),
  )
}

export const controlSource = postByIdIdempotentRoute<
  SourceControlRequest,
  SourceControlResponse
>('sources', '/control')

export const explainTarget = getByIdRoute<BeliefExplanationView>('explain')

/* --------------------------------------- beliefs, history, review, discovery */

export type EpistemicBadge =
  | 'you_told_me'
  | 'you_confirmed'
  | 'tentative'
  | 'disputed'
  | 'no_longer_supported'
  | 'unknown'
  | 'withheld'
  | 'incomplete'

export type ActivityCategory =
  | 'learned'
  | 'challenged'
  | 'corrected'
  | 'no_longer_applies'
  | 'used'

export interface BeliefDates {
  occurredAt?: string
  firstProposedAt?: string
  acceptedAt?: string
  firstEverAcceptedAt?: string
  validFrom?: string
  validTo?: string | null
  lastChangedAt: string
  reportedFormedAt?: string
  reconstructedAt?: string
  usedAt?: string
}

export interface BeliefCalibration {
  probability: number
  predicts: string
  sampleCoverage: number
  calibratedAt: string
  modelVersion: string
}

export interface BeliefStrength {
  level: 'strong' | 'moderate' | 'weak' | 'contested' | 'unsupported'
  independentSources: number
  counterexamples: number
  summary: string
}

export interface BeliefCrmFieldRef {
  recordId: string
  objectType: string
  field: string
  revision: number
  stale: boolean
}

export interface BeliefPremise {
  evidenceId: string
  originFamily: string
  sourceRef: string
  quote?: string
  speaker: string
  occurredAt?: string
}

export interface BeliefJustification {
  id: string
  ruleId: string
  status: 'active' | 'undercut' | 'missing_premise'
  premises: BeliefPremise[]
}

export interface BeliefContradiction {
  evidenceId: string
  kind: 'contradicts' | 'undercuts' | 'tension'
  summary: string
}

export interface BeliefUse {
  useId: string
  targetKind: 'draft' | 'response' | 'task' | 'procedure' | 'tool'
  targetId: string
  usedAt: string
  revisionUsed: number
  stale: boolean
  summary: string
}

export interface BeliefAssessmentView {
  issueKey: string
  assessmentId: string
  claimId: string
  holder: string
  subjectId: string
  predicate: string
  value: unknown
  displayValue: string
  scope: string
  branch: string
  epistemicBadge: EpistemicBadge
  dates: BeliefDates
  calibration?: BeliefCalibration | null
  strength: BeliefStrength
  crmFieldRef?: BeliefCrmFieldRef | null
  justifications: BeliefJustification[]
  contradictions: BeliefContradiction[]
  uses: BeliefUse[]
}

export type BeliefExplanationView = BeliefAssessmentView

export interface BeliefActivityEntry {
  receiptId: string
  issueKey: string
  holder: string
  subjectId: string
  predicate: string
  category: ActivityCategory
  summary: string
  priorValue?: unknown
  nextValue?: unknown
  validFrom?: string
  validTo?: string | null
  recordedAt: string
  occurredAt?: string
  recordRef?: string
  staleDraftIds: string[]
  affectedCount: number
}

export interface BeliefQueryParams {
  holder?: string
  subject?: string
  predicate?: string
  scope?: string
  validOn?: string
  knownAt?: string
  branch?: string
  purpose?: string
  status?: 'tentative' | 'accepted' | 'all'
  recordId?: string
  field?: string
  activityFilter?: ActivityCategory
  groupBy?: 'chronological' | 'issue'
}

export interface BeliefQueryResponse {
  beliefs: BeliefAssessmentView[]
  activity: BeliefActivityEntry[]
  queryMeta: {
    validOn?: string
    knownAt?: string
    branch: string
    policyEpoch: number
  }
}

export interface BeliefHistoryResponse {
  issueKey: string
  episodes: BeliefAssessmentView[]
  receipts: BeliefActivityEntry[]
}

export type BeliefDecisionAction =
  | 'confirm'
  | 'had_to_use'
  | 'dislike'
  | 'it_depends'
  | 'edit'
  | 'skip'
  | 'always_wrong'
  | 'changed_on'
  | 'only_here'
  | 'stop_using'
  | 'forget'

export interface BeliefDecideRequest {
  operationId?: string
  expectedRevision?: number
  action: BeliefDecisionAction
  newValue?: unknown
  effectiveMode?: 'correction' | 'rescheduled'
  effectiveFrom?: string
  scopeOverride?: string
  allowPersonalization?: boolean
  rationale?: string
}

export interface BeliefDecideResponse {
  assessment?: BeliefAssessmentView
  receipt: BeliefActivityEntry
  staleDraftIds: string[]
}

export interface ReviewQueueItem {
  issueKey: string
  prompt: string
  evidenceSummary: string
  consequenceScore: number
  affectedDecisionsCount: number
  whyNow: string
  options: string[]
  currentAssessment: BeliefAssessmentView
}

export interface ReviewListParams {
  contextTask?: string
  projectId?: string
  limit?: number
}

export interface ReviewListResponse {
  items: ReviewQueueItem[]
}

export interface DiscoveryQueryRequest {
  question: string
  scope?: string
  projectId?: string
  temporaryExploration?: boolean
}

export interface DiscoveryCitation {
  evidenceId: string
  quote: string
  occurredAt?: string
}

export interface DiscoveryDependentIssue {
  issueKey: string
  predicate: string
  outcomeWithoutScope: 'lost_support' | 'unchanged' | 'newly_unresolved'
}

export interface DiscoveryQueryResponse {
  answer: string
  kind:
    | 'direct_evidence'
    | 'conjecture'
    | 'abstain'
    | 'comparison'
    | 'dependency_audit'
  coveredInterval?: SourceInterval
  missingContexts: string[]
  citations: DiscoveryCitation[]
  counterexamples: string[]
  rivalExplanations: string[]
  suggestedExperiment?: string
  dependentIssues?: DiscoveryDependentIssue[]
}

export const queryBeliefs = getWithQueryRoute<
  BeliefQueryParams,
  BeliefQueryResponse
>(`${MEMORY_API}/beliefs`)

export const getBeliefHistory = getByIdRoute<BeliefHistoryResponse>(
  'beliefs',
  '/history',
)

export const decideBelief = postByIdIdempotentRoute<
  BeliefDecideRequest,
  BeliefDecideResponse
>('beliefs', '/decide')

export const listReviews = getWithQueryRoute<
  ReviewListParams,
  ReviewListResponse
>(`${MEMORY_API}/reviews`)

export const runDiscoveryQuery = postJson<
  DiscoveryQueryRequest,
  DiscoveryQueryResponse
>(`${MEMORY_API}/discovery/query`)

/* ------------------------------------------------------------ memory forks */

export type ForkMode = 'exclude_connected_evidence' | 'remove_mentions'
export type ForkIsolationMode = 'strict' | 'limited' | 'declined'

export interface CreateMemoryForkRequest {
  operationId?: string
  label?: string
  excludePersonIds?: string[]
  excludeSourceIds?: string[]
  excludeEra?: SourceInterval
  excludeIssueKeys?: string[]
  mode: ForkMode
  strict: boolean
}

export interface MemoryForkScopePreview {
  resolvedAliases: string[]
  linkedAccounts: string[]
  coauthoredItems: number
  indirectDependents: number
  ambiguousMatches: Array<{ id: string; label: string }>
}

export interface MemoryForkView {
  forkId: string
  baseGraphVersion: number
  policyEpoch: number
  strictIsolationVerified: boolean
  isolationMode: ForkIsolationMode
  untraceableReasons: string[]
  scopePreview: MemoryForkScopePreview
  expiresAt: string
}

export interface MemoryForkCompareResponse {
  forkId: string
  isolationMode: 'strict' | 'limited'
  lostAllSupport: BeliefAssessmentView[]
  retainedIndependentSupport: BeliefAssessmentView[]
  changedScopeOrStrength: BeliefAssessmentView[]
  newlyAppeared: BeliefAssessmentView[]
  unresolved: BeliefAssessmentView[]
  stableCount: number
  disclaimer: string
}

export interface ApplyMemoryForkRequest {
  operationId?: string
  expectedParentVersion: number
  reviewedEdits: Array<{
    issueKey: string
    value: unknown
    rationale?: string
  }>
}

export interface ApplyMemoryForkResponse {
  appliedCount: number
  conflicts: string[]
  newGraphVersion: number
}

export interface DiscardMemoryForkResponse {
  discarded: true
  forkId: string
}

export const createMemoryFork = postIdempotentRoute<
  CreateMemoryForkRequest,
  MemoryForkView
>(`${MEMORY_API}/forks`)

export const compareMemoryFork = getByIdRoute<MemoryForkCompareResponse>(
  'forks',
  '/compare',
)

export const applyMemoryFork = postByIdIdempotentRoute<
  ApplyMemoryForkRequest,
  ApplyMemoryForkResponse
>('forks', '/apply')

export function discardMemoryFork(
  forkId: string,
): Promise<DiscardMemoryForkResponse> {
  return mutate((headers) =>
    theoremJson<DiscardMemoryForkResponse>(
      `${MEMORY_API}/forks/${encodeURIComponent(forkId)}`,
      { method: 'DELETE', headers },
    ),
  )
}

/* ------------------------------------------------- portable memory archive */

export interface ArchiveExportRequest {
  operationId?: string
  includeRawPayloads: boolean
  passphrase?: string
}

export interface ArchiveManifest {
  formatVersion: string
  exportedAt: string
  ownerId: string
  includeRawPayloads: boolean
  encrypted: boolean
  counts: Record<string, number>
  offlineUnreconstructableRefs: string[]
  sha256: string
}

export interface ArchiveExportResponse {
  archiveBase64: string
  manifest: ArchiveManifest
}

export interface ArchivePreviewRequest {
  archiveBase64: string
  targetOwnerId: string
  passphrase?: string
}

export interface ArchiveCollision {
  id: string
  resolution: 'keep_newer_local' | 'keep_deletion' | 'import_history_only'
}

export interface ArchivePreviewResponse {
  stagingId: string
  validIntegrity: boolean
  principalRemap: Record<string, string>
  collisions: ArchiveCollision[]
  counts: Record<string, number>
}

export interface ArchiveRestoreRequest {
  operationId?: string
  stagingId: string
  confirmPrincipalRemap: boolean
}

export interface ArchiveRestoreResponse {
  restoredRevisions: number
  skippedNewerLocal: number
  preservedDeletions: number
  grantsRestored: 0
}

export const exportMemoryArchive = postIdempotentRoute<
  ArchiveExportRequest,
  ArchiveExportResponse
>(`${MEMORY_API}/archive/export`)

export const previewMemoryArchive = postJson<
  ArchivePreviewRequest,
  ArchivePreviewResponse
>(`${MEMORY_API}/archive/preview`)

export const restoreMemoryArchive = postIdempotentRoute<
  ArchiveRestoreRequest,
  ArchiveRestoreResponse
>(`${MEMORY_API}/archive/restore`)
