// RustyWeb replay at backend 4c29699696. The browser has no project or agent
// credential, so any teaching applies only to this authorized run.
import { z } from 'zod'
import { SearchUnavailable, sendSearchOperation } from './rustyweb'

export type ReplayTarget =
  { resource_key: string } | { url: string } | { domain: string }
export type ReplayPreference =
  { domain: string } | { sourceClass: string } | { documentKind: string }
export type ReplayCommand =
  | { operation: 'verify'; resource_key: string }
  | { operation: 'explain'; target: ReplayTarget }
  | { operation: 'answer' }
  | {
      operation: 'rerank'
      prefer?: ReplayPreference[]
      my_web?: 'original' | 'off'
      approved_preference?: { scope: 'run'; revision: number }
    }

const range = z.object({
  byte_start: z.number().int().nonnegative(),
  byte_end: z.number().int().nonnegative(),
})
const excerpt = z.object({
  resource_key: z.string().min(1),
  evidence_id: z.string().min(1),
  snapshot_id: z.string(),
  excerpt: z.string(),
  span: range,
})

const evidence = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('verified'),
    resource_key: z.string(),
    original: excerpt,
    current_page: z.string().nullable(),
    current_change: z.enum([
      'same_retained_revision',
      'different_retained_revision',
      'unknown',
    ]),
  }),
  z.object({
    status: z.literal('unverified_lead'),
    resource_key: z.string(),
    current_page: z.string().nullable(),
  }),
  z.object({
    status: z.literal('evidence_unavailable'),
    resource_key: z.string(),
  }),
])

const ranking = z.object({
  derivation_id: z.string(),
  hits: z.array(
    z.object({
      resource_key: z.string().min(1),
      url: z.string(),
      title: z.string(),
      snippet: z.string(),
      published_at: z.string().optional(),
      providers: z.array(z.string()),
      typed: z
        .object({
          language: z.string().optional(),
          payload: z.object({ kind: z.string() }),
        })
        .optional(),
      evidence_span: range
        .extend({
          snapshot_id: z.string(),
          passage_id: z.string(),
        })
        .optional(),
    }),
  ),
  coverage: z.object({
    retained: z.number(),
    qualified: z.number(),
    display_limit: z.number(),
    truncated: z.boolean(),
    comparison: z.enum(['original', 'incomplete', 'same_acquired_inputs']),
  }),
})

const preference = z.union([
  z.object({ domain: z.string() }),
  z.object({ sourceClass: z.string() }),
  z.object({ documentKind: z.string() }),
])
const responses = {
  verify: evidence,
  explain: z.object({
    reason: z.enum([
      'displayed',
      'below_display_cutoff',
      'outside_scope',
      'unresolved',
      'verification_budget_exhausted',
      'no_observation',
    ]),
    coverage: z
      .object({
        provider_failed: z.boolean(),
        provider_budget_limited: z.boolean(),
        qualification_incomplete: z.boolean(),
      })
      .optional(),
    tested_preferences: z.array(preference).optional(),
    suggested_change: z
      .object({ prefer: z.array(preference), position: z.number().int() })
      .optional(),
    position: z.number().int().optional(),
    lane_ranks: z.record(z.string(), z.number().int()).optional(),
  }),
  answer: z.object({
    derivation_id: z.string(),
    status: z.enum([
      'insufficient_evidence',
      'models_off',
      'models_unavailable',
    ]),
    excerpts: z.array(excerpt),
  }),
  rerank: ranking,
}

export type ReplayResult<TOperation extends ReplayCommand['operation']> =
  z.infer<(typeof responses)[TOperation]>
export type VerifiedExcerpt = z.infer<typeof excerpt>

async function readReplay(
  runId: string,
  command: ReplayCommand,
  signal: AbortSignal,
) {
  const body = await sendSearchOperation(signal, { ...command, run_id: runId })
  const envelope = z
    .object({
      schema: z.literal('rustyweb.operations/3'),
      run_id: z.string(),
    })
    .parse(body)
  if (envelope.run_id !== runId) throw new SearchUnavailable('replay_mismatch')
  return body
}

export async function verifySearch(
  runId: string,
  resourceKey: string,
  signal: AbortSignal,
) {
  const proof = evidence.parse(
    await readReplay(
      runId,
      { operation: 'verify', resource_key: resourceKey },
      signal,
    ),
  )
  if (
    proof.resource_key !== resourceKey ||
    (proof.status === 'verified' && proof.original.resource_key !== resourceKey)
  ) {
    throw new SearchUnavailable('replay_mismatch')
  }
  return proof
}

export async function explainSearch(
  runId: string,
  target: ReplayTarget,
  signal: AbortSignal,
) {
  return responses.explain.parse(
    await readReplay(runId, { operation: 'explain', target }, signal),
  )
}

export async function answerSearch(runId: string, signal: AbortSignal) {
  return responses.answer.parse(
    await readReplay(runId, { operation: 'answer' }, signal),
  )
}

export async function rerankSearch(
  runId: string,
  settings: Extract<ReplayCommand, { operation: 'rerank' }>,
  signal: AbortSignal,
) {
  return ranking.parse(await readReplay(runId, settings, signal))
}
