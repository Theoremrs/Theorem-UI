// SOURCING: @tanstack/react-query over lib/theorem/memory (list, sync, control, run events); zustand keeps each source's last run so its row and its side panel follow the same one
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { create } from 'zustand'
import {
  controlSource,
  listSourceAdapters,
  listSources,
  observeSourceRun,
  syncSource,
} from '@/lib/theorem/memory'
import type {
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
    queryFn: listSourceAdapters,
    retry: false,
  })

export function useSourceActions() {
  const queryClient = useQueryClient()
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: SOURCES_KEY })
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
    if (completed)
      void queryClient.invalidateQueries({ queryKey: SOURCES_KEY })
  }, [completed, queryClient])
  return run
}
