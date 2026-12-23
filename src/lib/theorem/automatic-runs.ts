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
import type { MutationGuard } from './client'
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
  conversationGone?: boolean
}): string {
  if (run.stopRequested && !isFinal(run)) return 'Stopping'
  switch (run.state) {
    case 'accepted':
      return 'Waiting to start'
    case 'running':
      return 'Working'
    case 'done':
      // `answer` is absent in the list, where nothing is known about it, and
      // null when the conversation that held it was deleted.
      return run.answer === null && !run.conversationGone
        ? 'Finished without an answer'
        : 'Finished'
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

/** Failures in a row of each poll: a Theorem that keeps failing is asked less often. */
const failures = new Map<string, number>()

async function counted<T>(poll: string, read: () => Promise<T>): Promise<T> {
  try {
    const value = await read()
    failures.delete(poll)
    return value
  } catch (error) {
    failures.set(poll, (failures.get(poll) ?? 0) + 1)
    throw error
  }
}

const delay = (poll: string, every: number) =>
  Math.min(every * 2 ** (failures.get(poll) ?? 0), 60_000)

/** Whose runs: the person, so a refreshed sign-in keeps its list. */
export function accountOf(session: {
  tenantId?: string
  principalId?: string
}): string {
  const { personKey } = session as { personKey?: string }
  return `${session.tenantId}/${personKey ?? session.principalId}`
}

export const automaticRunsQuery = (account: string) => {
  const poll = `${account} list`
  return queryOptions({
    queryKey: [...automaticRunsKey, account, 'list'],
    queryFn: () => counted(poll, listAutomaticRuns),
    retry: false,
    // Another tab, or another device, may start or stop one.
    refetchInterval: (query) => {
      if (refused(query.state.error)) return false
      const active = query.state.data?.some((run) => !isFinal(run))
      return delay(poll, active ? 3_000 : 15_000)
    },
  })
}

/** One run, or null when Theorem no longer shows it to this person. */
export const automaticRunQuery = (account: string, id: string) => {
  const poll = `${account} ${id}`
  return queryOptions({
    queryKey: [...automaticRunsKey, account, 'run', id],
    queryFn: () =>
      counted(poll, () =>
        readAutomaticRun(id).catch((error: unknown) => {
          // Also after a good read: what was read is not this person's to keep.
          if (hasStatus(error, 404)) return null
          throw error
        }),
      ),
    retry: false,
    refetchInterval: (query) => {
      if (refused(query.state.error)) return false
      const run = query.state.data
      if (run === null || (run && isFinal(run))) return false
      return delay(poll, 1_500)
    },
  })
}

/**
 * Whether to offer automatic runs at all: only once Theorem has listed them. An
 * older Theorem has no route. Asked before the menu is opened, so the item does
 * not arrive under the pointer.
 */
export function useAutomaticRunsOffered(): boolean {
  const list = useQuery({
    queryKey: [...automaticRunsKey, 'offered'],
    queryFn: listAutomaticRuns,
    retry: false,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  })
  return list.data !== undefined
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

export const ACCOUNT_CHANGED =
  'The account signed in here changed, so this was not done for the new account.'

/** The request never left the page; the message says why. */
class NotSent extends Error {}

/**
 * The guard of a write made as `account`. The session is read afresh: another
 * tab may have signed in as someone else since this page last looked, and its
 * cookie is what Theorem would go by.
 */
async function guardFor(
  account: string,
  isCurrent: () => boolean,
): Promise<MutationGuard> {
  const session = await bootstrap(true).catch((error: unknown) => {
    if (signInUncheckable(error)) throw error
    throw new NotSent(
      'Theorem could not check your sign-in, so nothing was sent.',
    )
  })
  if (accountOf(session) !== account) throw new NotSent(ACCOUNT_CHANGED)
  return { owner: session, isCurrent, refusal: ACCOUNT_CHANGED }
}

/** `isCurrent` turns false once the page stops being `account`'s. */
export async function startAutomaticRun(
  request: StartRequest,
  account: string,
  isCurrent: () => boolean = () => true,
): Promise<AutomaticRun> {
  const guard = await guardFor(account, isCurrent)
  const key = startKey(JSON.stringify([account, request]))
  try {
    const run = await mutate(async (headers) => {
      const body = await theoremJson(BASE, {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': key },
        body: request,
      })
      return parsed(oneShape, body).automaticRun
    }, guard)
    forgetStartKey()
    return run
  } catch (error) {
    if (answeredNo(error)) forgetStartKey()
    throw error
  }
}

type Problem = { code?: unknown; detail?: unknown; openRuns?: unknown }

const problemOf = (error: unknown): Problem | undefined =>
  error instanceof TheoremError && error.body && typeof error.body === 'object'
    ? error.body
    : undefined

/** Sign-in failed before the route: the server cannot check it at all. */
const signInUncheckable = (error: unknown) =>
  hasStatus(error, 503) && problemOf(error)?.code === 'authentication_refused'

/** Why nothing was sent, or why the page refused to send it again. */
const ownRefusal = (error: unknown) =>
  error instanceof Error &&
  (error instanceof NotSent || error.message === ACCOUNT_CHANGED)
    ? error.message
    : undefined

/** Why a stop was not confirmed. */
export function stopProblem(error: unknown): string {
  const own = ownRefusal(error)
  if (own) return own
  return signInUncheckable(error)
    ? 'Theorem cannot check sign-ins right now, so it cannot stop the run. Its time limit still ends it.'
    : `Theorem did not confirm the stop. ${describeError(error)}`
}

/** Titles only: a run's id is no help to a person. */
function tooManyOpen(problem: Problem): string {
  const open = z
    .array(z.object({ title: z.string() }))
    .safeParse(problem.openRuns)
  const names = open.success
    ? open.data.map((run) => `“${run.title || 'Untitled run'}”`)
    : []
  return `Too many automatic runs are open. Stop one, or wait for one to finish.${
    names.length ? ` Open now: ${names.join(', ')}.` : ''
  }`
}

/** Why a run did not start, in words a person can act on. */
export function startProblem(error: unknown): string {
  const own = ownRefusal(error)
  if (own) return own
  if (automaticRunsMissing(error))
    return 'This Theorem server does not offer automatic runs.'
  if (signInUncheckable(error))
    return 'Theorem cannot check sign-ins right now, so no run was started.'
  if (!answeredNo(error))
    return 'Theorem did not confirm that the run started. Check the list below, or press Start run again: it will not start twice.'
  const problem = problemOf(error)
  if (problem?.code === 'automatic_run_unverified')
    return 'Theorem holds an earlier record of this start that it cannot verify, and will not run it. Press Start run again to start a new one.'
  if (problem?.code === 'automatic_run_limit') return tooManyOpen(problem)
  const detail =
    typeof problem?.detail === 'string' && problem.detail.trim()
      ? problem.detail.trim()
      : undefined
  if (problem?.code === 'chat_scope_required')
    return `Your sign-in does not permit starting a run${detail ? ` (it needs ${detail})` : ''}.`
  return describeError(error)
}

export function useStartAutomaticRun(
  account: string,
  isCurrent: () => boolean,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (request: StartRequest) =>
      startAutomaticRun(request, account, isCurrent),
    retry: false,
    onSuccess: (run) => {
      client.setQueryData(automaticRunQuery(account, run.id).queryKey, run)
    },
    // Whatever the answer, the list is where a run that did start shows up.
    onSettled: () => client.invalidateQueries({ queryKey: automaticRunsKey }),
  })
}

export function useStopAutomaticRun(
  account: string,
  id: string,
  isCurrent: () => boolean,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const guard = await guardFor(account, isCurrent)
      return mutate(async (headers) => {
        const body = await theoremJson(`${runPath(id)}/stop`, {
          method: 'POST',
          headers,
        })
        return parsed(oneShape, body).automaticRun
      }, guard)
    },
    retry: false,
    // The stop reply carries no answer, so the next read supplies it.
    onSettled: () => client.invalidateQueries({ queryKey: automaticRunsKey }),
  })
}
