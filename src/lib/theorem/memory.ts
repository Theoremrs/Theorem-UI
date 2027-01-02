// SOURCING: native wire contract in docs/plans/theorem-memory-and-discovery-1.0/api-contract.md, over lib/theorem/passthrough (theoremJson) and lib/theorem/client (mutate) with idempotent operationId / Idempotency-Key binding
import { TheoremError } from '@theoremharness/sdk'
import { mutate, subscribeOwnerChange } from './client'
import type { MutationHeaders } from './client'
import { theoremJson } from './passthrough'
import { pairedSourceJson } from '@/lib/machine/source-pairing'
import type { PairedNode } from '@/lib/machine/source-pairing'
export type { PairedNode } from '@/lib/machine/source-pairing'

const MEMORY_API = '/api/memory/v1'

/* ----------------------------------------------------------------- helpers */

/**
 * The server writes a time with its zone named after it (RFC 9557,
 * `2026-11-23T10:00:00[UTC]`), which `Date` cannot read.
 */
const CALENDAR_TIME =
  /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?\[[A-Za-z0-9_+\-/]+\]$/

export const plainTime = (value: string): string =>
  value.replace(
    CALENDAR_TIME,
    (original: string, day: string, time?: string, offset?: string) => {
      if (!time) return day
      if (offset) return day + time
      // Without an offset, a named local time cannot safely be treated as UTC.
      return original.endsWith('[UTC]') ? `${day}${time}Z` : original
    },
  )

/** The server's sentences name the signed-in person by their account key. */
export const plainSummary = (summary: string): string =>
  summary
    .replace(/^identity:[0-9a-f]+/, 'You')
    .replace(/\bidentity:[0-9a-f]+/g, 'you')

/** Every time and sentence in an answer, read once, where it comes in. */
function plainAnswer(value: unknown, key?: string): unknown {
  if (key === 'value') return value
  if (typeof value === 'string')
    return key === 'summary' ? plainSummary(value) : plainTime(value)
  if (Array.isArray(value)) return value.map((item) => plainAnswer(item))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, plainAnswer(item, name)]),
  )
}

const memoryJson = async <T>(
  path: string,
  init?: Parameters<typeof theoremJson>[1],
): Promise<T> => plainAnswer(await theoremJson<unknown>(path, init)) as T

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

const CSRF_REFUSALS = new Set(['csrf_token_required', 'csrf_token_refused'])

/**
 * A memory command goes again only when the server named its CSRF token as the
 * trouble. Any other 403 is an answer: access was refused, and asking twice
 * would not make it granted.
 */
export const memoryMutate = <T>(run: (headers: MutationHeaders) => Promise<T>) =>
  mutate(run, undefined, undefined, undefined, (error) => {
    const body = error instanceof TheoremError ? error.body : undefined
    return CSRF_REFUSALS.has(
      String((body as { code?: unknown } | undefined)?.code),
    )
  })

/**
 * Operation ids of requests that have not succeeded yet, keyed by route and
 * body. A person retrying the same request after a timeout sends the id the
 * server may already have recorded, so it answers with the original receipt.
 */
const pendingOperations = new Map<string, string>()
let watchingOwner = false

// A lost response can be retried with the original id. A confirmed key
// collision needs a fresh id for the next attempt, never an automatic retry.
async function pendingWrite<T>(
  key: string | undefined,
  operationId: string,
  send: () => Promise<T>,
): Promise<T> {
  if (!key) return send()
  if (!watchingOwner) {
    subscribeOwnerChange(() => pendingOperations.clear())
    watchingOwner = true
  }
  pendingOperations.set(key, operationId)
  const forget = () => {
    if (pendingOperations.get(key) === operationId) pendingOperations.delete(key)
  }
  try {
    const response = await send()
    forget()
    return response
  } catch (error) {
    if (
      error instanceof TheoremError && error.statusCode === 409 &&
      (error.body as { code?: string } | undefined)?.code === 'operation_id_conflict'
    ) forget()
    throw error
  }
}

/**
 * Sends an owner-authenticated mutating request binding `operationId` in both
 * the JSON body and the `Idempotency-Key` header so retries remain idempotent.
 */
async function postIdempotent<TReq extends { operationId?: string }, TRes>(
  path: string,
  request: TReq,
  onStatus?: (status: number) => void,
): Promise<TRes> {
  const digest = request.operationId
    ? undefined
    : `${path}\n${JSON.stringify(request)}`
  const operationId =
    request.operationId ?? pendingOperations.get(digest!) ?? crypto.randomUUID()
  return pendingWrite(digest, operationId, () => memoryMutate((headers) =>
    memoryJson<TRes>(path, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': operationId },
      body: { ...request, operationId },
      onStatus,
    }),
  ))
}

function postJson<TReq, TRes>(path: string): (request: TReq) => Promise<TRes> {
  return (request) =>
    memoryMutate((headers) =>
      memoryJson<TRes>(path, { method: 'POST', headers, body: request }),
    )
}

function postIdempotentRoute<TReq extends { operationId?: string }, TRes>(
  path: string,
): (request: TReq) => Promise<TRes> {
  return (request) => postIdempotent<TReq, TRes>(path, request)
}

function getWithQueryRoute<TParams extends object, TRes>(
  path: string,
): (params?: TParams) => Promise<TRes> {
  return (params) =>
    memoryJson<TRes>(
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
    memoryJson<TRes>(
      `${MEMORY_API}/${prefix}/${encodeURIComponent(id)}${suffix}`,
    )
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
  /** Folders on the person's own machine; only a node running there reads them. */
  roots?: string[]
  /** Finished chat-export uploads; the processing mode must be hosted_opt_in. */
  uploadIds?: string[]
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
  /** How far the reading has got; the rest covers only what has been read. */
  reading?: PreviewReading
  /** What of it was judged for work that is not coding. */
  mixedContentCheck?: {
    looked: boolean
    judged: number
    notJudged: number
    byLocalModel: boolean
    /** Why a model on this machine that was asked answered about no session. */
    couldNotCheck?: string
  }
}

export interface PreviewReading {
  done: boolean
  /** Nobody asked for a while, so the server read no further. */
  stopped?: boolean
  filesRead: number
  filesTotal: number
  bytesRead: number
  bytesTotal: number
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
  /** Connects a preview that was not read to its end. */
  acceptUnchecked?: true
  retention: string
}

export type SourceStatus =
  'active' | 'paused' | 'disconnected' | 'stopped' | 'erasing' | 'error'

export interface SourceStageCounts {
  read: number
  filed: number
  searchable: number
  hypothesesPending: number
  applied: number
  held: number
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
  /** For the person. */
  message?: string
  /** For whoever fixes it. */
  detail?: string
  technicalDetail?: string
  reason?: string
  retryRef?: string
}

export interface SourceConnectionView {
  id: string
  /** Browser-only provenance for a row read from a paired node. */
  pairedNode?: PairedNode
  adapter: string
  preset: string
  accountRef?: string
  deviceRef?: string
  status: SourceStatus
  keepUpToDate: boolean
  grantRevision: number
  policyEpoch: number
  lastSuccessAt?: string
  coveredIntervals: SourceInterval[]
  /** Items read that carry no time, which no interval holds. */
  undatedItems?: number
  gaps: SourceGap[]
  nextCheckAt?: string
  processingLocation: string
  counts: SourceStageCounts
  actionableErrors: SourceActionableError[]
  /** The last run, so its progress can be followed after a reload. */
  lastRunId?: string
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
  /** What `explain` takes for this item; an item reference is not explainable. */
  explainId?: string
  /** The item's name, when the server has one. */
  title?: string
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
  /** Absent when nobody has counted. */
  pendingBackups?: number
}

/** A removal as the server knows it, read from the source (contract, closing part). */
export interface SourceErasure {
  state: 'running' | 'done' | 'failed'
  attempts: number
  error?: string
  derivativesCleared: boolean
  pendingBackups?: number
}

export interface SourceControlResponse {
  connection: SourceConnectionView
  survivingIndependentRecords?: string[]
  erasureScheduled?: boolean
  replicaStatus?: SourceReplicaStatus
}

export interface SourceAdapterView {
  id: string
  label: string
  kind: 'coding' | 'general'
  transport: 'live' | 'file_only'
  available: boolean
  unavailableReason?: string
}

export interface SourceAdaptersResponse {
  localProcessorAvailable: boolean
  adapters: SourceAdapterView[]
}

async function onNode<T>(
  node: PairedNode,
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
): Promise<T> {
  return plainAnswer(await pairedSourceJson<unknown>(node, path, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })) as T
}

async function onNodeWrite<T>(
  node: PairedNode,
  path: string,
  request: { operationId?: string },
): Promise<T> {
  const key = `${node.id}\n${path}\n${JSON.stringify(request)}`
  const operationId = request.operationId ?? pendingOperations.get(key) ?? crypto.randomUUID()
  return pendingWrite(request.operationId ? undefined : key, operationId, () =>
    onNode<T>(node, path, { ...request, operationId }),
  )
}

const ADAPTERS = `${MEMORY_API}/sources/adapters`
const PREVIEW = `${MEMORY_API}/sources/preview`
const CONNECT = `${MEMORY_API}/sources/connect`

export const listSourceAdapters = (node?: PairedNode) =>
  node
    ? onNode<SourceAdaptersResponse>(node, ADAPTERS)
    : memoryJson<SourceAdaptersResponse>(ADAPTERS)

const previewHere = postJson<SourcePreviewRequest, SourcePreviewResponse>(
  PREVIEW,
)
export const previewSource = (
  request: SourcePreviewRequest,
  node?: PairedNode,
) =>
  node
    ? onNode<SourcePreviewResponse>(node, PREVIEW, request)
    : previewHere(request)

const previewById = getByIdRoute<SourcePreviewResponse>('sources/preview')
/** The same preview again, as far as it has now been read. */
export const getSourcePreview = (previewId: string, node?: PairedNode) =>
  node
    ? onNode<SourcePreviewResponse>(
        node,
        `${PREVIEW}/${encodeURIComponent(previewId)}`,
      )
    : previewById(previewId)

/** Stops the reading and forgets what it found. */
export const cancelSourcePreview = (previewId: string, node?: PairedNode) => {
  const path = `${PREVIEW}/${encodeURIComponent(previewId)}`
  return node
    ? onNode<unknown>(node, path, undefined, 'DELETE')
    : memoryMutate((headers) =>
        memoryJson<unknown>(path, { method: 'DELETE', headers }),
      )
}

const connectHere = postIdempotentRoute<
  SourceConnectRequest,
  SourceConnectResponse
>(CONNECT)
export async function connectSource(request: SourceConnectRequest, node?: PairedNode) {
  if (!node) return connectHere(request)
  const result = await onNodeWrite<SourceConnectResponse>(node, CONNECT, request)
  return { ...result, connection: { ...result.connection, pairedNode: node } }
}

const sourcePath = `${MEMORY_API}/sources`

export function getSourceConnection(id: string, node?: PairedNode) {
  const path = `${sourcePath}/connections/${encodeURIComponent(id)}`
  return node
    ? onNode<{ erasure?: SourceErasure }>(node, path)
    : memoryJson<{ erasure?: SourceErasure }>(path)
}

export async function listSources(params: SourceListFilter = {}, node?: PairedNode) {
  const path = withQuery(sourcePath, { ...params })
  if (!node) return memoryJson<{ sources: SourceConnectionView[] }>(path)
  const result = await onNode<{ sources: SourceConnectionView[] }>(node, path)
  return { sources: result.sources.map((source) => ({ ...source, pairedNode: node })) }
}

export function syncSource(id: string, request: SourceSyncRequest, node?: PairedNode) {
  const path = `${sourcePath}/${encodeURIComponent(id)}/sync`
  return node
    ? onNodeWrite<SourceSyncResponse>(node, path, request)
    : postIdempotent<SourceSyncRequest, SourceSyncResponse>(path, request)
}

export function observeSourceRun(runId: string, after = 0, node?: PairedNode) {
  const path = withQuery(`${MEMORY_API}/runs/${encodeURIComponent(runId)}/events`, { after })
  return node
    ? onNode<SourceRunEventsResponse>(node, path)
    : memoryJson<SourceRunEventsResponse>(path)
}

export function controlSource(id: string, request: SourceControlRequest, node?: PairedNode) {
  const path = `${sourcePath}/${encodeURIComponent(id)}/control`
  return node
    ? onNodeWrite<SourceControlResponse>(node, path, request)
    : postIdempotent<SourceControlRequest, SourceControlResponse>(path, request)
}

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
  'learned' | 'challenged' | 'corrected' | 'no_longer_applies' | 'used'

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

/**
 * Where a piece of evidence came from, naming only what this person may open.
 * Absent until the server sends it, and for what is gone.
 */
export interface EvidenceSource {
  connectionId?: string
  recordId?: string
  threadId?: string
  label: string
}

export interface BeliefPremise {
  evidenceId: string
  originFamily: string
  sourceRef: string
  quote?: string
  speaker: string
  occurredAt?: string
  source?: EvidenceSource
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
  /** The version of the document that was written, where it has versions. */
  targetRevision?: number
  stale: boolean
  /** Whether this draft was already recorded as sent on the server. */
  sent?: boolean
  summary: string
  /** Where a response was given, and by which run. */
  threadId?: string
  runId?: string
  /** A draft's title. */
  title?: string
}

export interface BeliefAssessmentView {
  issueKey: string
  /** The belief revision; `decide.expectedRevision` is compared with it. */
  revision: number
  assessmentId: string
  claimId: string
  holder: string
  subjectId: string
  predicate: string
  /** The server's name for the predicate, when it has one. */
  predicateLabel?: string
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
  /** The server's name for the predicate, when it has one. */
  predicateLabel?: string
  /** The server took this for a change on a date without being told so. */
  effectiveAssumed?: boolean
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
  | 'revert'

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
  /** The one earlier decision a `revert` withdraws. */
  revertsReceiptId?: string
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
  consequenceScore?: number
  affectedDecisionsCount?: number
  whyNow?: string
  options: string[]
  currentAssessment: BeliefAssessmentView
  /** An agent asked for this and it waits for the person (contract, "Who may answer"). */
  request?: {
    /** What `decide` is sent to agree. */
    answer: BeliefDecideRequest
    /** The name the agent gave itself; not proof of who it was. */
    askedBy: string
    askedAt: string
  }
}

export interface ReviewListParams {
  contextTask?: string
  projectId?: string
  limit?: number
}

export interface ReviewListResponse {
  items: ReviewQueueItem[]
  /** Open beliefs nothing waits on yet: optional, with no consequence claims. */
  later?: ReviewQueueItem[]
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
  source?: EvidenceSource
}

export interface DiscoveryDependentIssue {
  issueKey: string
  predicate: string
  /** The server's name for the predicate, when it has one. */
  predicateLabel?: string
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

export interface BeliefHistoryParams {
  validOn?: string
  knownAt?: string
}

export const getBeliefHistory = (
  issueKey: string,
  params?: BeliefHistoryParams,
) =>
  memoryJson<BeliefHistoryResponse>(
    withQuery(`${MEMORY_API}/beliefs/${encodeURIComponent(issueKey)}/history`, {
      ...params,
    }),
  )

const WAITS = 'This is waiting for your answer in Review. Nothing has changed.'

/**
 * The server did not do what was asked: it waits for the person to answer it
 * in Review. Thrown, so no caller can take a 202 for something done.
 */
export class DecisionWaiting extends Error {
  override readonly name = 'DecisionWaiting'
}

export async function decideBelief(
  issueKey: string,
  request: BeliefDecideRequest,
): Promise<BeliefDecideResponse> {
  let status = 0
  const answer = await postIdempotent<
    BeliefDecideRequest,
    Partial<BeliefDecideResponse> & { message?: string }
  >(
    `${MEMORY_API}/beliefs/${encodeURIComponent(issueKey)}/decide`,
    request,
    (answered) => (status = answered),
  )
  // A 202 of any shape, or a success with no receipt, did nothing yet.
  if (status === 202 || !answer.receipt)
    throw new DecisionWaiting(answer.message || WAITS)
  return answer as BeliefDecideResponse
}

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
  /** Reasons some mixed summaries or prior fork edits were omitted from this view. */
  incompleteCoverageReasons?: string[]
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

export interface MemoryForkPreview {
  isolationMode: ForkIsolationMode
  untraceableReasons: string[]
  scopePreview: MemoryForkScopePreview
}

/** What a fork would exclude, resolved without creating anything. */
export const previewMemoryFork = postJson<
  Omit<CreateMemoryForkRequest, 'operationId'>,
  MemoryForkPreview
>(`${MEMORY_API}/forks/preview`)

export const createMemoryFork = postIdempotentRoute<
  CreateMemoryForkRequest,
  MemoryForkView
>(`${MEMORY_API}/forks`)

/** A kept comparison's scope and expiry; reads no beliefs. */
export const getMemoryFork = getByIdRoute<MemoryForkView>('forks')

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
  return memoryMutate((headers) =>
    memoryJson<DiscardMemoryForkResponse>(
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
  /** Whether this server's limit would let the file back in. */
  restorableHere?: boolean
  limitBytes?: number
}

export interface ArchivePreviewRequest {
  archiveBase64: string
  /** Advisory only: the server derives the owner from the signed-in caller. */
  targetOwnerId?: string
  passphrase?: string
}

export interface ArchiveCollision {
  id: string
  resolution: 'keep_newer_local' | 'keep_deletion' | 'import_history_only'
}

export interface ArchiveAccount {
  id: string
  label: string
  counts: Record<string, number>
}

export interface ArchivePreviewResponse {
  stagingId: string
  validIntegrity: boolean
  principalRemap: Record<string, string>
  /** Whose the file holds, each by a name the server chose to show. */
  accounts?: ArchiveAccount[]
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

/* --------------------------------------------------- incognito and drafts */

/**
 * Destroys the server's Incognito session for a thread. Repeating it is safe.
 * `keepalive` lets the request leave with a page that is closing, which can
 * only use the CSRF token already held.
 */
export function closeIncognitoSession(
  threadId: string,
  options: { keepalive?: boolean; csrfToken?: string } = {},
): Promise<{ purged: boolean; postExitCatchupQueued: 0 }> {
  const path = `${MEMORY_API}/incognito/${encodeURIComponent(threadId)}`
  if (options.keepalive || options.csrfToken) {
    return memoryJson(path, {
      method: 'DELETE',
      keepalive: options.keepalive,
      headers: options.csrfToken ? { 'X-CSRF-Token': options.csrfToken } : {},
    })
  }
  return memoryMutate((headers) =>
    memoryJson(path, { method: 'DELETE', headers }),
  )
}

export interface DraftDispatchResponse {
  status: 'marked_sent'
}

/** Records that the person sent a draft; Theorem sends nothing itself. */
export const markDraftSent = (draftId: string, acknowledgeStale = false) =>
  postIdempotent<
    { operationId?: string; acknowledgeStale?: true },
    DraftDispatchResponse
  >(
    `${MEMORY_API}/drafts/${encodeURIComponent(draftId)}/dispatch`,
    acknowledgeStale ? { acknowledgeStale: true } : {},
  )

/* ------------------------------------------------------------- settings */

export interface PendingAnalysis {
  id: string
  label: string
  waitingSince: string
}

/** Held by the server, which applies it to every turn. */
export interface MemorySettings {
  generativeModelsDisabled: boolean
  pendingAnalyses: PendingAnalysis[]
}

export const getMemorySettings = () =>
  memoryJson<MemorySettings>(`${MEMORY_API}/settings`)

export const putMemorySettings = (settings: {
  generativeModelsDisabled: boolean
}) =>
  memoryMutate((headers) =>
    memoryJson<Partial<MemorySettings>>(`${MEMORY_API}/settings`, {
      method: 'PUT',
      headers,
      body: settings,
    }),
  )
