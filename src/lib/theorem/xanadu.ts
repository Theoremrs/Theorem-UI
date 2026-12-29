// SOURCING: lib/theorem/passthrough (theoremJson over the same-origin proxy to /api/xanadu/v1/*) and lib/theorem/client (mutate for CSRF + Idempotency-Key).
import type { ResponseBlock } from '@/components/chat/response-blocks'
import type {
  ActiveParticipant,
  BlockTraceLink,
  ExpressiveTerminalView,
  LineageNavItem,
  MarginPlacement,
} from '@/components/chat/xanadu-surface'
import { TheoremError } from '@theoremharness/sdk'
import { approvalOutcome, readApproval } from './approval'
import type { TheoremApproval } from './approval'
import { describeError, mutate, mutateReport, reportScope, ReportVerificationError, SessionOwnerChangedError, StaleRequestError, theorem } from './client'
import type { MutationGuard, MutationHeaders } from './client'
import { isNotServed, theoremJson } from './passthrough'

const BASE = '/api/xanadu/v1'

export type PlacementSurfaceRecord =
  { kind: 'margin'; anchorMessageId?: string } | { kind: 'discussion' }

export type PlacementStateRecord =
  { status: 'active' } | { status: 'undone'; undoneAtMs: number }

export type SelectionSnapshotRecord = {
  label?: string
  excerpt?: string
  title?: string
  entityId?: string
  rowId?: string
  ids?: string[]
  state?: Record<string, unknown>
}

export type ChatBlockPlacementRecord = {
  schema: string
  placementId: string
  tenantId: string
  threadId: string
  surface: PlacementSurfaceRecord
  blockId: string
  revisionId: string
  sourceThreadId: string
  sourceMessageId: string
  ordinal: number
  state: PlacementStateRecord
  revision: number
  createdAtMs: number
  updatedAtMs: number
  resourceLocation?: ResourceLocationRecord
  selectionSnapshot?: SelectionSnapshotRecord
  linkedInstrument?: ResourceLocationRecord
}

export type BlockTraceDestinationRecord = {
  placementId: string
  destinationThreadId: string
  destinationTitle: string
  surface: PlacementSurfaceRecord
  blockId: string
  revisionId: string
  ordinal: number
}

export type ResourceRefRecord =
  | { kind: 'conversation'; threadId: string }
  | { kind: 'message'; threadId: string; messageId: string }
  | { kind: string; [key: string]: unknown }

export type ResourceLocationRecord = {
  resource: ResourceRefRecord
  revision?: number | string | { kind: string; [key: string]: unknown }
  anchor?: { kind: string; id: string }
}

export type DiscussionSeedInput =
  | {
      kind: 'chat_block'
      threadId: string
      messageId: string
      blockId: string
      revisionId: string
    }
  | {
      kind: 'resource'
      location: ResourceLocationRecord
    }

export type SeededDiscussionRecord = {
  thread: {
    threadId: string
    title?: string
    revision: number
  }
  branch: {
    branchId: string
  }
  placements: ChatBlockPlacementRecord[]
  lineage: unknown[]
  parentThreadIds: string[]
}

export type LineageQueryInput = {
  seed: ResourceLocationRecord
  direction: 'ancestors' | 'descendants'
  relations?: string[]
  includeRetracted?: boolean
  maxDepth?: number
  maxNodes?: number
  maxEdges?: number
  pageSize?: number
  cursor?: string
}

export type LineageStepRecord = {
  nodeKey: string
  location: ResourceLocationRecord
  minDepth: number
  paths: string[][]
}

export type LineageEdgeRecord = {
  assertion: {
    assertionId: string
    from: ResourceLocationRecord
    to: ResourceLocationRecord
    relation: string
  }
  depth: number
}

export type LineagePageRecord = {
  seed: ResourceLocationRecord
  steps: LineageStepRecord[]
  edges: LineageEdgeRecord[]
  truncated: boolean
  truncationReason?: string
  nextCursor?: string
  snapshotMarker: string
  nodesVisited: number
  edgesVisited: number
}

/**
 * The exact external runtime session a participant is (Agent Interoperability
 * S3). The server derives it from the inviter's own durable session record.
 */
export type ParticipantRuntimeBindingRecord = {
  agentId: string
  sessionId: string
  host: string
  workspaceKind: string
  /** Present only for a local host. */
  workspace?: string
  agentVersion?: string
}

export type ActivityParticipantRecord = {
  schema: string
  membershipId: string
  tenantId: string
  threadId: string
  participantId: string
  displayName: string
  kind: 'human' | 'foreground_agent' | 'peer_agent' | 'worker_agent'
  modelFamily: string
  modelId: string
  provider: string
  audience:
    | { kind: 'whole_activity' }
    | { kind: 'margin_only'; placementId: string }
    | { kind: 'direct_only' }
  capabilities: string[]
  accessibleThreadIds: string[]
  budgetLimitMicros: number
  budgetSpentMicros: number
  invitedBy: string
  /** Set only for a participant that is an external runtime session. */
  runtimeBinding?: ParticipantRuntimeBindingRecord
  /** The highest activity seq of a peer message accepted for delivery to it. */
  deliveryCursor?: number
  /** The highest activity seq whose delivery to it is confirmed. */
  ackSeq?: number
  state: 'active' | 'muted' | 'paused' | 'left' | 'revoked'
  revision: number
  createdAtMs: number
  updatedAtMs: number
}

export type ParticipantRosterRecord = {
  threadId: string
  participants: ActivityParticipantRecord[]
  activeFamilyCounts: Record<string, number>
}

export type TerminalSurfaceRecord =
  | { kind: 'main_thread'; threadId: string }
  | { kind: 'margin'; threadId: string; placementId?: string }
  | { kind: 'discussion'; threadId: string }
  | { kind: 'workspace' }

export type SignalAttentionRecord =
  | { status: 'unacknowledged' }
  | { status: 'acknowledged'; by: string; atMs: number }
  | { status: 'resolved'; by: string; atMs: number; note?: string }

export type TerminalSignalRecord = {
  signalId: string
  authorPrincipal: string
  kind:
    | 'discovery'
    | 'suspected_concern'
    | 'verified_concern'
    | 'invitation'
    | 'request_for_input'
  summary: string
  evidence?: string
  uncertainty?: string
  intendedAudience: string
  attention: SignalAttentionRecord
  seq: number
  createdAtMs: number
}

export type TerminalSessionPresenceRecord = {
  schema: string
  presenceId: string
  tenantId: string
  sessionId: string
  ptyId: string
  runId?: string
  cwd: string
  ownerPrincipal: string
  activeController: string
  observers: string[]
  surface: TerminalSurfaceRecord
  outputCursor: number
  runtimeState: { state: string; [key: string]: unknown }
  signals: TerminalSignalRecord[]
  lastSignalSeq: number
  revision: number
  createdAtMs: number
  updatedAtMs: number
}

export type TerminalSemanticPresentationRecord = {
  signalId?: string
  runtimeLabel: string
  runtimeIcon: string
  signalLabel?: string | null
  signalIcon?: string | null
  tone:
    | 'neutral'
    | 'discovery'
    | 'usage_limit'
    | 'warning'
    | 'critical'
    | 'completed'
  persistentAttention: boolean
  shouldPulse: boolean
  accessibleLabel: string
}

export type ThreadTerminalItem = {
  presence: TerminalSessionPresenceRecord
  presentation: TerminalSemanticPresentationRecord
}

export type MutationEnvelope<T> = {
  record: T
  replayed?: boolean
}

export type EnvironmentObservationKind =
  | 'parameter_change'
  | 'selection'
  | 'constraint_violation'
  | 'finding_preserved'
  | 'instrument_linked'
  | 'peer_evidence'

export type EnvironmentObservationDelivery =
  | 'context_only'
  | 'safe_checkpoint'
  | 'proactive_turn'

export type ObservationStratum =
  | 'human_interaction'
  | 'committed_state_change'
  | 'computational_result'
  | 'intellectual_interpretation'

export type EpistemicWarrant =
  | 'authoritative_execution'
  | 'deterministic_program'
  | 'owner_committed_state'
  | 'app_reported'
  | 'human_asserted'
  | 'model_interpretation'

export type ObservationActorKind =
  | 'human'
  | 'agent'
  | 'deterministic_program'
  | 'sandbox_app'

export type HypothesisStance = 'supports' | 'challenges' | 'refines'

export type QuantitativeEvidenceEnvelope = {
  programRevision?: { location: ResourceLocationRecord; sourceDigest: string }
  inputSnapshot?: Record<string, unknown>
  runReference?: string
  units?: Record<string, string>
  assumptions?: string[]
  result?: unknown
  hypothesisEvaluation?: {
    hypothesisId: string
    stance: HypothesisStance
    note?: string
  }
}

export type RecordEnvironmentObservationInput = {
  source: ResourceLocationRecord
  kind: EnvironmentObservationKind
  summary: string
  state?: Record<string, unknown>
  coalescingKey?: string
  delivery: EnvironmentObservationDelivery
  derivedFrom?: ResourceLocationRecord
  placementId?: string
  stratum?: ObservationStratum
  warrant?: EpistemicWarrant
  evidence?: QuantitativeEvidenceEnvelope
  deliverySeq?: number
  actorKind?: ObservationActorKind
  untrustedSandboxOrigin?: boolean
}

export type EnvironmentObservationRecord = {
  schema?: string
  observationId: string
  proactiveRunId?: string
  tenantId?: string
  threadId: string
  source: ResourceLocationRecord
  kind: EnvironmentObservationKind
  summary: string
  state?: Record<string, unknown>
  coalescingKey?: string
  delivery: EnvironmentObservationDelivery
  derivedFrom?: ResourceLocationRecord
  placementId?: string
  authorPrincipal?: string
  stratum?: ObservationStratum
  warrant?: EpistemicWarrant
  evidence?: QuantitativeEvidenceEnvelope
  deliverySeq?: number
  actorKind?: ObservationActorKind
  untrustedSandboxOrigin?: boolean
  ownerProactiveWatch?: boolean
  createdAtMs: number
  updatedAtMs?: number
}

export type ExecutableHypothesisStatus =
  | 'proposed'
  | 'supported'
  | 'challenged'
  | 'refined'
  | 'retracted'

export type ExecutableHypothesisRecord = {
  schema?: string
  hypothesisId: string
  tenantId?: string
  threadId: string
  claim: string
  operationalization?: Record<string, unknown>
  assumptions?: string[]
  status: ExecutableHypothesisStatus
  originLocations?: ResourceLocationRecord[]
  instrumentLocations?: ResourceLocationRecord[]
  supportingFindingIds?: string[]
  challengingFindingIds?: string[]
  refiningFindingIds?: string[]
  revision: number
  createdAtMs?: number
  updatedAtMs?: number
}

export type CreateHypothesisInput = {
  claim: string
  operationalization?: Record<string, unknown>
  assumptions?: string[]
  originLocations?: ResourceLocationRecord[]
  instrumentLocations?: ResourceLocationRecord[]
}

export type UpdateHypothesisInput = {
  status?: ExecutableHypothesisStatus
  claim?: string
  addInstrument?: ResourceLocationRecord
  evaluateFinding?: {
    findingId: string
    stance: HypothesisStance
    note?: string
  }
}

export type StartActivityFromResourceInput = {
  projectId?: string
  title?: string
  originResource: ResourceLocationRecord
  selectionSnapshot?: Record<string, unknown>
  initialHypothesis?: {
    claim: string
    operationalization?: Record<string, unknown>
    assumptions?: string[]
  }
}

export type ResourceOriginatedActivityRecord = {
  discussion: SeededDiscussionRecord
  originResource: ResourceLocationRecord
  initialHypothesis?: ExecutableHypothesisRecord
}

export type ExperimentExecutorKind =
  | 'human_manipulation'
  | 'deterministic_program'
  | 'solver'
  | 'background_sweep'
  | 'agent_control'

export type ExperimentRunInput = {
  instrument?: ResourceLocationRecord
  instrumentLocation?: ResourceLocationRecord
  instrumentId?: string
  label?: string
  inputs: Record<string, unknown>
  outputs: Record<string, unknown>
  units?: Record<string, string>
  assumptions?: string[]
  constraintViolated?: string
  hypothesisId?: string
  executorKind?: ExperimentExecutorKind
  warrant?: EpistemicWarrant
  programDigest?: string
  runReference?: string
}

export type ExperimentRunRecord = {
  schema?: string
  experimentId: string
  tenantId?: string
  threadId: string
  instrument?: ResourceLocationRecord
  instrumentId?: string
  instrumentLocation?: ResourceLocationRecord
  label?: string
  inputs: Record<string, unknown>
  outputs: Record<string, unknown>
  units?: Record<string, string>
  assumptions?: string[]
  constraintViolated?: string
  hypothesisId?: string
  executorKind?: ExperimentExecutorKind
  warrant?: EpistemicWarrant
  programDigest?: string
  runReference?: string
  createdAtMs: number
}

export const xanaduKeys = {
  get all() { return ['xanadu', reportScope()] as const },
  placements: (threadId: string) =>
    [...xanaduKeys.all, 'placements', threadId] as const,
  traces: (blockId: string) => [...xanaduKeys.all, 'traces', blockId] as const,
  lineage: (threadId: string, direction: 'ancestors' | 'descendants') =>
    [...xanaduKeys.all, 'lineage', threadId, direction] as const,
  roster: (threadId: string) =>
    [...xanaduKeys.all, 'roster', threadId] as const,
  lanes: (threadId: string) =>
    [...xanaduKeys.all, 'lanes', threadId] as const,
  laneApprovals: (runId: string) =>
    [...xanaduKeys.all, 'lane-approvals', runId] as const,
  events: (threadId: string) =>
    [...xanaduKeys.all, 'events', threadId] as const,
  observations: (threadId: string) =>
    [...xanaduKeys.all, 'observations', threadId] as const,
  hypotheses: (threadId: string) =>
    [...xanaduKeys.all, 'hypotheses', threadId] as const,
  experiments: (threadId: string, instrumentId?: string) =>
    instrumentId
      ? ([...xanaduKeys.all, 'experiments', threadId, instrumentId] as const)
      : ([...xanaduKeys.all, 'experiments', threadId] as const),
  terminals: (threadId: string) =>
    [...xanaduKeys.all, 'terminals', threadId] as const,
  annotations: (key: string) =>
    [...xanaduKeys.all, 'annotations', key] as const,
}

const enc = encodeURIComponent

export type PinnedComment = {
  annotationId: string
  revision?: number
  lifecycle?: { status: 'active' | 'retracted'; reason?: string }
  author: { principalId: string; displayName?: string }
  bodies: { kind: string; text?: string }[]
  targets: { location: ResourceLocationRecord }[]
  createdAtMs?: number
  updatedAtMs?: number
}

export function pinnedComments(
  location: ResourceLocationRecord,
  cursor?: string,
) {
  return theoremJson<{ items: PinnedComment[]; nextCursor?: string }>(
    `${BASE}/annotations/inbound`,
    { method: 'POST', body: { location, cursor, limit: 25 } },
  )
}

export function commentOnPin(location: ResourceLocationRecord, text: string) {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<PinnedComment>>(`${BASE}/annotations`, {
      method: 'POST',
      headers,
      body: {
        author: { kind: 'human', principalId: '' },
        motivation: 'commenting',
        bodies: [{ kind: 'textual', text }],
        targets: [
          {
            location,
            ...(location.revision !== undefined
              ? { sourceState: { pinnedRevision: location.revision } }
              : {}),
          },
        ],
        visibility: { kind: 'tenant' },
      },
    }),
  )
}

export function amendXanaduAnnotation(
  annotationId: string,
  expectedRevision: number,
  text: string,
) {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<PinnedComment>>(
      `${BASE}/annotations/${enc(annotationId)}`,
      {
        method: 'PATCH',
        headers: { ...headers, 'If-Match': String(expectedRevision) },
        body: {
          annotationId,
          expectedRevision,
          actor: { kind: 'human', principalId: 'bound-by-server' },
          bodies: [{ kind: 'textual', text }],
        },
      },
    ),
  )
}

export function retractXanaduAnnotation(
  annotationId: string,
  expectedRevision: number,
  reason?: string,
) {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<PinnedComment>>(
      `${BASE}/annotations/${enc(annotationId)}/retract`,
      {
        method: 'POST',
        headers: { ...headers, 'If-Match': String(expectedRevision) },
        body: reason ? { reason } : {},
      },
    ),
  )
}

export async function listThreadPlacements(
  threadId: string,
): Promise<ChatBlockPlacementRecord[]> {
  try {
    const res = await theoremJson<{ placements?: ChatBlockPlacementRecord[] }>(
      `${BASE}/threads/${enc(threadId)}/placements`,
    )
    return res.placements ?? []
  } catch (error) {
    if (isNotServed(error)) return []
    throw error
  }
}

export async function listBlockTraces(
  blockId: string,
): Promise<BlockTraceDestinationRecord[]> {
  try {
    const res = await theoremJson<{ traces?: BlockTraceDestinationRecord[] }>(
      `${BASE}/blocks/${enc(blockId)}/traces`,
    )
    return res.traces ?? []
  } catch (error) {
    if (isNotServed(error)) return []
    throw error
  }
}

export function placeChatBlock(input: {
  targetThreadId: string
  surface: PlacementSurfaceRecord
  sourceThreadId: string
  sourceMessageId: string
  blockId: string
  expectedRevisionId: string
  ordinal?: number
  linkedInstrument?: ResourceLocationRecord
}): Promise<MutationEnvelope<ChatBlockPlacementRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<ChatBlockPlacementRecord>>(
      `${BASE}/placements`,
      {
        method: 'POST',
        headers,
        body: {
          // Bound server-side to the authenticated principal; sent to satisfy struct schema.
          ownerPrincipal: '',
          ...input,
        },
      },
    ),
  )
}

export function placeResourceOnThread(
  input: {
    targetThreadId: string
    surface: PlacementSurfaceRecord
    resourceLocation: ResourceLocationRecord
    selectionSnapshot?: SelectionSnapshotRecord
    linkedInstrument?: ResourceLocationRecord
    ordinal?: number
  },
  guard?: MutationGuard,
): Promise<MutationEnvelope<ChatBlockPlacementRecord>> {
  return submitReport(
    ['placeResourceOnThread', input],
    (headers) =>
      theoremJson<MutationEnvelope<ChatBlockPlacementRecord>>(
        `${BASE}/placements`,
        {
          method: 'POST',
          headers,
          body: {
            ownerPrincipal: '',
            ...input,
          },
        },
      ),
    guard,
  )
}

export function moveChatBlockPlacement(
  placementId: string,
  expectedRevision: number,
  input: {
    newOrdinal?: number
    newSurface?: PlacementSurfaceRecord
    linkedInstrument?: ResourceLocationRecord
  },
): Promise<MutationEnvelope<ChatBlockPlacementRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<ChatBlockPlacementRecord>>(
      `${BASE}/placements/${enc(placementId)}`,
      {
        method: 'PATCH',
        headers: { ...headers, 'If-Match': String(expectedRevision) },
        body: input,
      },
    ),
  )
}

export function linkPlacementInstrument(
  placementId: string,
  expectedRevision: number,
  linkedInstrument: ResourceLocationRecord,
): Promise<MutationEnvelope<ChatBlockPlacementRecord>> {
  return moveChatBlockPlacement(placementId, expectedRevision, {
    linkedInstrument,
  })
}

// A hosted App can be outside the chat tree. Notify the workspace that owns
// the transcript, which already defers reloads while a local turn is running.
const proactiveRuns = new Set<(threadId: string) => void>()

export function subscribeProactiveRuns(listener: (threadId: string) => void) {
  proactiveRuns.add(listener)
  return () => {
    proactiveRuns.delete(listener)
  }
}

export function notifyProactiveRun(threadId: string) {
  for (const listener of proactiveRuns) listener(threadId)
}

// Only an unchanged, explicitly retried action reuses its original key.
// The guard lives with the selection, finding or receipt that supplied it.
type Submission = { signature: string; key: string }
const retryKeys = new WeakMap<MutationGuard, Map<string, Submission>>()

async function submitReport<T>(
  [operation, ...input]: [string, ...unknown[]],
  run: (headers: MutationHeaders) => Promise<T>,
  guard?: MutationGuard,
): Promise<T> {
  if (!guard) return mutate(run)
  if (!guard.isCurrent()) throw new SessionOwnerChangedError()
  const keys = retryKeys.get(guard) ?? new Map<string, Submission>()
  retryKeys.set(guard, keys)
  const signature = JSON.stringify(input)
  const previous = keys.get(operation)
  const entry = previous?.signature === signature
    ? previous : { signature, key: crypto.randomUUID() }
  keys.set(operation, entry)
  let retain = false
  try {
    return await mutateReport(run, guard, entry.key)
  } catch (error) {
    // A conflict or validation response can describe an already-used key.
    // A timeout, throttling or lost acknowledgement can also follow a write.
    const status = error instanceof TheoremError ? error.statusCode : undefined
    retain = !status || status < 400 || status >= 500 ||
      [408, 409, 422, 425, 429].includes(status)
    throw error
  } finally {
    if ((!retain || !guard.isCurrent()) && keys.get(operation) === entry)
      keys.delete(operation)
  }
}

function dropBackgroundFailure(error: unknown) {
  if (error instanceof ReportVerificationError) return undefined
  return dropStaleReport(error)
}

function dropStaleReport(error: unknown) {
  if (
    error instanceof SessionOwnerChangedError ||
    error instanceof StaleRequestError
  )
    return undefined
  throw error
}

export function recordEnvironmentObservation(
  threadId: string,
  input: RecordEnvironmentObservationInput,
  guard: MutationGuard | undefined,
  watch?: MutationGuard | 'explicit',
): Promise<
  | undefined
  | {
      record: EnvironmentObservationRecord
      replayed?: boolean
      event?: unknown
    }
> {
  if (!guard?.isCurrent()) return Promise.resolve(undefined)
  const send = (headers: MutationHeaders) => {
    // Consent can expire between attempts. An accepted response still belongs
    // to the author even if the watch has since been turned off.
    const watched =
      watch !== 'explicit' &&
      watch?.isCurrent() &&
      watch.owner.tenantId === guard.owner.tenantId &&
      watch.owner.principalId === guard.owner.principalId
    return theoremJson<{
      record: EnvironmentObservationRecord
      replayed?: boolean
      event?: unknown
    }>(`${BASE}/threads/${enc(threadId)}/observations`, {
      method: 'POST',
      headers,
      body: {
        ...input,
        delivery:
          !watched && input.delivery === 'proactive_turn'
            ? 'safe_checkpoint'
            : input.delivery,
        ...(watched ? { ownerProactiveWatch: true } : {}),
      },
    })
  }
  return watch === 'explicit'
    ? submitReport(['preserve', threadId, input], send, guard).catch(dropStaleReport)
    : mutateReport(send, guard).catch(dropBackgroundFailure)
}

export async function listThreadObservations(
  threadId: string,
): Promise<EnvironmentObservationRecord[]> {
  try {
    const res = await theoremJson<{
      observations?: EnvironmentObservationRecord[]
    }>(`${BASE}/threads/${enc(threadId)}/observations`)
    return res.observations ?? []
  } catch (error) {
    if (isNotServed(error)) return []
    throw error
  }
}

export function undoChatBlockPlacement(
  placementId: string,
  expectedRevision: number,
): Promise<MutationEnvelope<ChatBlockPlacementRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<ChatBlockPlacementRecord>>(
      `${BASE}/placements/${enc(placementId)}/undo`,
      {
        method: 'POST',
        headers: { ...headers, 'If-Match': String(expectedRevision) },
      },
    ),
  )
}

export function startDiscussionFromSeeds(input: {
  projectId: string
  title?: string
  seeds: DiscussionSeedInput[]
}): Promise<MutationEnvelope<SeededDiscussionRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<SeededDiscussionRecord>>(
      `${BASE}/discussions/from-seeds`,
      {
        method: 'POST',
        headers,
        body: input,
      },
    ),
  )
}

export function startActivityFromResource(
  input: StartActivityFromResourceInput,
  guard?: MutationGuard,
): Promise<MutationEnvelope<ResourceOriginatedActivityRecord>> {
  return submitReport(
    ['startActivityFromResource', input],
    (headers) =>
      theoremJson<MutationEnvelope<ResourceOriginatedActivityRecord>>(
        `${BASE}/activities/from-resource`,
        {
          method: 'POST',
          headers,
          body: input,
        },
      ),
    guard,
  )
}

export function createThreadHypothesis(
  threadId: string,
  input: CreateHypothesisInput,
): Promise<MutationEnvelope<ExecutableHypothesisRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<ExecutableHypothesisRecord>>(
      `${BASE}/threads/${enc(threadId)}/hypotheses`,
      {
        method: 'POST',
        headers,
        body: input,
      },
    ),
  )
}

export async function listThreadHypotheses(
  threadId: string,
): Promise<ExecutableHypothesisRecord[]> {
  try {
    const res = await theoremJson<{
      hypotheses?: ExecutableHypothesisRecord[]
    }>(`${BASE}/threads/${enc(threadId)}/hypotheses`)
    return res.hypotheses ?? []
  } catch (error) {
    if (isNotServed(error)) return []
    throw error
  }
}

export function updateHypothesis(
  hypothesisId: string,
  expectedRevision: number,
  input: UpdateHypothesisInput,
  guard?: MutationGuard,
): Promise<MutationEnvelope<ExecutableHypothesisRecord>> {
  return submitReport(
    ['updateHypothesis', hypothesisId, expectedRevision, input],
    (headers) =>
      theoremJson<MutationEnvelope<ExecutableHypothesisRecord>>(
        `${BASE}/hypotheses/${enc(hypothesisId)}`,
        {
          method: 'PATCH',
          headers: { ...headers, 'If-Match': String(expectedRevision) },
          body: input,
        },
      ),
    guard,
  )
}

export function recordThreadExperiments(
  threadId: string,
  input: {
    experiment?: ExperimentRunInput
    experiments?: ExperimentRunInput[]
  },
  guard: MutationGuard | undefined,
): Promise<{ records: ExperimentRunRecord[]; replayed?: boolean } | undefined> {
  if (!guard?.isCurrent()) return Promise.resolve(undefined)
  return mutateReport(
    (headers) =>
      theoremJson<{ records: ExperimentRunRecord[]; replayed?: boolean }>(
        `${BASE}/threads/${enc(threadId)}/experiments`,
        {
          method: 'POST',
          headers,
          body: input,
        },
      ),
    guard,
  ).catch(dropBackgroundFailure)
}

export async function listThreadExperiments(
  threadId: string,
  instrumentId?: string,
): Promise<ExperimentRunRecord[]> {
  try {
    const query = instrumentId
      ? `?instrumentId=${encodeURIComponent(instrumentId)}`
      : ''
    const res = await theoremJson<{ experiments?: ExperimentRunRecord[] }>(
      `${BASE}/threads/${enc(threadId)}/experiments${query}`,
    )
    return res.experiments ?? []
  } catch (error) {
    if (isNotServed(error)) return []
    throw error
  }
}

export async function traverseLineage(
  query: LineageQueryInput,
): Promise<LineagePageRecord> {
  const payload = {
    maxDepth: 6,
    maxNodes: 100,
    maxEdges: 250,
    pageSize: 25,
    ...query,
  }
  try {
    return await theoremJson<LineagePageRecord>(`${BASE}/lineage/traverse`, {
      method: 'POST',
      body: payload,
    })
  } catch (error) {
    if (isNotServed(error)) {
      return {
        seed: query.seed,
        steps: [],
        edges: [],
        truncated: false,
        snapshotMarker: '',
        nodesVisited: 0,
        edgesVisited: 0,
      }
    }
    throw error
  }
}

export async function getThreadRoster(
  threadId: string,
): Promise<ParticipantRosterRecord> {
  try {
    return await theoremJson<ParticipantRosterRecord>(
      `${BASE}/threads/${enc(threadId)}/roster`,
    )
  } catch (error) {
    if (isNotServed(error)) {
      return { threadId, participants: [], activeFamilyCounts: {} }
    }
    throw error
  }
}

export function updateParticipantState(
  membershipId: string,
  expectedRevision: number,
  state: 'active' | 'muted' | 'paused' | 'left' | 'revoked',
): Promise<MutationEnvelope<ActivityParticipantRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<ActivityParticipantRecord>>(
      `${BASE}/participants/${enc(membershipId)}/state`,
      {
        method: 'PATCH',
        headers: { ...headers, 'If-Match': String(expectedRevision) },
        body: { state },
      },
    ),
  )
}

/** What the invite dialog asks for; the server fills the thread and inviter itself. */
export type InviteParticipantInput = {
  participantId: string
  displayName: string
  kind: ActivityParticipantRecord['kind']
  modelFamily: string
  modelId: string
  provider: string
  audience: ActivityParticipantRecord['audience']
  requestedCapabilities: readonly string[]
  budgetLimitMicros: number
}

/**
 * Invite a participant into the conversation. With `runtimeSessionId` the
 * participant is that exact ACP session the owner started (`peer_agent` only):
 * the server derives the whole binding from its own record of the session and
 * names the model and provider itself. `idempotencyKey` is the key the dialog
 * keeps for this submission, so a repeat of it cannot invite twice.
 */
export function inviteParticipant(
  threadId: string,
  input: InviteParticipantInput,
  options: { runtimeSessionId?: string; idempotencyKey?: string } = {},
): Promise<MutationEnvelope<ActivityParticipantRecord>> {
  return mutate(
    (headers) =>
      theoremJson<MutationEnvelope<ActivityParticipantRecord>>(
        `${BASE}/threads/${enc(threadId)}/participants/invite`,
        {
          method: 'POST',
          headers,
          body: {
            request: {
              threadId,
              participantId: input.participantId,
              displayName: input.displayName,
              kind: input.kind,
              modelFamily: input.modelFamily,
              modelId: input.modelId,
              provider: input.provider,
              audience: input.audience,
              requestedCapabilities: [...input.requestedCapabilities],
              requestedThreadIds: [threadId],
              budgetLimitMicros: input.budgetLimitMicros,
            },
            ...(options.runtimeSessionId
              ? { runtimeSessionId: options.runtimeSessionId }
              : {}),
          },
        },
      ),
    undefined,
    undefined,
    options.idempotencyKey,
  )
}

/** The refusals the invite route names, in words a person can act on. */
const INVITE_REFUSALS: Record<string, string> = {
  xanadu_runtime_session_not_found:
    'That agent session is not available any more. Start it again.',
  xanadu_runtime_session_closed:
    'That agent session was closed and cannot join. Start a new one.',
  xanadu_runtime_kind_invalid:
    'An agent session can only join as a peer agent.',
  xanadu_provider_denied: 'That model is not available to you right now.',
  xanadu_invite_denied: 'You cannot invite participants to this conversation.',
}

/** A refused invite as one plain message; anything unnamed keeps the server's own words. */
export function describeInviteRefusal(error: unknown): string {
  if (error instanceof TheoremError) {
    const body =
      error.body && typeof error.body === 'object'
        ? (error.body as Record<string, unknown>)
        : undefined
    const code = typeof body?.code === 'string' ? body.code : undefined
    if (code && INVITE_REFUSALS[code]) return INVITE_REFUSALS[code]
  }
  return describeError(error)
}

/** Budget in millionths of a dollar as dollars; zero is no spend allowed, not an unset field. */
export function formatBudgetMicros(spent: number, limit: number): string {
  const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(micros % 10_000 === 0 ? 2 : 4)}`
  if (limit <= 0) return 'No spend allowed'
  return `${dollars(spent)} of ${dollars(limit)} spent`
}

export async function listThreadTerminals(
  threadId: string,
): Promise<ThreadTerminalItem[]> {
  try {
    const res = await theoremJson<{ terminals?: ThreadTerminalItem[] }>(
      `${BASE}/threads/${enc(threadId)}/terminals`,
    )
    return res.terminals ?? []
  } catch (error) {
    if (isNotServed(error)) return []
    throw error
  }
}

export function relocateTerminal(
  presenceId: string,
  expectedRevision: number,
  surface: TerminalSurfaceRecord,
): Promise<MutationEnvelope<TerminalSessionPresenceRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<TerminalSessionPresenceRecord>>(
      `${BASE}/terminals/${enc(presenceId)}/relocate`,
      {
        method: 'POST',
        headers: { ...headers, 'If-Match': String(expectedRevision) },
        body: { surface },
      },
    ),
  )
}

export function handoffTerminal(
  presenceId: string,
  expectedRevision: number,
  newController: string,
): Promise<MutationEnvelope<TerminalSessionPresenceRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<TerminalSessionPresenceRecord>>(
      `${BASE}/terminals/${enc(presenceId)}/handoff`,
      {
        method: 'POST',
        headers: { ...headers, 'If-Match': String(expectedRevision) },
        body: { newController },
      },
    ),
  )
}

export function updateTerminalSignalAttention(
  presenceId: string,
  signalId: string,
  expectedRevision: number,
  attention: SignalAttentionRecord,
): Promise<MutationEnvelope<TerminalSessionPresenceRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<TerminalSessionPresenceRecord>>(
      `${BASE}/terminals/${enc(presenceId)}/signals/${enc(signalId)}`,
      {
        method: 'PATCH',
        headers: { ...headers, 'If-Match': String(expectedRevision) },
        body: { attention },
      },
    ),
  )
}

export type ExecutionLaneRecord = {
  schema?: string
  laneId: string
  tenantId?: string
  threadId: string
  participantId: string
  runId: string
  modelId: string
  provider: string
  state: 'running' | 'paused' | 'settled' | 'cancelled' | 'failed'
  cursor: number
  settledMessageId?: string | null
  revision: number
  startedAtMs?: number
  updatedAtMs?: number
}

export async function listThreadLanes(
  threadId: string,
): Promise<ExecutionLaneRecord[]> {
  try {
    const res = await theoremJson<{ lanes?: ExecutionLaneRecord[] }>(
      `${BASE}/threads/${enc(threadId)}/lanes`,
    )
    return res.lanes ?? []
  } catch (error) {
    if (isNotServed(error)) return []
    throw error
  }
}

export type ActivityEventRecord = {
  schema?: string
  eventId: string
  tenantId?: string
  threadId: string
  seq: number
  activitySeq?: number
  laneId?: string | null
  laneSeq?: number | null
  participantId?: string | null
  kind: string
  causalKey?: string | null
  payload?: Record<string, unknown>
  createdAtMs?: number
}

export type ActivityEventPage = {
  threadId: string
  events: ActivityEventRecord[]
  latestSeq: number
  hasMore?: boolean
  truncated?: boolean
}

export class XanaduActivityGap extends Error {
  constructor(
    public readonly expected: number,
    public readonly received: number,
  ) {
    super(`Expected activity seq ${expected}, received ${received}`)
  }
}

export type ProjectedLaneSummary = {
  laneId: string
  participantId: string
  runId: string
  modelId: string
  provider: string
  state: 'running' | 'paused' | 'settled' | 'cancelled' | 'failed'
  settledMessageId?: string
}

export class XanaduActivityProjector {
  cursor = 0
  private readonly seenCausalKeys = new Set<string>()
  private readonly seenSeqs = new Set<number>()
  readonly lanes = new Map<string, ProjectedLaneSummary>()
  transcriptTouches = 0

  constructor(public readonly threadId: string) {}

  apply(event: ActivityEventRecord): void {
    if (event.threadId !== this.threadId) return
    const seq =
      typeof event.seq === 'number' ? event.seq : (event.activitySeq ?? 0)
    if (!Number.isSafeInteger(seq) || seq < 1) return
    if (this.seenSeqs.has(seq) || seq <= this.cursor) return
    if (seq !== this.cursor + 1) {
      throw new XanaduActivityGap(this.cursor + 1, seq)
    }
    this.seenSeqs.add(seq)
    this.cursor = seq
    if (event.causalKey) {
      if (this.seenCausalKeys.has(event.causalKey)) return
      this.seenCausalKeys.add(event.causalKey)
    }
    const p = event.payload ?? {}
    if (event.kind === 'LANE.STARTED' && event.laneId) {
      this.lanes.set(event.laneId, {
        laneId: event.laneId,
        participantId: event.participantId ?? '',
        runId: typeof p.runId === 'string' ? p.runId : '',
        modelId: typeof p.modelId === 'string' ? p.modelId : '',
        provider: typeof p.provider === 'string' ? p.provider : '',
        state: 'running',
      })
    } else if (
      (event.kind === 'LANE.SETTLED' ||
        event.kind === 'LANE.CANCELLED' ||
        event.kind === 'LANE.FAILED') &&
      event.laneId
    ) {
      const prev = this.lanes.get(event.laneId)
      const state =
        event.kind === 'LANE.SETTLED'
          ? 'settled'
          : event.kind === 'LANE.CANCELLED'
            ? 'cancelled'
            : 'failed'
      const settledMessageId =
        typeof p.settledMessageId === 'string'
          ? p.settledMessageId
          : prev?.settledMessageId
      this.lanes.set(event.laneId, {
        laneId: event.laneId,
        participantId: event.participantId ?? prev?.participantId ?? '',
        runId: typeof p.runId === 'string' ? p.runId : (prev?.runId ?? ''),
        modelId: prev?.modelId ?? '',
        provider: prev?.provider ?? '',
        state,
        ...(settledMessageId ? { settledMessageId } : {}),
      })
      if (event.kind === 'LANE.SETTLED') {
        this.transcriptTouches += 1
      }
    } else if (event.kind === 'CONTRIBUTION.COMMITTED') {
      this.transcriptTouches += 1
    }
  }

  applyBatch(events: readonly ActivityEventRecord[]): void {
    for (const event of events) {
      this.apply(event)
    }
  }

  resnapshot(events: readonly ActivityEventRecord[]): void {
    this.cursor = 0
    this.seenCausalKeys.clear()
    this.seenSeqs.clear()
    this.lanes.clear()
    this.applyBatch(events)
  }
}

export type XanaduMutationReceipt = {
  receiptId: string
  operation: string
  resourceId: string
  revision: number
  reused?: boolean
}

/** Who can see a request: everyone in the activity, or only the named participants and the owner. */
export type RequestAudience =
  | { kind: 'activity' }
  | { kind: 'participants'; participantIds: readonly string[] }

export type ActivityRequestInput = {
  text: string
  audience: RequestAudience
  /** Participants asked to reply. Empty is a note: recorded, nobody runs. */
  respondents: readonly string[]
  /**
   * The margin note the request is made on. A participant invited to one note
   * is reachable only with that note's placement.
   */
  placementId?: string
}

/** One respondent's lane: `status` is that lane's own, so a 202 overall can hold failures. */
export type ActivityRequestLane = {
  participantId: string
  membershipId: string
  status: number
  body: unknown
}

export type ActivityRequestResult = {
  contribution: {
    messageId: string
    record: Record<string, unknown>
    receipt: XanaduMutationReceipt
    event?: ActivityEventRecord
    replayed?: boolean
  }
  audience: RequestAudience
  respondents: string[]
  requests: ActivityRequestLane[]
}

/** The most participants one request may ask; the server refuses more. */
export const MAX_REQUEST_RESPONDENTS = 6

/**
 * Post one request to the conversation: a direct ask, a group ask, a note
 * (no respondents) or a private version of any of them, through the one route.
 * `idempotencyKey` covers the whole submission; reuse it to retry the same one.
 */
export async function postActivityRequest(
  threadId: string,
  input: ActivityRequestInput,
  idempotencyKey?: string,
): Promise<ActivityRequestResult> {
  try {
    return await mutate(
      (headers) =>
        theoremJson<ActivityRequestResult>(
          `${BASE}/threads/${enc(threadId)}/requests`,
          {
            method: 'POST',
            headers,
            body: {
              text: input.text,
              audience:
                input.audience.kind === 'participants'
                  ? {
                      kind: 'participants',
                      participantIds: [...input.audience.participantIds],
                    }
                  : { kind: 'activity' },
              respondents: [...input.respondents],
              ...(input.placementId ? { placementId: input.placementId } : {}),
            },
          },
        ),
      undefined,
      undefined,
      idempotencyKey,
    )
  } catch (error) {
    // When every lane failed the route answers the first failure's status
    // but still carries the per-participant results: keep them.
    if (error instanceof TheoremError) {
      const body = error.body as Partial<ActivityRequestResult> | undefined
      if (body && Array.isArray(body.requests) && body.contribution) {
        return body as ActivityRequestResult
      }
    }
    throw error
  }
}

const REQUEST_REFUSALS: Record<string, string> = {
  xanadu_empty_request: 'Write something to send.',
  xanadu_invalid_idempotency_key:
    'That submission could not be tracked. Try sending again.',
  xanadu_too_many_respondents: `You can ask at most ${MAX_REQUEST_RESPONDENTS} participants at once.`,
  xanadu_invalid_recipient:
    'One of the recipients is not in this conversation any more.',
  xanadu_respondent_outside_audience:
    'Everyone you ask must be inside a private audience. Select them or turn Private off.',
  xanadu_budget_or_policy_refused:
    'A budget or policy limit stopped this request.',
}

/** A refusal, from a thrown error or a per-participant body, as one plain sentence. */
export function describeRequestRefusal(error: unknown): string {
  const source =
    error instanceof TheoremError ? error.body : error
  const body =
    source && typeof source === 'object'
      ? (source as Record<string, unknown>)
      : undefined
  const code = typeof body?.code === 'string' ? body.code : undefined
  if (code && REQUEST_REFUSALS[code]) return REQUEST_REFUSALS[code]
  if (error instanceof TheoremError) return describeError(error)
  const detail =
    typeof body?.detail === 'string'
      ? body.detail
      : typeof body?.message === 'string'
        ? body.message
        : typeof body?.title === 'string'
          ? body.title
          : undefined
  return detail ?? describeError(error)
}

/** At most this many pages of one lane run are read looking for approvals. */
const LANE_APPROVAL_PAGES = 20

/**
 * The approvals a lane's run is waiting on. A run records each approval as a
 * `tool_approval` part and records it again when it settles, so the latest
 * part per approval id is its state; only those still awaiting an answer are
 * returned. Reads the run the way the run page does (`chat.runs.get`).
 */
export async function listLaneApprovals(
  runId: string,
): Promise<TheoremApproval[]> {
  const latest = new Map<string, Record<string, unknown>>()
  let afterSeq: number | undefined
  for (let page = 0; page < LANE_APPROVAL_PAGES; page++) {
    const snapshot = await theorem().chat.runs.get({
      runId,
      ...(afterSeq === undefined ? {} : { after_seq: afterSeq }),
    })
    for (const event of snapshot.events) {
      const part = (event.payload as { part?: unknown }).part
      if (!part || typeof part !== 'object') continue
      const record = part as Record<string, unknown>
      if (record.type !== 'tool_approval') continue
      if (typeof record.approvalId !== 'string') continue
      latest.set(record.approvalId, record)
    }
    if (!snapshot.hasMore || snapshot.nextAfterSeq === afterSeq) break
    afterSeq = snapshot.nextAfterSeq
  }
  return [...latest.values()].flatMap((part) => {
    const approval = readApproval({ artifact: { theoremApproval: part } })
    return approval && approvalOutcome(approval) === 'awaiting' ? [approval] : []
  })
}

export function cancelExecutionLane(
  laneId: string,
  reason?: string,
): Promise<{
  record: Record<string, unknown>
  receipt?: XanaduMutationReceipt
}> {
  return mutate((headers) =>
    theoremJson(`${BASE}/lanes/${enc(laneId)}/cancel`, {
      method: 'POST',
      headers,
      body: reason ? { reason } : {},
    }),
  )
}

export function listActivityEvents(
  threadId: string,
  afterSeq = 0,
  limit = 50,
): Promise<ActivityEventPage> {
  return theoremJson<ActivityEventPage>(
    `${BASE}/threads/${enc(threadId)}/events?afterSeq=${encodeURIComponent(String(afterSeq))}&limit=${encodeURIComponent(String(limit))}`,
  )
}

export function registerTerminalPresence(input: {
  sessionId: string
  ptyId: string
  runId?: string
  cwd: string
  initialController?: string
  surface: TerminalSurfaceRecord
}): Promise<MutationEnvelope<TerminalSessionPresenceRecord>> {
  return mutate((headers) =>
    theoremJson<MutationEnvelope<TerminalSessionPresenceRecord>>(
      `${BASE}/terminals/register`,
      {
        method: 'POST',
        headers,
        body: input,
      },
    ),
  )
}

export function queryRlmGraph<T = unknown>(
  operation: Record<string, unknown>,
  bounds?: {
    maxDepth?: number
    maxNodes?: number
    maxEdges?: number
    maxBytes?: number
  },
): Promise<T> {
  return theoremJson<T>(`${BASE}/rlm/query`, {
    method: 'POST',
    body: bounds ? { operation, bounds } : { operation },
  })
}

export function getInterchangeProfile(): Promise<Record<string, unknown>> {
  return theoremJson<Record<string, unknown>>(`${BASE}/interchange/profile`)
}

// ── View-model mappers ──────────────────────────────────────────────────────

export function toMarginPlacement(
  record: ChatBlockPlacementRecord,
  blocksById: ReadonlyMap<string, ResponseBlock>,
  destinationTitle: string,
): MarginPlacement {
  const found = blocksById.get(record.blockId)
  const block =
    found?.revisionId === record.revisionId &&
    found.messageId === record.sourceMessageId
      ? found
      : undefined
  const resourceFallback =
    record.selectionSnapshot?.excerpt ||
    record.selectionSnapshot?.title ||
    record.selectionSnapshot?.label ||
    (record.resourceLocation ? 'Pinned resource' : undefined)
  return {
    placementId: record.placementId,
    blockId: record.blockId,
    revisionId: record.revisionId,
    sourceThreadId: record.sourceThreadId,
    sourceMessageId: record.sourceMessageId,
    destinationThreadId: record.threadId,
    destinationTitle,
    markdown: block?.markdown ?? resourceFallback ?? 'Pinned passage unavailable',
    kind: block?.kind ?? 'other',
    ordinal: record.ordinal,
    revision: record.revision,
    ...(record.resourceLocation
      ? { resourceLocation: record.resourceLocation }
      : {}),
    ...(record.selectionSnapshot
      ? { selectionSnapshot: record.selectionSnapshot }
      : {}),
    ...(record.linkedInstrument
      ? { linkedInstrument: record.linkedInstrument }
      : {}),
  }
}

function summarizePreviewMarkdown(markdown: string): string {
  const plain = markdown
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > 160 ? `${plain.slice(0, 157).trimEnd()}…` : plain
}

export function toBlockTraceLink(
  record: BlockTraceDestinationRecord,
  currentThreadId: string,
  blocksById?: ReadonlyMap<string, ResponseBlock>,
): BlockTraceLink {
  const block = blocksById?.get(record.blockId)
  const previewExcerpt =
    block && block.revisionId === record.revisionId
      ? summarizePreviewMarkdown(block.markdown)
      : undefined
  return {
    placementId: record.placementId,
    destinationThreadId: record.destinationThreadId,
    destinationTitle: record.destinationTitle,
    blockId: record.blockId,
    revisionId: record.revisionId,
    mountedInMargin:
      record.destinationThreadId === currentThreadId &&
      record.surface.kind === 'margin',
    ...(previewExcerpt ? { previewExcerpt } : {}),
  }
}

export function toLineageNavItem(
  step: LineageStepRecord,
  edges: readonly LineageEdgeRecord[],
  titleLookup?: (threadId: string) => string | undefined,
): LineageNavItem | undefined {
  const res = step.location.resource
  const threadId = typeof res.threadId === 'string' ? res.threadId : undefined
  if (!threadId) return undefined
  const firstAssertionId = step.paths[0]?.at(-1)
  const matchingEdge = firstAssertionId
    ? edges.find((edge) => edge.assertion.assertionId === firstAssertionId)
    : undefined
  if (!matchingEdge) return undefined
  return {
    nodeKey: step.nodeKey,
    threadId,
    title: titleLookup?.(threadId) ?? threadId,
    blockId:
      step.location.anchor?.kind === 'block'
        ? step.location.anchor.id
        : undefined,
    revisionId:
      typeof step.location.revision === 'string'
        ? step.location.revision
        : undefined,
    relation: matchingEdge.assertion.relation,
    depth: step.minDepth,
  }
}

export function toActiveParticipant(
  record: ActivityParticipantRecord,
): ActiveParticipant {
  return {
    membershipId: record.membershipId,
    participantId: record.participantId,
    displayName: record.displayName,
    modelFamily: record.modelFamily,
    modelId: record.modelId,
    state: record.state,
    audience: record.audience.kind,
    ...(record.audience.kind === 'margin_only'
      ? { placementId: record.audience.placementId }
      : {}),
  }
}

export function toExpressiveTerminalView(
  item: ThreadTerminalItem,
  currentPrincipal: string,
): ExpressiveTerminalView {
  const { presence, presentation } = item
  return {
    presenceId: presence.presenceId,
    sessionId: presence.sessionId,
    ptyId: presence.ptyId,
    cwd: presence.cwd,
    surface: presence.surface.kind,
    activeController: presence.activeController,
    currentPrincipal,
    runtimeLabel: presentation.runtimeLabel,
    runtimeIcon: presentation.runtimeIcon,
    signalLabel: presentation.signalLabel ?? undefined,
    signalIcon: presentation.signalIcon ?? undefined,
    signalId: presentation.signalId,
    tone: presentation.tone,
    persistentAttention: presentation.persistentAttention,
    shouldPulse: presentation.shouldPulse,
    accessibleLabel: presentation.accessibleLabel,
    outputTail: '',
  }
}
