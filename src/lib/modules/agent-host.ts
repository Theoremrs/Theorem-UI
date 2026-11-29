// SOURCING: the Work owner's agent catalog and assignments (components/work/api listAgents, readItem
// and assignAgent: GET /api/work/v1/agents, POST /api/work/v1/items/:id/agent-assignments with the
// item's revision as If-Match), the run owner's snapshot and cancel (@theoremharness/sdk
// chat.runs.get and chat.runs.cancel through lib/theorem/client) and the reference contract
// (lib/resources references, incoming provenance) behind the bridge's AppAgents. The bridge checks
// every call against the scope first; this only answers an allowed call with the page's session.
import type { AgentScope } from '@/lib/agents/runtime'
import {
  agentIdentityOf,
  conversationIdentity,
  operationSupport,
  runIdentity,
  workItemIdentity,
} from '@/lib/agents/runtime'
import type { AppAgents } from '@/lib/blocks/bridge'
import type { AgentRunObservation } from '@/lib/blocks/sandbox/protocol'
import { references } from '@/lib/resources/registry'
import { mutate, theorem } from '@/lib/theorem/client'
import * as work from '@/components/work/api'

/** The parts of the Work and run owners a module host reaches; tests pass their own. */
export type AgentOwners = {
  listAgents: typeof work.listAgents
  readItem: typeof work.readItem
  assignAgent: typeof work.assignAgent
  readRun: (runId: string) => Promise<{
    runId: string
    threadId: string | null
    status: string
    terminal: boolean
  }>
  cancelRun: (runId: string, reason: string) => Promise<unknown>
  references: typeof references
}

const liveOwners = (): AgentOwners => ({
  listAgents: work.listAgents,
  readItem: work.readItem,
  assignAgent: work.assignAgent,
  readRun: (runId) => theorem().chat.runs.get({ runId, limit: 1 }),
  cancelRun: (runId, reason) =>
    mutate((headers) =>
      theorem().chat.runs.cancel({ runId, ...headers, reason }),
    ),
  references,
})

const observation = (snapshot: {
  runId: string
  threadId: string | null
  status: string
  terminal: boolean
}): AgentRunObservation => ({
  run: runIdentity(snapshot.runId),
  status: snapshot.status,
  terminal: snapshot.terminal,
  ...(snapshot.threadId && {
    conversation: conversationIdentity(snapshot.threadId),
  }),
})

/**
 * What a sandboxed module's agent calls reach: the operations and agents the
 * person granted, answered through the page's own session. Only `assign`
 * starts anything, and the Work owner deduplicates it; reading a run or its
 * conversation never creates an agent or a run.
 */
export function moduleAgents(
  scope: AgentScope,
  owners: AgentOwners = liveOwners(),
): AppAgents {
  return {
    scope,
    describe: async () => ({
      agents: (await owners.listAgents()).map(agentIdentityOf),
      operations: operationSupport(scope),
    }),
    assign: async ({ itemId, agentId, instructions, replaceRunning }) => {
      // The assignment is made against the item as it is now.
      const { item } = await owners.readItem(itemId)
      const { assignment } = await owners.assignAgent(
        itemId,
        {
          agentId,
          ...(instructions !== undefined && { instructions }),
          ...(replaceRunning !== undefined && { replaceRunning }),
        },
        item.revision,
      )
      return {
        assignmentId: assignment.assignmentId,
        agent: assignment.agentId,
        workItem: workItemIdentity(assignment.itemId),
        ...(assignment.runId && { run: runIdentity(assignment.runId) }),
        ...(assignment.threadId && {
          conversation: conversationIdentity(assignment.threadId),
        }),
        ...(assignment.stoppedRunId && {
          stoppedRun: runIdentity(assignment.stoppedRunId),
        }),
      }
    },
    observe: async (runId) => observation(await owners.readRun(runId)),
    cancel: async (runId, reason = 'Stopped by a module') => {
      await owners.cancelRun(runId, reason)
      return observation(await owners.readRun(runId))
    },
    outputs: async (runId, cursor) => {
      const page = await owners.references(
        { resource: { kind: 'run', runId }, revision: { mode: 'live' } },
        {
          direction: 'incoming',
          relationships: ['citation'],
          ...(cursor && { cursor }),
        },
      )
      if (!('occurrences' in page))
        return {
          outputs: [],
          limitations: ['What this run produced is not available here.'],
        }
      return {
        outputs: page.occurrences.map((one) => ({
          resource: one.source.resource,
          ...(one.relationType && { relationType: one.relationType }),
          ...(one.snippet && { label: one.snippet }),
        })),
        ...(page.next && { next: page.next }),
        ...(page.limitations && { limitations: page.limitations }),
      }
    },
  }
}
