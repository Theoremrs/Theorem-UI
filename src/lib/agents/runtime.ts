// SOURCING: none. The agent runtime contract a module reaches (spec AGENT-01, AGENT-04), as the
// sandbox protocol's frame-facing types (lib/blocks/sandbox/protocol) declare it, over the Work
// owner's agent catalog (GET /api/work/v1/agents through @theoremharness/sdk work.agents.list,
// components/work/contract WorkAgent with the operations each agent lists) and the run owner's
// snapshot. An agent, a conversation, a work item and a run stay four identities here.
import type {
  AgentIdentity,
  AgentOperation,
  AgentOperationSupport,
  ConversationIdentity,
  RunIdentity,
  WorkItemIdentity,
} from '@/lib/blocks/sandbox/protocol'
import type { WorkAgent } from '@/components/work/contract'

/** What a module may be granted: the runtime operations, and the agents an assignment may name. */
export const GRANTABLE_AGENT_OPERATIONS = [
  'assign',
  'observe',
  'cancel',
  'outputs',
] as const satisfies ReadonlyArray<AgentOperation>
export type GrantableAgentOperation =
  (typeof GRANTABLE_AGENT_OPERATIONS)[number]

/** Every operation the contract names, granted or not, so a module can see what it lacks. */
export const AGENT_OPERATIONS: ReadonlyArray<AgentOperation> = [
  ...GRANTABLE_AGENT_OPERATIONS,
  'pause',
  'resume',
]

/** A module's lent part of the runtime. Anything outside it is refused before it is reached. */
export type AgentScope = {
  operations: ReadonlyArray<GrantableAgentOperation>
  /** The catalog ids `assign` may name. */
  agents: ReadonlyArray<string>
}

/** Why the runtime cannot do an operation at all, whatever a module is granted. */
const UNSUPPORTED: Partial<Record<AgentOperation, string>> = {
  pause: 'The run owner declares no pause; a run can be observed or cancelled.',
  resume: 'The run owner declares no resume; a cancelled run is not continued.',
}

/**
 * The runtime's operations as one module may use them: unsupported, not
 * granted, or supported. Given the catalog, a granted operation that no agent
 * lists is unsupported too: the runtime offers what its agents offer.
 */
export function operationSupport(
  scope: AgentScope,
  catalog?: ReadonlyArray<WorkAgent>,
): AgentOperationSupport[] {
  return AGENT_OPERATIONS.map((operation) => {
    const unsupported = UNSUPPORTED[operation]
    if (unsupported) return { operation, supported: false, reason: unsupported }
    if (
      !(scope.operations as ReadonlyArray<AgentOperation>).includes(operation)
    )
      return {
        operation,
        supported: false,
        reason: 'This module was not allowed it.',
      }
    if (
      catalog &&
      !catalog.some((agent) =>
        (agent.operations as ReadonlyArray<AgentOperation>).includes(operation),
      )
    )
      return {
        operation,
        supported: false,
        reason: 'No agent the runtime offers lists it.',
      }
    return { operation, supported: true }
  })
}

/** A catalog entry as an agent identity: its own persistent id kept apart from the catalog id. */
export function agentIdentityOf(agent: WorkAgent): AgentIdentity {
  const identity = agent.identity
  return {
    kind: 'agent',
    id: agent.id,
    label: identity?.name || agent.label,
    available: agent.available,
    operations: [...agent.operations],
    ...(agent.unavailableReason && {
      unavailableReason: agent.unavailableReason,
    }),
    ...(identity && {
      agentId: identity.agentId,
      configurationId: identity.configurationId,
      revision: identity.revision,
      ...(identity.description && { description: identity.description }),
    }),
  }
}

export const runIdentity = (runId: string): RunIdentity => ({
  kind: 'run',
  runId,
})
export const conversationIdentity = (
  threadId: string,
): ConversationIdentity => ({ kind: 'conversation', threadId })
export const workItemIdentity = (itemId: string): WorkItemIdentity => ({
  kind: 'work-item',
  itemId,
})
