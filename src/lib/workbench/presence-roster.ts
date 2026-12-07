// SOURCING: hand-roll over records other owners keep: the organization's agents and their profiles (lib/theorem/organization-agents, `representation.kind` from lib/theorem/agent-profile), the agent each conversation addresses (the person's choice in `useChosenAgent`), the resource each pane is bound to (the core's layout geometry) and a conversation's running state as the organization read reports it. Which representations inhabit a workspace, anchored where (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §6.2, §7.3, §7.5).
//
// An agent is related to a pane only through a binding someone recorded: a
// conversation panel shows a conversation, and that conversation addresses the
// agent the person chose for it (else the organization's primary agent). A
// terminal is not an agent's: an uninstrumented terminal stays a terminal, and
// nothing here reads its output, title or colours. A state is shown only when
// its owner reports it; nothing is inferred.
import type { RepresentationKind } from '@/lib/theorem/agent-profile'
import type { Execution } from './activity/projection'

/** One of the organization's agents, as its profile presents it. */
export type RosterAgent = {
  agentId: string
  name: string
  primary: boolean
  representation: { kind: RepresentationKind; reference?: string | null }
}

/** A pane as the layout geometry names it. */
export type RosterPane = {
  focused: boolean
  panel: {
    id: string
    kind: string
    resource?: { type: string; thread?: string }
  } | null
}

export type RosterInputs = {
  /** The organization's agents when its record is served; absent, Theo alone. */
  agents?: readonly RosterAgent[]
  /** The agent the person chose for a conversation, or null for the primary. */
  recipientOf: (conversation: string) => string | null
  /** A conversation's state as its owner reports it, if it reports one. */
  executionOf?: (conversation: string) => Execution | undefined
  panes: readonly RosterPane[]
}

/** An agent's embodiment in this workspace (Representation ID in §7.3). */
export type Representation = {
  /** `representation:<agent>`: stable while the agent is. */
  id: string
  agentId: string
  name: string
  kind: RepresentationKind
  /** What a character is drawn from, as the profile names it. */
  reference?: string
  /** Theo's one expressive face carries this representation. */
  face: boolean
  /** The key its presence mode is kept under (lib/workbench/presence-preference). */
  preference: string
  /** The panes showing this agent's conversations, by panel id. */
  surfaces: string[]
  /** The surface it keeps near: the focused one, else the first. */
  anchor?: string
  /** What its conversations' owner reports: running, waiting; absent when nothing says. */
  execution?: Execution
}

/** The one id an agent's representation has, whichever surface it is on (./presence-session moves a session without changing it). */
export const representationId = (agentId: string) => `representation:${agentId}`

/** The primary agent's presence key: the one Theo's mode was always kept under. */
export const THEO_PREFERENCE = 'theo'

const CONVERSATION_KINDS = new Set(['theo', 'side-chat'])

const THEO: RosterAgent = {
  agentId: 'theo',
  name: 'Theo',
  primary: true,
  representation: { kind: 'theo' },
}

/** Ranks the states so an agent with several conversations shows the most pressing one. */
const PRESSING: Execution[] = ['waiting', 'running', 'starting', 'queued']

/**
 * The representations in a workspace: the primary agent always (it lives
 * here), and each other agent that a pane's conversation addresses.
 */
export function presenceRoster(inputs: RosterInputs): Representation[] {
  const agents = inputs.agents?.length ? inputs.agents : [THEO]
  const primary = agents.find((a) => a.primary) ?? agents[0]!
  const byId = new Map(agents.map((a) => [a.agentId, a]))
  const found = new Map<
    string,
    {
      agent: RosterAgent
      surfaces: string[]
      focused?: string
      states: Execution[]
    }
  >()
  const entry = (agent: RosterAgent) => {
    let held = found.get(agent.agentId)
    if (!held) {
      held = { agent, surfaces: [], states: [] }
      found.set(agent.agentId, held)
    }
    return held
  }
  entry(primary)
  for (const pane of inputs.panes) {
    const panel = pane.panel
    if (!panel || !CONVERSATION_KINDS.has(panel.kind)) continue
    const thread =
      panel.resource?.type === 'conversation'
        ? panel.resource.thread
        : undefined
    // A conversation panel with no conversation yet speaks to the primary agent.
    const chosen = thread ? inputs.recipientOf(thread) : null
    // A choice of an agent the roster no longer has is not an agent here.
    const agent = chosen ? byId.get(chosen) : primary
    if (!agent) continue
    const held = entry(agent)
    held.surfaces.push(panel.id)
    if (pane.focused) held.focused = panel.id
    const state = thread ? inputs.executionOf?.(thread) : undefined
    if (state) held.states.push(state)
  }
  let faced = false
  return [...found.values()].map(({ agent, surfaces, focused, states }) => {
    // One face exists; it is Theo's, the primary agent's, while its profile keeps it.
    const face = !faced && agent.primary && agent.representation.kind === 'theo'
    faced ||= face
    const execution = PRESSING.find((s) => states.includes(s))
    const reference = agent.representation.reference ?? undefined
    return {
      id: representationId(agent.agentId),
      agentId: agent.agentId,
      name: agent.name,
      kind: agent.representation.kind,
      ...(reference ? { reference } : {}),
      face,
      preference: agent.primary ? THEO_PREFERENCE : agent.agentId,
      surfaces,
      ...((focused ?? surfaces[0]) ? { anchor: focused ?? surfaces[0] } : {}),
      ...(execution ? { execution } : {}),
    }
  })
}

/** A character's picture, only from an address the page may load as an image. */
export function characterSource(reference: string | undefined) {
  if (!reference) return undefined
  try {
    const url = new URL(reference)
    return url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}
