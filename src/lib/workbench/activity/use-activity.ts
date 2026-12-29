// SOURCING: @tanstack/react-query through lib/theorem/organization (useOrganization: every thread's running state) and React's useSyncExternalStore over the workspace's lent owners (./sources). The inventory and arrangement rules are ./inventory and ./arrangement.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { workspaceIdOf } from '@/components/ide/follow'
import { bootstrap, currentSessionBootstrap, subscribeSessionOwner } from '@/lib/theorem/client'
import { theoremJson } from '@/lib/theorem/passthrough'
import { useOrganization } from '@/lib/theorem/organization'
import { workspaceHosts } from '../environment/host-owner'
import {
  readEnvironmentReadiness,
  resolveAccountScope,
  resolveAuthorityEpoch,
  workspaceScopeKey,
} from '../environment/readiness'
import { useActivityView } from './arrangement'
import { buildInventory } from './inventory'
import type {
  Completeness,
  ProjectRunRow,
  SideChatRow,
  TerminalRow,
} from './inventory'
import { activitySource, activitySources } from './sources'
import type { ActivitySource } from './sources'
import type { ActivitySource as EntrySource } from './projection'

/** Listing is observational. The compact preview can refresh less often than the drawer. */
export const LIST_INTERVAL_MS = 4_000
const COMPACT_LIST_INTERVAL_MS = 12_000

export async function readProjectRuns(projectId?: string) {
  const rows = new Map<string, ProjectRunRow>()
  const params = new URLSearchParams()
  if (projectId) params.set('projectId', projectId)
  let after: string | null = null
  do {
    if (after) params.set('after', after)
    const page = await theoremJson<{
      runs: ProjectRunRow[]
      nextCursor: string | null
      complete: boolean
    }>(`/api/chat/v1/project-runs?${params}`)
    for (const run of page.runs) rows.set(run.runId, run)
    if (!page.nextCursor)
      return { rows: [...rows.values()], complete: page.complete }
    if (after === page.nextCursor)
      throw new Error('Project run cursor did not advance.')
    after = page.nextCursor
  } while (after)
  return { rows: [...rows.values()], complete: false }
}

/**
 * The work the activity view shows for a project: the owners' listings, arranged in their stable
 * order. Project runs and registered terminals are readable with no workbench
 * mounted. Side-chat view state comes from the mounted workspace.
 */
export function useActivity(projectId: string) {
  const open = useActivityView((s) => s.open)
  const scope = useActivityView((s) => s.scope)
  const arranged = useActivityView((s) => s.arranged)
  const sync = useActivityView((s) => s.sync)
  const { data: organization, dataUpdatedAt } = useOrganization()
  const inventoryProject = scope === 'all' ? undefined : projectId
  const projectRuns = useQuery({
    queryKey: ['workbench', 'project-runs', inventoryProject ?? null],
    queryFn: () => readProjectRuns(inventoryProject),
    enabled: open,
    refetchInterval: open ? LIST_INTERVAL_MS : false,
  })
  useSyncExternalStore(
    activitySources.subscribe,
    activitySources.version,
    activitySources.version,
  )
  const source = activitySource(projectId)
  const listInterval = open ? LIST_INTERVAL_MS : COMPACT_LIST_INTERVAL_MS
  useQuery({
    queryKey: ['theorem', 'bootstrap'],
    queryFn: () => bootstrap(),
    staleTime: Infinity,
    retry: false,
    enabled: !source && Boolean(projectId),
  })
  const workspaceId = workspaceIdOf(projectId)
  const session = useSyncExternalStore(subscribeSessionOwner, currentSessionBootstrap, () => undefined)
  const hostKey = session && workspaceScopeKey({
    account: resolveAccountScope(session),
    workspaceId,
    authorityEpoch: resolveAuthorityEpoch(session),
  })
  const host = useSyncExternalStore(
    workspaceHosts.subscribe,
    () => hostKey ? workspaceHosts.stateOf(hostKey) : undefined,
    () => undefined,
  )
  // While something on this page holds the workspace, its owner says when its host may be asked.
  const hostMayBeAsked = host === undefined || host === 'up'
  const canProbeOwnerTerminals = useMemo(() => {
    if (source || !projectId || !hostMayBeAsked) return false
    if (!session) return false
    const readiness = readEnvironmentReadiness(session)
    // A server that reports readiness is asked only once its workspace host is ready. One from before
    // that report is asked, and a failure ends it.
    return readiness === undefined || readiness.status === 'ready'
  }, [
    hostMayBeAsked,
    projectId,
    session,
    source,
  ])
  const terminalsKey = useMemo(
    () => ['workbench', 'terminal-inventory', hostKey ?? null],
    [hostKey],
  )
  const ownerTerminals = useQuery({
    queryKey: terminalsKey,
    queryFn: async ({ signal }) => {
      const timeoutSignal =
        typeof AbortSignal.timeout === 'function'
          ? AbortSignal.any([signal, AbortSignal.timeout(5_000)])
          : signal
      const listed = await theoremJson<{
        sessions: {
          session: string
          name?: string
          backend: string
          state: string
          agent_input?: string
        }[]
        adoption: { state: string }
      }>(
        `/api/environment/v1/workspaces/${encodeURIComponent(workspaceId)}/terminals`,
        { signal: timeoutSignal },
      )
      return {
        rows: listed.sessions.map((row) => ({
          workspace: workspaceId,
          session: row.session,
          label:
            row.name ?? (row.backend === 'herdr' ? 'Herdr terminal' : 'Shell'),
          state: row.state,
          agentInput: row.agent_input,
        })),
        complete: listed.adoption.state === 'settled',
      }
    },
    enabled: canProbeOwnerTerminals,
    // One failed listing ends them (`B01`, `B03`, `B05`): coming back to the tab or the network, or a
    // panel mounting, does not ask again. The host coming up does, and so does opening the view.
    retry: false,
    retryOnMount: false,
    refetchOnMount: (query) => query.state.status !== 'error',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: (query) =>
      canProbeOwnerTerminals && query.state.status !== 'error'
        ? listInterval
        : false,
  })
  const client = useQueryClient()
  const { refetch: listAgain } = ownerTerminals
  useEffect(() => {
    if (!open || !canProbeOwnerTerminals) return
    if (client.getQueryState(terminalsKey)?.status !== 'error') return
    void listAgain({ cancelRefetch: false })
  }, [canProbeOwnerTerminals, client, listAgain, open, terminalsKey])
  // The listing belongs to the source that produced it. A different project's source
  // reads as unlisted until it replies.
  const [listing, setListing] = useState<{
    source: ActivitySource
    terminals?: TerminalRow[]
    sideChats?: SideChatRow[]
    at: number
  }>()

  useEffect(() => {
    if (!source) return
    let live = true
    // Reads can overlap when the host is slow; only the newest one started may land, so a late
    // reply never rolls the listing back.
    let started = 0
    let landed = 0
    let failed = false
    const read = async () => {
      const mine = ++started
      const sideChats = source.sideChats?.()
      let terminals: TerminalRow[] | undefined
      if (hostMayBeAsked && !failed) {
        try {
          terminals = await source.terminals?.()
        } catch {
          // A failed listing leaves terminals unlisted, which the inventory names as a gap. They are
          // asked for again once the host comes back up, or the view is opened or closed.
          failed = true
        }
      }
      if (!live || mine < landed) return
      landed = mine
      setListing({ source, terminals, sideChats, at: Date.now() })
    }
    void read()
    const timer = setInterval(() => void read(), listInterval)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [hostMayBeAsked, listInterval, source])

  const current = listing?.source === source ? listing : undefined
  const terminals =
    current?.terminals ??
    (!source && !ownerTerminals.isError ? ownerTerminals.data?.rows : undefined)
  const terminalReadComplete = source
    ? Boolean(current?.terminals)
    : ownerTerminals.data?.complete === true && !ownerTerminals.isError
  const sideChats = current?.sideChats
  const at = Math.max(
    current?.at ?? dataUpdatedAt,
    projectRuns.dataUpdatedAt,
    ownerTerminals.dataUpdatedAt,
  )

  const inventory = useMemo(
    () =>
      buildInventory({
        ...(organization ? { organization } : {}),
        ...(terminals ? { terminals } : {}),
        ...(sideChats ? { sideChats } : {}),
        ...(projectRuns.data
          ? { projectRuns: { ...projectRuns.data, stale: projectRuns.isError } }
          : {}),
        at,
      }),
    [
      organization,
      terminals,
      sideChats,
      at,
      projectRuns.data,
      projectRuns.isError,
    ],
  )

  // The owners this read heard from: only they can say their work left.
  const read = useMemo(() => {
    const sources = new Set<EntrySource>()
    if (organization) sources.add('thread')
    if (terminalReadComplete) sources.add('terminal')
    if (sideChats) sources.add('sideChat')
    if (projectRuns.data?.complete && !projectRuns.isError) {
      sources.add('run')
      sources.add('delegation')
    }
    return sources
  }, [
    organization,
    terminalReadComplete,
    sideChats,
    projectRuns.data,
    projectRuns.isError,
  ])

  useEffect(() => {
    sync(inventory.entries, projectId, read)
  }, [inventory, projectId, scope, sync, read])

  const completeness: Completeness = useMemo(() => {
    const gaps = [...inventory.completeness.gaps]
    if (!source)
      gaps.push('Side-chat views are listed when the workspace is open here.')
    if (terminals && !terminalReadComplete)
      gaps.push('The terminal host has not confirmed a complete listing.')
    if (scope === 'all')
      gaps.push('Terminal and side-chat listings cover the selected project.')
    return { complete: gaps.length === 0, gaps }
  }, [inventory, source, terminals, terminalReadComplete, scope])

  return {
    arranged:
      arranged?.projectId === projectId && arranged.scope === scope
        ? arranged
        : undefined,
    completeness,
    projects: organization?.projects ?? [],
    source,
  }
}
