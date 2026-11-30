// SOURCING: the Work owner's agent catalog and assignments (./source listAgents, @theoremharness/sdk work.agents.list with each agent's `operations`, and assignAgent, POST /api/work/v1/items/:id/agent-assignments) and the run owner's snapshot and cancel (@theoremharness/sdk chat.runs.get and chat.runs.cancel through lib/theorem/client); the picker is ./pickers' OptionPicker. A run is only ever started by the person's choice here, and the Work owner deduplicates it
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { describeError, hasStatus, mutate, theorem } from '@/lib/theorem/client'
import { agentIdentityOf } from '@/lib/agents/runtime'
import { agentCan } from './contract'
import type {
  AssignAgentInput,
  TimelineEvent,
  WorkAgent,
  WorkAgentOperation,
  WorkItem,
} from './contract'
import { ThreadLink } from './marks'
import { OptionPicker } from './pickers'
import { useAssignAgent, useWorkAgents, useWorkItem } from './queries'
import { useWorkSource } from './source'

/**
 * An agent as the picker offers it: its configured name and the configuration
 * revision an assignment will run, so two revisions of one agent stay apart
 * (AGENT-01). An entry with no configured identity shows its catalog label.
 */
export function agentChoiceLabel(agent: WorkAgent): string {
  const identity = agentIdentityOf(agent)
  return identity.revision
    ? `${identity.label} (revision ${identity.revision})`
    : identity.label
}

/** What a run is doing, from its owner's snapshot. */
export function runPhase(snapshot: { status: string; terminal: boolean }) {
  if (!snapshot.terminal) return 'Working'
  if (snapshot.status === 'cancelled') return 'Stopped'
  if (snapshot.status === 'failed') return 'Failed'
  return 'Finished'
}

/** The refusal that means an agent is still working on the item. */
const stillRunning = (error: unknown) =>
  hasStatus(error, 409) &&
  (error as { body?: { code?: unknown } }).body?.code === 'work_agent_running'

/**
 * The catalog agent an item's run belongs to: the one the assignment that
 * started it names. Undefined when no assignment names the run (a run the
 * item's own conversation started); `null` while that is not known yet.
 */
export function runAgentId(
  item: Pick<WorkItem, 'runId'>,
  timeline: readonly TimelineEvent[] | undefined,
): string | undefined | null {
  if (!item.runId) return undefined
  if (!timeline) return null
  const assigned = timeline.findLast(
    (event) =>
      event.type === 'agent_assigned' && event.data?.runId === item.runId,
  )
  const agentId = assigned?.data?.agentId
  return typeof agentId === 'string' ? agentId : undefined
}

/**
 * Whether the run's agent lists `operation`. A run no assignment started is
 * the run owner's own and keeps its observe and cancel; an agent's run gets
 * only what that agent lists, and nothing while the catalog is not read.
 */
function runAllows(
  agentId: string | undefined | null,
  catalog: WorkAgent[] | undefined,
  operation: WorkAgentOperation,
): boolean | undefined {
  if (agentId === undefined) return true
  if (agentId === null || !catalog) return undefined
  return agentCan(
    catalog.find((agent) => agent.id === agentId),
    operation,
  )
}

function useRun(runId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['theorem', 'chat', 'run', runId],
    queryFn: () => theorem().chat.runs.get({ runId: runId!, limit: 1 }),
    enabled: !!runId && enabled,
    // A live run is read again until it ends; reading never starts or stops it.
    refetchInterval: (query) =>
      query.state.data?.terminal === false ? 3000 : false,
  })
}

/**
 * The agent working on an item: the linked run's state with a Stop the run
 * owner honours, and an assignment that starts one. Leaving the item never
 * stops the run (AGENT-03); a second assignment while one works says so and
 * stops it only when the person asks (AGENT-02). Each action is offered only
 * where the agent lists its operation: the picker holds the agents that list
 * `assign`, and a run started by an assignment shows its state for `observe`
 * and a Stop for `cancel` of the agent the assignment named.
 */
export function AgentRow({ item }: { item: WorkItem }) {
  const source = useWorkSource()
  const agents = useWorkAgents()
  const assign = useAssignAgent(item.id)
  // The item's history names the agent each assignment started; the detail
  // around this row has already read it.
  const detail = useWorkItem(item.id)
  const owner = runAgentId(item, detail.data?.timeline)
  const canObserve = runAllows(owner, agents.data, 'observe')
  const canCancel = runAllows(owner, agents.data, 'cancel')
  const run = useRun(item.runId, canObserve === true)
  const [anchor, setAnchor] = useState<Element | null>(null)
  const [blocked, setBlocked] = useState<AssignAgentInput>()
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string>()

  const canAssign = !!source.assignAgent && !!source.listAgents
  if (!item.runId && !canAssign) return null
  const live = run.data?.terminal === false
  // Without observe, nothing says the run ended, so a listed cancel stays offered.
  const stoppable =
    !!item.runId && canCancel === true && (canObserve === true ? live : true)

  const send = (input: AssignAgentInput) => {
    setError(undefined)
    setBlocked(undefined)
    assign.mutate(
      { input, revision: item.revision },
      {
        onError: (failure) =>
          stillRunning(failure)
            ? setBlocked(input)
            : setError(describeError(failure)),
      },
    )
  }

  const stop = async () => {
    if (!item.runId) return
    setStopping(true)
    setError(undefined)
    try {
      await mutate((headers) =>
        theorem().chat.runs.cancel({
          runId: item.runId!,
          ...headers,
          reason: 'Stopped from its Work item',
        }),
      )
      await run.refetch()
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setStopping(false)
    }
  }

  const available = (agents.data ?? []).filter(
    (agent) => agent.available && agentCan(agent, 'assign'),
  )
  const phase =
    canObserve === false
      ? 'State not shown'
      : run.data
        ? runPhase(run.data)
        : run.isError ||
            (canObserve === undefined && (agents.isError || detail.isError))
          ? 'Unknown'
          : '…'
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {item.runId && (
          <span
            className="inline-flex items-center gap-1 px-1.5 text-sm text-ink-muted"
            title={
              canObserve === false
                ? 'The agent this run belongs to does not offer observing its runs.'
                : undefined
            }
          >
            {phase}
          </span>
        )}
        {item.threadId && (
          <ThreadLink
            threadId={item.threadId}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-sm text-link hover:bg-hover"
          >
            <Icon.Conversation className="size-3.5 shrink-0" />
            <span>Open</span>
          </ThreadLink>
        )}
        {stoppable && (
          <Button
            size="sm"
            variant="ghost"
            disabled={stopping}
            onClick={() => void stop()}
          >
            Stop
          </Button>
        )}
        {canAssign && (
          <Button
            size="sm"
            variant="ghost"
            disabled={assign.isPending || !available.length}
            title={
              agents.data && !available.length
                ? 'No agent here can be assigned.'
                : undefined
            }
            onClick={(event) => setAnchor(event.currentTarget)}
          >
            {item.runId ? 'Assign again' : 'Assign agent'}
          </Button>
        )}
      </div>
      {blocked && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-1 px-1.5 text-sm text-ink-muted"
        >
          <span>An agent is still working on this.</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => send({ ...blocked, replaceRunning: true })}
          >
            Stop it and assign
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setBlocked(undefined)}
          >
            Keep it
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="px-1.5 text-sm text-error-ink">
          {error}
        </p>
      )}
      <OptionPicker
        anchor={anchor}
        onClose={() => setAnchor(null)}
        options={available.map((agent) => ({
          value: agent.id,
          label: agentChoiceLabel(agent),
        }))}
        chosen={[]}
        placeholder="Assign an agent..."
        onChoose={(agentId) => {
          setAnchor(null)
          if (agentId) send({ agentId })
        }}
      />
    </div>
  )
}
