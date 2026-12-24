// SOURCING: @tanstack/react-query for what is read; lib/program's own start,
// follow and receipt calls for a run, so an interface's run is the same durable
// run the graph's surface starts, under one idempotency key and invocation id.
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { loadProgram, loadRunReceipt, programKeys } from '@/lib/program/api'
import type { LoadedProgram } from '@/lib/program/api'
import { isFailedRun } from '@/lib/program/media-contracts'
import { followRunEvents, startDetachedRun } from '@/lib/program/run'
import type { Control } from '@/lib/studio/contract'
import { bindingProblems } from '@/lib/studio/expose'
import { createRunner } from '@/lib/studio/runner'
import type { RunPort, Runner } from '@/lib/studio/runner'
import { interfaceStore } from '@/lib/studio/store'
import type { InterfaceStore } from '@/lib/studio/store'
import { describeError } from '@/lib/theorem/client'

/** Theorem's interfaces, and in a test the ones it gives. */
export const studioInterfaces: { current: InterfaceStore } = {
  current: interfaceStore(),
}

export const studioKeys = {
  head: (id: string) => ['studio', 'head', id] as const,
  record: (digest: string) => ['studio', 'record', digest] as const,
}

/** The interface a graph's own panel edits: one per saved graph, by its record. */
export async function programInterfaceId(record: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(record))
  return [...new Uint8Array(bytes)]
    .slice(0, 16)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/** A saved record never changes, so it is read once. */
export const useStoredInterface = (digest: string | undefined) =>
  useQuery({
    queryKey: studioKeys.record(digest ?? ''),
    queryFn: () => studioInterfaces.current.read(digest!),
    enabled: digest !== undefined,
    staleTime: Infinity,
  })

export const useBoundProgram = (record: string | undefined) =>
  useQuery({
    queryKey: programKeys.load(record ?? ''),
    queryFn: () => loadProgram(record!),
    enabled: record !== undefined,
  })

type Saved = Pick<LoadedProgram, 'program' | 'node_id' | 'content_id'>

const programPort = (saved: () => Saved | undefined): RunPort => {
  const said = new Map<string, string>()
  return {
    start: async (options) => {
      const held = saved()
      if (!held) throw new Error('The graph is not open yet.')
      return startDetachedRun(held.program, {}, { ...options }, held.node_id)
    },
    settled: async (runId, signal) => {
      const settlement = await followRunEvents(runId, signal, (event) => {
        if ((event.kind === 'node_error' || event.kind === 'node_refused') && event.message)
          said.set(runId, `${event.node_id}: ${event.message}`)
      })
      return isFailedRun(settlement?.status)
        ? { failure: said.get(runId) ?? settlement?.message ?? 'The run did not finish.' }
        : {}
    },
    receipt: loadRunReceipt,
  }
}

/** A runner that reads whatever controls and graph it was last given. */
function connected(controls: ReadonlyArray<Control>, saved: Saved | undefined) {
  let now = { controls, saved }
  const runner = createRunner(() => now.controls, programPort(() => now.saved))
  return {
    runner,
    follow: (next: typeof now) => {
      const before = now.controls
      now = next
      if (before !== next.controls) runner.adopt()
    },
  }
}

/**
 * One runner for one placed interface, for as long as it is mounted. What it
 * is bound to can be restyled or rebound under it: values, results and a run in
 * progress stay.
 */
export function useRunner(
  controls: ReadonlyArray<Control>,
  saved: Saved | undefined,
): Runner {
  const [{ runner, follow }] = useState(() => connected(controls, saved))
  useEffect(() => follow({ controls, saved }), [controls, saved, follow])
  useEffect(() => () => runner.stop(), [runner])
  return runner
}

/** Why an interface cannot run, in words, and which of its controls the graph no longer answers for. */
export function useStanding(
  bound: { record: string; content: string } | undefined,
  controls: ReadonlyArray<Control>,
  loaded: { data?: Saved; error: unknown; isPending: boolean },
) {
  const { data, error, isPending } = loaded
  return useMemo(() => {
    const broken = Object.fromEntries(
      data ? bindingProblems(controls, data.program).map((one) => [one.controlId, one.message]) : [],
    )
    if (!bound) return { broken, held: 'Nothing runs this yet: it is not bound to a graph.', changed: false }
    if (error) return { broken, held: `The graph could not be opened. ${describeError(error)}`, changed: false }
    if (isPending) return { broken, held: 'Opening the graph…', changed: false }
    const changed = data?.content_id !== bound.content
    return {
      broken,
      changed,
      held: changed
        ? 'The graph changed after this was bound to it. Open the graph to check the controls and use the change.'
        : Object.keys(broken).length
          ? 'Some controls are no longer on the graph.'
          : undefined,
    }
  }, [bound, controls, data, error, isPending])
}
