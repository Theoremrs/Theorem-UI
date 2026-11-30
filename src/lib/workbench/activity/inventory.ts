import type { OrganizationRead } from '@/lib/theorem/organization'
import type { ActivityEntry, Execution } from './projection'
import { keyOf } from './projection'

/** A terminal session as its host lists it. A raw terminal is not an agent (ID-01). */
export interface TerminalRow {
  workspace: string
  session: string
  label: string
  /** The host's own word: running, exited, and so on. */
  state?: string
  agentInput?: string
  exitCode?: number | null
  /** The run that acted here last, where the page recorded one. */
  runId?: string
}

/** A side chat this session knows of: open, or closed with its thread kept to reopen. */
export interface SideChatRow {
  conversationId: string
  threadId?: string
  running?: boolean
  detached?: boolean
}

/** What a side chat closed here, with its thread kept, says about itself. */
const DETACHED_SIDE_CHAT = 'Closed view. The stored thread can reopen.'

/** A delegated specialist run the page follows. */
export interface DelegationRow {
  runId: string
  parentRunId?: string
  label: string
  execution: Execution
}

/** What the inventory covers, and what it cannot. */
export interface Completeness {
  /** Every source read in full. False while any part is partial or missing. */
  complete: boolean
  /** In words, each part the inventory could not cover; empty when complete. */
  gaps: string[]
}

export interface Inventory {
  entries: ActivityEntry[]
  completeness: Completeness
}

export interface ProjectRunRow {
  runId: string
  projectId: string
  threadId: string | null
  parentRunId: string | null
  label: string
  status: string
}

function runExecution(status: string): Execution {
  switch (status) {
    case 'created':
      return 'queued'
    case 'closed':
      return 'succeeded'
    case 'failed':
      return 'failed'
    case 'cancelled':
      return 'cancelled'
    case 'running':
    case 'agent_acting':
    case 'validating':
      return 'running'
    case 'observed':
    case 'resolved':
    case 'profile_selected':
    case 'domain_resolved':
    case 'toolkit_compiled':
    case 'toolpack_compiled':
    case 'maps_loaded':
    case 'context_planned':
    case 'context_packed':
    case 'context_compiled':
    case 'context_injected':
      return 'starting'
    case 'needs_review':
    case 'review_queued':
      return 'waiting'
    case 'outcome_recorded':
    case 'learning_proposed':
    case 'memory_patched':
    case 'maps_updated':
    case 'federation_signal_prepared':
      return 'running'
    default:
      return 'unknown'
  }
}

export interface InventoryInputs {
  /** The organization read, when it has loaded. */
  organization?: OrganizationRead
  /** Terminal sessions per workspace the host has listed; a workspace not listed is not known. */
  terminals?: TerminalRow[]
  sideChats?: SideChatRow[]
  delegations?: DelegationRow[]
  projectRuns?: { rows: ProjectRunRow[]; complete: boolean; stale: boolean }
  /** When these were read, in ms. */
  at: number
}

/** Each row uses the identity and observation from the owner that listed it. */
export function buildInventory(inputs: InventoryInputs): Inventory {
  const gaps: string[] = []
  if (!inputs.projectRuns) gaps.push('Project runs have not been listed.')
  else if (inputs.projectRuns.stale)
    gaps.push('Project run inventory could not refresh.')
  else if (!inputs.projectRuns.complete)
    gaps.push('Earlier pages of project runs are still loading.')
  const entries: ActivityEntry[] = []
  const entry = (
    e: Omit<
      ActivityEntry,
      'key' | 'observation' | 'observedAt' | 'epoch' | 'seq'
    >,
  ): ActivityEntry => ({
    ...e,
    key: keyOf(e.source, e.resource),
    observation: 'current',
    observedAt: inputs.at,
    epoch: 0,
    seq: 0,
  })

  const org = inputs.organization
  if (!org) gaps.push('Threads have not loaded.')
  else {
    if (!org.complete) gaps.push('Only the first page of threads was read.')
    for (const thread of org.threads) {
      const reasons = thread.attention.reasons
      const failed = reasons.find((r) => r.kind === 'failed')
      const review = reasons.find((r) => r.kind === 'review')
      const approval = reasons.find((r) => r.kind === 'approval')
      const pending = reasons.find((r) => r.kind === 'pending_turn')
      // What the thread waits on comes first: a run held at an approval is running, but it is
      // the person it waits for.
      const waiting = approval
        ? { for: 'approval' as const, ref: approval.approvalId }
        : review
          ? { for: 'approval' as const, ref: review.reviewId }
          : undefined
      const execution: Execution = waiting
        ? 'waiting'
        : thread.attention.running
          ? 'running'
          : pending
            ? 'queued'
            : failed
              ? 'failed'
              : 'unknown'
      // A thread with no run, no queued turn and no failure is at rest; it is not unfinished work.
      if (execution === 'unknown') continue
      // The project it opens under, as organization's primaryProjectId picks it: pinned first, then oldest.
      const [primary] = [...thread.memberships].sort(
        (a, b) => Number(b.pinned) - Number(a.pinned) || a.atMs - b.atMs,
      )
      const projects = [
        ...new Set([
          thread.homeProjectId,
          ...thread.memberships.map((m) => m.projectId),
        ]),
      ]
      // The active run is the thread's own word; a failed or approval reason names an earlier one
      // only when no run is active.
      const runId = thread.attention.runId ?? approval?.runId ?? failed?.runId
      entries.push(
        entry({
          source: 'thread',
          resource: thread.threadId,
          label: thread.title || 'New chat',
          execution,
          projectId: primary?.projectId ?? thread.homeProjectId,
          projects,
          ...(waiting ? { waiting } : {}),
          ...(runId ? { runId } : {}),
        }),
      )
    }
  }

  if (!inputs.terminals) gaps.push('Terminal sessions have not been listed.')
  for (const row of inputs.terminals ?? []) {
    // Only a session the host says is running is live; exited, lost or any other word is not.
    const live =
      row.state === 'running' ||
      (row.state === undefined && row.exitCode == null)
    const detail =
      row.exitCode != null
        ? `Program exited with code ${row.exitCode}`
        : row.state === 'exited'
          ? 'Program exited'
          : row.state === 'lost'
            ? 'The host lost this terminal'
            : !live && row.state
              ? `The host reports it ${row.state}`
              : row.agentInput === 'human'
                ? 'Agent input stopped until hand-back'
                : row.agentInput === 'agent'
                  ? 'Agent input claimed'
                  : undefined
    entries.push({
      ...entry({
        source: 'terminal',
        resource: `${row.workspace}/${row.session}`,
        label: shownText(row.label) || 'Terminal',
        // A program's exit says how the program ended, not whether an agent's assignment did.
        execution: live ? 'running' : 'unknown',
        reported: true,
        ...(detail ? { detail } : {}),
        ...(row.runId ? { runId: row.runId } : {}),
      }),
      // A session the host lost, or calls by a word the page does not know, is not current.
      ...(!live &&
      row.exitCode == null &&
      row.state !== 'exited' &&
      row.state !== 'killed'
        ? { observation: 'stale' as const }
        : {}),
    })
  }

  const listedThreads = new Set(
    entries.filter((e) => e.source === 'thread').map((e) => e.resource),
  )
  for (const chat of inputs.sideChats ?? []) {
    // An open chat at rest is shown only when its thread has work the organization lists.
    if (
      !chat.running &&
      !chat.detached &&
      !(chat.threadId && listedThreads.has(chat.threadId))
    )
      continue
    entries.push(
      entry({
        source: 'sideChat',
        resource: chat.threadId ?? chat.conversationId,
        label: 'Side chat',
        execution: chat.running ? 'running' : 'unknown',
        ...(chat.detached ? { detail: DETACHED_SIDE_CHAT } : {}),
      }),
    )
  }

  const activeRuns = new Set(
    entries.filter((e) => e.source === 'thread').map((e) => e.runId),
  )
  for (const run of inputs.projectRuns?.rows ?? []) {
    if (!run.parentRunId && activeRuns.has(run.runId)) continue
    entries.push({
      ...entry({
        source: run.parentRunId ? 'delegation' : 'run',
        resource: run.runId,
        ...(run.threadId ? { threadId: run.threadId } : {}),
        label: shownText(run.label) || 'Theorem run',
        execution: runExecution(run.status),
        projectId: run.projectId,
        projects: [run.projectId],
        runId: run.runId,
        ...(run.parentRunId ? { parentRunId: run.parentRunId } : {}),
      }),
      ...(inputs.projectRuns?.stale ? { observation: 'stale' as const } : {}),
    })
  }
  for (const run of inputs.delegations ?? [])
    entries.push(
      entry({
        source: 'delegation',
        resource: run.runId,
        label: run.label,
        execution: run.execution,
        runId: run.runId,
        ...(run.parentRunId ? { parentRunId: run.parentRunId } : {}),
      }),
    )

  // A side chat this session knows of keeps one row, under its own key, whether or not its thread
  // is listed: the thread's row folds into it, giving it the owner's state, and the row keeps what
  // opening a side chat needs (the workspace reveal, the reopen note). A thread that finishes
  // therefore never trades its key for another one.
  const seen = new Set<string>()
  const threadRows = new Map(
    entries.filter((e) => e.source === 'thread').map((e) => [e.resource, e]),
  )
  const sideChatThreads = new Set(
    (inputs.sideChats ?? []).flatMap((chat) =>
      chat.threadId ? [chat.threadId] : [],
    ),
  )
  const unique = entries.flatMap((e) => {
    if (e.source === 'thread' && sideChatThreads.has(e.resource)) return []
    if (seen.has(e.key)) return []
    seen.add(e.key)
    const thread =
      e.source === 'sideChat' ? threadRows.get(e.resource) : undefined
    return thread
      ? [
          {
            ...e,
            label: thread.label,
            execution: thread.execution,
            ...(thread.waiting ? { waiting: thread.waiting } : {}),
            ...(thread.runId ? { runId: thread.runId } : {}),
            ...(e.detail
              ? {}
              : { detail: 'A side chat open in the workspace' }),
          },
        ]
      : [e]
  })
  return {
    entries: unique,
    completeness: { complete: gaps.length === 0, gaps },
  }
}

/**
 * A program names its own terminal, so its label is untrusted text shown
 * outside the terminal grid. Control characters and invisible direction or
 * formatting marks are removed, as Rex's Program Status Protocol asks of
 * anything a terminal shows from a program's report.
 */
export function shownText(text: string): string {
  return Array.from(text)
    .filter((char) => !hidden(char.codePointAt(0) ?? 0))
    .join('')
    .trim()
}

function hidden(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2069) ||
    code === 0xfeff
  )
}
