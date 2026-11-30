// SOURCING: wire types copied from the work-items contract (docs/plans/work-items/CONTRACT.md, section A); the agent catalog and bulk-update types are @theoremharness/sdk's (Theorem.WorkAgent, WorkBulkSelection), no upstream component applies
//
// The shapes of /api/work/v1, plus the small request and page shapes the
// WorkSource interface needs. Nothing here is GitHub-specific except the
// optional fields the contract itself marks as such (pullRequest, repo).
import type { Theorem } from '@theoremharness/sdk'
import type { WireLocation } from '@/lib/resources/backend-http'

export type WorkStatusCategory =
  | 'triage'
  | 'backlog'
  | 'unstarted'
  | 'started'
  | 'completed'
  | 'canceled'

export type WorkStatus = {
  id: string
  name: string
  category: WorkStatusCategory
}

export type WorkActor = {
  id: string
  login?: string
  name?: string
  avatarUrl?: string
  isMe?: boolean
}

export type WorkLabel = { id: string; name: string; color?: string }

/** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
export type WorkPriority = 0 | 1 | 2 | 3 | 4

export type WorkItemKind = 'issue' | 'pull_request' | 'task'

export type WorkProvider = 'github' | 'local'

export type ReviewDecision = 'approved' | 'changes_requested' | 'review_required'
export type ChecksState = 'pending' | 'passing' | 'failing'

export type WorkPullRequest = {
  draft: boolean
  merged: boolean
  reviewDecision?: ReviewDecision
  checks?: ChecksState
  baseRef?: string
  headRef?: string
  additions?: number
  deletions?: number
}

export type WorkItem = {
  id: string
  kind: WorkItemKind
  key: string
  title: string
  bodyMarkdown?: string
  url?: string
  source: {
    provider: WorkProvider
    repo?: string
    number?: number
    nodeId?: string
  }
  status: WorkStatus
  priority: WorkPriority
  labels: WorkLabel[]
  assignees: WorkActor[]
  author?: WorkActor
  projectId?: string
  milestoneId?: string
  parentId?: string
  createdAt: string
  updatedAt: string
  closedAt?: string
  dueAt?: string
  commentCount: number
  pullRequest?: WorkPullRequest
  /** The conversation this item started, such as an investigation's agent run. */
  threadId?: string
  /** The run in that conversation. */
  runId?: string
  /**
   * What the item was made from (a message, a document passage, a record),
   * as the person could see it then. Recorded once at creation (WORK-01);
   * what it is now is asked of its owner.
   */
  origin?: WorkItemOrigin
  /** Opaque; sent as If-Match on PATCH. */
  revision: string
}

export type WorkProgress = { total: number; completed: number; started: number }

export type WorkMilestone = {
  id: string
  name: string
  targetDate?: string
  state: 'open' | 'closed'
  progress: WorkProgress
}

export type WorkProjectStatus =
  | 'planned'
  | 'active'
  | 'paused'
  | 'completed'
  | 'canceled'

export type WorkProject = {
  id: string
  name: string
  description?: string
  url?: string
  source: { provider: WorkProvider; repo?: string }
  status: WorkProjectStatus
  lead?: WorkActor
  targetDate?: string
  progress: WorkProgress
  milestones: WorkMilestone[]
  updatedAt: string
  revision: string
}

export type WorkField =
  | 'status'
  | 'statusCategory'
  | 'priority'
  | 'assignee'
  | 'author'
  | 'label'
  | 'project'
  | 'milestone'
  | 'kind'
  | 'repo'
  | 'provider'
  | 'createdAt'
  | 'updatedAt'
  | 'dueAt'
  | 'checks'
  | 'reviewDecision'
  | 'draft'
  | 'text'

export type WorkOperator =
  | 'is'
  | 'is_not'
  | 'in'
  | 'not_in'
  | 'contains'
  | 'before'
  | 'after'
  | 'is_empty'
  | 'is_not_empty'

export type WorkCondition = {
  field: WorkField
  operator: WorkOperator
  /** "me" is accepted for assignee and author. */
  value?: string | number | boolean | string[]
}

export type WorkFilter = {
  op: 'and' | 'or'
  conditions: (WorkCondition | WorkFilter)[]
}

export type WorkGroupBy =
  | 'status'
  | 'priority'
  | 'assignee'
  | 'project'
  | 'milestone'
  | 'label'
  | 'repo'
  | 'kind'
  | null

export type WorkOrderField =
  | 'updatedAt'
  | 'createdAt'
  | 'priority'
  | 'dueAt'
  | 'title'
  | 'status'

export type WorkOrderBy = { field: WorkOrderField; direction: 'asc' | 'desc' }

export type WorkViewScope = 'items' | 'inbox' | 'projects'

export type WorkView = {
  id: string
  name: string
  icon?: string
  scope: WorkViewScope
  layout: 'list' | 'board'
  filter: WorkFilter
  groupBy: WorkGroupBy
  orderBy: WorkOrderBy
  /** Which item fields a row or card shows. */
  displayFields: string[]
  /** Shipped views cannot be deleted, can be copied. */
  builtin: boolean
  revision: string
}

export type InboxReason =
  | 'assigned'
  | 'review_requested'
  | 'mentioned'
  | 'comment'
  | 'status_changed'
  | 'check_failed'
  | 'subscribed'
  | 'investigation'

export type InboxEntry = {
  id: string
  itemId: string
  reason: InboxReason
  actor?: WorkActor
  summary: string
  createdAt: string
  readAt?: string
  snoozedUntil?: string
  archivedAt?: string
  /** The conversation this entry's event started, when it started one. */
  threadId?: string
  runId?: string
  item: Pick<
    WorkItem,
    'id' | 'kind' | 'key' | 'title' | 'status' | 'priority' | 'source' | 'url'
  >
}

export type InboxState = 'unread' | 'all' | 'snoozed' | 'archived'
export type InboxAction = 'read' | 'unread' | 'snooze' | 'archive' | 'unarchive'
export type InboxBulkAction = 'read_all' | 'archive_read'

export type TimelineEventType =
  | 'created'
  | 'comment'
  | 'status'
  | 'label'
  | 'assignee'
  | 'priority'
  | 'review'
  | 'commit'
  | 'check'
  | 'reference'
  | 'milestone'
  | 'project'
  | 'agent_assigned'

export type TimelineEvent = {
  id: string
  itemId: string
  type: TimelineEventType
  actor?: WorkActor
  createdAt: string
  bodyMarkdown?: string
  /** From and to values for a change. */
  data?: Record<string, unknown>
}

/**
 * An agent an assignment can start (GET /api/work/v1/agents), as the SDK
 * types it. `operations` lists what can be done with its runs through the
 * native owners (assign, observe, cancel, outputs); one it does not list is
 * not offered. `identity` is the configured agent it runs as (AGENT-01).
 */
export type WorkAgent = Theorem.WorkAgent

/** An operation on an agent and its runs. */
export type WorkAgentOperation = Theorem.WorkAgentOperation

/** A configured agent's persistent identity and configuration revision, as the harness records it. */
export type WorkAgentIdentity = Theorem.WorkAgentIdentity

/** Whether `agent` lists `operation`. An agent that lists none supports none. */
export const agentCan = (
  agent: Pick<WorkAgent, 'operations'> | undefined,
  operation: WorkAgentOperation,
) => !!agent?.operations.includes(operation)

/**
 * POST /api/work/v1/items/:id/agent-assignments (AGENT-02). Each is one
 * operation under its Idempotency-Key: sent again it starts nothing new.
 */
export type AssignAgentInput = {
  agentId: string
  instructions?: string
  /** Stop the agent already working on the item first; never implied. */
  replaceRunning?: boolean
}

export type AgentAssignment = {
  assignmentId: string
  itemId: string
  agentId: string
  assignedBy: WorkActor
  assignedAt: string
  runId?: string
  threadId?: string
  /** The run `replaceRunning` stopped before this one started. */
  stoppedRunId?: string
}

export type AgentAssignmentResult = {
  assignment: AgentAssignment
  item: WorkItem
}

export type SyncState = {
  state: 'idle' | 'running' | 'error'
  lastSyncedAt?: string
  detail?: string
}

export type WorkConsequence = {
  id:
    | 'push_refreshes_context'
    | 'review_request_creates_inbox_entry'
    | 'failed_workflow_starts_investigation'
    | 'issue_comment_joins_task'
  enabled: boolean
}

export type WorkSettings = {
  /** The whole tracker; off hides it in the UI. */
  enabled: boolean
  github: { enabled: boolean; repos: string[] }
  consequences: WorkConsequence[]
  sync: SyncState
  revision: string
}

// Requests and pages

export type WorkQuery = {
  filter?: WorkFilter
  groupBy?: WorkGroupBy
  orderBy?: WorkOrderBy
  cursor?: string
  limit?: number
}

export type WorkGroup = { key: string; label: string; count: number }

export type WorkItemsPage = {
  items: WorkItem[]
  groups?: WorkGroup[]
  nextCursor?: string
  total: number
}

export type WorkItemDetail = { item: WorkItem; timeline: TimelineEvent[] }

export type WorkProjectDetail = {
  project: WorkProject
  statusCounts: { category: string; count: number }[]
  recent: TimelineEvent[]
}

export type WorkItemPatch = Partial<{
  title: string
  bodyMarkdown: string
  statusId: string
  priority: WorkPriority
  assignees: string[]
  labels: string[]
  projectId: string | null
  milestoneId: string | null
  dueAt: string | null
}>

/**
 * What a bulk edit acts on (POST /api/work/v1/items/bulk): the listed items,
 * each at the revision it was read at, or every item a saved view (at its
 * revision) or a filter matches when the owner runs it.
 */
export type WorkBulkSelection = Theorem.WorkBulkSelection

/** The one change a bulk edit makes to every selected item; a title or body is per item. */
export type WorkBulkPatch = Omit<WorkItemPatch, 'title' | 'bodyMarkdown'>

/** What a bulk edit did: how many the selection matched, and each item's outcome. */
export type WorkBulkAnswer = Theorem.WorkBulkUpdateAnswer

export type WorkItemOrigin = { source: WireLocation; recordedAt: string }

export type NewWorkItem = {
  title: string
  bodyMarkdown?: string
  kind?: WorkItemKind
  statusId?: string
  priority?: WorkPriority
  projectId?: string
  labels?: string[]
  assignees?: string[]
  target?: { provider: 'github'; repo: string }
  /** Make the item from this source; the server checks the person can see it. */
  source?: WireLocation
}

export type InboxPage = {
  entries: InboxEntry[]
  nextCursor?: string
  unreadCount: number
}

export type WorkFacets = {
  statuses: WorkStatus[]
  labels: WorkLabel[]
  assignees: WorkActor[]
  projects: { id: string; name: string }[]
  milestones: { id: string; name: string; projectId: string }[]
  repos: string[]
}

export type WorkEvent =
  | { type: 'work.item.upserted'; item: WorkItem }
  | { type: 'work.item.deleted'; id: string }
  | { type: 'work.inbox.upserted'; entry: InboxEntry; unreadCount: number }
  | { type: 'work.project.upserted'; project: WorkProject }
  | { type: 'work.sync'; sync: SyncState }

export const WORK_EVENT_TYPES: ReadonlyArray<WorkEvent['type']> = [
  'work.item.upserted',
  'work.item.deleted',
  'work.inbox.upserted',
  'work.project.upserted',
  'work.sync',
]

/** The built-in view ids the contract ships. */
export const BUILTIN_VIEW_IDS = [
  'inbox',
  'my-issues',
  'active',
  'high-priority',
  'review-requests',
  'all-issues',
  'board',
] as const

export const EMPTY_FILTER: WorkFilter = { op: 'and', conditions: [] }
