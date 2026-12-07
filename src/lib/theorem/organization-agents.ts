// SOURCING: @tanstack/react-query (reads and writes), zustand with persist (which agent the composer talks to), lib/theorem/client's mutate (CSRF and idempotency headers) over the @theoremharness/sdk organization client. Theorem's organization record owns the agents, their lineage and knowledge bindings, packages and evaluation reports (Unified Agent Experience Gates 4 and 5); this file only reads and writes them.
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { agentIdentityKey } from './agent-profile'
import type { AgentProfile } from './agent-profile'
import { mutate, theorem } from './client'
import { isNotServed } from './passthrough'

/**
 * The SDK answers with the server's JSON as sent, and its types lag the
 * organization record this module reads; the types here stay the shape
 * callers read, and this is the one cast.
 */
const wire = <T>(response: unknown) => response as T

export type RetrievalFeature =
  'lexical' | 'vector' | 'graph_traversal' | 'recency'

export interface KnowledgeBinding {
  provider?: string | null
  required?: RetrievalFeature[]
}

export type BindingResolution =
  | {
      state: 'resolved'
      provider: string
      source: 'explicit' | 'host' | 'default'
    }
  | { state: 'failed'; binding: KnowledgeBinding; reason: string }

export interface LineageEntry {
  kind: 'imported_copy' | 'copied'
  source_agent_id: string
  package_hash?: string | null
  source_organization_revision?: number | null
}

export interface OrganizationAgent {
  agent_id: string
  primary: boolean
  profile: AgentProfile | null
  lineage: LineageEntry[]
  knowledge: KnowledgeBinding
  knowledge_resolution: BindingResolution
}

export type OrganizationAgents =
  | {
      served: true
      /** Null where this Theorem's record does not name its organization. */
      organizationId: string | null
      revision: number
      multipleAgents: boolean
      agents: OrganizationAgent[]
    }
  /** This Theorem predates organization agents. */
  | { served: false }

interface OrganizationRecord {
  organization_id?: string
  revision: number
  settings?: { multiple_agents?: boolean }
  agents?: OrganizationAgent[]
}

function agentsOf(record: OrganizationRecord): OrganizationAgents {
  if (!Array.isArray(record.agents)) return { served: false }
  return {
    served: true,
    organizationId: record.organization_id ?? null,
    revision: record.revision,
    multipleAgents: Boolean(record.settings?.multiple_agents),
    agents: record.agents,
  }
}

export async function readOrganizationAgents(): Promise<OrganizationAgents> {
  let agents: OrganizationAgents
  try {
    agents = agentsOf(wire<OrganizationRecord>(await theorem().chat.organization.get()))
  } catch (error) {
    if (!isNotServed(error)) throw error
    agents = { served: false }
  }
  reconcileChosenAgent(agents)
  return agents
}

export const organizationAgentsKey = ['theorem', 'organization-agents'] as const

export const organizationAgentsQuery = () =>
  queryOptions({
    queryKey: organizationAgentsKey,
    queryFn: readOrganizationAgents,
    staleTime: 30_000,
  })

export function useOrganizationAgents() {
  return useQuery(organizationAgentsQuery())
}

/** The name a reader shows for an agent: its profile's, else the primary's default. */
export function agentName(agent: OrganizationAgent): string {
  return agent.profile?.name ?? (agent.primary ? 'Theo' : agent.agent_id)
}

/** One line on where an agent came from, or undefined for one made here. */
export function lineageLine(agent: OrganizationAgent): string | undefined {
  const entry = agent.lineage[0]
  if (!entry) return undefined
  const from = entry.kind === 'imported_copy' ? 'Imported copy of' : 'Copy of'
  return `${from} ${entry.source_agent_id}`
}

/** One line on how the agent's knowledge binding resolves on this host. */
export function resolutionLine(resolution: BindingResolution): string {
  if (resolution.state === 'failed') return resolution.reason
  const how =
    resolution.source === 'explicit'
      ? 'chosen'
      : resolution.source === 'host'
        ? 'supplied by this host'
        : 'the default'
  return `Knowledge in ${resolution.provider}, ${how}`
}

// ── which agent the composer talks to ───────────────────────────────────────

type Recipient = { agentId: string; organizationId: string | null }

interface ChosenAgentState {
  recipients: Readonly<Record<string, Recipient>>
  roster: OrganizationAgents | undefined
  choose: (agentId: string | null, conversation: string) => void
  adopt: (local: string, durable: string) => void
}

export const useChosenAgent = create<ChosenAgentState>()(
  persist(
    (set) => ({
      recipients: {},
      roster: undefined,
      choose: (agentId, conversation) => set((state) => {
        const recipients = { ...state.recipients }
        if (agentId && state.roster?.served && canChooseAgent(state, agentId)) {
          recipients[conversation] = { agentId, organizationId: state.roster.organizationId }
        } else if (!agentId) {
          delete recipients[conversation]
        }
        return { recipients }
      }),
      adopt: (local, durable) => set((state) => {
        const draft = state.recipients[local]
        if (local === durable || !draft) return state
        const recipients = { ...state.recipients }
        delete recipients[local]
        recipients[durable] ??= draft
        return { recipients }
      }),
    }),
    {
      // The old global choice has no conversation it can safely belong to.
      name: 'theorem.conversation-recipients',
      partialize: ({ recipients }) => ({ recipients }),
    },
  ),
)

export function chosenAgentId(state: ChosenAgentState, conversation: string): string | null {
  return state.recipients[conversation]?.agentId ?? null
}

export function reconcileChosenAgent(agents: OrganizationAgents) {
  useChosenAgent.setState({ roster: agents })
}

export function recipientAvailable(state: ChosenAgentState, conversation: string) {
  const binding = state.recipients[conversation]
  if (!binding) return true
  return !!(state.roster?.served && state.roster.multipleAgents &&
    state.roster.organizationId === binding.organizationId &&
    state.roster.agents.some((agent) => agent.agent_id === binding.agentId &&
      !agent.primary && agent.knowledge_resolution.state === 'resolved'))
}

export function canChooseAgent(state: ChosenAgentState, agentId: string | null) {
  return agentId === null || !!(state.roster?.served && state.roster.multipleAgents &&
    state.roster.agents.some((agent) => agent.agent_id === agentId &&
      !agent.primary && agent.knowledge_resolution.state === 'resolved'))
}

export function recipientDraftKey(conversation: string, agentId: string | null) {
  return JSON.stringify([conversation, agentId])
}

/** Capture the address before initializing a thread or awaiting another owner. */
export function agentTurnOptions(conversation: string, local = conversation): { agent?: string } {
  const state = useChosenAgent.getState()
  const binding = state.recipients[conversation] ? conversation : local
  const agentId = chosenAgentId(state, binding)
  if (!recipientAvailable(state, binding)) {
    throw new Error('This conversation’s recipient is unavailable. Choose a recipient before sending.')
  }
  return agentId ? { agent: agentId } : {}
}

// ── writes ──────────────────────────────────────────────────────────────────

type Write = { expectedRevision: number }

/** A write that returns the organization: refresh both caches from it. */
function useOrganizationWrite<TVariables extends Write>(
  run: (variables: TVariables) => Promise<OrganizationRecord>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: (record) => {
      const agents = agentsOf(record)
      reconcileChosenAgent(agents)
      client.setQueryData(organizationAgentsKey, agents)
      void client.invalidateQueries({ queryKey: agentIdentityKey })
    },
    // A refused write (above all a 409) means the cached record is behind.
    onError: () =>
      client.invalidateQueries({ queryKey: organizationAgentsKey }),
  })
}

export function useSaveOrganizationSettings() {
  return useOrganizationWrite(
    ({
      multipleAgents,
      expectedRevision,
    }: Write & { multipleAgents: boolean }) =>
      mutate(async (headers) =>
        wire<OrganizationRecord>(
          await theorem().chat.organization.saveSettings({
            ...headers,
            settings: { multiple_agents: multipleAgents },
            expected_revision: expectedRevision,
          }),
        ),
      ),
  )
}

export function useCreateAgent() {
  return useOrganizationWrite(
    ({ profile, expectedRevision }: Write & { profile: AgentProfile }) =>
      mutate(async (headers) =>
        wire<OrganizationRecord>(
          await theorem().chat.organization.createAgent({
            ...headers,
            profile,
            expected_revision: expectedRevision,
          }),
        ),
      ),
  )
}

export function useSaveAgentProfileOf() {
  return useOrganizationWrite(
    ({
      agentId,
      profile,
      expectedRevision,
    }: Write & { agentId: string; profile: AgentProfile }) =>
      mutate(async (headers) =>
        wire<OrganizationRecord>(
          await theorem().chat.organization.saveAgentProfile({
            ...headers,
            agentId,
            profile,
            expected_revision: expectedRevision,
          }),
        ),
      ),
  )
}

export function useSaveAgentKnowledge() {
  return useOrganizationWrite(
    ({
      agentId,
      knowledge,
      expectedRevision,
    }: Write & { agentId: string; knowledge: KnowledgeBinding }) =>
      mutate(async (headers) =>
        wire<OrganizationRecord>(
          await theorem().chat.organization.saveAgentKnowledge({
            ...headers,
            agentId,
            knowledge,
            expected_revision: expectedRevision,
          }),
        ),
      ),
  )
}

export function useRemoveAgent() {
  return useOrganizationWrite(
    ({ agentId, expectedRevision }: Write & { agentId: string }) =>
      mutate(async (headers) =>
        wire<OrganizationRecord>(
          await theorem().chat.organization.removeAgent({
            ...headers,
            agentId,
            expected_revision: expectedRevision,
          }),
        ),
      ),
  )
}

// ── memory, export and import ───────────────────────────────────────────────

export interface AgentMemoryEntry {
  id: string
  kind: string
  title: string
  created_at?: string
  links?: string[]
}

export function useAgentMemories(agentId: string | null) {
  return useQuery({
    queryKey: [...organizationAgentsKey, 'memories', agentId] as const,
    enabled: Boolean(agentId),
    queryFn: async () =>
      wire<{ agent_id: string; memories: AgentMemoryEntry[] }>(
        await theorem().chat.organization.listAgentMemories({
          agentId: agentId ?? '',
        }),
      ),
  })
}

/** A theorem.agent-package document. Its Rust type owns the shape. */
export interface AgentPackage {
  format: string
  mode: 'template' | 'selected_memory' | 'checkpoint'
  package_hash: string
  agent: { agent_id: string; profile?: AgentProfile | null }
  memory?: { id: string; title: string }[]
  dependencies?: {
    kind: string
    reference: string
    required: boolean
    included: boolean
  }[]
  [field: string]: unknown
}

export function exportAgent(
  agentId: string,
  memoryIds: string[],
): Promise<AgentPackage> {
  return mutate(async (headers) =>
    wire<AgentPackage>(
      await theorem().chat.organization.exportAgent({
        ...headers,
        agentId,
        mode: memoryIds.length ? 'selected_memory' : 'template',
        memory_ids: memoryIds,
      }),
    ),
  )
}

/** The file name an export downloads as. */
export function packageFileName(agentPackage: AgentPackage): string {
  const name = (agentPackage.agent.profile?.name ?? 'agent')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `${name || 'agent'}.theorem-agent.json`
}

export interface MissingBinding {
  kind: string
  reference: string
  detail: string
  blocking: boolean
}

export interface ImportCheck {
  ready: boolean
  missing: MissingBinding[]
  multiple_agents?: boolean
  mode?: string
  memories?: number
  knowledge_resolution?: BindingResolution
}

/** Read a chosen file as a package. A file that is not one is refused here. */
export function parsePackage(text: string): AgentPackage {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('That file is not JSON.')
  }
  if (
    !value ||
    typeof value !== 'object' ||
    (value as { format?: unknown }).format !== 'theorem.agent-package'
  )
    throw new Error('That file is not a Theorem agent package.')
  return value as AgentPackage
}

export function checkImport(agentPackage: AgentPackage): Promise<ImportCheck> {
  return mutate(async (headers) =>
    wire<ImportCheck>(
      await theorem().chat.organization.checkAgentImport({
        ...headers,
        package: wire(agentPackage),
      }),
    ),
  )
}

export function useImportAgent() {
  return useOrganizationWrite(
    ({
      agentPackage,
      expectedRevision,
    }: Write & { agentPackage: AgentPackage }) =>
      mutate(async (headers) =>
        wire<OrganizationRecord>(
          await theorem().chat.organization.importAgent({
            ...headers,
            package: wire(agentPackage),
            expected_revision: expectedRevision,
          }),
        ),
      ),
  )
}

// ── knowledge providers and evaluation ──────────────────────────────────────

export interface ProviderDescriptor {
  id: string
  label: string
  roles: string[]
  capabilities: {
    retrieval: RetrievalFeature[]
    mutation: boolean
    history: boolean
    export: boolean
  }
  host_supplied?: boolean
}

export function useKnowledgeProviders() {
  return useQuery({
    queryKey: [...organizationAgentsKey, 'providers'] as const,
    queryFn: async () =>
      wire<{
        providers: ProviderDescriptor[]
        host_supplied: string | null
      }>(await theorem().chat.organization.listKnowledgeProviders()),
    staleTime: 60_000,
  })
}

export interface EvaluationCandidate {
  label: string
  provider: string
  limit?: number
}

export interface EvaluationReport {
  agent_id: string
  base_organization_revision: number
  snapshot_hash: string
  snapshot_documents: number
  kind: 'storage_only' | 'configuration'
  differences: string[]
  source_unchanged: boolean
  candidates: {
    label: string
    provider: ProviderDescriptor
    limit: number
    mean_recall: number | null
    mean_latency_us: number
    documents_after: number
    queries: {
      query: string
      returned: string[]
      expected: string[]
      recall: number | null
    }[]
  }[]
}

export function runEvaluation(
  agentId: string,
  candidates: EvaluationCandidate[],
  queries: string[],
): Promise<EvaluationReport> {
  return mutate(async (headers) =>
    wire<EvaluationReport>(
      await theorem().chat.organization.evaluateKnowledge({
        ...headers,
        agentId,
        candidates,
        workload: queries.map((query) => ({ query })),
      }),
    ),
  )
}

/** Recall as a percentage, or a dash when nothing was expected. */
export function percent(value: number | null): string {
  return value === null ? '–' : `${Math.round(value * 100)}%`
}
