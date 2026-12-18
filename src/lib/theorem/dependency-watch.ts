// SOURCING: lib/theorem/graphql (Theorem's native /graphql: the topic owner's `topics` list and the dependency-watch owner's `dependencyWatch(topicId)` read and `runDependencyWatch(topicId)` explicit run, rustyred api `GraphqlInvoker::dependency_watch`), lib/theorem/client `mutate` (CSRF and idempotency for the run). Hand-rolled only here: the walk from a topic node to its subscription's watch and the reading of the owner's one refusal; the view's typed reading is lib/workbench/search/maintained.
import { mutate } from './client'
import { GraphQLRequestError, graphql } from './graphql'
import {
  WATCH_NOT_IN_SCOPE,
  parseWatchView,
  watchObjectOf,
} from '@/lib/workbench/search/maintained'
import type {
  WatchObject,
  WatchRead,
  WatchView,
} from '@/lib/workbench/search/maintained'

/** At most this many watched topics are read for one search or one Review; the owner caps topics per tenant too. */
export const MAX_WATCHES = 16

export interface WatchedTopic {
  topicId: string
  name?: string
  object: WatchObject
}

type Json = Record<string, unknown>
const object = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {}

/** The topics whose stored subscription declares a dependency watch, as the topic owner lists them. */
export async function listWatchedTopics(): Promise<WatchedTopic[]> {
  const data = await graphql<{ topics: unknown }>('query { topics }', {})
  const nodes = object(data.topics).topics
  const out: WatchedTopic[] = []
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const subscription = object(
      object(object(node).properties).extra,
    ).subscription
    const sub = object(subscription)
    const watch = sub.dependency_watch
    if (typeof sub.id !== 'string' || !watch) continue
    out.push({
      topicId: sub.id,
      ...(typeof sub.name === 'string' ? { name: sub.name } : {}),
      object: watchObjectOf(object(watch).object_ref),
    })
    if (out.length === MAX_WATCHES) break
  }
  return out
}

/** The owner's refusal, if this error is one: the same for a denied scope and an unknown topic. */
function refusalOf(topicId: string, error: unknown): WatchRead | undefined {
  if (
    error instanceof GraphQLRequestError &&
    error.errors.some((e) => e.message.includes(WATCH_NOT_IN_SCOPE))
  ) {
    return {
      type: 'refused',
      topicId,
      code: WATCH_NOT_IN_SCOPE,
      reason:
        'Not in scope: this account may not read this watch, or there is no such watch. Nothing about it is shown.',
    }
  }
  return undefined
}

/** One watch as the owner reads it now, or its refusal. Other failures throw. */
export async function readWatch(topicId: string): Promise<WatchRead> {
  try {
    const data = await graphql<{ dependencyWatch: unknown }>(
      'query($topicId: String!) { dependencyWatch(topicId: $topicId) }',
      { topicId },
    )
    return { type: 'view', view: parseWatchView(data.dependencyWatch) }
  } catch (error) {
    const refusal = refusalOf(topicId, error)
    if (refusal) return refusal
    throw error
  }
}

export type RunAnswer =
  | {
      type: 'ran'
      /** The stage's outcome (`run`, `no_op`, `refused`, `failed`), as the owner reports it. */
      stage: string
      /** The commit's outcome when work ran (`committed`, `superseded`, `refused`, `failed`). */
      commit?: string
      view: WatchView
    }
  | Extract<WatchRead, { type: 'refused' }>

/**
 * Runs the watch now through the scheduler's own stage, execute and commit method, whatever the automatic
 * relevance score (IDE-072): the explicit path is never gated by a suggestion's score.
 */
export async function runWatch(topicId: string): Promise<RunAnswer> {
  try {
    const data = await mutate((headers) =>
      graphql<{ runDependencyWatch: unknown }>(
        'mutation($topicId: String!) { runDependencyWatch(topicId: $topicId) }',
        { topicId },
        headers,
      ),
    )
    const answer = object(data.runDependencyWatch)
    const commit = object(answer.commit).outcome
    return {
      type: 'ran',
      stage: String(object(answer.stage).outcome ?? ''),
      ...(typeof commit === 'string' ? { commit } : {}),
      view: parseWatchView(answer.view),
    }
  } catch (error) {
    const refusal = refusalOf(topicId, error)
    if (refusal?.type === 'refused') return refusal
    throw error
  }
}

/**
 * The watches the caller may read: every listed watched topic plus any topic named explicitly (a shared
 * link), read in parallel, each a view or a refusal. Cancelled reads are abandoned, never retried.
 */
export async function readWatches(
  signal: AbortSignal,
  extra: readonly string[] = [],
): Promise<WatchRead[]> {
  const listed = await listWatchedTopics()
  if (signal.aborted) return []
  const ids = [...new Set([...listed.map((t) => t.topicId), ...extra])].slice(
    0,
    MAX_WATCHES,
  )
  return Promise.all(ids.map((id) => readWatch(id)))
}
