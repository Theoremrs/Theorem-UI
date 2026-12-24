// SOURCING: @tanstack/react-query for what is read; lib/program's own start,
// follow and receipt calls for a run, so an interface's run is the same durable
// run the graph's surface starts, under one idempotency key and invocation id.
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  dismissProposal,
  listProgramApprovals,
  loadCatalog,
  loadProgram,
  loadRunReceipt,
  programAuthorization,
  programKeys,
  requestApproval,
  resumeRun,
  runResult,
} from '@/lib/program/api'
import type { LoadedProgram } from '@/lib/program/api'
import { isFailedRun } from '@/lib/program/media-contracts'
import { externalNodes, needsApproval } from '@/lib/program/operations'
import type { Operations } from '@/lib/program/operations'
import {
  authorizationFrom,
  followRunEvents,
  startDetachedRun,
} from '@/lib/program/run'
import type { Control } from '@/lib/studio/contract'
import { bindingProblems } from '@/lib/studio/expose'
import { graphene } from '@/lib/studio/graphene'
import type { Graphene } from '@/lib/studio/graphene'
import { createNative, nativeDocuments } from '@/lib/studio/native'
import type { Native } from '@/lib/studio/native'
import { createRunner, isShut } from '@/lib/studio/runner'
import type {
  AuthorizationDecision,
  RunInputs,
  RunPort,
  Runner,
} from '@/lib/studio/runner'
import { useStudioPart } from '@/lib/studio/settings'
import { interfaceStore } from '@/lib/studio/store'
import type { InterfaceStore } from '@/lib/studio/store'
import { artifactStore } from '@/lib/theorem/artifact-store'
import { describeError } from '@/lib/theorem/client'

/** Theorem's interfaces, and in a test the ones it gives. */
export const studioInterfaces: { current: InterfaceStore } = {
  current: interfaceStore(),
}

/** Theorem's native drawings, and in a test the ones it gives. */
export const studioDrawings: {
  current: Graphene
  /** Hears each revision a document moves to. Its revision is what its source head points at. */
  follow: (documentId: string, on: (revision: string) => void) => () => void
} = {
  current: graphene,
  follow: (documentId, on) =>
    artifactStore().subscribeSourceHead(documentId, (event) => {
      if (event.type === 'updated' && event.head.target.kind === 'blob') on(event.head.target.digest)
    }),
}

export const studioKeys = {
  drawing: (documentId: string) => ['studio', 'drawing', documentId] as const,
  head: (id: string) => ['studio', 'head', id] as const,
  record: (digest: string) => ['studio', 'record', digest] as const,
  /** What is saved after the version a page shows. */
  newer: (id: string, digest: string) => ['studio', 'head', id, 'after', digest] as const,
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

type Saved = Pick<LoadedProgram, 'program' | 'node_id' | 'content_id'> & {
  latest_run?: LoadedProgram['latest_run']
}

const ADVISORY_EXTERNAL_ERROR =
  'This program sends data outside Theorem. Open the graph and allow it to act on your approval under Permission.'

const requiresAuthorization = (held: Saved, operations: Operations) =>
  held.program.authority !== 'advisory' ||
  externalNodes(held.program, operations).length > 0

const programPort = (
  saved: () => Saved | undefined,
  operations: () => Operations,
): RunPort => {
  const said = new Map<string, string>()

  const requestQuote = async (
    options: RunInputs,
  ): Promise<AuthorizationDecision> => {
    const held = saved()
    if (!held) throw new Error('The graph is not open yet.')
    if (needsApproval(held.program, operations()))
      throw new Error(ADVISORY_EXTERNAL_ERROR)
    const { proposal_id } = await requestApproval(held.program, options)
    const proposals = await listProgramApprovals(held.content_id)
    const proposal = proposals.find((row) => row.id === proposal_id)
    if (proposal?.authoritative_state === 'authorized') {
      const auth = await programAuthorization(held.program, options)
      return {
        kind: 'admitted',
        authorization: auth ?? { agency_proposal_id: proposal.id },
      }
    }
    if (!proposal)
      throw new Error('This program needs your approval before it runs.')
    return { kind: 'approval', proposal, program: held.program }
  }

  return {
    authorize: async (options) => {
      const held = saved()
      if (!held) throw new Error('The graph is not open yet.')
      if (!requiresAuthorization(held, operations()))
        return { kind: 'admitted', authorization: {} }
      if (needsApproval(held.program, operations()))
        throw new Error(ADVISORY_EXTERNAL_ERROR)
      const authorization = await programAuthorization(held.program, options)
      if (authorization) return { kind: 'admitted', authorization }
      return requestQuote(options)
    },
    requestQuote,
    approve: (proposal) => authorizationFrom(proposal.id, proposal.expires_at_ms),
    decline: (proposal) => dismissProposal(proposal.id, 'Declined in Studio'),
    start: async (options, authorization = {}) => {
      const held = saved()
      if (!held) throw new Error('The graph is not open yet.')
      return startDetachedRun(
        held.program,
        authorization,
        { ...options },
        held.node_id,
      )
    },
    settled: async (runId, signal) => {
      const settlement = await followRunEvents(runId, signal, (event) => {
        if ((event.kind === 'node_error' || event.kind === 'node_refused') && event.message)
          said.set(runId, `${event.node_id}: ${event.message}`)
      })
      return isFailedRun(settlement?.status)
        ? {
            failure:
              said.get(runId) ??
              settlement?.message ??
              'The run did not finish.',
            ...(settlement?.code && { code: settlement.code }),
          }
        : {}
    },
    receipt: loadRunReceipt,
    settlement: async (runId) => {
      const held = saved()
      if (!held || !requiresAuthorization(held, operations())) return undefined
      return runResult(runId)
    },
    resume: (runId) => resumeRun(runId),
  }
}

/** A runner that reads whatever controls and graph it was last given. */
function connected(
  controls: ReadonlyArray<Control>,
  saved: Saved | undefined,
  operations: Operations,
) {
  let now = { controls, saved, operations }
  const runner = createRunner(
    () => now.controls,
    programPort(
      () => now.saved,
      () => now.operations,
    ),
  )
  return {
    runner,
    follow: (next: typeof now) => {
      const before = now.controls
      now = next
      if (before !== next.controls) runner.adopt()
    },
  }
}

const FALLBACK_CLIENT = new QueryClient()
const EMPTY_OPERATIONS: Operations = new Map()

/** Reads the operation catalog when a QueryClient is present; stays inert in standalone harness tests. */
function useOptionalOperations(): Operations {
  const client = useContext(QueryClientContext)
  const catalog = useQuery(
    {
      queryKey: programKeys.catalog(),
      queryFn: loadCatalog,
      enabled: Boolean(client),
    },
    client ?? FALLBACK_CLIENT,
  )
  return useMemo(
    () =>
      catalog.data
        ? new Map(catalog.data.map((entry) => [entry.id, entry]))
        : EMPTY_OPERATIONS,
    [catalog.data],
  )
}

/**
 * One runner for one placed interface, for as long as it is mounted. What it
 * is bound to can be restyled or rebound under it: values, results and a run in
 * progress stay.
 */
export function useRunner(
  controls: ReadonlyArray<Control>,
  saved: Saved | undefined,
  error?: unknown,
): Runner {
  const operations = useOptionalOperations()
  const [{ runner, follow }] = useState(() =>
    connected(controls, saved, operations),
  )
  useEffect(() => void (isShut(error) && runner.forget()), [runner, error])
  useEffect(
    () => follow({ controls, saved, operations }),
    [controls, saved, operations, follow],
  )
  const latestRunId = saved?.latest_run?.run_id
  useEffect(() => {
    if (!saved || !latestRunId) return
    if (requiresAuthorization(saved, operations))
      void runner.syncLatest(latestRunId)
  }, [latestRunId, saved, operations, runner])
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

const NONE: ReadonlyMap<string, Native> = new Map()

/**
 * The native documents an interface binds, open while it is mounted. Each keeps
 * the revision it was opened at until it is applied to, and hears of a newer one.
 * Empty while drawings are off, so nothing is asked for.
 */
export function useNatives(controls: ReadonlyArray<Control>): ReadonlyMap<string, Native> {
  const on = useStudioPart('native')
  const names = on ? nativeDocuments(controls).join('\n') : ''
  const now = useRef(controls)
  const [open, setOpen] = useState(NONE)
  useEffect(() => {
    if (!names) return
    const made = new Map(
      names.split('\n').map((name) => [name, createNative(name, () => now.current, studioDrawings.current)]),
    )
    setOpen(made)
    const stops = [...made].map(([name, native]) => {
      void native.open()
      return studioDrawings.follow(name, native.follow)
    })
    return () => {
      setOpen(NONE)
      for (const stop of stops) stop()
      for (const native of made.values()) native.stop()
    }
  }, [names])
  useEffect(() => {
    now.current = controls
    for (const native of open.values()) native.adopt()
  }, [controls, open])
  return open
}
