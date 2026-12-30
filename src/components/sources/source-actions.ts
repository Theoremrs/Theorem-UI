// SOURCING: @tanstack/react-query over lib/theorem/memory (list, sync, control, run events); zustand keeps each source's last run so its row and its side panel follow the same one
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useSourcePairing } from '@/lib/machine/source-pairing'
import { create } from 'zustand'
import {
  controlSource,
  getSourceConnection,
  listSourceAdapters,
  listSources,
  observeSourceRun,
  syncSource,
} from '@/lib/theorem/memory'
import type {
  PairedNode,
  SourceConnectionView,
  SourceControlCommand,
  SourceListFilter,
} from '@/lib/theorem/memory'
import { isNotServed } from '@/lib/theorem/passthrough'

const SOURCES_KEY = ['theorem', 'memory', 'sources'] as const

export const useSourceRuns = create<{ runs: Record<string, string> }>(() => ({
  runs: {},
}))
export const noteRun = (sourceId: string, runId: string) =>
  useSourceRuns.setState(({ runs }) => ({
    runs: { ...runs, [sourceId]: runId },
  }))

const sourceAliases = new WeakMap<PairedNode, Map<string, string>>()

/** A browser navigation key for paired rows. Local record IDs stay at the node. */
export function sourceKey(source: SourceConnectionView): string {
  const node = source.pairedNode
  if (!node) return source.id
  let aliases = sourceAliases.get(node)
  if (!aliases) {
    aliases = new Map()
    sourceAliases.set(node, aliases)
  }
  const existing = aliases.get(source.id)
  if (existing) return existing
  const key = `paired:${crypto.randomUUID()}`
  aliases.set(source.id, key)
  return key
}

export function useSources(filter: SourceListFilter = {}) {
  const pairing = useSourcePairing()
  const hosted = useQuery({
    queryKey: [...SOURCES_KEY, filter],
    queryFn: async () => (await listSources(filter)).sources,
    retry: (count, error) => !isNotServed(error) && count < 1,
  })
  const paired = useQuery({
    queryKey: [...SOURCES_KEY, 'paired', pairing?.id, filter],
    queryFn: async () => (await listSources(filter, pairing!)).sources,
    enabled: pairing !== undefined,
    refetchInterval: 10_000,
    retry: false,
  })
  const localRows = pairing && !paired.error ? paired.data : undefined
  return {
    data: hosted.data || localRows ? [...(hosted.data ?? []), ...(localRows ?? [])] : undefined,
    error: !hosted.data && !localRows ? hosted.error : null,
    pairedError: pairing ? paired.error : null,
    isPending: hosted.isPending && (!pairing || paired.isPending),
    refetch: async () => {
      await Promise.all([hosted.refetch(), pairing ? paired.refetch() : undefined])
    },
  }
}

export const useSourceAdapters = () =>
  useQuery({
    queryKey: ['theorem', 'memory', 'source-adapters'],
    queryFn: () => listSourceAdapters(),
    retry: false,
  })

export function useSourceActions() {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: SOURCES_KEY })
  const sync = useMutation({
    mutationFn: (source: SourceConnectionView) =>
      syncSource(source.id, { expectedGrantRevision: source.grantRevision }, source.pairedNode),
    onSuccess: (res, source) => {
      noteRun(sourceKey(source), res.runId)
      void refresh()
    },
  })
  const control = useMutation({
    mutationFn: ({
      source,
      command,
      retainAllowedHistory,
    }: {
      source: SourceConnectionView
      command: SourceControlCommand
      retainAllowedHistory?: boolean
    }) =>
      controlSource(source.id, {
        command,
        ...(retainAllowedHistory !== undefined ? { retainAllowedHistory } : {}),
        basisRevision: source.grantRevision,
      }, source.pairedNode),
    onSuccess: refresh,
  })
  return { sync, control, refresh }
}

/** A source's removal, read when it is opened and again while it runs. */
export function useErasure(source: SourceConnectionView) {
  const queryClient = useQueryClient()
  const read = useQuery({
    // Under the sources' key, so a command that starts a removal reads it again.
    queryKey: [...SOURCES_KEY, 'connection', sourceKey(source)],
    queryFn: () => getSourceConnection(source.id, source.pairedNode),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.erasure?.state === 'running' ? 2_000 : false,
  })
  const state = read.data?.erasure?.state
  useEffect(() => {
    if (state === 'done')
      void queryClient.invalidateQueries({ queryKey: SOURCES_KEY })
  }, [state, queryClient])
  return {
    erasure: read.data?.erasure,
    /** The latest read failed; `erasure` is then what an earlier one said. */
    failed: read.isError,
    checking: read.isFetching,
    retry: () => void read.refetch(),
  }
}

/** The adapters a paired computer's own node answers with, if it does. */
export function usePairedAdapters(pairing: PairedNode | undefined) {
  const query = useQuery({
    queryKey: ['theorem', 'memory', 'paired-adapters', pairing?.id],
    queryFn: () => listSourceAdapters(pairing),
    enabled: Boolean(pairing),
    retry: false,
  })
  return query.isSuccess ? query.data : undefined
}

/** Follows a source's last run until its records have durable outcomes. */
export function useSourceRun(source: SourceConnectionView | undefined) {
  const queryClient = useQueryClient()
  // One started from this page is newer than the one the list was read with.
  const key = source ? sourceKey(source) : undefined
  const runId = useSourceRuns((s) => key ? s.runs[key] : undefined) ?? source?.lastRunId
  const run = useQuery({
    queryKey: ['theorem', 'memory', 'source-run', key, runId],
    queryFn: () => observeSourceRun(runId!, 0, source!.pairedNode),
    enabled: source !== undefined && runId !== undefined,
    retry: false,
    refetchInterval: (query) =>
      query.state.data && !query.state.data.completed ? 2_000 : false,
  })
  const completed = run.data?.completed === true
  useEffect(() => {
    if (completed) void queryClient.invalidateQueries({ queryKey: SOURCES_KEY })
  }, [completed, queryClient])
  return run
}
