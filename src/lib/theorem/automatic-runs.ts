// SOURCING: @tanstack/react-query over lib/theorem/passthrough and client.mutate (CSRF and idempotency headers), zod at the wire boundary; the vendored SDK has no client for these routes yet, so the types are kept here
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { TheoremError } from '@theoremharness/sdk'
import { z } from 'zod'
import { bootstrap, describeError, hasStatus, mutate } from './client'
import { isNotServed, theoremJson } from './passthrough'

const BASE = '/api/chat/v1/automatic-runs'

/** The bounds Theorem accepts. All three limits are required. */
export const LIMIT_BOUNDS = {
  maxSteps: { min: 2, max: 200 },
  minutes: { min: 1, max: 30 },
  maxOutputTokens: { min: 1, max: 1_000_000 },
} as const

export const DEFAULT_LIMITS = {
  maxSteps: 20,
  minutes: 10,
  maxOutputTokens: 50_000,
} as const

export type LimitDraft = { [K in keyof typeof DEFAULT_LIMITS]: number }

const summaryShape = z.object({
  id: z.string().min(1),
  title: z.string(),
  // A state this page does not know is shown as such, never as finished.
  state: z.string(),
  threadId: z.string().nullish(),
  stopRequested: z.boolean(),
  reason: z.string().nullish(),
  message: z.string().nullish(),
  // Absent for a run Theorem cannot verify.
  createdAtMs: z.number().nullish(),
  finishedAtMs: z.number().nullish(),
})

const detailShape = summaryShape.extend({
  createdAtMs: z.number(),
  goal: z.string(),
  model: z.object({ provider: z.string(), model: z.string() }).nullish(),
  limits: z.object({
    maxSteps: z.number(),
    maxOutputTokens: z.number(),
    maxSeconds: z.number(),
  }),
  deadlineAtMs: z.number(),
  possiblyPartial: z.boolean(),
  answer: z.string().nullish(),
  conversationGone: z.boolean().optional(),
})

/** A record Theorem cannot verify: it shows nothing of what the record holds. */
const unverifiedShape = summaryShape.extend({ state: z.literal('unverified') })

export type AutomaticRunSummary = z.infer<typeof summaryShape>
export type AutomaticRun = z.infer<typeof detailShape>
export type UnverifiedRun = z.infer<typeof unverifiedShape>

export const isUnverified = (
  run: AutomaticRun | UnverifiedRun,
): run is UnverifiedRun => run.state === 'unverified'

export type StartRequest = {
  goal: string
  model?: { provider: string; model: string }
  limits: { maxSteps: number; maxOutputTokens: number; maxSeconds: number }
}

function parsed<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body)
  if (!result.success)
    throw new Error(
      'Theorem sent an automatic run this page cannot read. Reload the page.',
    )
  return result.data
}

const listShape = z.object({ automaticRuns: z.array(summaryShape) })
const oneShape = z.object({ automaticRun: detailShape })
const readShape = z.object({
  automaticRun: z.union([detailShape, unverifiedShape]),
})

const runPath = (id: string) => `${BASE}/${encodeURIComponent(id)}`

export async function listAutomaticRuns(): Promise<AutomaticRunSummary[]> {
  return parsed(listShape, await theoremJson(BASE)).automaticRuns
}

export async function readAutomaticRun(
  id: string,
): Promise<AutomaticRun | UnverifiedRun> {
  return parsed(readShape, await theoremJson(runPath(id))).automaticRun
}

/** States Theorem will not move a run out of, so nothing more is asked. */
export const FINAL_STATES: ReadonlySet<string> = new Set([
  'done',
  'stopped',
  'failed',
  'out_of_budget',
  'unverified',
])

export const isFinal = (run: { state: string }) => FINAL_STATES.has(run.state)

/** One word or two a person reads. Only `done` ever reads as finished. */
export function stateLabel(run: {
  state: string
  stopRequested: boolean
  answer?: string | null
}): string {
  if (run.stopRequested && !isFinal(run)) return 'Stopping'
  switch (run.state) {
    case 'accepted':
      return 'Waiting to start'
    case 'running':
      return 'Working'
    case 'done':
      // `answer` is absent in the list, where nothing is known about it.
      return run.answer === null ? 'Finished without an answer' : 'Finished'
    case 'stopped':
      return 'Stopped'
    case 'failed':
      return 'Failed'
    case 'out_of_budget':
      return 'Reached its limit'
    case 'unverified':
      return 'Could not be verified'
    default:
      return 'Unknown state'
  }
}

export function formatSeconds(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(whole / 60)
  const rest = whole % 60
  if (!minutes) return `${rest} s`
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`
}

/** Time used against the limit, from what Theorem recorded. */
export function timeLine(run: AutomaticRun, now: number): string {
  const limit = formatSeconds(run.limits.maxSeconds)
  if (!isFinal(run)) {
    const used = Math.min(now, run.deadlineAtMs) - run.createdAtMs
    return `${formatSeconds(used / 1000)} of ${limit}`
  }
  if (run.finishedAtMs === null || run.finishedAtMs === undefined)
    return `Time limit ${limit}`
  return `Took ${formatSeconds((run.finishedAtMs - run.createdAtMs) / 1000)} of ${limit}`
}

/** The list is not there: this Theorem has no automatic runs. */
export const automaticRunsMissing = isNotServed

export const automaticRunsKey = ['theorem', 'automatic-runs'] as const

const refused = (error: unknown) => hasStatus(error, 401, 403, 404, 405)

export const automaticRunsQuery = queryOptions({
  queryKey: [...automaticRunsKey, 'list'],
  queryFn: listAutomaticRuns,
  retry: false,
  // Another tab, or another device, may start or stop one.
  refetchInterval: (query) => {
    if (refused(query.state.error)) return false
    const active = query.state.data?.some((run) => !isFinal(run))
    return active ? 3_000 : 15_000
  },
})

export const automaticRunQuery = (id: string) =>
  queryOptions({
    queryKey: [...automaticRunsKey, 'run', id],
    queryFn: () => readAutomaticRun(id),
    retry: false,
    refetchInterval: (query) => {
      if (refused(query.state.error)) return false
      const run = query.state.data
      return run && isFinal(run) ? false : 1_500
    },
  })

/**
 * Whether to offer automatic runs at all. An older Theorem has no route, and a
 * page that has not heard yet offers nothing.
 */
export function useAutomaticRunsOffered(asked: boolean): boolean {
  const list = useQuery({
    ...automaticRunsQuery,
    enabled: asked,
    refetchInterval: false,
  })
  if (list.data) return true
  return list.error !== null && !automaticRunsMissing(list.error)
}

/* ----------------------------------------------------------------- starting */

/**
 * The key of a start Theorem has not answered. Pressing Start again with the
 * same request sends the same key, so a lost response cannot start a second
 * run, also after a reload.
 */
const PENDING_START = 'theorem-ui:automatic-run-start'

type PendingStart = { key: string; fingerprint: string }

function startKey(fingerprint: string): string {
  try {
    const stored = JSON.parse(
      window.sessionStorage.getItem(PENDING_START) ?? 'null',
    ) as PendingStart | null
    if (stored?.fingerprint === fingerprint) return stored.key
  } catch {
    // An unreadable record is replaced below.
  }
  const key = crypto.randomUUID()
  try {
    window.sessionStorage.setItem(
      PENDING_START,
      JSON.stringify({ key, fingerprint } satisfies PendingStart),
    )
  } catch {
    // Without storage the key still covers this attempt.
  }
  return key
}

function forgetStartKey() {
  try {
    window.sessionStorage.removeItem(PENDING_START)
  } catch {
    // Nothing to forget.
  }
}

/** Theorem answered and did not start a run, so the next press is a new request. */
const answeredNo = (error: unknown) =>
  error instanceof TheoremError &&
  error.statusCode !== undefined &&
  error.statusCode >= 400 &&
  error.statusCode < 500 &&
  error.statusCode !== 408

export async function startAutomaticRun(
  request: StartRequest,
): Promise<AutomaticRun> {
  const session = await bootstrap()
  const fingerprint = JSON.stringify([
    session.tenantId,
    session.principalId,
    request,
  ])
  const key = startKey(fingerprint)
  try {
    const run = await mutate(async (headers) => {
      const body = await theoremJson(BASE, {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': key },
        body: request,
      })
      return parsed(oneShape, body).automaticRun
    })
    forgetStartKey()
    return run
  } catch (error) {
    if (answeredNo(error)) forgetStartKey()
    throw error
  }
}

const problemOf = (error: unknown) =>
  error instanceof TheoremError && error.body && typeof error.body === 'object'
    ? (error.body as { code?: unknown; detail?: unknown })
    : undefined

/** Sign-in failed before the route: the server cannot check it at all. */
const signInUncheckable = (error: unknown) =>
  hasStatus(error, 503) && problemOf(error)?.code === 'authentication_refused'

/** Why a stop was not confirmed. */
export function stopProblem(error: unknown): string {
  return signInUncheckable(error)
    ? 'Theorem cannot check sign-ins right now, so it cannot stop the run. Its time limit still ends it.'
    : `Theorem did not confirm the stop. ${describeError(error)}`
}

/** Why a run did not start, in words a person can act on. */
export function startProblem(error: unknown): string {
  if (automaticRunsMissing(error))
    return 'This Theorem server does not offer automatic runs.'
  if (signInUncheckable(error))
    return 'Theorem cannot check sign-ins right now, so no run was started.'
  if (!answeredNo(error))
    return 'Theorem did not confirm that the run started. Check the list below, or press Start run again: it will not start twice.'
  const problem = problemOf(error)
  if (problem?.code === 'automatic_run_unverified')
    return 'Theorem holds an earlier record of this start that it cannot verify, and will not run it. Press Start run again to start a new one.'
  const detail =
    typeof problem?.detail === 'string' && problem.detail.trim()
      ? problem.detail.trim()
      : undefined
  if (problem?.code === 'chat_scope_required')
    return `Your sign-in does not permit starting a run${detail ? ` (it needs ${detail})` : ''}.`
  return describeError(error)
}

export function useStartAutomaticRun() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: startAutomaticRun,
    retry: false,
    onSuccess: (run) => {
      client.setQueryData(automaticRunQuery(run.id).queryKey, run)
    },
    // Whatever the answer, the list is where a run that did start shows up.
    onSettled: () =>
      client.invalidateQueries({ queryKey: automaticRunsQuery.queryKey }),
  })
}

export function useStopAutomaticRun(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () =>
      mutate(async (headers) => {
        const body = await theoremJson(`${runPath(id)}/stop`, {
          method: 'POST',
          headers,
        })
        return parsed(oneShape, body).automaticRun
      }),
    retry: false,
    onSuccess: async (run) => {
      // The stop reply carries no answer, so the next read supplies it.
      await client.invalidateQueries({
        queryKey: automaticRunQuery(run.id).queryKey,
      })
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: automaticRunsQuery.queryKey }),
  })
}
