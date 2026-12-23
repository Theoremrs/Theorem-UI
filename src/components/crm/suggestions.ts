// SOURCING: lib/theorem/graphql and the CSRF/idempotency helper from lib/theorem/client, as ./api uses them, over Theorem's `relationSuggestions` query and `decideRelationSuggestion` mutation (rustyredcore_THG crates/api, activity_relation_review.rs); @tanstack/react-query for the list every relation field reads from
//
// A suggested link is Theorem's guess at a relation field, made from a claim
// in something the person filed ("Order 7 is supplied by Apple"). It is not
// record state: the field does not hold it until the person confirms it, and
// a rejected guess is recorded so it does not come back. Nothing here
// notifies or counts; the guess waits where the field is shown.
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useMemo } from 'react'
import { isSignedOut, mutate } from '@/lib/theorem/client'
import { GraphQLRequestError, graphql as post } from '@/lib/theorem/graphql'
import type { FieldSpec } from '@/components/records/contract'
import { crmKeys, staleRecordEverywhere } from './queries'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown) =>
  typeof value === 'string' && value ? value : undefined

export type RelationSuggestion = {
  /** The review request the guess answers; confirming or rejecting names it. */
  requestId: string
  /** The record whose field the guess is for. */
  subjectId: string
  objectTypeId: string
  fieldKey: string
  cardinality: 'one' | 'many'
  suggested: { id: string; label?: string; objectTypeId?: string }
  /** What made the guess: Theorem's own weights, or a model. */
  guessedBy: { provider?: string; model?: string }
  /** The claim the guess rests on, as filed. */
  claimText?: string
  /** The words in the claim that name the suggested record. */
  mention?: string
  sourceId?: string
  recordedAtMs: number
}

export function decodeSuggestion(raw: unknown): RelationSuggestion | undefined {
  if (!isObject(raw) || !isObject(raw.suggested)) return undefined
  const requestId = text(raw.request_id)
  const subjectId = text(raw.subject_id)
  const objectTypeId = text(raw.object_type_id)
  const fieldKey = text(raw.field_key)
  const suggestedId = text(raw.suggested.id)
  if (!requestId || !subjectId || !objectTypeId || !fieldKey || !suggestedId)
    return undefined
  const guessedBy = isObject(raw.guessed_by) ? raw.guessed_by : {}
  const at = Number(raw.recorded_at_ms)
  return {
    requestId,
    subjectId,
    objectTypeId,
    fieldKey,
    cardinality: raw.cardinality === 'many' ? 'many' : 'one',
    suggested: {
      id: suggestedId,
      label: text(raw.suggested.label),
      objectTypeId: text(raw.suggested.object_type_id),
    },
    guessedBy: {
      provider: text(guessedBy.provider),
      model: text(guessedBy.model),
    },
    claimText: text(raw.claim_text),
    mention: text(raw.mention),
    sourceId: text(raw.source_id),
    recordedAtMs: Number.isFinite(at) ? at : 0,
  }
}

export function decodeSuggestions(raw: unknown): RelationSuggestion[] {
  const list = isObject(raw) && Array.isArray(raw.suggestions)
  return list
    ? (raw.suggestions as unknown[])
        .map(decodeSuggestion)
        .filter((s): s is RelationSuggestion => s !== undefined)
    : []
}

/**
 * A server from before suggested links has no such field. That is "nothing
 * suggested", not a failure to show: the page reads as it always did.
 */
const unsupported = (error: unknown) =>
  error instanceof GraphQLRequestError &&
  /relationSuggestions|decideRelationSuggestion/.test(error.message) &&
  /unknown field|cannot query field/i.test(error.message)

const SUGGESTIONS = `query RelationSuggestions($recordId: String) {
  relationSuggestions(recordId: $recordId)
}`

const DECIDE = `mutation DecideRelationSuggestion($requestId: String!, $decision: String!) {
  decideRelationSuggestion(requestId: $requestId, decision: $decision)
}`

/** Every suggested link this sign-in may read, newest first. */
export async function readSuggestions(): Promise<RelationSuggestion[]> {
  try {
    const data = await post<{ relationSuggestions: unknown }>(SUGGESTIONS, {})
    return decodeSuggestions(data.relationSuggestions)
  } catch (error) {
    if (unsupported(error)) return []
    throw error
  }
}

export type Decision = 'accept' | 'decline'

/**
 * Confirm or reject one suggested link. A confirm writes the field through
 * the record's owner, as the person's own edit; a reject writes nothing to
 * the record and keeps the guess from coming back.
 */
export async function decideSuggestion(requestId: string, decision: Decision) {
  const data = await mutate((headers) =>
    post<{ decideRelationSuggestion: unknown }>(
      DECIDE,
      { requestId, decision },
      headers,
    ),
  )
  return data.decideRelationSuggestion
}

// Queries

export const suggestionsKey = crmKeys.suggestions

const NONE: RelationSuggestion[] = []

/**
 * Every suggested link this sign-in may read; none while they load or if they
 * cannot be read. `enabled: false` reads only what is already in hand.
 */
export function useSuggestions({ enabled = true }: { enabled?: boolean } = {}) {
  const read = useQuery({
    queryKey: suggestionsKey,
    queryFn: readSuggestions,
    staleTime: 30_000,
    enabled,
    retry: (failures, error) => !isSignedOut(error) && failures < 1,
  })
  return { ...read, suggestions: read.data ?? NONE }
}

/** The suggested links for one record's relation field. */
export function useFieldSuggestions(
  recordId: string | undefined,
  field: FieldSpec,
): RelationSuggestion[] {
  const relation = field.field_type.kind === 'relation'
  const { suggestions } = useSuggestions({ enabled: relation && !!recordId })
  return useMemo(
    () =>
      relation && recordId
        ? suggestions.filter(
            (s) => s.subjectId === recordId && s.fieldKey === field.key,
          )
        : NONE,
    [relation, recordId, field.key, suggestions],
  )
}

const decideKey = ['crm', 'decide-suggestion'] as const

type Decide = { suggestion: RelationSuggestion; decision: Decision }

/**
 * Confirm or reject suggested links. Each leaves the list at once; one the
 * server did not take comes back unless the server closed it, and
 * `useRefusedDecisions` says why. A confirmed link is the record's own value
 * after the write, so its record is read again.
 */
export function useDecideSuggestion() {
  const client = useQueryClient()
  return useMutation({
    mutationKey: decideKey,
    // A refusal is shown until the person dismisses it.
    gcTime: Infinity,
    mutationFn: ({ suggestion, decision }: Decide) =>
      decideSuggestion(suggestion.requestId, decision),
    onMutate: async ({ suggestion }) => {
      await client.cancelQueries({ queryKey: suggestionsKey })
      const before = client.getQueryData<RelationSuggestion[]>(suggestionsKey)
      client.setQueryData<RelationSuggestion[]>(suggestionsKey, (list) =>
        list?.filter((s) => s.requestId !== suggestion.requestId),
      )
      return { before }
    },
    onError: (_error, _vars, context) => {
      if (context?.before) client.setQueryData(suggestionsKey, context.before)
    },
    onSuccess: (_answer, { suggestion, decision }) => {
      if (decision === 'accept')
        staleRecordEverywhere(
          client,
          suggestion.subjectId,
          suggestion.objectTypeId,
        )
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: suggestionsKey })
    },
  })
}

export type RefusedDecision = Decide & { error: unknown }

/**
 * Each suggestion's latest decision, where the server did not take it. The
 * chip that asked leaves the screen while it is decided, and for good if the
 * server closed the suggestion, so the reason is read from the decisions
 * themselves.
 */
export function useRefusedDecisions(): RefusedDecision[] {
  const attempts = useMutationState({
    filters: { mutationKey: decideKey },
    select: (mutation) => ({
      ...(mutation.state.variables as Decide),
      status: mutation.state.status,
      error: mutation.state.error,
    }),
  })
  // Attempts come oldest first, so a later one replaces an earlier one.
  const latest = new Map(attempts.map((a) => [a.suggestion.requestId, a]))
  return [...latest.values()].filter((a) => a.status === 'error')
}

/** Put away what was said about one suggestion's refused decision. */
export function useDismissRefusedDecision() {
  const client = useQueryClient()
  return (requestId: string) => {
    const cache = client.getMutationCache()
    for (const attempt of cache.findAll({ mutationKey: decideKey }))
      if (
        (attempt.state.variables as Decide).suggestion.requestId === requestId
      )
        cache.remove(attempt)
  }
}
