// SOURCING: @tanstack/react-query for what is read; lib/program's own start,
// follow and receipt calls for a run, so an interface's run is the same durable
// run the graph's surface starts, under one idempotency key and invocation id.
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query'
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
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
import { clearAllPicks } from '@/lib/studio/picks'
import { createRunner, isShut } from '@/lib/studio/runner'
import type {
  AuthorizationDecision,
  RunInputs,
  RunPort,
  Runner,
  Values,
} from '@/lib/studio/runner'
import { useStudioPart } from '@/lib/studio/settings'
import { interfaceStore } from '@/lib/studio/store'
import type { InterfaceStore } from '@/lib/studio/store'
import { artifactStore } from '@/lib/theorem/artifact-store'
import { bootstrap, describeError, subscribeSessionOwner } from '@/lib/theorem/client'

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
export function useStoredInterface(digest: string | undefined) {
  const query = useQuery({
    queryKey: studioKeys.record(digest ?? ''),
    queryFn: () => studioInterfaces.current.read(digest!),
    enabled: digest !== undefined,
    staleTime: Infinity,
  })
  useEffect(() => {
    if (isShut(query.error)) notifyStudioShut(query.error)
  }, [query.error])
  return query
}

export function useBoundProgram(record: string | undefined) {
  const query = useQuery({
    queryKey: programKeys.load(record ?? ''),
    queryFn: () => loadProgram(record!),
    enabled: record !== undefined,
  })
  useEffect(() => {
    if (isShut(query.error)) notifyStudioShut(query.error)
  }, [query.error])
  return query
}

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
    onShut: notifyStudioShut,
  }
}

/** A runner that reads whatever controls and graph it was last given. */
function connected(
  controls: ReadonlyArray<Control>,
  saved: Saved | undefined,
  operations: Operations,
  defaults: Values = {},
  shared = false,
) {
  let now = { controls, saved, operations, defaults }
  const runner = createRunner(
    () => now.controls,
    programPort(
      () => now.saved,
      () => now.operations,
    ),
    defaults,
  )
  return {
    runner,
    follow: (next: typeof now) => {
      const mergedDefaults =
        shared && Object.keys(next.defaults).length === 0
          ? now.defaults
          : shared
            ? { ...now.defaults, ...next.defaults }
            : next.defaults
      const changed =
        now.controls !== next.controls ||
        JSON.stringify(now.defaults) !== JSON.stringify(mergedDefaults)
      now = { ...next, defaults: mergedDefaults }
      if (changed) runner.adopt(mergedDefaults)
    },
  }
}

type ConnectedRunner = ReturnType<typeof connected> & {
  key?: string
  refs: number
}

const NONE: ReadonlyMap<string, Native> = new Map()

interface SharedNativesEntry {
  key: string
  natives: ReadonlyMap<string, Native>
  stops: Array<() => void>
  controls: ReadonlyArray<Control>
  refs: number
}

const sharedNatives = new Map<string, SharedNativesEntry>()
const sharedRunners = new Map<string, ConnectedRunner>()
let sessionOwnerScope = 'nobody'
let hadSessionOwner = false

interface RevocationSnapshot {
  epoch: number
  error: unknown
}

let revocation: RevocationSnapshot = { epoch: 0, error: undefined }
const revocationListeners = new Set<() => void>()

function emitRevocation() {
  for (const listener of revocationListeners) listener()
}

function clearSharedInstances() {
  for (const entry of sharedRunners.values()) {
    entry.runner.forget()
    entry.runner.stop()
  }
  sharedRunners.clear()
  for (const entry of sharedNatives.values()) {
    for (const stop of entry.stops) stop()
    for (const native of entry.natives.values()) {
      native.forget()
      native.stop()
    }
  }
  sharedNatives.clear()
}

function evictStudioSession(error: unknown) {
  clearSharedInstances()
  clearAllPicks()
  revocation = { epoch: revocation.epoch + 1, error }
  emitRevocation()
}

export function clearStudioRevocation() {
  if (revocation.error === undefined) return
  revocation = { epoch: revocation.epoch, error: undefined }
  emitRevocation()
}

/** Triggers live Studio eviction on 401/403 (never on 503 or transient failures). */
export function notifyStudioShut(error: unknown) {
  if (!isShut(error)) return
  evictStudioSession(error)
  if (typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null') {
    void bootstrap(true).catch(() => {})
  }
}

export function resetStudioRevocationForTest() {
  clearSharedInstances()
  revocation = { epoch: revocation.epoch + 1, error: undefined }
  emitRevocation()
}

const subscribeRevocation = (listener: () => void) => {
  revocationListeners.add(listener)
  return () => {
    revocationListeners.delete(listener)
  }
}
const readRevocation = () => revocation

/** Subscribes to live 401/403 or session-owner eviction and evicts cached Studio/program queries. */
export function useStudioRevocation() {
  const snapshot = useSyncExternalStore(subscribeRevocation, readRevocation, readRevocation)
  const client = useContext(QueryClientContext)
  useEffect(() => {
    if (snapshot.error === undefined || !client) return
    client.removeQueries({ queryKey: ['studio'] })
    client.removeQueries({ queryKey: programKeys.all })
  }, [snapshot.epoch, snapshot.error, client])
  return {
    revokedError: snapshot.error,
    revokedEpoch: snapshot.epoch,
    clearRevoked: clearStudioRevocation,
  }
}

subscribeSessionOwner((owner) => {
  if (owner) {
    hadSessionOwner = true
    sessionOwnerScope = encodeURIComponent(`${owner.tenantId}/${owner.personKey ?? owner.principalId}`)
    if (revocation.error !== undefined) clearStudioRevocation()
  } else if (hadSessionOwner) {
    hadSessionOwner = false
    sessionOwnerScope = 'nobody'
    evictStudioSession(new Error('Your session ended. Sign in again to continue.'))
  }
})

/** Scoped key shared by linked placements of the same interface under the active account. */
export const sharedInstanceKey = (
  interfaceId: string,
  instance: string | undefined,
): string | undefined =>
  instance ? `${sessionOwnerScope}\0${interfaceId}\0${instance}` : undefined

const FALLBACK_CLIENT = new QueryClient()
const EMPTY_OPERATIONS: Operations = new Map()
const EMPTY_DEFAULTS: Values = {}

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

function acquireRunner(
  sharedKey: string | undefined,
  controls: ReadonlyArray<Control>,
  saved: Saved | undefined,
  operations: Operations,
  defaults: Values,
): ConnectedRunner {
  if (sharedKey) {
    const existing = sharedRunners.get(sharedKey)
    if (existing) return existing
    const created: ConnectedRunner = {
      key: sharedKey,
      ...connected(controls, saved, operations, defaults, true),
      refs: 0,
    }
    sharedRunners.set(sharedKey, created)
    return created
  }
  return {
    ...connected(controls, saved, operations, defaults),
    refs: 0,
  }
}

function retainRunner(entry: ConnectedRunner): () => void {
  entry.refs += 1
  if (entry.key && !sharedRunners.has(entry.key)) {
    sharedRunners.set(entry.key, entry)
  }
  return () => {
    entry.refs -= 1
    if (entry.refs <= 0) {
      if (entry.key && sharedRunners.get(entry.key) === entry) {
        sharedRunners.delete(entry.key)
      }
      entry.runner.stop()
    }
  }
}

/**
 * One runner for one placed interface, or one ref-counted runner shared across
 * linked placements carrying the same `sharedKey`. What it is bound to can be
 * restyled or rebound under it: values, results and a run in progress stay.
 */
export function useRunner(
  controls: ReadonlyArray<Control>,
  saved: Saved | undefined,
  error?: unknown,
  options?: { sharedKey?: string; defaults?: Values },
): Runner {
  const sharedKey = options?.sharedKey
  const defaults = options?.defaults ?? EMPTY_DEFAULTS
  const operations = useOptionalOperations()
  const [held, setHeld] = useState<{ key: string | undefined; entry: ConnectedRunner }>(() => ({
    key: sharedKey,
    entry: acquireRunner(sharedKey, controls, saved, operations, defaults),
  }))
  const entry =
    held.key === sharedKey
      ? held.entry
      : acquireRunner(sharedKey, controls, saved, operations, defaults)
  if (held.key !== sharedKey) {
    setHeld({ key: sharedKey, entry })
  }
  const { runner, follow } = entry

  const { revokedError, revokedEpoch } = useStudioRevocation()

  useEffect(() => retainRunner(entry), [entry])

  useEffect(() => {
    if (isShut(error)) {
      runner.forget()
      notifyStudioShut(error)
    }
  }, [runner, error])
  useEffect(() => {
    if (revokedError !== undefined) runner.forget()
  }, [runner, revokedEpoch, revokedError])
  useEffect(
    () => follow({ controls, saved, operations, defaults }),
    [controls, saved, operations, defaults, follow],
  )
  const latestRunId = saved?.latest_run?.run_id
  useEffect(() => {
    if (!saved || !latestRunId) return
    if (requiresAuthorization(saved, operations))
      void runner.syncLatest(latestRunId)
  }, [latestRunId, saved, operations, runner])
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

/**
 * The native documents an interface binds, open while it is mounted. Linked
 * placements sharing `sharedKey` share one ref-counted set of native stores.
 * Empty while drawings are off, so nothing is asked for.
 */
export function useNatives(
  controls: ReadonlyArray<Control>,
  sharedKey?: string,
): ReadonlyMap<string, Native> {
  const on = useStudioPart('native')
  const names = on ? nativeDocuments(controls).join('\n') : ''
  const now = useRef(controls)
  const [open, setOpen] = useState(NONE)
  useEffect(() => {
    if (!names) return
    if (sharedKey) {
      const fullKey = `${sharedKey}\0${names}`
      let entry = sharedNatives.get(fullKey)
      if (!entry) {
        const refEntry: SharedNativesEntry = {
          key: fullKey,
          natives: NONE,
          stops: [],
          controls: now.current,
          refs: 0,
        }
        const made = new Map(
          names
            .split('\n')
            .map((name) => [
              name,
              createNative(name, () => refEntry.controls, studioDrawings.current, undefined, notifyStudioShut),
            ]),
        )
        refEntry.natives = made
        refEntry.stops = [...made].map(([name, native]) => {
          void native.open()
          return studioDrawings.follow(name, native.follow)
        })
        sharedNatives.set(fullKey, refEntry)
        entry = refEntry
      }
      entry.refs += 1
      setOpen(entry.natives)
      return () => {
        setOpen(NONE)
        entry.refs -= 1
        if (entry.refs <= 0) {
          if (sharedNatives.get(entry.key) === entry) sharedNatives.delete(entry.key)
          for (const stop of entry.stops) stop()
          for (const native of entry.natives.values()) native.stop()
        }
      }
    }
    const made = new Map(
      names
        .split('\n')
        .map((name) => [
          name,
          createNative(name, () => now.current, studioDrawings.current, undefined, notifyStudioShut),
        ]),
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
  }, [names, sharedKey])
  const { revokedError, revokedEpoch } = useStudioRevocation()
  useEffect(() => {
    if (revokedError === undefined) return
    for (const native of open.values()) native.forget()
  }, [open, revokedEpoch, revokedError])
  useEffect(() => {
    now.current = controls
    if (sharedKey && names) {
      const entry = sharedNatives.get(`${sharedKey}\0${names}`)
      if (entry) entry.controls = controls
    }
    for (const native of open.values()) native.adopt()
  }, [controls, open, sharedKey, names])
  return open
}
