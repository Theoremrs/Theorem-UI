// SOURCING: @tanstack/react-query over lib/theorem/memory (list, sync, control, run events); zustand keeps each source's last run so its row and its side panel follow the same one
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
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

export const useSources = (filter: SourceListFilter = {}) =>
  useQuery({
    queryKey: [...SOURCES_KEY, filter],
    queryFn: async () => (await listSources(filter)).sources,
    retry: (count, error) => !isNotServed(error) && count < 1,
  })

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
      syncSource(source.id, { expectedGrantRevision: source.grantRevision }),
    onSuccess: (res, source) => {
      noteRun(source.id, res.runId)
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
      }),
    onSuccess: refresh,
  })
  return { sync, control, refresh }
}

/** A source's removal, read when it is opened and again while it runs. */
export function useErasure(sourceId: string) {
  const queryClient = useQueryClient()
  const read = useQuery({
    // Under the sources' key, so a command that starts a removal reads it again.
    queryKey: [...SOURCES_KEY, 'connection', sourceId],
    queryFn: () => getSourceConnection(sourceId),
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
  return useQuery({
    queryKey: ['theorem', 'memory', 'paired-adapters', pairing?.url],
    queryFn: () => listSourceAdapters(pairing),
    enabled: Boolean(pairing),
    retry: false,
  }).data
}

/** Follows a source's last run until its records have durable outcomes. */
export function useSourceRun(sourceId: string, lastRunId?: string) {
  const queryClient = useQueryClient()
  // One started from this page is newer than the one the list was read with.
  const runId = useSourceRuns((s) => s.runs[sourceId]) ?? lastRunId
  const run = useQuery({
    queryKey: ['theorem', 'memory', 'source-run', runId],
    queryFn: () => observeSourceRun(runId!, 0),
    enabled: runId !== undefined,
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
