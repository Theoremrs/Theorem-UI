// SOURCING: lib/theorem/passthrough (theoremJson over the same-origin proxy to /api/xanadu/v1/*) and lib/theorem/client (mutate for CSRF + Idempotency-Key).
import type { ResponseBlock } from '@/components/chat/response-blocks'
import type {
  ActiveParticipant,
  BlockTraceLink,
  ExpressiveTerminalView,
  LineageNavItem,
  MarginPlacement,
} from '@/components/chat/xanadu-surface'
import { mutate } from './client'
import { isNotServed, theoremJson } from './passthrough'

const BASE = '/api/xanadu/v1'

export type PlacementSurfaceRecord =
  { kind: 'margin'; anchorMessageId?: string } | { kind: 'discussion' }

export type PlacementStateRecord =
  { status: 'active' } | { status: 'undone'; undoneAtMs: number }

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
  revision?: number | string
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
  state: 'active' | 'muted' | 'left' | 'revoked'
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

export const xanaduKeys = {
  all: ['xanadu'] as const,
  placements: (threadId: string) =>
    [...xanaduKeys.all, 'placements', threadId] as const,
  traces: (blockId: string) => [...xanaduKeys.all, 'traces', blockId] as const,
  lineage: (threadId: string, direction: 'ancestors' | 'descendants') =>
    [...xanaduKeys.all, 'lineage', threadId, direction] as const,
  roster: (threadId: string) =>
    [...xanaduKeys.all, 'roster', threadId] as const,
  terminals: (threadId: string) =>
    [...xanaduKeys.all, 'terminals', threadId] as const,
}

const enc = encodeURIComponent

export type PinnedComment = {
  annotationId: string
  author: { principalId: string; displayName?: string }
  bodies: { kind: string; text?: string }[]
  targets: { location: ResourceLocationRecord }[]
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
          { location, sourceState: { pinnedRevision: location.revision } },
        ],
        visibility: { kind: 'tenant' },
      },
    }),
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

export function moveChatBlockPlacement(
  placementId: string,
  expectedRevision: number,
  input: { newOrdinal: number; newSurface?: PlacementSurfaceRecord },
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
  state: 'active' | 'muted' | 'left' | 'revoked',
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

export type ActivityEventRecord = {
  eventId: string
  threadId: string
  activitySeq: number
  laneId?: string
  laneSeq?: number
  kind: string
  payloadDigest: string
  laneState?: 'running' | 'settled' | 'cancelled' | 'failed'
  payload?: Record<string, unknown>
  createdAtMs?: number
}

export type ActivityEventPage = {
  threadId: string
  events: ActivityEventRecord[]
  latestSeq: number
  truncated: boolean
}

export type XanaduMutationReceipt = {
  receiptId: string
  operation: string
  resourceId: string
  revision: number
  reused?: boolean
}

export function postActivityContribution(
  threadId: string,
  text: string,
  addressedParticipantId?: string,
): Promise<{
  record: Record<string, unknown>
  receipt: XanaduMutationReceipt
  event?: ActivityEventRecord
}> {
  return mutate((headers) =>
    theoremJson(`${BASE}/threads/${enc(threadId)}/contributions`, {
      method: 'POST',
      headers,
      body: {
        text,
        ...(addressedParticipantId ? { addressedParticipantId } : {}),
      },
    }),
  )
}

export function requestParticipantReply(
  threadId: string,
  membershipId: string,
  text: string,
): Promise<{
  lane: Record<string, unknown>
  message: Record<string, unknown>
  receipt: XanaduMutationReceipt
  run: { runId?: string; [key: string]: unknown }
}> {
  return mutate((headers) =>
    theoremJson(
      `${BASE}/threads/${enc(threadId)}/participants/${enc(membershipId)}/request`,
      {
        method: 'POST',
        headers,
        body: { text },
      },
    ),
  )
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
  const block = found?.revisionId === record.revisionId && found.messageId === record.sourceMessageId ? found : undefined
  return {
    placementId: record.placementId,
    blockId: record.blockId,
    revisionId: record.revisionId,
    sourceThreadId: record.sourceThreadId,
    sourceMessageId: record.sourceMessageId,
    destinationThreadId: record.threadId,
    destinationTitle,
    markdown: block?.markdown ?? 'Pinned passage unavailable',
    kind: block?.kind ?? 'other',
    ordinal: record.ordinal,
    revision: record.revision,
  }
}

export function toBlockTraceLink(
  record: BlockTraceDestinationRecord,
  currentThreadId: string,
): BlockTraceLink {
  return {
    placementId: record.placementId,
    destinationThreadId: record.destinationThreadId,
    destinationTitle: record.destinationTitle,
    blockId: record.blockId,
    revisionId: record.revisionId,
    mountedInMargin:
      record.destinationThreadId === currentThreadId &&
      record.surface.kind === 'margin',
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
