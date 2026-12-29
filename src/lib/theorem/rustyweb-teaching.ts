import { z } from 'zod'
import { SearchUnavailable, sendSearchOperation } from './rustyweb'

const portablePreference = z.strictObject({
  schema: z.literal('rustyweb.portable-preference/1'),
  prefer: z.union([
    z.strictObject({
      sourceClass: z.enum([
        'paper',
        'github',
        'stackoverflow',
        'forum',
        'news',
        'government',
        'docs',
        'pdf',
        'product',
        'blog',
      ]),
    }),
    z.strictObject({ documentKind: z.string().min(1) }),
  ]),
})
const preference = z.union([
  z.object({ domain: z.string() }),
  z.object({ sourceClass: z.string() }),
  z.object({ documentKind: z.string() }),
])

export type TeachingSelection = Record<
  | 'examples'
  | 'counterexamples'
  | 'challenge_examples'
  | 'challenge_counterexamples',
  string[]
>
type TeachingAction =
  | {
      action: 'propose'
      examples: TeachingSelection
      import?: z.infer<typeof portablePreference>
    }
  | { action: 'approve'; proposal_id: string; alternative: number }
  | { action: 'undo' | 'export'; revision: number }
  | { action: 'forget' }
export type TeachCommand = {
  operation: 'teach'
  scope: 'run'
  run_id: string
  change: TeachingAction
}

const teachingReply = z.union([
  z.object({
    proposal_id: z.string(),
    alternatives: z.array(
      z.object({
        prefer: preference,
        examples_match: z.boolean(),
        challenge_passed: z.boolean(),
        unknown_challenge: z.number(),
        preview: z.object({
          hits: z.array(
            z.object({ resource_key: z.string(), title: z.string() }),
          ),
        }),
      }),
    ),
  }),
  z.object({
    revision: z.number().int().positive(),
    prefer: preference,
    previous: z.number().nullable(),
  }),
  z.object({ active_revision: z.number().nullable() }),
  z.object({ status: z.literal('forgotten') }),
  z.object({ method: portablePreference }),
])
export type TeachingReply = z.infer<typeof teachingReply>

export function parsePreference(text: string) {
  try {
    return portablePreference.parse(JSON.parse(text))
  } catch {
    throw new SearchUnavailable('invalid_portable_preference')
  }
}

export async function teachSearch(
  runId: string,
  change: TeachingAction,
  signal: AbortSignal,
) {
  const body = await sendSearchOperation(signal, {
    operation: 'teach',
    scope: 'run',
    run_id: runId,
    change,
  })
  const envelope = z
    .object({
      schema: z.literal('rustyweb.operations/3'),
      run_id: z.string(),
      scope: z.literal('run'),
    })
    .parse(body)
  if (envelope.run_id !== runId) throw new SearchUnavailable('replay_mismatch')
  return teachingReply.parse(body)
}
