// RustyWeb 3 operations as served by router/search_operations.rs. The route
// is ahead of the vendored SDK, so it uses the SDK's transport on our proxy.
import { TheoremError } from '@theoremharness/sdk'
import { z } from 'zod'
import { bootstrap, isCurrentBootstrap, theorem } from './client'
import { readTheoremJson } from './passthrough'
import type { ReplayCommand } from './rustyweb-replay'
import type { TeachCommand } from './rustyweb-teaching'

export const operationsPath = '/v1/rustyweb/operations'
export const searchRunsPath = '/v1/rustyweb/runs'
const schema = 'rustyweb.operations/3'
const programSchema = 'rustyweb.program/3'

export type SearchScope = 'saved' | 'web' | 'both'

const scopes = {
  saved: { mode: 'retained', external: 'none', retrieve: ['page_lexical'] },
  web: { mode: 'live', external: 'approved_general', retrieve: ['live'] },
  both: {
    mode: 'hybrid',
    external: 'approved_general',
    retrieve: ['page_lexical', 'live'],
  },
} as const

export function searchRequest(
  query: string,
  scope: SearchScope,
  broad = false,
) {
  const { mode, external, retrieve } = scopes[scope]
  return {
    program: {
      schema: programSchema,
      id: `theorem.search.${scope}${broad ? '.broader' : ''}`,
      revision: 1,
      parameters: { query: 'string' },
      query: '${query}',
      scope: { mode, external },
      retrieve,
      evidence: { decision: 'span', retain: 'on_save' },
      limits: {
        results: broad ? 60 : 30,
        candidates: broad ? 100 : 40,
        provider_pages: broad ? 3 : 1,
        deadline_ms: broad ? 30_000 : 15_000,
      },
      emit: ['title', 'url', 'snippet', 'published_at', 'citation'],
    },
    arguments: { query },
  }
}

const catalog = z.object({
  schema: z.literal(schema),
  program_schema: z.literal(programSchema),
  operations: z.array(
    z.object({ operation: z.string(), supported: z.boolean() }),
  ),
})

// Keep the full preview for the server's plan-changed check.
const planSchema = z.looseObject({
  schema: z.literal('rustyweb.plan/3'),
  digest: z.string().min(1),
  semantic: z.looseObject({ question: z.string() }),
  physical: z
    .object({
      providers: z.array(z.string()),
      retained: z.boolean(),
      embeddings: z.boolean(),
    })
    .passthrough(),
  change: z
    .object({
      profile: z.object({ id: z.string(), revision: z.number() }),
    })
    .passthrough(),
})
export type SearchPlan = z.infer<typeof planSchema>

const span = z.object({
  snapshot_id: z.string(),
  passage_id: z.string(),
  byte_start: z.number().int().nonnegative(),
  byte_end: z.number().int().nonnegative(),
})

const row = z.object({
  resource_key: z.string().min(1),
  evidence: z.enum(['settled', 'open']).optional(),
  fields: z.object({
    title: z.string().nullish(),
    url: z.string().nullish(),
    snippet: z.string().nullish(),
    published_at: z.string().nullish(),
    citation: z.object({ span: span.nullish() }).nullish(),
  }),
})

const hit = z.object({
  resource_key: z.string().min(1),
  providers: z.array(z.string()).optional(),
  lane: z.string().optional(),
  typed: z
    .object({
      language: z.string().optional(),
      payload: z.object({ kind: z.string() }),
    })
    .optional(),
})

const runSchema = z.object({
  run_id: z.string().min(1),
  plan: planSchema,
  rows: z.array(row),
  hits: z.array(hit),
  observation: z.object({ reason: z.string() }),
})
export type SearchRun = z.infer<typeof runSchema>

const runStatus = z.enum([
  'running',
  'cancelling',
  'completed',
  'failed',
  'cancelled',
])
const cursorSchema = z.object({
  run_id: z.string().min(1),
  attempt: z.number().int().positive(),
  sequence: z.number().int().nonnegative(),
})
type SearchCursor = z.infer<typeof cursorSchema>

const previewHit = z.object({
  resource_key: z.string().min(1),
  url: z.string(),
  title: z.string(),
  snippet: z.string(),
})
export type PreviewHit = z.infer<typeof previewHit>

const batch = cursorSchema.extend({
  result_revision: z.number().int().nonnegative(),
  kind: z.literal('batch'),
  hits: z.array(previewHit).max(20),
})
const progressEvent = z.discriminatedUnion('kind', [
  batch,
  cursorSchema.extend({
    result_revision: z.number().int().nonnegative(),
    kind: z.enum([
      'accepted',
      'cancelling',
      'completed',
      'failed',
      'cancelled',
    ]),
  }),
])
const progressReply = z.object({
  schema: z.literal('rustyweb.events/1'),
  cursor: cursorSchema,
  status: runStatus,
  events: z.array(progressEvent),
  snapshot: progressEvent.nullable(),
})

type Request = ReturnType<typeof searchRequest>
type Operation =
  | TeachCommand
  | (ReplayCommand & { run_id: string })
  | ({ operation: 'preview' } & Request)
  | ({ operation: 'run'; plan: SearchPlan; idempotency_key: string } & Request)
  | { operation: 'inspect' | 'cancel'; run_id: string }
  | { operation: 'refresh'; run_id: string; idempotency_key: string }
  | {
      operation: 'subscribe'
      run_id: string
      after?: SearchCursor
      wait_ms: number
    }

export async function sendSearchOperation(
  signal: AbortSignal,
  operation?: Operation,
  path = operationsPath,
): Promise<unknown> {
  const url = new URL(path, window.location.origin)
  const session = operation ? await bootstrap() : undefined
  signal.throwIfAborted()
  if (
    session &&
    (!session.tenantId || !session.principalId || !isCurrentBootstrap(session))
  )
    throw new SearchUnavailable('session_changed')
  const response = await theorem().fetch(
    url,
    operation
      ? {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-CSRF-Token': session?.csrfToken ?? '',
          },
          body: JSON.stringify({ schema, ...operation }),
        }
      : { headers: { Accept: 'application/json' } },
    { abortSignal: signal, maxRetries: 0, timeoutInSeconds: 65 },
  )
  return readTheoremJson(response)
}

export class SearchUnavailable extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

export async function searchCapabilities(signal: AbortSignal) {
  const available = catalog.safeParse(await sendSearchOperation(signal))
  if (!available.success) throw new SearchUnavailable('unsupported_schema')
  return new Set(
    available.data.operations
      .filter(({ supported }) => supported)
      .map(({ operation }) => operation),
  )
}

export function coversScope(plan: SearchPlan, scope: SearchScope) {
  return (
    plan.physical.retained === (scope !== 'web') &&
    Boolean(plan.physical.providers.length) === (scope !== 'saved')
  )
}

export async function searchPreview(request: Request, signal: AbortSignal) {
  return planSchema.parse(
    await sendSearchOperation(signal, { operation: 'preview', ...request }),
  )
}

export async function searchRun(
  request: Request,
  plan: SearchPlan,
  signal: AbortSignal,
  idempotencyKey = crypto.randomUUID(),
) {
  const run = runSchema.parse(
    await sendSearchOperation(signal, {
      operation: 'run',
      ...request,
      plan,
      idempotency_key: idempotencyKey,
    }),
  )
  if (run.plan.digest !== plan.digest)
    throw new SearchUnavailable('plan_changed')
  return run
}

/** Reopen an existing authorized run; inspection cannot acquire sources. */
export async function inspectSearch(runId: string, signal: AbortSignal) {
  const answer = z
    .object({
      run_id: z.string(),
      status: z.string(),
      result: runSchema.optional(),
      error: z
        .object({ reason: z.string().optional(), error: z.string().optional() })
        .optional(),
    })
    .parse(
      await sendSearchOperation(signal, {
        operation: 'inspect',
        run_id: runId,
      }),
    )
  if (
    answer.status !== 'completed' ||
    answer.run_id !== runId ||
    answer.result?.run_id !== runId
  ) {
    throw new SearchUnavailable(
      answer.error?.reason ?? answer.error?.error ?? 'search_run_not_found',
    )
  }
  return answer.result
}

export async function findSearchRun(key: string, signal: AbortSignal) {
  const path = `${searchRunsPath}?${new URLSearchParams({ idempotency_key: key })}`
  return z
    .object({ run_id: z.string().min(1), status: runStatus })
    .parse(await sendSearchOperation(signal, undefined, path))
}

export async function readSearchProgress(
  runId: string,
  after: SearchCursor | undefined,
  signal: AbortSignal,
) {
  const reply = progressReply.parse(
    await sendSearchOperation(signal, {
      operation: 'subscribe',
      run_id: runId,
      after,
      wait_ms: 1000,
    }),
  )
  const events = reply.snapshot ? [reply.snapshot] : reply.events
  if (
    reply.cursor.run_id !== runId ||
    events.some(
      (event) =>
        event.run_id !== runId || event.attempt !== reply.cursor.attempt,
    )
  ) {
    throw new SearchUnavailable('progress_mismatch')
  }
  return { ...reply, events }
}

export async function cancelSearch(runId: string, signal: AbortSignal) {
  const answer = z
    .object({ run_id: z.string(), status: runStatus })
    .parse(
      await sendSearchOperation(signal, { operation: 'cancel', run_id: runId }),
    )
  if (answer.run_id !== runId) throw new SearchUnavailable('progress_mismatch')
  return answer.status
}

export async function refreshSearch(parentRunId: string, signal: AbortSignal) {
  const payload = await sendSearchOperation(signal, {
    operation: 'refresh',
    run_id: parentRunId,
    idempotency_key: crypto.randomUUID(),
  })
  const link = z
    .object({ schema: z.literal(schema), parent_run_id: z.string() })
    .parse(payload)
  const run = runSchema.parse(payload)
  if (link.parent_run_id !== parentRunId || run.run_id === parentRunId)
    throw new SearchUnavailable('replay_mismatch')
  return run
}

/** Refusal codes are diagnostic; the view translates them into ordinary copy. */
export function searchIssue(error: unknown) {
  if (error instanceof SearchUnavailable) return error.code
  if (error instanceof TheoremError) {
    const body = z
      .object({
        reason: z.string().optional(),
        error: z.string().optional(),
      })
      .safeParse(error.body)
    return body.data?.reason ?? body.data?.error ?? `http_${error.statusCode}`
  }
  return 'unreachable'
}
