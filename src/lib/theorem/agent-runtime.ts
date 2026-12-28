// SOURCING: @theoremharness/sdk acp client (GET /api/chat/v1/acp/agents, GET and POST /api/chat/v1/acp/sessions) and the SendMessage `acpBinding`; zustand with persist and @tanstack/react-query, in the shape of ./organization-agents' useChosenAgent; lib/theorem/client's mutate (CSRF and idempotency headers).
// Which runtime a conversation's turns run on: Theorem (the default, and the
// only thing that existed before), or an agent bridge (Claude Code, Codex) the
// server runs on the person's own host. This is distinct from the recipient
// (which Theorem agent is addressed): both may be set.
import { queryOptions, useQuery } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { mutate, theorem } from './client'
import type { Theorem } from './client'
import { getThreadRoster } from './xanadu'

export type AgentRuntimeId = 'claude' | 'codex'
export type RuntimeChoice = 'theorem' | AgentRuntimeId

export const RUNTIME_CHOICES: ReadonlyArray<{ id: RuntimeChoice; label: string }> = [
  { id: 'theorem', label: 'Theorem' },
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
]

export const runtimeLabel = (id: RuntimeChoice) =>
  RUNTIME_CHOICES.find((choice) => choice.id === id)?.label ?? id

/** The optional session settings a person sets for the agent; sent when a session starts. */
export type RuntimeSettings = { model?: string; effort?: string }

export type AcpSessionRole = 'foreground' | 'participant'

/** A session a turn runs in, with the workspace the server admitted it to. */
export type AcpSessionRef = { sessionId: string; workspaceId: string }

type AcpSessionItem = Theorem.AcpSession & {
  role?: AcpSessionRole
}

type Chosen = {
  runtime: RuntimeChoice
  /** The session this conversation uses for each runtime, once one exists. */
  sessions: Partial<Record<AgentRuntimeId, AcpSessionRef>>
  settings?: RuntimeSettings
  /**
   * The absolute folder its sessions run in (sent as `cwd`). Only a local host
   * accepts one, and the server refuses a path outside its allowed roots.
   * Unset: the server's own workspace for the conversation.
   */
  folder?: string
}

interface ChosenRuntimeState {
  chosen: Readonly<Record<string, Chosen>>
  /** `null` or `'theorem'` returns the conversation to Theorem. */
  choose: (conversation: string, runtime: RuntimeChoice | null) => void
  setSettings: (conversation: string, settings: RuntimeSettings | undefined, local?: string) => void
  /** Ignored once the conversation has a session: a session's folder never changes. */
  setFolder: (conversation: string, folder: string, local?: string) => void
  bindSession: (conversation: string, runtime: AgentRuntimeId, session: AcpSessionRef) => void
  adopt: (local: string, durable: string) => void
}

const hasSessions = (chosen: Chosen) => Object.keys(chosen.sessions).length > 0

export const useChosenRuntime = create<ChosenRuntimeState>()(
  persist(
    (set) => ({
      chosen: {},
      choose: (conversation, runtime) =>
        set((state) => {
          const chosen = { ...state.chosen }
          const current = chosen[conversation]
          if (!runtime || runtime === 'theorem') {
            // A session the conversation already has stays, so choosing the
            // same runtime again resumes it instead of starting another.
            if (current && hasSessions(current)) chosen[conversation] = { ...current, runtime: 'theorem' }
            else delete chosen[conversation]
          } else {
            chosen[conversation] = { sessions: {}, ...current, runtime }
          }
          return { chosen }
        }),
      setSettings: (conversation, settings, local = conversation) =>
        set((state) => {
          const key = state.chosen[conversation] ? conversation : state.chosen[local] ? local : null
          if (!key) return state
          const current = state.chosen[key]!
          return { chosen: { ...state.chosen, [key]: { ...current, settings } } }
        }),
      setFolder: (conversation, folder, local = conversation) =>
        set((state) => {
          const key = state.chosen[conversation] ? conversation : state.chosen[local] ? local : null
          if (!key) return state
          const current = state.chosen[key]!
          if (hasSessions(current)) return state
          const next = { ...current, folder: folder.trim() || undefined }
          if (!next.folder) delete next.folder
          return { chosen: { ...state.chosen, [key]: next } }
        }),
      bindSession: (conversation, runtime, session) =>
        set((state) => {
          const current = state.chosen[conversation] ?? { runtime, sessions: {} }
          return {
            chosen: {
              ...state.chosen,
              [conversation]: { ...current, sessions: { ...current.sessions, [runtime]: session } },
            },
          }
        }),
      adopt: (local, durable) =>
        set((state) => {
          const draft = state.chosen[local]
          if (local === durable || !draft) return state
          const chosen = { ...state.chosen }
          const existing = chosen[durable]
          delete chosen[local]
          chosen[durable] = { ...draft, ...existing, sessions: { ...draft.sessions, ...existing?.sessions } }
          return { chosen }
        }),
    }),
    { name: 'theorem.conversation-runtimes', partialize: ({ chosen }) => ({ chosen }) },
  ),
)

/** The stored runtime record for a conversation, falling back to its draft local key before adoption. */
export function chosenRuntimeEntry(
  state: Pick<ChosenRuntimeState, 'chosen'>,
  conversation: string,
  local = conversation,
): Chosen | undefined {
  return state.chosen[conversation] ?? state.chosen[local]
}

/** The runtime a conversation's next turn runs on; Theorem unless one was chosen. */
export function chosenRuntime(
  state: Pick<ChosenRuntimeState, 'chosen'>,
  conversation: string,
  local = conversation,
): RuntimeChoice {
  return chosenRuntimeEntry(state, conversation, local)?.runtime ?? 'theorem'
}

// ── what this host can run ──────────────────────────────────────────────────

export const acpAgentsKey = ['theorem', 'acp-agents'] as const

/** GET /acp/agents lists availability and starts nothing. */
export const acpAgentsQuery = () =>
  queryOptions({
    queryKey: acpAgentsKey,
    queryFn: ({ signal }) => theorem().acp.agents({}, { abortSignal: signal }),
    staleTime: 30_000,
  })

const REASONS: Record<string, string> = {
  provider_login_unavailable_on_host: "Sign-in isn't available on this host",
  agent_binary_unavailable: "It isn't installed on this host",
  agent_session_lost: 'Its earlier session was lost',
}

export function reasonText(code: string | undefined): string {
  return (code && REASONS[code]) || "It isn't available on this host"
}

export type Readiness =
  | { state: 'ready' }
  | { state: 'checking' }
  | { state: 'unavailable'; reason: string }

export function runtimeReadiness(
  agents: Theorem.AcpAgents | undefined,
  runtime: RuntimeChoice,
  failed = false,
): Readiness {
  if (runtime === 'theorem') return { state: 'ready' }
  if (!agents) {
    return failed
      ? { state: 'unavailable', reason: "Theorem couldn't check what this host can run" }
      : { state: 'checking' }
  }
  const agent = agents.agents.find((entry) => entry.agentId === runtime)
  if (!agent) return { state: 'unavailable', reason: "This host doesn't offer it" }
  return agent.available ? { state: 'ready' } : { state: 'unavailable', reason: reasonText(agent.unavailableReason) }
}

/**
 * The runtime for a conversation, with whether it can be sent to. The agent
 * list is read only once something other than Theorem is chosen or the picker
 * asks for it, so a Theorem conversation makes no extra request.
 */
export function useRuntimeReadiness(conversation: string, local: string, listed = false) {
  const runtime = useChosenRuntime((state) => chosenRuntime(state, conversation, local))
  const agents = useQuery({ ...acpAgentsQuery(), enabled: listed || runtime !== 'theorem' })
  return { runtime, agents: agents.data, readiness: runtimeReadiness(agents.data, runtime, agents.isError) }
}

// ── the session a turn runs in ──────────────────────────────────────────────

/** What an agent turn names: its session and the workspace that session runs in. */
export type AcpTarget = { acpBinding: Theorem.AcpBinding; workspaceId: string }

const starting = new Map<string, Promise<AcpTarget>>()

/**
 * The exact target of an agent turn: the conversation's own session, found or
 * started once. Concurrent callers for one conversation and runtime share one
 * start, so a double submit cannot create two sessions. The id is kept per
 * conversation, so a later turn (or a reload) goes to the same session; the
 * server resumes it or refuses, and never starts another silently.
 */
export function ensureAcpBinding(
  conversation: string,
  runtime: AgentRuntimeId,
  client: QueryClient | undefined,
): Promise<AcpTarget> {
  const key = JSON.stringify([conversation, runtime])
  const existing = starting.get(key)
  if (existing) return existing
  const settled = (async () => {
    const stored = useChosenRuntime.getState().chosen[conversation]?.sessions[runtime]
    if (stored) return { acpBinding: { agentId: runtime, sessionId: stored.sessionId }, workspaceId: stored.workspaceId }
    const agents = client
      ? await client.fetchQuery(acpAgentsQuery())
      : await theorem().acp.agents({})
    const ready = runtimeReadiness(agents, runtime)
    if (ready.state !== 'ready') {
      throw new Error(
        `${runtimeLabel(runtime)} can't be used: ${ready.state === 'unavailable' ? ready.reason : 'availability is unknown'}.`,
      )
    }
    // A foreground session another tab or device started for this thread is this
    // thread's; a peer's session on the thread is never adopted here.
    const { sessions } = await theorem().acp.list({})
    const candidates = (sessions as ReadonlyArray<AcpSessionItem>).filter(
      (session) =>
        session.threadId === conversation &&
        session.agentId === runtime &&
        session.role !== 'participant' &&
        session.available &&
        Boolean(session.workspaceId),
    )
    // An engine older than session roles lists a peer's session without one, and
    // only the roster names it. A roster that can't be read fails the send.
    const peers = candidates.some((session) => !session.role)
      ? (await getThreadRoster(conversation)).participants.map((peer) => peer.runtimeBinding?.sessionId)
      : []
    const found = candidates.find((session) => session.role === 'foreground' || !peers.includes(session.sessionId))
    const session = found ?? (await startSession(conversation, runtime))
    if (!session.workspaceId) throw new Error(`${runtimeLabel(runtime)} started without a workspace, so it can't run.`)
    const ref = { sessionId: session.sessionId, workspaceId: session.workspaceId }
    useChosenRuntime.getState().bindSession(conversation, runtime, ref)
    return { acpBinding: { agentId: runtime, sessionId: ref.sessionId }, workspaceId: ref.workspaceId }
  })().finally(() => starting.delete(key))
  starting.set(key, settled)
  return settled
}

async function startSession(conversation: string, runtime: AgentRuntimeId) {
  const { thread } = await theorem().chat.threads.get({ threadId: conversation })
  const { settings, folder } = useChosenRuntime.getState().chosen[conversation] ?? {}
  const has = settings && (settings.model || settings.effort)
  return mutate((headers) =>
    theorem().acp.start({
      ...headers,
      agentId: runtime,
      projectId: thread.projectId,
      ...(folder ? { cwd: folder } : {}),
      ...(has ? { settings } : {}),
    }),
  )
}

/**
 * Turn options for the runtime captured when the send began. Theorem adds
 * nothing and makes no request, so its sends are exactly what they were.
 */
export async function acpTurnOptions(
  conversation: string,
  runtime: RuntimeChoice,
  client: QueryClient | undefined,
): Promise<{ acpBinding?: Theorem.AcpBinding; regime?: 'acp'; workspaceId?: string }> {
  if (runtime === 'theorem') return {}
  const target = await ensureAcpBinding(conversation, runtime, client)
  return { ...target, regime: 'acp' }
}

/**
 * A session of its own for a peer the owner invites into a conversation: not
 * the session the conversation's foreground turns run in, so inviting never
 * changes where those turns go. The folder is optional and only a local host
 * accepts one. `idempotencyKey` is the key the invite dialog keeps for this
 * submission, so a repeat of the submission reuses the session it started.
 */
export async function startPeerSession(input: {
  agentId: AgentRuntimeId
  projectId: string
  folder?: string
  idempotencyKey?: string
}): Promise<{ sessionId: string; workspaceId?: string }> {
  const folder = input.folder?.trim()
  const session = await mutate(
    (headers) => {
      const request = {
        ...headers,
        agentId: input.agentId,
        projectId: input.projectId,
        role: 'participant' as const,
        ...(folder ? { cwd: folder } : {}),
      }
      return theorem().acp.start(request)
    },
    undefined,
    undefined,
    input.idempotencyKey,
  )
  return { sessionId: session.sessionId, workspaceId: session.workspaceId }
}
